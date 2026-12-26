import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('comment_reports')
@Index('UQ_comment_reports_comment_reporter', ['commentId', 'reporterWallet'], {
  unique: true,
})
@Index('IDX_comment_reports_comment_id', ['commentId'])
export class CommentReport {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'comment_id', type: 'uuid' })
  commentId: string;

  @Column({ name: 'reporter_wallet', type: 'varchar', length: 255 })
  reporterWallet: string;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
