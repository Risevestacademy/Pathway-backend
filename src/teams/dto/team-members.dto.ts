import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Role } from '../../generated/prisma/client';
import { STAFF_ROLES, type StaffRole } from '../teams.constants';

export const TEAM_MEMBERS_DEFAULT_LIMIT = 20;
export const TEAM_MEMBERS_MAX_LIMIT = 100;

export class GetTeamMembersQueryDto {
  @ApiPropertyOptional({ enum: STAFF_ROLES, example: Role.EDITOR })
  @IsOptional()
  @IsIn(STAFF_ROLES, {
    message: `role must be one of: ${STAFF_ROLES.join(', ')}`,
  })
  role?: StaffRole;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: TEAM_MEMBERS_MAX_LIMIT,
    default: TEAM_MEMBERS_DEFAULT_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(TEAM_MEMBERS_MAX_LIMIT)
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

export class UpdateTeamMemberRoleDto {
  @ApiProperty({
    enum: STAFF_ROLES,
    example: Role.EDITOR,
    description:
      'The new staff role. To remove someone from staff, use DELETE instead.',
  })
  @IsIn(STAFF_ROLES, {
    message: `role must be one of: ${STAFF_ROLES.join(', ')}`,
  })
  role!: StaffRole;
}

export class TeamMemberDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, example: 'ada@example.com' })
  email!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Ada Lovelace',
    description: "The profile's first and last name, or null if it has none",
  })
  name!: string | null;

  @ApiProperty({ enum: STAFF_ROLES, example: Role.EDITOR })
  role!: Role;
}

export class TeamMemberListResponseDto {
  @ApiProperty({ type: [TeamMemberDto] })
  items!: TeamMemberDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Cursor to pass as `?cursor=` for the next page, or null on the last page',
  })
  nextCursor!: string | null;
}
