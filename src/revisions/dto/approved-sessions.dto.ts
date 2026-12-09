import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { ContentType } from '../../generated/prisma/client';

export class ApprovedSessionSummaryDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ContentType })
  contextType!: ContentType;

  @ApiProperty({ type: String, format: 'uuid' })
  contextId!: string;

  @ApiProperty({
    type: String,
    description: 'Resolved display title of the context root',
  })
  contextTitle!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  submittedAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  approvedAt!: Date;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Display name of the session creator, or null if the profile has no name.',
  })
  submittedBy!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Display name of the reviewer on the latest APPROVED review, or null ' +
      'if the profile has no name.',
  })
  approvedBy!: string | null;

  @ApiProperty({
    type: Number,
    description: 'Number of content revisions in the session',
  })
  revisionCount!: number;

  @ApiProperty({
    type: Boolean,
    description:
      'True if any revision is behind its content root. Publishing a stale ' +
      'session fails with SESSION_STALE.',
  })
  stale!: boolean;
}

export class ApprovedSessionsQueryDto {
  @ApiPropertyOptional({
    type: Number,
    description: 'Max sessions to return. Default 20, max 100.',
    minimum: 1,
    maximum: 100,
    default: 20,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  limit?: number;

  @ApiPropertyOptional({
    type: String,
    description:
      "Opaque cursor from a previous response's `nextCursor`. Omit for the " +
      'first page.',
  })
  @IsString()
  @IsOptional()
  cursor?: string;
}

export class ApprovedSessionsResponseDto {
  @ApiProperty({ type: [ApprovedSessionSummaryDto] })
  sessions!: ApprovedSessionSummaryDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Cursor to pass as `?cursor=` for the next page, or null if this is ' +
      'the last page.',
  })
  nextCursor!: string | null;
}
