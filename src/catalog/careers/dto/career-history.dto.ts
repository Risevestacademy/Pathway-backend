import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const CAREER_HISTORY_DEFAULT_LIMIT = 20;
export const CAREER_HISTORY_MAX_LIMIT = 100;

export class GetCareerHistoryQueryDto {
  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: CAREER_HISTORY_MAX_LIMIT,
    default: CAREER_HISTORY_DEFAULT_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(CAREER_HISTORY_MAX_LIMIT)
  limit?: number;

  @ApiPropertyOptional({
    type: String,
    description:
      "Opaque cursor from a previous response's `nextCursor`. Omit for the first page.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  cursor?: string;
}

export class CareerHistoryEntryDto {
  @ApiProperty({
    type: Number,
    example: 3,
    description: 'The publish this row was, counting from 1 for the first',
  })
  version!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  publishedAt!: Date;

  @ApiProperty({
    type: Boolean,
    description: 'True only for the newest version',
  })
  isLive!: boolean;

  @ApiProperty({
    type: String,
    format: 'uuid',
    description:
      'Open GET /admin/sessions/:sessionId/snapshots to view this version',
  })
  sessionId!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Ada Lovelace',
    description: "The session creator's name, or null if it has none",
  })
  submittedBy!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Grace Hopper',
    description:
      'The reviewer on the APPROVED review, or null if there is none or it has no name',
  })
  approvedBy!: string | null;

  @ApiProperty({ type: Number, example: 4 })
  revisionCount!: number;

  @ApiProperty({
    type: String,
    example: '1 career, 1 pathway, 2 stages published',
    description: 'What the session touched, by content type',
  })
  changeSummary!: string;
}

export class CareerHistoryResponseDto {
  @ApiProperty({ type: [CareerHistoryEntryDto] })
  versions!: CareerHistoryEntryDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Cursor to pass as `?cursor=` for the next page, or null on the last page',
  })
  nextCursor!: string | null;
}
