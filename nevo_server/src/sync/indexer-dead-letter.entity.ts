import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('indexer_dead_letters')
export class IndexerDeadLetter {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ name: 'event_id', type: 'varchar', length: 100 })
  eventId: string;

  @Column({ name: 'raw_xdr', type: 'text', nullable: true })
  rawXdr: string | null;

  @Column({ type: 'varchar', length: 64 })
  topic: string;

  /** Decoded event, replayed through the handler on demand. */
  @Column({ type: 'jsonb' })
  payload: { topic: string[]; value: string[]; txHash?: string };

  @Column({ type: 'text' })
  error: string;

  @Column({ type: 'int', default: 1 })
  attempts: number;

  @Column({ name: 'replayed_at', type: 'timestamptz', nullable: true })
  replayedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
