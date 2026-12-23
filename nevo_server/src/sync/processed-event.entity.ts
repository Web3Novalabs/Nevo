import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('processed_events')
export class ProcessedEvent {
  @PrimaryColumn({ name: 'event_id', type: 'varchar', length: 100 })
  eventId: string;

  @Column({ type: 'bigint', nullable: true })
  ledger: string | null;

  @Column({ name: 'tx_hash', type: 'varchar', length: 64, nullable: true })
  txHash: string | null;

  @Column({ type: 'varchar', length: 64 })
  topic: string;

  @Column({ name: 'processed_at', type: 'timestamptz', default: () => 'now()' })
  processedAt: Date;
}
