import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { AdminGuard } from '../reconciliation/admin.guard.js';
import { CommentsService } from './comments.service.js';

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('admin/comments')
export class CommentsAdminController {
  constructor(private readonly commentsService: CommentsService) {}

  @Get('reported')
  @ApiOperation({ summary: 'List reported comments with report counts' })
  @ApiResponse({ status: 200, description: 'List of reported comments' })
  listReported() {
    return this.commentsService.listReportedComments();
  }

  @Post(':commentId/hide')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hide a comment as a moderation placeholder' })
  @ApiParam({ name: 'commentId', description: 'Comment ID', type: String })
  @ApiResponse({ status: 200, description: 'Comment hidden' })
  @ApiResponse({ status: 404, description: 'Comment not found' })
  hide(@Param('commentId', ParseUUIDPipe) commentId: string) {
    return this.commentsService.hideComment(commentId);
  }

  @Post(':commentId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore a hidden comment' })
  @ApiParam({ name: 'commentId', description: 'Comment ID', type: String })
  @ApiResponse({ status: 200, description: 'Comment restored' })
  @ApiResponse({ status: 404, description: 'Comment not found' })
  restore(@Param('commentId', ParseUUIDPipe) commentId: string) {
    return this.commentsService.restoreComment(commentId);
  }
}
