import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Pool, PoolStatus } from './pool.entity.js';
import type { UpdatePoolDto } from './dto/update-pool.dto.js';
import type { CreatePoolDto } from './dto/create-pool.dto.js';
import type { FilterPoolsDto } from './dto/filter-pools.dto.js';
import { ContractService } from '../contract/contract.service.js';

export interface ChainPoolData {
  contractPoolId: string;
  creatorWallet: string;
  goal: string;
}

interface PoolRow {
  id: string;
  contract_pool_id: string;
  title: string;
  description: string;
  category: string;
  creator_wallet: string;
  status: PoolStatus;
  goal: string;
  raised: string;
  image_url: string | null;
  created_at: Date;
  updated_at: Date;
}

@Injectable()
export class PoolsService {
  constructor(
    @InjectRepository(Pool)
    private readonly poolRepo: Repository<Pool>,
    private readonly contractService: ContractService,
  ) {}

  /**
   * Creates or updates the local record of a pool observed on-chain.
   *
   * An existing pool (matched on `contractPoolId`) has its creator and goal
   * refreshed; off-chain metadata such as title, description and image is left
   * untouched. A pool seen for the first time is inserted with empty metadata
   * and zero raised, ready to be filled in later.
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
        title: '',
        description: '',
        category: '',
        status: PoolStatus.Active,
        raised: '0',
        imageUrl: null,
      }),
    );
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
      queryBuilder.andWhere('LOWER(pool.category) = LOWER(:category)', { category: query.category });
    }

    if (query.status) {
      queryBuilder.andWhere('pool.status = :status', { status: query.status });
    }

    if (query.search) {
      queryBuilder.andWhere(
        '(LOWER(pool.title) LIKE LOWER(:search) OR LOWER(pool.description) LIKE LOWER(:search))',
        { search: `%${query.search}%` },
      );
    }

    queryBuilder.orderBy('pool.createdAt', 'DESC').skip(skip).take(limit);
    const [data, total] = await queryBuilder.getManyAndCount();
    return { data, total, page, limit };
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

  async markCompleted(contractPoolId: string): Promise<Pool | null> {
    const pool = await this.poolRepo.findOne({ where: { contractPoolId } });
    if (!pool) return null;
    pool.status = PoolStatus.Completed;
    return this.poolRepo.save(pool);
  }

  /**
   * Atomically adds `amount` to a pool's raised total.
   *
   * Runs a single `UPDATE pools SET raised = raised + :amount WHERE
   * contract_pool_id = :id RETURNING *`, so concurrent donation events can
   * never overwrite each other's increments.
   * @param contractPoolId The pool's on-chain id.
   * @param amount Integer amount in base units; anything else is rejected.
   * @returns The updated pool, or null if no such pool is stored locally.
   */
  async incrementRaised(contractPoolId: string, amount: string): Promise<Pool | null> {
    const increment = BigInt(amount).toString();

    const result = await this.poolRepo
      .createQueryBuilder()
      .update(Pool)
      .set({ raised: () => 'raised + :amount' })
      .where('contract_pool_id = :id', { id: contractPoolId })
      .setParameter('amount', increment)
      .returning('*')
      .execute();

    const [row] = (result.raw ?? []) as PoolRow[];
    if (!row) return null;

    return this.poolRepo.create({
      id: row.id,
      contractPoolId: row.contract_pool_id,
      title: row.title,
      description: row.description,
      category: row.category,
      creatorWallet: row.creator_wallet,
      status: row.status,
      goal: String(row.goal),
      raised: String(row.raised),
      imageUrl: row.image_url,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  buildWithdrawTx(pool: Pool): { unsignedXdr: string; poolId: string } {
    // TODO: replace with real Stellar transaction build calling contract.withdraw (#657)
    return { unsignedXdr: 'placeholder_xdr', poolId: pool.contractPoolId };
  }

  buildClosePoolTx(pool: Pool): { unsignedXdr: string } {
    const poolIdNum = parseInt(pool.contractPoolId, 10);
    const unsignedXdr = this.contractService.buildClosePoolTransaction(
      pool.creatorWallet,
      poolIdNum,
    );
    return { unsignedXdr };
  }
}
