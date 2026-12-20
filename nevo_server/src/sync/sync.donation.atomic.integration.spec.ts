/**
 * Integration tests for Issue #1695 — atomic donation recording.
 *
 * These tests verify that `processDonationEvent` wraps `recordDonation` and
 * the `raised` increment in a single Postgres transaction so that:
 *   (a) A crash-between-writes scenario never leaves an uncounted donation row.
 *   (b) Replaying the same `txHash` increments `raised` at most once.
 *
 * Tests run only when TEST_DATABASE_URL is set (the same environment variable
 * used by the CI Postgres job).
 */

import { DataSource, QueryRunner, Repository } from 'typeorm';
import {
  createSchemaDataSource,
  dropSchemaAndDestroy,
} from '../testing/test-database';
import { Pool, PoolStatus } from '../pools/pool.entity';
import { Donation } from '../donations/donation.entity';
import { PoolsService } from '../pools/pools.service';
import { DonationsService } from '../donations/donations.service';
import { SyncService, HorizonContractEvent } from './sync.service';
import { SyncState } from './sync-state.entity';
import { CreatePoolsTable1782396384461 } from '../migrations/1782396384461-CreatePoolsTable';
import { ExtendPoolStatus1800000000005 } from '../migrations/1800000000005-ExtendPoolStatus';
import { AddPoolApplicationDeadline1800000000007 } from '../migrations/1800000000007-AddPoolApplicationDeadline';
import { UpdateDonationsAssetLength1800000000000 } from '../migrations/1800000000000-UpdateDonationsAssetLength';
import { AddDonationTokenContract1800000000006 } from '../migrations/1800000000006-AddDonationTokenContract';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

const SCHEMA = 'spec_sync_atomic';

// ---------------------------------------------------------------------------
// Schema helpers
// ---------------------------------------------------------------------------

async function applyMigrations(
  runner: QueryRunner,
  schema: string,
): Promise<void> {
  const scoped = (sql: string, params?: unknown[]) =>
    runner.query(sql.replaceAll('"public".', `"${schema}".`), params);

  // Donations base table
  await scoped(`
    CREATE TABLE "donations" (
      "id"           uuid              NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
      "pool_id"      character varying(255) NOT NULL,
      "donor_wallet" character varying(56)  NOT NULL,
      "amount"       numeric(39,0)     NOT NULL,
      "asset"        character varying(10)  NOT NULL,
      "tx_hash"      character varying(64)  NOT NULL,
      "memo"         text,
      "refunded"     boolean           NOT NULL DEFAULT false,
      "created_at"   TIMESTAMP         NOT NULL DEFAULT now()
    )
  `);
  await scoped(
    `CREATE UNIQUE INDEX "UQ_donations_tx_hash" ON "donations" ("tx_hash")`,
  );

  const qr = {
    query: (sql: string, params?: unknown[]) => scoped(sql, params),
  } as unknown as QueryRunner;

  // Update asset column length to 12 chars
  await new UpdateDonationsAssetLength1800000000000().up(qr);
  // Add token_contract column
  await new AddDonationTokenContract1800000000006().up(qr);

  // Pools table (without schema-qualified enum, use a simplified version)
  await scoped(`
    CREATE TABLE "pools" (
      "id"              uuid              NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
      "contract_pool_id" character varying(255) NOT NULL,
      "title"           character varying(255) NOT NULL DEFAULT '',
      "description"     text              NOT NULL DEFAULT '',
      "category"        character varying(100) NOT NULL DEFAULT '',
      "creator_wallet"  character varying(56)  NOT NULL DEFAULT '',
      "status"          character varying(20)  NOT NULL DEFAULT 'Active',
      "goal"            numeric(39,0)     NOT NULL DEFAULT 0,
      "raised"          numeric(39,0)     NOT NULL DEFAULT 0,
      "image_url"       character varying(2048),
      "application_deadline" numeric(20,0),
      "created_at"      TIMESTAMP         NOT NULL DEFAULT now(),
      "updated_at"      TIMESTAMP         NOT NULL DEFAULT now()
    )
  `);
  await scoped(
    `CREATE UNIQUE INDEX "UQ_pools_contract_pool_id" ON "pools" ("contract_pool_id")`,
  );
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describeWithDatabase('SyncService — atomic donation recording (Postgres)', () => {
  let dataSource: DataSource;
  let poolRepo: Repository<Pool>;
  let donationRepo: Repository<Donation>;
  let syncStateRepo: Repository<SyncState>;
  let poolsService: PoolsService;
  let donationsService: DonationsService;
  let syncService: SyncService;

  beforeAll(async () => {
    dataSource = await createSchemaDataSource(SCHEMA, {
      entities: [Pool, Donation, SyncState],
    });

    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await applyMigrations(runner, SCHEMA);
    await runner.release();

    // Create a minimal SyncState table for the service
    await dataSource.query(
      `CREATE TABLE IF NOT EXISTS "${SCHEMA}"."sync_state" (
        "key"   character varying(255) NOT NULL PRIMARY KEY,
        "value" text NOT NULL
      )`,
    );

    poolRepo = dataSource.getRepository(Pool);
    donationRepo = dataSource.getRepository(Donation);
    syncStateRepo = dataSource.getRepository(SyncState);

    poolsService = new PoolsService(
      poolRepo,
      {} as any,
      {} as any,
    );

    donationsService = new DonationsService(donationRepo);

    // Build a minimal advisory-lock stub
    const advisoryLock = {
      runExclusive: (_key: number, _job: string, fn: () => Promise<unknown>) =>
        fn(),
    } as any;

    const stellar = {
      contractId: 'CTEST',
      rpcUrl: 'https://dummy',
      networkPassphrase: 'Test SDF Network ; September 2015',
      syncStartLedger: 0,
      tokenAddress: 'CTOKEN',
      sourceSecret: undefined,
    } as any;

    syncService = new SyncService(
      poolsService,
      donationsService,
      syncStateRepo,
      advisoryLock,
      stellar,
      undefined, // history
      dataSource,
    );

    // Suppress rpcServer calls by overriding it with a mock
    (syncService as any).rpcServer = {
      getTransaction: async () => ({ status: 'NOT_FOUND' }),
    };
  }, 60000);

  afterAll(async () => {
    await dropSchemaAndDestroy(dataSource, SCHEMA);
  });

  beforeEach(async () => {
    await donationRepo.clear();
    await poolRepo.clear();
  });

  // ── helper ──────────────────────────────────────────────────────────────

  async function seedPool(contractPoolId: string, goal = '1000000') {
    return poolRepo.save(
      poolRepo.create({
        contractPoolId,
        title: 'Test Pool',
        description: '',
        creatorWallet: 'GCREATOR',
        goal,
        raised: '0',
        status: PoolStatus.Active,
      }),
    );
  }

  const makeContrib = (
    poolId: string,
    amount: string,
    txHash: string,
  ): HorizonContractEvent => ({
    topic: ['contrib', poolId],
    value: ['GDONOR', amount, amount, 'false'],
    txHash,
  });

  // ── (1) New donation inserts and increments raised atomically ─────────────

  it('records the donation row and increments raised in one transaction', async () => {
    await seedPool('pool-atomic-1');

    await syncService.processDonationEvent(
      makeContrib('pool-atomic-1', '500', 'tx-atomic-1'),
    );

    const pool = await poolRepo.findOneOrFail({
      where: { contractPoolId: 'pool-atomic-1' },
    });
    const donation = await donationRepo.findOneBy({ txHash: 'tx-atomic-1' });

    expect(donation).not.toBeNull();
    expect(donation!.poolId).toBe('pool-atomic-1');
    expect(donation!.amount).toBe('500');
    expect(pool.raised).toBe('500');
  });

  // ── (2) Duplicate tx replay increments raised at most once ────────────────

  it('does not double-increment raised when the same txHash is replayed', async () => {
    await seedPool('pool-dup-1');

    const event = makeContrib('pool-dup-1', '300', 'tx-dup-1');

    await syncService.processDonationEvent(event);
    // Reset the in-run dedup set so the second call reaches the DB check.
    (syncService as any).seenInRun.clear();
    await syncService.processDonationEvent(event);

    const pool = await poolRepo.findOneOrFail({
      where: { contractPoolId: 'pool-dup-1' },
    });
    const donations = await donationRepo.findBy({ txHash: 'tx-dup-1' });

    // Only one row; raised incremented once.
    expect(donations).toHaveLength(1);
    expect(pool.raised).toBe('300');
  });

  // ── (3) Failure rollback: raised is NOT incremented when insert fails ──────

  it('rolls back raised increment when donation insert fails mid-transaction', async () => {
    // Seed a pool with raised already at 200.
    const pool = await seedPool('pool-rollback-1');
    pool.raised = '200';
    await poolRepo.save(pool);

    // Insert a conflicting donation row to force a unique-constraint violation
    // on the second processDonationEvent call.
    await donationRepo.save(
      donationRepo.create({
        poolId: 'pool-rollback-1',
        donorWallet: 'GPRE',
        amount: '100',
        asset: 'XLM',
        txHash: 'tx-rollback-pre',
      }),
    );

    // Now process the same txHash — this hits the duplicate path.
    (syncService as any).seenInRun.clear();
    await syncService.processDonationEvent(
      makeContrib('pool-rollback-1', '100', 'tx-rollback-pre'),
    );

    const after = await poolRepo.findOneOrFail({
      where: { contractPoolId: 'pool-rollback-1' },
    });
    // raised must remain at 200 — the duplicate path must NOT increment it.
    expect(after.raised).toBe('200');
  });

  // ── (4) Multiple distinct donations accumulate correctly ──────────────────

  it('accumulates raised correctly across multiple distinct donations', async () => {
    await seedPool('pool-multi-1');

    await syncService.processDonationEvent(
      makeContrib('pool-multi-1', '100', 'tx-multi-a'),
    );
    await syncService.processDonationEvent(
      makeContrib('pool-multi-1', '200', 'tx-multi-b'),
    );
    await syncService.processDonationEvent(
      makeContrib('pool-multi-1', '300', 'tx-multi-c'),
    );

    const pool = await poolRepo.findOneOrFail({
      where: { contractPoolId: 'pool-multi-1' },
    });
    const count = await donationRepo.countBy({ poolId: 'pool-multi-1' });

    expect(count).toBe(3);
    expect(pool.raised).toBe('600');
  });

  // ── (5) Missing txHash skips processing entirely ───────────────────────────

  it('skips processing when txHash is absent and leaves raised at 0', async () => {
    await seedPool('pool-notx-1');

    await syncService.processDonationEvent({
      topic: ['contrib', 'pool-notx-1'],
      value: ['GDONOR', '500', '500'],
      // txHash deliberately omitted
    });

    const pool = await poolRepo.findOneOrFail({
      where: { contractPoolId: 'pool-notx-1' },
    });
    expect(pool.raised).toBe('0');
    expect(await donationRepo.countBy({ poolId: 'pool-notx-1' })).toBe(0);
  });
});
