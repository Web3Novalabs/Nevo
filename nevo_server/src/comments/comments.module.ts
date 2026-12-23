import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Comment } from './comment.entity';
import { CommentReport } from './comment-report.entity';
import { Pool } from '../pools/pool.entity';
import { AdminGuard } from '../reconciliation/admin.guard.js';
import { CommentsService } from './comments.service';
import { CommentsController } from './comments.controller';
import { CommentsAdminController } from './comments-admin.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Comment, CommentReport, Pool])],
  controllers: [CommentsController, CommentsAdminController],
  providers: [CommentsService, AdminGuard],
  exports: [CommentsService],
})
export class CommentsModule {}
