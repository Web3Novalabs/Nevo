import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

@Entity('donations')
export class Donation {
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

  @Column({ type: 'varchar', length: 12 })
  asset: string;

  @Column({ name: 'token_contract', type: 'varchar', length: 56, nullable: true })
  tokenContract: string | null;

  @Index({ unique: true })
  @Column({ name: 'tx_hash', type: 'varchar', length: 64 })
  txHash: string;

  @Column({ type: 'text', nullable: true })
  memo: string | null;

  @Index()
  @Column({ name: 'refunded', type: 'boolean', default: false })
  refunded: boolean;

  @Column({ name: 'refunded_at', type: 'timestamp', nullable: true })
  refundedAt: Date | null;

  @Column({ name: 'refund_tx_hash', type: 'varchar', length: 64, nullable: true })
  refundTxHash: string | null;

  @Index()
  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}