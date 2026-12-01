import {
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { DomainException } from '../common';
import { PrismaService } from '../prisma';
import { ChangePasswordDto } from './dto/change-password.dto';

const BCRYPT_ROUNDS = 12;

@Injectable()
export class UserAccountSettingsService {
  private readonly logger = new Logger(UserAccountSettingsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async changePassword(userId: string, dto: ChangePasswordDto): Promise<void> {
    if (dto.newPassword !== dto.confirmPassword) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        'PASSWORD_MISMATCH',
        'confirmPassword must match newPassword',
        { confirmPassword: 'must match newPassword' },
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });

    if (!user) {
      // The guard already loaded the user this request; a miss here means
      // it was deleted mid-flight. Treat as an invalid session.
      throw new DomainException(
        HttpStatus.UNAUTHORIZED,
        'SESSION_INVALID',
        'Session is no longer valid. Please sign in again.',
      );
    }

    if (user.passwordHash === null) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        'PASSWORD_NOT_SET',
        'This account has no password. Use the password reset flow to set one.',
      );
    }

    const ok = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!ok) {
      this.logger.warn(
        { userId, reason: 'BAD_CURRENT_PASSWORD' },
        'Password change failed',
      );
      throw new DomainException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_CURRENT_PASSWORD',
        'Current password is incorrect',
      );
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          passwordHash,
          tokenVersion: { increment: 1 },
        },
      });

      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });

    this.logger.log({ userId }, 'Password changed');
  }
}
