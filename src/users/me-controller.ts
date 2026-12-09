import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, JwtAuthGuard, type AuthenticatedUser } from '../common';
import { ChangePasswordDto } from './dto/change-password.dto';
import { UserAccountSettingsService } from './user-account-settings.service';
import { AuthThrottle } from '../common/throttler';
import { RequestEmailChangeDto } from './dto/request-email-change.dto';
import { UserResponseDto } from './dto/user-response.dto';
import { VerifyEmailChangeDto } from './dto/verify-email-change.dto';
import { UserResponse } from './users.service';
import { DataExportsService } from './data-exports.service';
import { DeleteAccountDto } from './dto/delete-account.dto';

@ApiTags('Me - Settings - Account')
@ApiBearerAuth()
@Controller('me')
@UseGuards(JwtAuthGuard)
export class MeController {
  constructor(
    private readonly settings: UserAccountSettingsService,
    private readonly exports: DataExportsService,
  ) {}

  @ApiOperation({ summary: "Change the signed-in user's password" })
  @ApiNoContentResponse({ description: 'Password changed' })
  @ApiResponse({ status: 400, description: 'Validation or mismatch' })
  @ApiResponse({
    status: 401,
    description: 'Missing/invalid token or wrong current password',
  })
  @Patch('password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @AuthThrottle()
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
  ): Promise<void> {
    await this.settings.changePassword(user.id, dto);
  }

  @ApiOperation({ summary: 'Request an email address change' })
  @ApiNoContentResponse({
    description:
      'If the address can be used, a verification code has been sent.',
  })
  @ApiResponse({
    status: 401,
    description: 'Missing/invalid token or wrong current password',
  })
  @Post('email/change')
  @HttpCode(HttpStatus.NO_CONTENT)
  @AuthThrottle()
  async requestEmailChange(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RequestEmailChangeDto,
  ): Promise<void> {
    await this.settings.requestEmailChange(user.id, dto);
  }

  @ApiOperation({ summary: 'Verify an email address change' })
  @ApiOkResponse({ type: UserResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid or expired code' })
  @Post('email/change/verify')
  @HttpCode(HttpStatus.OK)
  @AuthThrottle()
  async verifyEmailChange(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: VerifyEmailChangeDto,
  ): Promise<UserResponse> {
    return this.settings.verifyEmailChange(user.id, dto);
  }

  @ApiOperation({ summary: 'Request a copy of your data by email' })
  @ApiResponse({ status: 202, description: 'Export queued' })
  @ApiResponse({ status: 429, description: 'Daily limit reached' })
  @Post('data-export')
  @HttpCode(HttpStatus.ACCEPTED)
  @AuthThrottle()
  async requestDataExport(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.exports.requestDataExport(user.id);
  }

  @ApiOperation({ summary: 'Delete the signed-in account' })
  @ApiResponse({ status: 204, description: 'Account deleted' })
  @ApiResponse({
    status: 400,
    description: 'Validation error, or Google-only account (PASSWORD_NOT_SET)',
  })
  @ApiResponse({
    status: 401,
    description: 'Missing/invalid token or wrong current password',
  })
  @ApiResponse({
    status: 403,
    description: 'Staff accounts cannot delete themselves',
  })
  @Delete('account')
  @HttpCode(HttpStatus.NO_CONTENT)
  @AuthThrottle()
  async deleteAccount(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: DeleteAccountDto,
  ): Promise<void> {
    await this.settings.deleteAccount(user.id, dto);
  }
}
