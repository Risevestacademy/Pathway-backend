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
import { NotificationService } from '../notifications';
import { UserResponse, UsersService } from './users.service';
import { RequestEmailChangeDto } from './dto/request-email-change.dto';
import { hashToken } from '../auth/utils/hashToken';
import { VerifyEmailChangeDto } from './dto/verify-email-change.dto';
import { randomInt, randomBytes } from 'crypto';
import { Prisma } from '../generated/prisma/client';
import { EnvironmentVariables } from '../config';
import { ConfigService } from '@nestjs/config';

const BCRYPT_ROUNDS = 12;
const OTP_TTL_MINUTES = 15;
const OTP_MAX_ATTEMPTS = 5;

const DATA_EXPORT_TOKEN_BYTES = 32;

const EMAIL_CHANGE_ACK =
  'If this address can be used, a verification code has been sent.';

type EmailChangeFailure = 'OTP_EXPIRED_OR_LOCKED' | 'INVALID_OTP';

@Injectable()
export class UserAccountSettingsService {
  private readonly logger = new Logger(UserAccountSettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly notifications: NotificationService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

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
        data: { passwordHash, tokenVersion: { increment: 1 } },
      });
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });

    this.logger.log({ userId }, 'Password changed');
  }

  // ---------- Email change: request ----------

  async requestEmailChange(
    userId: string,
    dto: RequestEmailChangeDto,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, passwordHash: true },
    });

    if (!user) {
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
        'Email change request failed',
      );
      throw new DomainException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_CURRENT_PASSWORD',
        'Current password is incorrect',
      );
    }

    const newEmail = dto.newEmail.trim().toLocaleLowerCase();

    if (newEmail === user.email) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        'EMAIL_UNCHANGED',
        'The new email must differ from the current one.',
      );
    }

    const existing = await this.prisma.user.findUnique({
      where: { email: newEmail },
      select: { id: true, email: true },
    });

    if (existing) {
      // Notify the owner; the requester gets the same generic response.
      void this.sendEmailChangeAttempt(existing.email);
      this.logger.log({ userId }, 'Email change requested (address taken)');
      return;
    }

    const code = this.generateOtp();

    await this.prisma.$transaction(async (tx) => {
      await tx.emailChangeOtp.updateMany({
        where: { userId, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      await tx.emailChangeOtp.create({
        data: {
          userId,
          targetEmail: newEmail,
          codeHash: hashToken(code),
          expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000),
        },
      });
    });

    void this.sendEmailChangeOtp(userId, newEmail, code);
    this.logger.log({ userId }, 'Email change requested (code sent)');
  }

  // ---------- Email change: verify ----------

  async verifyEmailChange(
    userId: string,
    dto: VerifyEmailChangeDto,
  ): Promise<UserResponse> {
    const now = new Date();
    const codeHash = hashToken(dto.code);

    const outcome = await this.prisma.$transaction(
      async (
        tx,
      ): Promise<
        | { ok: true; targetEmail: string }
        | { ok: false; reason: EmailChangeFailure }
      > => {
        const row = await tx.emailChangeOtp.findFirst({
          where: { userId, consumedAt: null, expiresAt: { gt: now } },
          orderBy: { createdAt: 'desc' },
        });

        if (!row) return { ok: false, reason: 'OTP_EXPIRED_OR_LOCKED' };

        const counted = await tx.emailChangeOtp.updateMany({
          where: { id: row.id, attempts: { lt: OTP_MAX_ATTEMPTS } },
          data: { attempts: { increment: 1 } },
        });

        if (counted.count === 0) {
          return { ok: false, reason: 'OTP_EXPIRED_OR_LOCKED' };
        }

        if (row.codeHash !== codeHash) {
          return { ok: false, reason: 'INVALID_OTP' };
        }

        // Consume all live change codes for this user.
        await tx.emailChangeOtp.updateMany({
          where: { userId, consumedAt: null },
          data: { consumedAt: now },
        });

        try {
          await tx.user.update({
            where: { id: userId },
            data: {
              email: row.targetEmail,
              emailVerifiedAt: now,
              tokenVersion: { increment: 1 },
            },
          });
        } catch (error) {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
          ) {
            return { ok: false, reason: 'OTP_EXPIRED_OR_LOCKED' }; // see below
          }
          throw error;
        }

        await tx.refreshToken.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: now },
        });

        return { ok: true, targetEmail: row.targetEmail };
      },
    );

    if (!outcome.ok) {
      if (outcome.reason === 'INVALID_OTP') {
        this.logger.warn(
          { userId, reason: outcome.reason },
          'Email change verification failed',
        );
      } else {
        this.logger.warn(
          { userId, reason: outcome.reason },
          'Email change verification failed',
        );
      }
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        'INVALID_OR_EXPIRED_CODE',
        'Invalid or expired verification code',
      );
    }

    this.logger.log({ userId }, 'Email changed');

    const fresh = await this.users.findById(userId);
    return this.users.toUserResponse(fresh);
  }

  async requestDataExport(userId: string): Promise<void> {
    const now = new Date();
    const windowStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    await this.prisma.$transaction(async (tx) => {
      const recent = await tx.dataExportRequest.count({
        where: { userId, succeededAt: { gte: windowStart } },
      });

      if (
        recent >= this.config.get('DATA_EXPORT_DAILY_LIMIT', { infer: true })
      ) {
        throw new DomainException(
          HttpStatus.TOO_MANY_REQUESTS,
          'EXPORT_LIMIT_REACHED',
          'You can request one data export per day.',
        );
      }

      const rawToken = randomBytes(DATA_EXPORT_TOKEN_BYTES).toString('hex');
      const ttlMinutes = this.config.get('DATA_EXPORT_TOKEN_TTL_MINUTES', {
        infer: true,
      });

      await tx.dataExportRequest.create({
        data: {
          userId,
          export: {
            create: {
              userId,
              tokenHash: hashToken(rawToken),
              expiresAt: new Date(now.getTime() + ttlMinutes * 60 * 1000),
              status: 'PENDING',
            },
          },
        },
      });
    });

    this.logger.log({ userId }, 'Data export requested');
  }

  // ---------- helpers ----------

  private generateOtp(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  private async sendEmailChangeOtp(
    userId: string,
    email: string,
    otp: string,
  ): Promise<void> {
    try {
      await this.notifications.send(email, 'email-change-otp', {
        otp,
        expiresInMinutes: OTP_TTL_MINUTES,
      });
      this.logger.log({ userId }, 'Email change OTP sent');
    } catch (error) {
      this.logger.error(
        { userId, error: this.describeSendError(error) },
        'Email change OTP send failed',
      );
    }
  }

  private async sendEmailChangeAttempt(email: string): Promise<void> {
    try {
      await this.notifications.send(email, 'email-change-attempt', {});
    } catch {
      // Address owner notification failures are non-fatal and must never
      // reveal anything to the requester.
    }
  }

  private describeSendError(error: unknown): string {
    return error instanceof Error ? error.message : 'unknown';
  }
}
