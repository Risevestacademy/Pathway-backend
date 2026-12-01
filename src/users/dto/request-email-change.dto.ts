import { ApiProperty } from '@nestjs/swagger';
import { IsString, ValidateIf } from 'class-validator';
import { NormalizeEmail } from '../../auth/decorators/normalize-email.decorator';
import { IsEmail } from 'class-validator';

export class RequestEmailChangeDto {
  @ApiProperty({
    example: 'new@example.com',
    description: 'The new email address to move the account to.',
  })
  @NormalizeEmail()
  @IsEmail()
  newEmail: string;

  @ApiProperty({
    example: 'OldPassword123!',
    description: 'Current password, used to authorise the change.',
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  currentPassword: string;
}
