import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length, ValidateIf } from 'class-validator';

export class ChangePasswordDto {
  @ApiProperty({
    example: 'OldPassword123!',
    description: 'The password currently on the account.',
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  currentPassword: string;

  @ApiProperty({
    example: 'NewPassword123!',
    description: 'New password, 8 to 72 characters.',
    minLength: 8,
    maxLength: 72,
  })
  @IsString()
  @Length(8, 72)
  newPassword: string;

  @ApiProperty({
    example: 'NewPassword123!',
    description: 'Must match newPassword.',
  })
  @IsString()
  @ValidateIf((o: ChangePasswordDto) => o.newPassword !== o.confirmPassword, {
    message: 'confirmPassword must match newPassword',
  })
  confirmPassword: string;
}
