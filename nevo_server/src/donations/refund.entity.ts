import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

@Entity('refunds')
export class Refund {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'pool_id', type: 'varchar', length: 255 })
  poolId: string;

  @Index()
  @Column({ name: 'donor_wallet', type: 'varchar', length: 56 })
  donorWallet: string;

  @Column({ type: 'numeric', precision: 39, scale: 0 })
  amount: string;

  @Index({ unique: true })
  @Column({ name: 'refund_tx_hash', type: 'varchar', length: 64 })
  refundTxHash: string;

  @Column({
    name: 'reconciliation_drift',
    type: 'numeric',
    precision: 39,
    scale: 0,
    default: 0,
  })
  reconciliationDrift: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
