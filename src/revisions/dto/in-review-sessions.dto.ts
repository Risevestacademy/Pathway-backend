import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class InReviewSessionSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['CAREER', 'PATHWAY' /* … */] })
  contextType!: string;

  @ApiProperty({ format: 'uuid' })
  contextId!: string;

  @ApiProperty({ description: 'Resolved display title of the context root' })
  contextTitle!: string;

  @ApiProperty({ format: 'date-time' })
  submittedAt!: Date;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Display name of the session creator (who submitted it in the current ' +
      'model), or null if the profile has no name.',
  })
  submittedBy!: string | null;

  @ApiProperty({ description: 'Number of content revisions in the session' })
  revisionCount!: number;

  @ApiProperty({
    description:
      'True if any revision is behind its content root. A stale session ' +
      'cannot be approved; the reviewer must request changes or wait for ' +
      'the editor to rebase.',
  })
  stale!: boolean;
}

export class InReviewSessionsQueryDto {
  @ApiPropertyOptional({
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
    description:
      "Opaque cursor from a previous response's `nextCursor`. Omit for the " +
      'first page.',
  })
  @IsString()
  @IsOptional()
  cursor?: string;
}

export class InReviewSessionsResponseDto {
  @ApiProperty({ type: [InReviewSessionSummaryDto] })
  sessions!: InReviewSessionSummaryDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Cursor to pass as `?cursor=` for the next page, or null if this is ' +
      'the last page.',
  })
  nextCursor!: string | null;
}
