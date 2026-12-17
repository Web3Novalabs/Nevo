import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsNumberString,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  IsPositiveI128String,
  MaxByteLength,
  POOL_LIMITS,
} from '../../common/pool-limits.js';
import { STELLAR_PUBLIC_KEY } from '../../common/stellar-public-key.js';

export class CreatePoolDto {
  @ApiProperty({ description: 'Pool id assigned by the contract on-chain.' })
  @IsString()
  @IsNotEmpty()
  contractPoolId: string;

  @ApiProperty({ description: 'Stellar public key (G...) of the creator.' })
  @IsString()
  @IsNotEmpty()
  @Matches(STELLAR_PUBLIC_KEY, {
    message: 'creatorWallet must be a valid Stellar public key (G...)',
  })
  creatorWallet: string;

  @ApiProperty({
    description: `At most ${POOL_LIMITS.TITLE_MAX_BYTES} bytes (UTF-8), matching the contract's MAX_TITLE_LENGTH.`,
    maxLength: POOL_LIMITS.TITLE_MAX_BYTES,
  })
  @IsString()
  @IsNotEmpty()
  @MaxByteLength(POOL_LIMITS.TITLE_MAX_BYTES)
  title: string;

  @ApiProperty({
    description: `At most ${POOL_LIMITS.DESCRIPTION_MAX_BYTES} bytes (UTF-8), matching the contract's MAX_DESCRIPTION_LENGTH.`,
    maxLength: POOL_LIMITS.DESCRIPTION_MAX_BYTES,
  })
  @IsString()
  @IsNotEmpty()
  @MaxByteLength(POOL_LIMITS.DESCRIPTION_MAX_BYTES)
  description: string;

  @ApiProperty({
    description:
      "Fundraising target, as a numeric string in stroops. Must be > 0 and fit the contract's i128.",
    example: '1000000000',
  })
  @IsNumberString()
  @Matches(/^[1-9][0-9]*$/, { message: 'goal must be a positive integer' })
  @IsPositiveI128String()
  goal: string;

  @ApiPropertyOptional({
    description: 'Category of the pool (e.g., Education, Healthcare, etc.)',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @ApiPropertyOptional({
    description: "URL to the pool's image",
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @IsUrl()
  imageUrl?: string | null;
}
