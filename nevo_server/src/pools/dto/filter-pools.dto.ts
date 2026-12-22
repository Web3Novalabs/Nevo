import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { STELLAR_PUBLIC_KEY } from '../../common/stellar-public-key.js';
import { PoolStatus } from '../pool.entity.js';

export enum PoolSortOrder {
  Newest = 'newest',
  MostRaised = 'most_raised',
  GoalLow = 'goal_low',
  EndingSoon = 'ending_soon',
}

/**
 * Query string accepted by `GET /pools`. Every field is optional.
 *
 * - `search` — case-insensitive substring match on pool title and description.
 * - `category` — case-insensitive exact match on the pool's category.
 * - `status` — one of the {@link PoolStatus} values (`Active`, `Paused`,
 *   `Completed`, `Cancelled`, `Disbursed`, `Closed`); anything else is
 *   rejected with a 400.
 * - `page` — 1-based page number, defaults to 1. Must be an integer >= 1.
 * - `limit` — results per page, defaults to 20. Must be an integer in 1-100.
 *
 * `page` and `limit` arrive as strings and are coerced to numbers by
 * `@Type(() => Number)` before validation, so the service always receives
 * numbers. The decorators are what let these fields through the global
 * ValidationPipe at all: it runs with `whitelist`/`forbidNonWhitelisted`, so an
 * undecorated property would be stripped and then rejected as unknown.
 */
export class FilterPoolsDto {
  @ApiPropertyOptional({
    description: 'Free-text match against pool title and description.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({
    description: 'Stellar public key of the pool creator.',
  })
  @IsOptional()
  @Matches(STELLAR_PUBLIC_KEY)
  creator?: string;

  @ApiPropertyOptional({
    description: 'Exact category match, case-insensitive.',
    maxLength: 100,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  category?: string;

  @ApiPropertyOptional({
    enum: PoolStatus,
    description: 'Only return pools in this status.',
  })
  @IsOptional()
  @IsEnum(PoolStatus)
  status?: PoolStatus;

  @ApiPropertyOptional({
    enum: PoolSortOrder,
    default: PoolSortOrder.Newest,
    description:
      'Sort before paginating. Ending soon puts active pools with future application deadlines first.',
  })
  @IsOptional()
  @IsEnum(PoolSortOrder)
  sortBy?: PoolSortOrder;

  @ApiPropertyOptional({
    minimum: 1,
    default: 1,
    description: '1-based page number.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 100,
    default: 20,
    description: 'Results per page.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}
