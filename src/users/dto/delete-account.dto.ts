import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsString, ValidateIf } from 'class-validator';
import { DELETE_CONFIRMATION } from './delete-account.constants';

export class DeleteAccountDto {
  @ApiProperty({
    example: 'OldPassword123!',
    description: 'The password currently on the account.',
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  currentPassword: string;

  @ApiProperty({
    example: DELETE_CONFIRMATION,
    description: `Type "${DELETE_CONFIRMATION}" exactly to confirm.`,
  })
  @IsString()
  @Equals(DELETE_CONFIRMATION, {
    message: `confirm must be "${DELETE_CONFIRMATION}"`,
  })
  confirm: string;
}
