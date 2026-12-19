import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { Donation } from './donation.entity.js';
import { Refund } from './refund.entity.js';
import { Pool } from '../pools/pool.entity.js';

export enum DonationSortBy {
  newest = 'newest',
  largest = 'largest',
}

export interface PaginatedDonations {
  data: Donation[];
  total: number;
  page: number;
  limit: number;
}

@Injectable()
export class DonationsService {
  constructor(
    @InjectRepository(Donation)
    private readonly donationRepo: Repository<Donation>,
    private readonly dataSource: DataSource,
  ) {}

  private readonly logger = new Logger(DonationsService.name);

  /**
   * Lists the donations recorded against a single pool.
   * @param poolId The pool to list donations for.
   * @param sortBy `newest` orders by creation date descending (the default);
   *   `largest` orders by donation amount descending.
   * @param page 1-based page number, defaulting to 1.
   * @param limit Page size, clamped to 1-100 and defaulting to 10.
   * @returns A paginated result of the matching donations.
   */
  async findByPool(
    poolId: string,
    sortBy: DonationSortBy = DonationSortBy.newest,
    page?: number,
    limit?: number,
  ): Promise<PaginatedDonations> {
    return this.buildDonationQuery({ poolId }, sortBy, page, limit);
  }

  /**
   * Lists the donations recorded by a single donor.
   * @param donorWallet The donor wallet to list donations for.
   * @param sortBy `newest` orders by creation date descending (the default);
   *   `largest` orders by donation amount descending.
   * @param page 1-based page number, defaulting to 1.
   * @param limit Page size, clamped to 1-100 and defaulting to 10.
   * @returns A paginated result of the matching donations.
   */
  async findByDonor(
    donorWallet: string,
    sortBy: DonationSortBy = DonationSortBy.newest,
    page?: number,
    limit?: number,
  ): Promise<PaginatedDonations> {
    return this.buildDonationQuery({ donorWallet }, sortBy, page, limit);
  }

  private async buildDonationQuery(
    filter: { poolId?: string; donorWallet?: string },
    sortBy: DonationSortBy = DonationSortBy.newest,
    page?: number,
    limit?: number,
  ): Promise<PaginatedDonations> {
    const pageNum = Math.max(1, page ?? 1);
    const limitNum = Math.max(1, Math.min(100, limit ?? 10));

    const qb = this.donationRepo.createQueryBuilder('d');

    if (filter.poolId !== undefined) {
      qb.where('d.poolId = :poolId', { poolId: filter.poolId });
    }
    if (filter.donorWallet !== undefined) {
      qb.where('d.donorWallet = :donorWallet', {
        donorWallet: filter.donorWallet,
      });
    }

    if (sortBy === DonationSortBy.largest) {
      qb.orderBy('d.amount', 'DESC');
    } else {
      qb.orderBy('d.createdAt', 'DESC');
    }

    qb.skip((pageNum - 1) * limitNum).take(limitNum);

    const [data, total] = await qb.getManyAndCount();

    return { data, total, page: pageNum, limit: limitNum };
  }

  async isTxProcessed(txHash: string): Promise<boolean> {
    const count = await this.donationRepo.countBy({ txHash });
    return count > 0;
  }

  /**
   * Records a `don_refnd` event atomically: inserts the refund, marks every
   * unrefunded donation by that donor to the pool as refunded, and decrements
   * the pool's raised total exactly once. Replaying the same refund tx is a
   * no-op. A mismatch between the marked donations and the event amount is
   * logged and stored as `reconciliationDrift`.
   * @returns `true` when the refund was applied, `false` for a replay.
   */
  async recordRefund(data: {
    poolId: string;
    donorWallet: string;
    amount: string;
    txHash: string;
  }): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const inserted = await manager
        .createQueryBuilder()
        .insert()
        .into(Refund)
        .values({
          poolId: data.poolId,
          donorWallet: data.donorWallet,
          amount: data.amount,
          refundTxHash: data.txHash,
        })
        .orIgnore()
        .returning('id')
        .execute();
      if (inserted.raw.length === 0) {
        return false;
      }
      const refundId = (inserted.raw as { id: string }[])[0].id;

      const donations = await manager.find(Donation, {
        where: {
          poolId: data.poolId,
          donorWallet: data.donorWallet,
          refunded: false,
        },
        lock: { mode: 'pessimistic_write' },
      });
      const now = new Date();
      let marked = 0n;
      for (const donation of donations) {
        marked += BigInt(donation.amount);
        donation.refunded = true;
        donation.refundedAt = now;
        donation.refundTxHash = data.txHash;
      }
      await manager.save(donations);

      const drift = BigInt(data.amount) - marked;
      if (drift !== 0n) {
        this.logger.warn(
          `Refund drift for pool ${data.poolId} donor ${data.donorWallet}: event=${data.amount} marked=${marked} (tx ${data.txHash})`,
        );
        await manager.update(Refund, refundId, {
          reconciliationDrift: drift.toString(),
        });
      }

      await manager
        .createQueryBuilder()
        .update(Pool)
        .set({ raised: () => `GREATEST("raised" - ${BigInt(data.amount)}, 0)` })
        .where('contract_pool_id = :id', { id: data.poolId })
        .execute();
      return true;
    });
  }

  /**
   * Marks a donation as refunded using an object identifying the donation.
   * Looks up the donation by `txHash` for idempotency.  When no matching
   * donation is found, the call is a no-op and returns `null`.
   * @param data Identifies the donation to mark refunded.
   * @returns The updated donation, or `null` when none is recorded.
   */
  async markDonationRefunded(data: {
    poolId: string;
    donorWallet: string;
    amount: string;
    txHash: string;
  }): Promise<Donation | null> {
    return this.markRefunded(data.txHash);
  }

  async recordDonation(data: {
    poolId: string;
    donorWallet: string;
    amount: string;
    asset: string;
    tokenContract?: string | null;
    txHash: string;
    memo?: string | null;
  }): Promise<Donation> {
    try {
      return await this.donationRepo.save(
        this.donationRepo.create({
          poolId: data.poolId,
          donorWallet: data.donorWallet,
          amount: data.amount,
          asset: data.asset,
          tokenContract: data.tokenContract ?? null,
          txHash: data.txHash,
          memo: data.memo ?? null,
        }),
      );
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        'code' in error.driverError &&
        (error.driverError as { code?: string }).code === '23505'
      ) {
        const existing = await this.donationRepo.findOneBy({
          txHash: data.txHash,
        });
        if (existing) {
          return existing;
        }
      }
      throw error;
    }
  }
}
