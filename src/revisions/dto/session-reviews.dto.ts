import { ApiProperty } from '@nestjs/swagger';

export class SessionReviewDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['APPROVED', 'CHANGES_REQUESTED', 'REJECTED'] })
  decision!: 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED';

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The reviewer's note, or null if none was given.",
  })
  note!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The reviewer's display name, or null if the profile is unnamed.",
  })
  reviewer!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class SessionReviewsResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  sessionId!: string;

  @ApiProperty({ type: [SessionReviewDto] })
  reviews!: SessionReviewDto[];
}
