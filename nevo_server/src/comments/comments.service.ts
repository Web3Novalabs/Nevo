import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { Comment } from './comment.entity';
import { CommentReport } from './comment-report.entity';
import { Pool } from '../pools/pool.entity';
import { CreateCommentDto, UpdateCommentDto } from './dto/create-comment.dto';

export const DEFAULT_REPORT_HIDE_THRESHOLD = 5;
export const HIDDEN_COMMENT_PLACEHOLDER = '[This comment has been hidden]';

export interface ThreadedComment extends Omit<
  Comment,
  'authorWallet' | 'text'
> {
  authorWallet: string | null;
  text: string | null;
  deleted?: boolean;
  replies: Comment[];
}

export interface PaginatedComments {
  data: ThreadedComment[];
  /** Live top-level comments only; used for thread pagination. */
  total: number;
  /** All live comments, including replies; deleted placeholders are excluded. */
  totalWithReplies: number;
  page: number;
  limit: number;
}

export interface ReportCommentResult {
  reported: boolean;
  hidden: boolean;
  reportCount: number;
}

export interface ReportedCommentSummary {
  id: string;
  poolId: string;
  authorWallet: string;
  text: string;
  parentId: string | null;
  createdAt: Date;
  updatedAt: Date;
  hiddenAt: Date | null;
  reportCount: number;
  latestReportAt: Date | null;
}

@Injectable()
export class CommentsService {
  constructor(
    @InjectRepository(Comment)
    private readonly commentRepository: Repository<Comment>,
    @InjectRepository(CommentReport)
    private readonly commentReportRepository: Repository<CommentReport>,
    @InjectRepository(Pool)
    private readonly poolRepository: Repository<Pool>,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async findForPool(
    poolId: string,
    page = 1,
    limit = 20,
  ): Promise<PaginatedComments> {
    const safePage = page > 0 ? page : 1;
    const safeLimit = limit > 0 ? limit : 20;

    const [topLevel, total] = await this.commentRepository.findAndCount({
      where: {
        poolId,
        parentId: IsNull(),
        deletedAt: IsNull(),
      },
      order: { createdAt: 'ASC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });
    const totalWithReplies = await this.commentRepository.count({
      where: { poolId, deletedAt: IsNull() },
    });

    const data: ThreadedComment[] = [];
    for (const comment of topLevel) {
      const replies = await this.commentRepository.find({
        where: {
          poolId,
          parentId: comment.id,
          deletedAt: IsNull(),
        },
        order: { createdAt: 'ASC' },
      });
      data.push({
        ...this.toPublicComment(comment),
        replies: replies.map((r) => this.toPublicComment(r)),
      });
    }

    const deletedTopLevel = await this.commentRepository.find({
      where: {
        poolId,
        parentId: IsNull(),
        deletedAt: Not(IsNull()),
      },
      order: { createdAt: 'ASC' },
      withDeleted: true,
    });

    for (const comment of deletedTopLevel) {
      const replies = await this.commentRepository.find({
        where: {
          poolId,
          parentId: comment.id,
          deletedAt: IsNull(),
        },
        order: { createdAt: 'ASC' },
      });

      if (replies.length > 0) {
        data.push({
          ...comment,
          authorWallet: null,
          text: null,
          deleted: true,
          replies: replies.map((r) => this.toPublicComment(r)),
        });
      }
    }

    data.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

    return {
      data,
      total,
      totalWithReplies,
      page: safePage,
      limit: safeLimit,
    };
  }

  async create(
    poolId: string,
    authorWallet: string,
    dto: CreateCommentDto,
  ): Promise<Comment> {
    const pool = await this.poolRepository.findOne({ where: { id: poolId } });
    if (!pool) {
      throw new NotFoundException('Pool not found');
    }

    if (dto.parentId) {
      const parent = await this.commentRepository.findOne({
        where: { id: dto.parentId },
      });
      if (!parent || parent.deletedAt) {
        throw new NotFoundException('Parent comment not found');
      }
      if (parent.poolId !== poolId) {
        throw new BadRequestException(
          'Parent comment does not belong to this pool',
        );
      }
      if (parent.parentId) {
        throw new BadRequestException(
          'Replies are only allowed one level deep',
        );
      }
    }

    const comment = this.commentRepository.create({
      poolId,
      authorWallet,
      text: dto.text,
      parentId: dto.parentId ?? null,
    });

    return this.commentRepository.save(comment);
  }

  async update(
    poolId: string,
    id: string,
    publicKey: string,
    dto: UpdateCommentDto,
  ): Promise<Comment> {
    const comment = await this.getActiveComment(id, poolId);
    await this.assertCanModify(comment, publicKey, 'update');

    comment.text = dto.text;
    return this.commentRepository.save(comment);
  }

  async remove(poolId: string, id: string, publicKey: string): Promise<void> {
    const comment = await this.getActiveComment(id, poolId);
    await this.assertCanModify(comment, publicKey, 'remove');

    comment.deletedAt = new Date();
    await this.commentRepository.save(comment);
  }

  async reportComment(
    poolId: string,
    commentId: string,
    reporterWallet: string,
    reason?: string,
  ): Promise<ReportCommentResult> {
    const comment = await this.getActiveComment(commentId);
    if (comment.poolId !== poolId) {
      throw new NotFoundException('Comment not found');
    }

    const existing = await this.commentReportRepository.findOne({
      where: { commentId, reporterWallet },
    });
    if (existing) {
      throw new ConflictException('You have already reported this comment');
    }

    try {
      await this.commentReportRepository.save(
        this.commentReportRepository.create({
          commentId,
          reporterWallet,
          reason: reason ?? null,
        }),
      );
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === '23505' || code === 'SQLITE_CONSTRAINT') {
        throw new ConflictException('You have already reported this comment');
      }
      throw err;
    }

    const reportCount = await this.commentReportRepository.count({
      where: { commentId },
    });

    if (reportCount >= this.hideThreshold() && !comment.hiddenAt) {
      comment.hiddenAt = new Date();
      await this.commentRepository.save(comment);
    }

    return {
      reported: true,
      hidden: Boolean(comment.hiddenAt),
      reportCount,
    };
  }

  async listReportedComments(): Promise<ReportedCommentSummary[]> {
    const rows = await this.commentRepository
      .createQueryBuilder('comment')
      .innerJoin(CommentReport, 'report', 'report.comment_id = comment.id')
      .select('comment.id', 'id')
      .addSelect('comment.pool_id', 'poolId')
      .addSelect('comment.author_wallet', 'authorWallet')
      .addSelect('comment.text', 'text')
      .addSelect('comment.parent_id', 'parentId')
      .addSelect('comment.created_at', 'createdAt')
      .addSelect('comment.updated_at', 'updatedAt')
      .addSelect('comment.hidden_at', 'hiddenAt')
      .addSelect('COUNT(report.id)', 'reportCount')
      .addSelect('MAX(report.created_at)', 'latestReportAt')
      .where('comment.deleted_at IS NULL')
      .groupBy('comment.id')
      .orderBy('COUNT(report.id)', 'DESC')
      .addOrderBy('MAX(report.created_at)', 'DESC')
      .getRawMany<{
        id: string;
        poolId: string;
        authorWallet: string;
        text: string;
        parentId: string | null;
        createdAt: Date;
        updatedAt: Date;
        hiddenAt: Date | null;
        reportCount: string | number;
        latestReportAt: Date | null;
      }>();

    return rows.map((row) => ({
      ...row,
      reportCount: Number(row.reportCount),
    }));
  }

  async hideComment(commentId: string): Promise<Comment> {
    const comment = await this.getActiveComment(commentId);
    if (!comment.hiddenAt) {
      comment.hiddenAt = new Date();
      return this.commentRepository.save(comment);
    }
    return comment;
  }

  async restoreComment(commentId: string): Promise<Comment> {
    const comment = await this.getActiveComment(commentId);
    if (comment.hiddenAt) {
      comment.hiddenAt = null;
      return this.commentRepository.save(comment);
    }
    return comment;
  }

  private toPublicComment(comment: Comment): Comment {
    if (!comment.hiddenAt) return comment;
    return {
      ...comment,
      authorWallet: '',
      text: HIDDEN_COMMENT_PLACEHOLDER,
    };
  }

  private hideThreshold(): number {
    const parsed = Number.parseInt(
      this.config?.get<string>('COMMENT_REPORT_HIDE_THRESHOLD') ?? '',
      10,
    );
    return Number.isFinite(parsed) && parsed > 0
      ? parsed
      : DEFAULT_REPORT_HIDE_THRESHOLD;
  }

  private async getActiveComment(
    id: string,
    poolId?: string,
  ): Promise<Comment> {
    const comment = await this.commentRepository.findOne({
      where: poolId === undefined ? { id } : { id, poolId },
    });
    if (
      !comment ||
      comment.deletedAt ||
      (poolId !== undefined && comment.poolId !== poolId)
    ) {
      throw new NotFoundException('Comment not found');
    }
    return comment;
  }

  private async assertCanModify(
    comment: Comment,
    publicKey: string,
    action: 'update' | 'remove',
  ): Promise<void> {
    if (comment.authorWallet === publicKey) {
      return;
    }

    const pool = await this.poolRepository.findOne({
      where: { id: comment.poolId },
    });
    if (action === 'remove' && pool && pool.creatorWallet === publicKey) {
      return;
    }

    throw new ForbiddenException(
      'Only the author or the pool creator can modify this comment',
    );
  }
}
