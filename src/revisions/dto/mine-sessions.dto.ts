import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsUUID } from 'class-validator';
import {
  ContentType,
  ReviewDecision,
  RevisionStatus,
} from '../../generated/prisma/client';

export class MineSessionsQueryDto {
  @ApiProperty({ enum: ContentType })
  @IsEnum(ContentType)
  contextType!: ContentType;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  contextId!: string;
}

export class LatestReviewDto {
  @ApiProperty({ enum: ReviewDecision })
  decision!: ReviewDecision;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, nullable: true })
  reviewer!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class MineSessionDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: RevisionStatus })
  status!: RevisionStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  submittedAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  publishedAt!: Date | null;

  @ApiProperty({ type: Number })
  revisionCount!: number;

  @ApiProperty({
    type: LatestReviewDto,
    nullable: true,
    description:
      "The most recent review for this session, or null if it hasn't been reviewed yet.",
  })
  latestReview!: LatestReviewDto | null;
}

export class MineSessionsResponseDto {
  @ApiProperty({ type: [MineSessionDto] })
  sessions!: MineSessionDto[];
}
