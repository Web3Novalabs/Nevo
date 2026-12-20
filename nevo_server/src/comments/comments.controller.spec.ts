import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminGuard } from '../reconciliation/admin.guard';
import { CommentsAdminController } from './comments-admin.controller';
import { CommentsController } from './comments.controller';
import { CommentsService } from './comments.service';

describe('CommentsController & CommentsAdminController', () => {
  let commentsController: CommentsController;
  let adminController: CommentsAdminController;
  let commentsService: jest.Mocked<CommentsService>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [CommentsController, CommentsAdminController],
      providers: [
        {
          provide: CommentsService,
          useValue: {
            findForPool: jest.fn(),
            create: jest.fn(),
            update: jest.fn(),
            remove: jest.fn(),
            reportComment: jest.fn(),
            listReportedComments: jest.fn(),
            hideComment: jest.fn(),
            restoreComment: jest.fn(),
          },
        },
        AdminGuard,
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('') },
        },
      ],
    }).compile();

    commentsController = module.get(CommentsController);
    adminController = module.get(CommentsAdminController);
    commentsService = module.get(CommentsService);
  });

  it('delegates report() to CommentsService.reportComment', async () => {
    const expected = { reported: true, hidden: false, reportCount: 1 };
    commentsService.reportComment.mockResolvedValue(expected);

    const res = await commentsController.report(
      'pool-1',
      'comment-1',
      { reason: 'spam' },
      { user: { publicKey: 'GREPORTER' } } as never,
    );

    expect(commentsService.reportComment).toHaveBeenCalledWith(
      'pool-1',
      'comment-1',
      'GREPORTER',
      'spam',
    );
    expect(res).toEqual(expected);
  });

  it('protects report() with JwtAuthGuard', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      CommentsController.prototype.report,
    ) as Array<{ name?: string }>;
    expect(guards.map((g) => g.name)).toContain('JwtAuthGuard');
  });

  it('protects CommentsAdminController with JwtAuthGuard then AdminGuard', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      CommentsAdminController,
    ) as Array<{ name?: string }>;
    expect(guards.map((g) => g.name)).toEqual(['JwtAuthGuard', 'AdminGuard']);
  });

  it('delegates admin listReported, hide, and restore to CommentsService', async () => {
    commentsService.listReportedComments.mockResolvedValue([]);
    commentsService.hideComment.mockResolvedValue({ id: 'c-1' } as never);
    commentsService.restoreComment.mockResolvedValue({ id: 'c-1' } as never);

    await adminController.listReported();
    await adminController.hide('c-1');
    await adminController.restore('c-1');

    expect(commentsService.listReportedComments).toHaveBeenCalledTimes(1);
    expect(commentsService.hideComment).toHaveBeenCalledWith('c-1');
    expect(commentsService.restoreComment).toHaveBeenCalledWith('c-1');
  });
});
