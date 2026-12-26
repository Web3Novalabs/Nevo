import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import {
  CommentsService,
  HIDDEN_COMMENT_PLACEHOLDER,
} from './comments.service';
import { Comment } from './comment.entity';
import { CommentReport } from './comment-report.entity';
import { Pool } from '../pools/pool.entity';

describe('CommentsService', () => {
  let service: CommentsService;
  let commentRepo: jest.Mocked<Repository<Comment>>;
  let reportRepo: jest.Mocked<Repository<CommentReport>>;
  let poolRepo: jest.Mocked<Repository<Pool>>;
  let configValues: Record<string, string>;

  const poolId = 'pool-1';
  const creatorWallet = 'creator-wallet';
  const authorWallet = 'author-wallet';
  const otherWallet = 'other-wallet';

  const mockPool = { id: poolId, creatorWallet } as unknown as Pool;

  const makeComment = (overrides: Partial<Comment> = {}): Comment => ({
    id: 'c-1',
    poolId,
    authorWallet,
    text: 'hello',
    parentId: null,
    createdAt: new Date('2024-01-01T00:00:00Z'),
    updatedAt: new Date('2024-01-01T00:00:00Z'),
    deletedAt: null,
    hiddenAt: null,
    ...overrides,
  });

  beforeEach(async () => {
    configValues = {};
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CommentsService,
        {
          provide: getRepositoryToken(Comment),
          useValue: {
            find: jest.fn(),
            findAndCount: jest.fn(),
            count: jest.fn(),
            findOne: jest.fn(),
            create: jest.fn(),
            save: jest.fn(),
            createQueryBuilder: jest.fn(),
          },
        },
        {
          provide: getRepositoryToken(CommentReport),
          useValue: {
            findOne: jest.fn(),
            create: jest.fn((d: Partial<CommentReport>) => d),
            save: jest.fn((d: CommentReport) => Promise.resolve(d)),
            count: jest.fn().mockResolvedValue(1),
          },
        },
        {
          provide: getRepositoryToken(Pool),
          useValue: { findOne: jest.fn() },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => configValues[key]),
          },
        },
      ],
    }).compile();

    service = module.get(CommentsService);
    commentRepo = module.get(getRepositoryToken(Comment));
    reportRepo = module.get(getRepositoryToken(CommentReport));
    poolRepo = module.get(getRepositoryToken(Pool));
    commentRepo.find.mockResolvedValue([]);
    commentRepo.count.mockResolvedValue(0);
  });

  describe('findForPool', () => {
    it('returns top-level comments with their replies and pagination info', async () => {
      const parent = makeComment({ id: 'p-1' });
      const reply = makeComment({ id: 'c-2', parentId: 'p-1' });
      commentRepo.findAndCount.mockResolvedValue([[parent], 1]);
      commentRepo.count.mockResolvedValue(2);
      commentRepo.find.mockResolvedValueOnce([reply]);

      const result = await service.findForPool(poolId, 1, 10);

      expect(result).toEqual({
        data: [{ ...parent, replies: [reply] }],
        total: 1,
        totalWithReplies: 2,
        page: 1,
        limit: 10,
      });
    });

    it('returns deleted parents with live replies as placeholders without counting them', async () => {
      const deletedParent = makeComment({
        id: 'p-deleted',
        authorWallet: 'deleted-author',
        text: 'deleted text',
        deletedAt: new Date('2024-01-02T00:00:00Z'),
      });
      const deletedParentWithoutReplies = makeComment({
        id: 'p-empty',
        deletedAt: new Date('2024-01-03T00:00:00Z'),
      });
      const reply = makeComment({ id: 'r-1', parentId: 'p-deleted' });
      commentRepo.findAndCount.mockResolvedValue([[], 3]);
      commentRepo.count.mockResolvedValue(4);
      commentRepo.find
        .mockResolvedValueOnce([deletedParent, deletedParentWithoutReplies])
        .mockResolvedValueOnce([reply])
        .mockResolvedValueOnce([]);

      const result = await service.findForPool(poolId);

      expect(result.data).toEqual([
        {
          ...deletedParent,
          authorWallet: null,
          text: null,
          deleted: true,
          replies: [reply],
        },
      ]);
      expect(result.total).toBe(3);
      expect(result.totalWithReplies).toBe(4);
      expect(commentRepo.find).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ withDeleted: true }),
      );
    });

    it('applies skip/take for the requested page', async () => {
      commentRepo.findAndCount.mockResolvedValue([[], 25]);

      await service.findForPool(poolId, 3, 10);

      expect(commentRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 20, take: 10 }),
      );
    });

    it('falls back to sane defaults for invalid page/limit', async () => {
      commentRepo.findAndCount.mockResolvedValue([[], 0]);

      const result = await service.findForPool(poolId, 0, -5);

      expect(result).toMatchObject({ page: 1, limit: 20 });
    });

    it('only queries non-deleted comments of the pool', async () => {
      commentRepo.findAndCount.mockResolvedValue([[], 0]);

      await service.findForPool(poolId);

      const args = commentRepo.findAndCount.mock.calls[0][0];
      expect(args?.where).toMatchObject({
        poolId,
        parentId: expect.anything(),
        deletedAt: expect.anything(),
      });
    });
  });

  describe('create', () => {
    it('creates a top-level comment', async () => {
      const created = makeComment();
      poolRepo.findOne.mockResolvedValue(mockPool);
      commentRepo.create.mockReturnValue(created);
      commentRepo.save.mockResolvedValue(created);

      const result = await service.create(poolId, authorWallet, {
        text: 'hello',
      });

      expect(commentRepo.create).toHaveBeenCalledWith({
        poolId,
        authorWallet,
        text: 'hello',
        parentId: null,
      });
      expect(result).toBe(created);
    });

    it('throws NotFound when the pool does not exist', async () => {
      poolRepo.findOne.mockResolvedValue(null);

      await expect(
        service.create(poolId, authorWallet, { text: 'hello' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(commentRepo.save).not.toHaveBeenCalled();
    });

    it('creates a reply when the parent is a top-level comment of the pool', async () => {
      const parent = makeComment({ id: 'p-1' });
      const created = makeComment({ id: 'c-2', parentId: 'p-1' });
      poolRepo.findOne.mockResolvedValue(mockPool);
      commentRepo.findOne.mockResolvedValue(parent);
      commentRepo.create.mockReturnValue(created);
      commentRepo.save.mockResolvedValue(created);

      const result = await service.create(poolId, authorWallet, {
        text: 'reply',
        parentId: 'p-1',
      });

      expect(result.parentId).toBe('p-1');
    });

    it('rejects a reply to a missing or soft-deleted parent', async () => {
      poolRepo.findOne.mockResolvedValue(mockPool);
      commentRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.create(poolId, authorWallet, { text: 'r', parentId: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);

      commentRepo.findOne.mockResolvedValueOnce(
        makeComment({ id: 'p-1', deletedAt: new Date() }),
      );
      await expect(
        service.create(poolId, authorWallet, { text: 'r', parentId: 'p-1' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects a parent that belongs to another pool', async () => {
      poolRepo.findOne.mockResolvedValue(mockPool);
      commentRepo.findOne.mockResolvedValue(
        makeComment({ id: 'p-1', poolId: 'other-pool' }),
      );

      await expect(
        service.create(poolId, authorWallet, { text: 'r', parentId: 'p-1' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects nested replies beyond one level', async () => {
      poolRepo.findOne.mockResolvedValue(mockPool);
      commentRepo.findOne.mockResolvedValue(
        makeComment({ id: 'p-1', parentId: 'grandparent' }),
      );

      await expect(
        service.create(poolId, authorWallet, { text: 'r', parentId: 'p-1' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('update', () => {
    it('lets the author edit their comment', async () => {
      const comment = makeComment();
      commentRepo.findOne.mockResolvedValue(comment);
      commentRepo.save.mockImplementation((c) => Promise.resolve(c as Comment));

      const result = await service.update(poolId, 'c-1', authorWallet, {
        text: 'edited',
      });

      expect(result.text).toBe('edited');
    });

    it('does not allow a pool creator to rewrite a comment by someone else', async () => {
      commentRepo.findOne.mockResolvedValue(makeComment());
      poolRepo.findOne.mockResolvedValue(mockPool);

      await expect(
        service.update(poolId, 'c-1', creatorWallet, { text: 'rewritten' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(commentRepo.save).not.toHaveBeenCalled();
    });

    it('forbids anyone else', async () => {
      commentRepo.findOne.mockResolvedValue(makeComment());
      poolRepo.findOne.mockResolvedValue(mockPool);

      await expect(
        service.update(poolId, 'c-1', otherWallet, { text: 'hacked' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(commentRepo.save).not.toHaveBeenCalled();
    });

    it('returns NotFound when the comment belongs to another pool', async () => {
      commentRepo.findOne.mockResolvedValue(
        makeComment({ poolId: 'other-pool' }),
      );

      await expect(
        service.update(poolId, 'c-1', authorWallet, { text: 'edited' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(commentRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'c-1', poolId },
      });
      expect(commentRepo.save).not.toHaveBeenCalled();
    });

    it('throws NotFound for missing or soft-deleted comments', async () => {
      commentRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.update(poolId, 'missing', authorWallet, { text: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);

      commentRepo.findOne.mockResolvedValueOnce(
        makeComment({ deletedAt: new Date() }),
      );
      await expect(
        service.update(poolId, 'c-1', authorWallet, { text: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('remove', () => {
    it('soft-deletes the comment for its author', async () => {
      commentRepo.findOne.mockResolvedValue(makeComment());

      await service.remove(poolId, 'c-1', authorWallet);

      expect(commentRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'c-1', deletedAt: expect.any(Date) }),
      );
    });

    it('soft-deletes the comment for the pool creator', async () => {
      commentRepo.findOne.mockResolvedValue(makeComment());
      poolRepo.findOne.mockResolvedValue(mockPool);

      await service.remove(poolId, 'c-1', creatorWallet);

      expect(commentRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ deletedAt: expect.any(Date) }),
      );
    });

    it('forbids anyone else', async () => {
      commentRepo.findOne.mockResolvedValue(makeComment());
      poolRepo.findOne.mockResolvedValue(mockPool);

      await expect(
        service.remove(poolId, 'c-1', otherWallet),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(commentRepo.save).not.toHaveBeenCalled();
    });

    it('returns NotFound when the comment belongs to another pool', async () => {
      commentRepo.findOne.mockResolvedValue(
        makeComment({ poolId: 'other-pool' }),
      );

      await expect(
        service.remove(poolId, 'c-1', authorWallet),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(commentRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'c-1', poolId },
      });
      expect(commentRepo.save).not.toHaveBeenCalled();
    });

    it('throws NotFound when the comment does not exist', async () => {
      commentRepo.findOne.mockResolvedValue(null);

      await expect(
        service.remove(poolId, 'missing', authorWallet),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('hidden comment placeholders', () => {
    it('returns hidden comments and replies as placeholders without original text or author', async () => {
      const hiddenParent = makeComment({
        id: 'p-1',
        text: 'abusive text',
        hiddenAt: new Date('2024-01-02T00:00:00Z'),
      });
      const hiddenReply = makeComment({
        id: 'r-1',
        parentId: 'p-1',
        text: 'bad reply',
        hiddenAt: new Date('2024-01-02T00:00:00Z'),
      });
      commentRepo.findAndCount.mockResolvedValue([[hiddenParent], 1]);
      commentRepo.find.mockResolvedValue([hiddenReply]);

      const result = await service.findForPool(poolId);

      expect(result.data[0].text).toBe(HIDDEN_COMMENT_PLACEHOLDER);
      expect(result.data[0].authorWallet).toBe('');
      expect(
        (result.data[0] as Comment & { replies: Comment[] }).replies[0].text,
      ).toBe(HIDDEN_COMMENT_PLACEHOLDER);
      expect(
        (result.data[0] as Comment & { replies: Comment[] }).replies[0]
          .authorWallet,
      ).toBe('');
    });
  });

  describe('reportComment', () => {
    it('records a report and does not hide below threshold', async () => {
      const comment = makeComment();
      commentRepo.findOne.mockResolvedValue(comment);
      reportRepo.findOne.mockResolvedValue(null);
      reportRepo.count.mockResolvedValue(1);

      const res = await service.reportComment(
        poolId,
        'c-1',
        otherWallet,
        'spam',
      );

      expect(reportRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          commentId: 'c-1',
          reporterWallet: otherWallet,
          reason: 'spam',
        }),
      );
      expect(commentRepo.save).not.toHaveBeenCalled();
      expect(res).toEqual({ reported: true, hidden: false, reportCount: 1 });
    });

    it('auto-hides the comment when distinct reports reach the configured threshold', async () => {
      configValues.COMMENT_REPORT_HIDE_THRESHOLD = '2';
      const comment = makeComment();
      commentRepo.findOne.mockResolvedValue(comment);
      reportRepo.findOne.mockResolvedValue(null);
      reportRepo.count.mockResolvedValue(2);
      commentRepo.save.mockImplementation((c) => Promise.resolve(c as Comment));

      const res = await service.reportComment(poolId, 'c-1', otherWallet);

      expect(commentRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'c-1', hiddenAt: expect.any(Date) }),
      );
      expect(res).toEqual({ reported: true, hidden: true, reportCount: 2 });
    });

    it('rejects duplicate reports from the same user with ConflictException', async () => {
      commentRepo.findOne.mockResolvedValue(makeComment());
      reportRepo.findOne.mockResolvedValue({ id: 'rep-1' });

      await expect(
        service.reportComment(poolId, 'c-1', otherWallet),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(reportRepo.save).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when comment belongs to another pool or is missing', async () => {
      commentRepo.findOne.mockResolvedValue(
        makeComment({ poolId: 'other-pool' }),
      );

      await expect(
        service.reportComment(poolId, 'c-1', otherWallet),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('admin moderation (hide / restore / listReported)', () => {
    it('hides and restores an active comment', async () => {
      const comment = makeComment();
      commentRepo.findOne.mockResolvedValue(comment);
      commentRepo.save.mockImplementation((c) => Promise.resolve(c as Comment));

      const hidden = await service.hideComment('c-1');
      expect(hidden.hiddenAt).toBeInstanceOf(Date);

      const restored = await service.restoreComment('c-1');
      expect(restored.hiddenAt).toBeNull();
    });

    it('lists reported comments with numeric report counts', async () => {
      const getRawMany = jest.fn().mockResolvedValue([
        {
          id: 'c-1',
          poolId,
          authorWallet,
          text: 'bad',
          parentId: null,
          createdAt: new Date('2024-01-01T00:00:00Z'),
          updatedAt: new Date('2024-01-01T00:00:00Z'),
          hiddenAt: null,
          reportCount: '3',
          latestReportAt: new Date('2024-01-02T00:00:00Z'),
        },
      ]);
      const qb = {
        innerJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        getRawMany,
      };
      (commentRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const list = await service.listReportedComments();
      expect(list).toHaveLength(1);
      expect(list[0].reportCount).toBe(3);
    });
  });
});
