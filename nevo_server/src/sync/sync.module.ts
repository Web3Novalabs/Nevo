import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdvisoryLockService } from '../common/advisory-lock.service.js';
import { PoolsModule } from '../pools/pools.module.js';
import { ContractModule } from '../contract/contract.module.js';
import { DonationsModule } from '../donations/donations.module.js';
import { SyncService } from './sync.service.js';
import { SyncState } from './sync-state.entity.js';
import { ProcessedEvent } from './processed-event.entity.js';
import { IndexerDeadLetter } from './indexer-dead-letter.entity.js';
import { IndexerAdminController } from './indexer-admin.controller.js';
import { AdminGuard } from '../reconciliation/admin.guard.js';

import { TransactionsModule } from '../transactions/transactions.module.js';

@Module({
  imports: [
    ContractModule,
    PoolsModule,
    DonationsModule,
    TransactionsModule,
    TypeOrmModule.forFeature([SyncState, ProcessedEvent, IndexerDeadLetter]),
  ],
  controllers: [IndexerAdminController],
  providers: [AdvisoryLockService, AdminGuard, SyncService],
  exports: [SyncService],
})
export class SyncModule {}
