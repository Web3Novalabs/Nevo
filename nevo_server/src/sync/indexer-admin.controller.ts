import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { AdminGuard } from '../reconciliation/admin.guard.js';
import { SyncService } from './sync.service.js';

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('admin/indexer')
export class IndexerAdminController {
  constructor(private readonly sync: SyncService) {}

  @ApiOperation({ summary: 'List events the indexer could not process' })
  @Get('dead-letters')
  list() {
    return this.sync.listDeadLetters();
  }

  @ApiOperation({ summary: 'Replay a dead-lettered event (applied once)' })
  @HttpCode(200)
  @Post('dead-letters/:id/replay')
  replay(@Param('id', ParseUUIDPipe) id: string) {
    return this.sync.replayDeadLetter(id);
  }
}
