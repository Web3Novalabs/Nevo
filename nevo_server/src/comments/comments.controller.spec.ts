import { INestApplication, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { getJwtSecret } from '../auth/jwt.config';
import { UsersService } from '../users/users.service';
import { CommentsController } from './comments.controller';
import { CommentsService } from './comments.service';

describe('CommentsController pool-scoped mutations', () => {
  let app: INestApplication;
  let commentsService: {
    update: jest.Mock;
    remove: jest.Mock;
  };

  const poolId = '11111111-1111-4111-8111-111111111111';
  const commentId = '22222222-2222-4222-8222-222222222222';
  const authorWallet = 'GCOMMENTAUTHOR';
  const signToken = () =>
    new JwtService({ secret: getJwtSecret() }).sign({
      sub: authorWallet,
      tokenVersion: 0,
    });

  beforeEach(async () => {
    commentsService = {
      update: jest
        .fn()
        .mockRejectedValue(new NotFoundException('Comment not found')),
      remove: jest
        .fn()
        .mockRejectedValue(new NotFoundException('Comment not found')),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [CommentsController],
      providers: [
        { provide: CommentsService, useValue: commentsService },
        {
          provide: UsersService,
          useValue: {
            findByPublicKey: jest
              .fn()
              .mockResolvedValue({ publicKey: authorWallet, tokenVersion: 0 }),
          },
        },
        JwtStrategy,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('passes the pool id to update and returns the service 404 for a mismatch', async () => {
    const token = signToken();

    await request(app.getHttpServer())
      .patch(`/pools/${poolId}/comments/${commentId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'edited' })
      .expect(404);

    expect(commentsService.update).toHaveBeenCalledWith(
      poolId,
      commentId,
      authorWallet,
      { text: 'edited' },
    );
  });

  it('passes the pool id to remove and returns the service 404 for a mismatch', async () => {
    const token = signToken();

    await request(app.getHttpServer())
      .delete(`/pools/${poolId}/comments/${commentId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    expect(commentsService.remove).toHaveBeenCalledWith(
      poolId,
      commentId,
      authorWallet,
    );
  });
});
