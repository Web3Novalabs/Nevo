import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
} from 'class-validator';
import { MaxByteLength, POOL_LIMITS } from '../../common/pool-limits.js';

export class UpdatePoolDto {
  @ApiPropertyOptional({
    description: `At most ${POOL_LIMITS.DESCRIPTION_MAX_BYTES} bytes (UTF-8), the same limit the contract applies when the pool is created.`,
    maxLength: POOL_LIMITS.DESCRIPTION_MAX_BYTES,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxByteLength(POOL_LIMITS.DESCRIPTION_MAX_BYTES)
  description?: string;

  @ApiPropertyOptional({
    nullable: true,
    description: "URL to the pool's image",
  })
  @IsOptional()
  @IsString()
  @IsUrl()
  imageUrl?: string | null;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  category?: string;
}
