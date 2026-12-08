import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsIn, MaxLength } from 'class-validator';
import { Role } from '../../generated/prisma/client';
import { STAFF_ROLES, type StaffRole } from '../teams.constants';

export const INVITABLE_ROLES = STAFF_ROLES;

export type InvitableRole = StaffRole;

export class CreateStaffInviteDto {
  @ApiProperty({
    example: 'ada@example.com',
    description: 'Email address to invite.',
    maxLength: 254,
  })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({
    enum: INVITABLE_ROLES,
    example: Role.EDITOR,
    description: 'Staff role to assign on acceptance.',
  })
  @IsIn(INVITABLE_ROLES, {
    message: `role must be one of: ${INVITABLE_ROLES.join(', ')}`,
  })
  role!: InvitableRole;
}
