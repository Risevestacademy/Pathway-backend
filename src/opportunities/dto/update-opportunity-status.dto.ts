import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional } from 'class-validator';
import { OpportunityVerification } from '../../generated/prisma/client';

export class UpdateOpportunityStatusDto {
  @ApiPropertyOptional({
    enum: OpportunityVerification,
    description:
      'The verification state to move to. Allowed: DRAFT to VERIFIED, VERIFIED to WITHDRAWN, WITHDRAWN to VERIFIED. Any other move is refused.',
  })
  @IsOptional()
  @IsEnum(OpportunityVerification)
  verification?: OpportunityVerification;

  @ApiPropertyOptional({
    description:
      'true records that the listing was checked now. Allowed in any state, alone or together with verification.',
  })
  @IsOptional()
  @IsBoolean()
  markChecked?: boolean;
}

export class OpportunityStatusResultDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: OpportunityVerification })
  verification: OpportunityVerification;

  @ApiProperty({ type: String, nullable: true })
  verifiedById: string | null;

  @ApiProperty({ type: Date, nullable: true })
  verifiedAt: Date | null;

  @ApiProperty({ type: Date, nullable: true })
  lastCheckedAt: Date | null;
}
