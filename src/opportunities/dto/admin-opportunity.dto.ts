import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  OpportunityType,
  OpportunityVerification,
} from '../../generated/prisma/client';
import type { OpportunityStatus } from '../opportunities.rules';
import { OpportunityCareerDto } from './opportunity-detail.dto';
import { OPPORTUNITY_STATUSES } from './opportunity-list-item.dto';

export const ADMIN_OPPORTUNITIES_DEFAULT_LIMIT = 20;
export const ADMIN_OPPORTUNITIES_MAX_LIMIT = 100;

const TEXT_MAX_LENGTH = 200;
const DESCRIPTION_MAX_LENGTH = 5000;
const LIST_ITEM_MAX_LENGTH = 500;
const LIST_MAX_SIZE = 50;
const URL_MAX_LENGTH = 2048;
const CAREERS_MAX_SIZE = 20;

const toNumber = ({ value }: { value: unknown }) =>
  value === undefined ? value : Number(value);

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const trimEach = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((item: unknown) =>
        typeof item === 'string' ? item.trim() : item,
      )
    : value;

/**
 * The fields staff can write. createdById, verification, verifiedById,
 * verifiedAt and lastCheckedAt are deliberately absent: the server sets them.
 */
export class CreateOpportunityDto {
  @ApiProperty({ maxLength: TEXT_MAX_LENGTH, example: 'Backend Intern' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(TEXT_MAX_LENGTH)
  title: string;

  @ApiProperty({ enum: OpportunityType, example: OpportunityType.INTERNSHIP })
  @IsEnum(OpportunityType)
  type: OpportunityType;

  @ApiProperty({ maxLength: TEXT_MAX_LENGTH, example: 'Northwind Labs' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(TEXT_MAX_LENGTH)
  organisation: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isPrivateOrg?: boolean;

  @ApiProperty({ maxLength: TEXT_MAX_LENGTH, example: 'Lagos, Nigeria' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(TEXT_MAX_LENGTH)
  location: string;

  @ApiProperty({ maxLength: DESCRIPTION_MAX_LENGTH })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(DESCRIPTION_MAX_LENGTH)
  description: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @Transform(trimEach)
  @IsArray()
  @ArrayMaxSize(LIST_MAX_SIZE)
  @IsString({ each: true })
  @MaxLength(LIST_ITEM_MAX_LENGTH, { each: true })
  responsibilities?: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'Who can apply. These entries are the eligibility statement, and at least one is needed before the listing can be verified.',
  })
  @IsOptional()
  @Transform(trimEach)
  @IsArray()
  @ArrayMaxSize(LIST_MAX_SIZE)
  @IsString({ each: true })
  @MaxLength(LIST_ITEM_MAX_LENGTH, { each: true })
  audience?: string[];

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(TEXT_MAX_LENGTH)
  pay?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(TEXT_MAX_LENGTH)
  duration?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  startDate?: Date | null;

  @ApiProperty({ maxLength: URL_MAX_LENGTH })
  @Transform(trim)
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(URL_MAX_LENGTH)
  applyUrl: string;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Send either a deadline or deadlineUnknown: true (a rolling listing), never both. A draft may have neither, but it cannot be verified until one is set.',
  })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  deadline?: Date | null;

  @ApiPropertyOptional({
    default: false,
    description: 'True for a rolling listing with no deadline.',
  })
  @IsOptional()
  @IsBoolean()
  deadlineUnknown?: boolean;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Careers the listing is linked to. On an edit, a list replaces the whole set. A verified listing needs at least one.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CAREERS_MAX_SIZE)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  careerIds?: string[];
}

export class UpdateOpportunityDto extends PartialType(CreateOpportunityDto) {}

export class GetAdminOpportunitiesQueryDto {
  @ApiPropertyOptional({ enum: OpportunityVerification })
  @IsOptional()
  @IsEnum(OpportunityVerification)
  verification?: OpportunityVerification;

  @ApiPropertyOptional({ enum: OpportunityType })
  @IsOptional()
  @IsEnum(OpportunityType)
  type?: OpportunityType;

  @ApiPropertyOptional({
    enum: OPPORTUNITY_STATUSES,
    description:
      'Derived status, with the same rules as the public list: CLOSING_SOON is within 7 days, ROLLING is no deadline.',
  })
  @IsOptional()
  @IsIn(OPPORTUNITY_STATUSES)
  status?: OpportunityStatus;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 3650,
    description:
      'Only listings whose last check is older than this many days. A listing that has never been checked counts as older.',
  })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(0)
  @Max(3650)
  lastCheckedOlderThanDays?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 10000, default: 1 })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(10000)
  page: number = 1;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: ADMIN_OPPORTUNITIES_MAX_LIMIT,
    default: ADMIN_OPPORTUNITIES_DEFAULT_LIMIT,
  })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(ADMIN_OPPORTUNITIES_MAX_LIMIT)
  limit: number = ADMIN_OPPORTUNITIES_DEFAULT_LIMIT;
}

export class OpportunityVerifierDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ type: String, nullable: true })
  name: string | null;
}

export class AdminOpportunityListItemDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: OpportunityType })
  type: OpportunityType;

  @ApiProperty()
  organisation: string;

  @ApiProperty()
  location: string;

  @ApiProperty({
    enum: OPPORTUNITY_STATUSES,
    description: 'Derived from the deadline, whatever the verification state.',
  })
  status: OpportunityStatus;

  @ApiProperty({ type: Date, nullable: true })
  deadline: Date | null;

  @ApiProperty()
  deadlineUnknown: boolean;

  @ApiProperty({ enum: OpportunityVerification })
  verification: OpportunityVerification;

  @ApiProperty({ type: OpportunityVerifierDto, nullable: true })
  verifier: OpportunityVerifierDto | null;

  @ApiProperty({ type: Date, nullable: true })
  verifiedAt: Date | null;

  @ApiProperty({ type: Date, nullable: true })
  lastCheckedAt: Date | null;

  @ApiProperty({ type: String, nullable: true })
  createdById: string | null;

  @ApiProperty()
  createdAt: Date;
}

export class AdminOpportunityDto extends AdminOpportunityListItemDto {
  @ApiProperty()
  description: string;

  @ApiProperty({ type: [String] })
  responsibilities: string[];

  @ApiProperty({ type: [String] })
  audience: string[];

  @ApiProperty({ type: String, nullable: true })
  pay: string | null;

  @ApiProperty({ type: String, nullable: true })
  duration: string | null;

  @ApiProperty({ type: Date, nullable: true })
  startDate: Date | null;

  @ApiProperty()
  applyUrl: string;

  @ApiProperty()
  isPrivateOrg: boolean;

  @ApiProperty({ type: [OpportunityCareerDto] })
  careers: OpportunityCareerDto[];

  @ApiProperty()
  updatedAt: Date;
}

export class PaginatedAdminOpportunitiesDto {
  @ApiProperty({ type: [AdminOpportunityListItemDto] })
  items: AdminOpportunityListItemDto[];

  @ApiProperty({ description: 'Number of listings matching the filters.' })
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  limit: number;
}
