import { ConfigService } from '@nestjs/config';
import { IsNull, MoreThan } from 'typeorm';
import { ContractService } from '../src/contract/contract.service.js';
import { StellarConfig } from '../src/contract/stellar.config.js';
import { AppDataSource } from '../src/data-source.js';
import { Pool } from '../src/pools/pool.entity.js';

const BATCH_SIZE = 100;

async function main() {
  const flags = process.argv.slice(2);
  if (flags.some((flag) => flag !== '--apply') || flags.length > 1) {
    throw new Error('Usage: backfill-pool-tokens [--apply]');
  }
  if (!process.env.CONTRACT_ID || !process.env.STELLAR_RPC_URL) {
    throw new Error(
      'Set CONTRACT_ID and STELLAR_RPC_URL for the target deployment',
    );
  }
  const apply = flags.includes('--apply');
  const contract = new ContractService(new StellarConfig(new ConfigService()));
  await AppDataSource.initialize();
  try {
    const repo = AppDataSource.getRepository(Pool);
    const counts = {
      examined: 0,
      found: 0,
      updated: 0,
      unconfigured: 0,
      failed: 0,
    };
    let after: string | undefined;
    for (;;) {
      const pools: Pick<Pool, 'id' | 'contractPoolId'>[] = await repo.find({
        where: after
          ? { id: MoreThan(after), tokenAddress: IsNull() }
          : { tokenAddress: IsNull() },
        select: { id: true, contractPoolId: true },
        order: { id: 'ASC' },
        take: BATCH_SIZE,
      });
      if (!pools.length) break;
      for (const pool of pools) {
        counts.examined++;
        try {
          const poolId = Number(pool.contractPoolId);
          if (
            !/^\d+$/.test(pool.contractPoolId) ||
            !Number.isInteger(poolId) ||
            poolId < 0 ||
            poolId > 0xffffffff
          ) {
            throw new Error('Invalid pool id');
          }
          const tokenAddress = await contract.fetchPoolTokenOnChain(poolId);
          if (tokenAddress === null) {
            counts.unconfigured++;
            continue;
          }
          counts.found++;
          if (apply) {
            const result = await repo.update(
              { id: pool.id, tokenAddress: IsNull() },
              { tokenAddress },
            );
            counts.updated += result.affected ?? 0;
          }
        } catch {
          counts.failed++;
          process.stderr.write('Token not resolved for pool ' + pool.id + '\n');
        }
      }
      after = pools[pools.length - 1].id;
    }
    process.stdout.write(
      JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...counts }) + '\n',
    );
    if (counts.failed) process.exitCode = 1;
  } finally {
    await AppDataSource.destroy();
  }
}

main().catch(() => {
  process.stderr.write(
    'Pool token backfill failed. Check deployment settings and migration status.\n',
  );
  process.exitCode = 1;
});
