import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StrKey } from '@stellar/stellar-sdk';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, MoreThan, Repository } from 'typeorm';
import { Pool, PoolStatus } from './pool.entity.js';
import type { UpdatePoolDto } from './dto/update-pool.dto.js';
import type { CreatePoolDto } from './dto/create-pool.dto.js';
import { PoolSortOrder, type FilterPoolsDto } from './dto/filter-pools.dto.js';
import type { PoolCategoryCountDto } from './dto/pool-response.dto.js';
import { ContractService } from '../contract/contract.service.js';
import { StellarConfig } from '../contract/stellar.config.js';

export interface ChainPoolData {
  contractPoolId: string;
  creatorWallet: string;
  goal: string;
  title?: string;
  description?: string;
}

/** Length of the `pools.title` column. */
const MAX_TITLE_LENGTH = 255;

/**
 * Makes an on-chain string safe to store. Contract strings may contain NUL
 * bytes, which Postgres text rejects; a failed insert would stop the event
 * sync from advancing past the event.
 */
const toStoredText = (text = ''): string => text.replaceAll('\0', '');

export const DEFAULT_CATEGORIES_CACHE_TTL_MS = 30_000;

@Injectable()
export class PoolsService {
  private deadlineSyncCursor: string | undefined;
  private categoriesCached: {
    value: PoolCategoryCountDto[];
    expiresAt: number;
  } | null = null;
  private categoriesInflight: Promise<PoolCategoryCountDto[]> | null = null;

  constructor(
    @InjectRepository(Pool)
    private readonly poolRepo: Repository<Pool>,
    private readonly contractService: ContractService,
    private readonly stellar: StellarConfig,
    @Optional() private readonly config?: ConfigService,
  ) {}

  /**
   * Creates or updates the local record of a pool observed on-chain.
   *
   * An existing pool (matched on `contractPoolId`) has its creator and goal
   * refreshed; metadata such as title, description and image is left
   * untouched, since the creator may have edited it off-chain. A pool seen for
   * the first time is inserted with its on-chain title and description (the
   * title cut to the column length) and zero raised.
   * @param data Pool fields read from the contract.
   * @returns The saved pool entity.
   */
  async upsertFromChain(data: ChainPoolData): Promise<Pool> {
    const existing = await this.poolRepo.findOne({
      where: { contractPoolId: data.contractPoolId },
    });

    if (existing) {
      existing.creatorWallet = data.creatorWallet;
      existing.goal = data.goal;
      return this.poolRepo.save(existing);
    }

    return this.poolRepo.save(
      this.poolRepo.create({
        contractPoolId: data.contractPoolId,
        creatorWallet: data.creatorWallet,
        goal: data.goal,
        title: toStoredText(data.title).slice(0, MAX_TITLE_LENGTH),
        description: toStoredText(data.description),
        category: '',
        status: PoolStatus.Active,
        raised: '0',
        imageUrl: null,
      }),
    );
  }

  /**
   * Reassigns a pool's local creator/sponsor wallet after a two-step
   * sponsorship transfer is accepted on-chain.
   *
   * The indexed `creator_wallet` is the source of truth for creator-ownership
   * checks in the API, so following it here keeps those checks in step with
   * the on-chain sponsor.
   * @param contractPoolId The pool's on-chain id.
   * @param creatorWallet The new sponsor wallet.
   * @returns The saved pool entity, or null if no such pool is stored locally.
   */
  async updateSponsor(
    contractPoolId: string,
    creatorWallet: string,
  ): Promise<Pool | null> {
    const pool = await this.poolRepo.findOne({ where: { contractPoolId } });
    if (!pool) return null;
    pool.creatorWallet = creatorWallet;
    return this.poolRepo.save(pool);
  }

  async findAll(query: FilterPoolsDto): Promise<{
    data: Pool[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const queryBuilder = this.poolRepo.createQueryBuilder('pool');

    if (query.category) {
      queryBuilder.andWhere('LOWER(TRIM(pool.category)) = LOWER(:category)', {
        category: query.category,
      });
    }

    if (query.status) {
      queryBuilder.andWhere('pool.status = :status', { status: query.status });
    }

    if (query.creator) {
      queryBuilder.andWhere('pool.creatorWallet = :creator', {
        creator: query.creator,
      });
    }

    if (query.search) {
      const escaped = query.search.replace(/[!%_\\]/g, '!$&');
      queryBuilder.andWhere(
        "(pool.title ILIKE :search ESCAPE '!' OR pool.description ILIKE :search ESCAPE '!')",
        { search: `%${escaped}%` },
      );
    }

    if (query.sortBy === PoolSortOrder.MostRaised) {
      queryBuilder.addOrderBy('pool.raised', 'DESC');
    } else if (query.sortBy === PoolSortOrder.GoalLow) {
      queryBuilder.addOrderBy('pool.goal', 'ASC');
    } else if (query.sortBy === PoolSortOrder.EndingSoon) {
      queryBuilder.addOrderBy(
        `CASE WHEN pool.status = :activeStatus AND
          pool.applicationDeadline > EXTRACT(EPOCH FROM CURRENT_TIMESTAMP)
          THEN pool.applicationDeadline END`,
        'ASC',
        'NULLS LAST',
      );
      queryBuilder.setParameter('activeStatus', PoolStatus.Active);
    }

    queryBuilder
      .addOrderBy('pool.createdAt', 'DESC')
      .addOrderBy('pool.id', 'DESC')
      .skip(skip)
      .take(limit);
    const [data, total] = await queryBuilder.getManyAndCount();
    return { data, total, page, limit };
  }

  async syncApplicationDeadlines(): Promise<void> {
    const batchSize = 100;
    const pools = await this.poolRepo.find({
      select: { id: true, contractPoolId: true },
      where: {
        applicationDeadline: IsNull(),
        ...(this.deadlineSyncCursor && {
          id: MoreThan(this.deadlineSyncCursor),
        }),
      },
      order: { id: 'ASC' },
      take: batchSize,
    });

    if (pools.length === 0) {
      this.deadlineSyncCursor = undefined;
      return;
    }

    const poolIds = pools.map(({ contractPoolId }) => contractPoolId);
    const deadlines =
      await this.contractService.getPoolApplicationDeadlines(poolIds);
    for (const pool of pools) {
      const deadline = deadlines.get(pool.contractPoolId);
      if (deadline !== undefined) {
        await this.poolRepo.update(
          { id: pool.id, applicationDeadline: IsNull() },
          { applicationDeadline: deadline },
        );
      }
    }

    this.deadlineSyncCursor =
      pools.length === batchSize ? pools.at(-1)?.id : undefined;
  }

  async create(dto: CreatePoolDto): Promise<Pool> {
    return this.poolRepo.save(
      this.poolRepo.create({
        contractPoolId: dto.contractPoolId,
        creatorWallet: dto.creatorWallet,
        goal: dto.goal,
        title: dto.title ?? '',
        description: dto.description ?? '',
        category: dto.category ?? '',
        status: PoolStatus.Active,
        raised: '0',
        imageUrl: dto.imageUrl ?? null,
      }),
    );
  }

  async updateMeta(
    contractPoolId: string,
    dto: UpdatePoolDto,
  ): Promise<Pool | null> {
    const pool = await this.poolRepo.findOne({ where: { contractPoolId } });
    if (!pool) return null;
    if (dto.description !== undefined) pool.description = dto.description;
    if (dto.imageUrl !== undefined) pool.imageUrl = dto.imageUrl;
    if (dto.category !== undefined) pool.category = dto.category;
    return this.poolRepo.save(pool);
  }

  async setTokenFromChain(
    contractPoolId: string,
    tokenAddress: string,
  ): Promise<void> {
    if (!StrKey.isValidContract(tokenAddress)) {
      throw new Error('Invalid indexed pool token address');
    }
    const result = await this.poolRepo.update(
      { contractPoolId },
      { tokenAddress },
    );
    if (!result.affected) {
      throw new NotFoundException('Pool not found for token update');
    }
  }

  async findByContractId(contractPoolId: string): Promise<Pool | null> {
    return this.poolRepo.findOne({ where: { contractPoolId } });
  }

  /**
   * Loads a pool and merges its stored metadata with live on-chain state.
   *
   * The contract is queried for the amount raised, whether the pool is closed
   * and the donor count; those are returned alongside the stored fields as
   * `raisedOnChain`, `closedOnChain` and `donorCount`. If the id is not numeric
   * the on-chain lookups are skipped and those fields keep their defaults.
   * @param contractPoolId The pool's on-chain id.
   * @returns The merged pool, or null if no such pool is stored locally.
   */
  async findOneMerged(contractPoolId: string) {
    const pool = await this.poolRepo.findOne({ where: { contractPoolId } });
    if (!pool) return null;

    const poolIdNum = parseInt(contractPoolId, 10);
    let raisedOnChain = '0';
    let closedOnChain = false;
    let donorCount = 0;

    if (!Number.isNaN(poolIdNum)) {
      const [poolOnChain, totalRaisedOnChain, donorCountOnChain] =
        await Promise.all([
          this.contractService.getPoolOnChain(poolIdNum),
          this.contractService.getTotalRaisedOnChain(poolIdNum),
          this.contractService.getDonorCountOnChain(poolIdNum),
        ]);

      if (poolOnChain) {
        raisedOnChain = poolOnChain.collected.toString();
        closedOnChain = poolOnChain.closed;
      } else if (totalRaisedOnChain) {
        raisedOnChain = totalRaisedOnChain.toString();
      }

      if (donorCountOnChain) {
        donorCount = donorCountOnChain;
      }
    }

    return {
      ...pool,
      raisedOnChain,
      closedOnChain,
      donorCount,
    };
  }

  /**
   * Set the DB status for a pool; a no-op when the pool is unknown or
   * already has the requested status.
   */
  async markStatus(
    contractPoolId: string,
    status: PoolStatus,
  ): Promise<Pool | null> {
    const pool = await this.poolRepo.findOne({ where: { contractPoolId } });
    if (!pool) return null;
    if (pool.status !== status) {
      pool.status = status;
      return this.poolRepo.save(pool);
    }
    return pool;
  }

  async incrementRaised(
    contractPoolId: string,
    amount: string,
  ): Promise<Pool | null> {
    const pool = await this.poolRepo.findOne({ where: { contractPoolId } });
    if (!pool) return null;

    const currentRaised = BigInt(pool.raised || '0');
    const additionalAmount = BigInt(amount);
    pool.raised = (currentRaised + additionalAmount).toString();

    return this.poolRepo.save(pool);
  }

  /**
   * Sets the pool's raised total to an absolute value derived from the
   * on-chain running total published in a contribution event.
   * @param contractPoolId The pool's on-chain id.
   * @param total The new absolute raised total (as a numeric string).
   * @returns The updated pool, or `null` if the pool is unknown.
   */
  async setRaised(contractPoolId: string, total: string): Promise<Pool | null> {
    const pool = await this.poolRepo.findOne({ where: { contractPoolId } });
    if (!pool) return null;
    pool.raised = total;
    return this.poolRepo.save(pool);
  }

  /**
   * Decrements the pool's raised total by the given refunded amount.
   * Uses saturating subtraction so the total never goes below zero.
   * @param contractPoolId The pool's on-chain id.
   * @param amount The refunded amount (as a numeric string).
   * @returns The updated pool, or `null` if the pool is unknown.
   */
  async decrementRaised(
    contractPoolId: string,
    amount: string,
  ): Promise<Pool | null> {
    const pool = await this.poolRepo.findOne({ where: { contractPoolId } });
    if (!pool) return null;

    const currentRaised = BigInt(pool.raised || '0');
    const refundAmount = BigInt(amount);
    const newRaised =
      currentRaised > refundAmount ? currentRaised - refundAmount : 0n;
    pool.raised = newRaised.toString();

    return this.poolRepo.save(pool);
  }

  async buildWithdrawTx(
    pool: Pool,
  ): Promise<{ unsignedXdr: string; poolId: string }> {
    const tokenAddress = pool.tokenAddress ?? this.stellar.tokenAddress;
    const unsignedXdr = await this.contractService.buildWithdrawTransaction(
      pool.creatorWallet,
      parseInt(pool.contractPoolId, 10),
      tokenAddress,
    );
    return { unsignedXdr, poolId: pool.contractPoolId };
  }

  async buildClosePoolTx(pool: Pool): Promise<{ unsignedXdr: string }> {
    const poolIdNum = parseInt(pool.contractPoolId, 10);
    const unsignedXdr = await this.contractService.buildClosePoolTransaction(
      pool.creatorWallet,
      poolIdNum,
    );
    return { unsignedXdr };
  }

  async buildRefundTx(
    pool: Pool,
    donor: string,
  ): Promise<{ unsignedXdr: string; poolId: string }> {
    const tokenAddress = pool.tokenAddress ?? this.stellar.tokenAddress;
    const unsignedXdr = await this.contractService.buildRefundTransaction(
      donor,
      parseInt(pool.contractPoolId, 10),
      tokenAddress,
    );
    return { unsignedXdr, poolId: pool.contractPoolId };
  }

  /**
   * Builds an unsigned `donate_with_token` invocation for a pool.
   *
   * The token is taken from the pool when it carries one, otherwise the
   * configured `TOKEN_ADDRESS` is used. The donor is the authenticated wallet
   * that will sign the returned XDR.
   * @param pool The pool being donated to.
   * @param donor The authenticated donor's wallet address.
   * @param amount The donation amount as a string (i128).
   * @returns The prepared unsigned XDR and the pool's on-chain id.
   */
  async buildDonateTx(
    pool: Pool,
    donor: string,
    amount: string,
  ): Promise<{ unsignedXdr: string; poolId: string }> {
    const tokenAddress = pool.tokenAddress ?? this.stellar.tokenAddress;
    const unsignedXdr = await this.contractService.buildDonateTransaction(
      donor,
      parseInt(pool.contractPoolId, 10),
      amount,
      tokenAddress,
    );
    return { unsignedXdr, poolId: pool.contractPoolId };
  }

  async getCategories(): Promise<PoolCategoryCountDto[]> {
    const ttl = this.categoriesTtlMs();
    if (this.categoriesCached && this.categoriesCached.expiresAt > Date.now()) {
      return this.categoriesCached.value;
    }
    this.categoriesInflight ??= this.computeCategories()
      .then((value) => {
        if (ttl > 0) {
          this.categoriesCached = { value, expiresAt: Date.now() + ttl };
        }
        return value;
      })
      .finally(() => {
        this.categoriesInflight = null;
      });
    return this.categoriesInflight;
  }

  private async computeCategories(): Promise<PoolCategoryCountDto[]> {
    const rows = await this.poolRepo
      .createQueryBuilder('pool')
      .select('LOWER(TRIM(pool.category))', 'category')
      .addSelect('COUNT(*)', 'count')
      .where("TRIM(pool.category) <> ''")
      .groupBy('LOWER(TRIM(pool.category))')
      .orderBy('COUNT(*)', 'DESC')
      .addOrderBy('LOWER(TRIM(pool.category))', 'ASC')
      .getRawMany<{ category: string; count: string | number }>();

    return rows.map((row) => ({
      category: row.category,
      count: Number(row.count),
    }));
  }

  private categoriesTtlMs(): number {
    const parsed = Number.parseInt(
      this.config?.get<string>('CATEGORIES_CACHE_TTL_MS') ??
        this.config?.get<string>('STATS_CACHE_TTL_MS') ??
        '',
      10,
    );
    return Number.isFinite(parsed) && parsed >= 0
      ? parsed
      : DEFAULT_CATEGORIES_CACHE_TTL_MS;
  }
}
