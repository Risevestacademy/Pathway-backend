import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Patch,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, JwtAuthGuard, type AuthenticatedUser } from '../common';
import { ChangePasswordDto } from './dto/change-password.dto';
import { UserAccountSettingsService } from './user-account-settings.service';
import { AuthThrottle } from '../common/throttler';

@ApiTags('Me - Settings - Account')
@ApiBearerAuth()
@Controller('me')
@UseGuards(JwtAuthGuard)
export class MeController {
  constructor(private readonly settings: UserAccountSettingsService) {}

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
}
