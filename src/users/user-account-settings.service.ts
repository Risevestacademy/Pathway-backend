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
import { randomInt } from 'crypto';
import { Prisma, Role } from '../generated/prisma/client';
import { DeleteAccountDto } from './dto/delete-account.dto';

const BCRYPT_ROUNDS = 12;
const OTP_TTL_MINUTES = 15;
const OTP_MAX_ATTEMPTS = 5;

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

    await this.assertPassword(
      user.id,
      user.passwordHash,
      dto.currentPassword,
      'Password change',
    );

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

    await this.assertPassword(
      user.id,
      user.passwordHash,
      dto.currentPassword,
      'Email change request',
    );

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

  async deleteAccount(userId: string, dto: DeleteAccountDto): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        passwordHash: true,
        deletedAt: true,
      },
    });

    if (!user || user.deletedAt !== null) {
      throw new DomainException(
        HttpStatus.UNAUTHORIZED,
        'SESSION_INVALID',
        'Session is no longer valid. Please sign in again.',
      );
    }

    if (user.role !== Role.USER) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        'STAFF_CANNOT_DELETE',
        'Staff accounts cannot be deleted through this endpoint.',
      );
    }

    await this.assertPassword(
      user.id,
      user.passwordHash,
      dto.currentPassword,
      'Account deletion',
    );

    const realEmail = user.email;
    const now = new Date();

    // Fire-and-forget, before the transaction replaces the email. If the send
    // fails, deletion still proceeds
    void this.sendAccountDeletedEmail(userId, realEmail);

    await this.prisma.$transaction(
      async (tx) => {
        // ---- Personal data owned by the user, deleted outright ----
        await tx.userProfile.deleteMany({ where: { userId } });
        await tx.authIdentity.deleteMany({ where: { userId } });
        await tx.refreshToken.deleteMany({ where: { userId } });
        await tx.passwordResetToken.deleteMany({ where: { userId } });
        await tx.passwordResetOtp.deleteMany({ where: { userId } });
        await tx.emailVerificationOtp.deleteMany({ where: { userId } });
        await tx.emailChangeOtp.deleteMany({ where: { userId } });
        await tx.userSkill.deleteMany({ where: { userId } }); // cascades userSkillProgress
        await tx.userPathway.deleteMany({ where: { userId } });
        await tx.userPathwayStep.deleteMany({ where: { userId } });
        await tx.userTask.deleteMany({ where: { userId } });
        await tx.userTaskChecklistItem.deleteMany({ where: { userId } });
        await tx.userResourceCompletion.deleteMany({ where: { userId } });
        await tx.activityLedger.deleteMany({ where: { userId } });
        await tx.userBadge.deleteMany({ where: { userId } });
        await tx.userCareer.deleteMany({ where: { userId } });
        await tx.userSavedOpportunity.deleteMany({ where: { userId } });
        await tx.notification.deleteMany({ where: { userId } });
        await tx.notificationPreference.deleteMany({ where: { userId } });
        await tx.quizAttempt.deleteMany({ where: { userId } });
        await tx.dataExport.deleteMany({ where: { userId } });
        await tx.dataExportRequest.deleteMany({ where: { userId } });

        // Assessments own their responses; delete responses first, then assessments.
        const assessments = await tx.assessment.findMany({
          where: { userId },
          select: { id: true },
        });
        if (assessments.length > 0) {
          await tx.assessmentResponse.deleteMany({
            where: { assessmentId: { in: assessments.map((a) => a.id) } },
          });
        }
        await tx.assessment.deleteMany({ where: { userId } });

        // ---- Staff-side references — nulled, never deleted ----
        await tx.contentFeedback.updateMany({
          where: { submittedById: userId },
          data: { submittedById: null, userEmail: null },
        });
        await tx.source.updateMany({
          where: { verifiedById: userId },
          data: { verifiedById: null },
        });
        await tx.career.updateMany({
          where: { publishedById: userId },
          data: { publishedById: null },
        });
        await tx.career.updateMany({
          where: { reviewedById: userId },
          data: { reviewedById: null },
        });

        // ---- Placeholder row: the User survives, stripped of identity ----
        await tx.user.update({
          where: { id: userId },
          data: {
            email: `deleted-${userId}@deleted.invalid`,
            passwordHash: null,
            deletedAt: now,
            tokenVersion: { increment: 1 },
            analyticsEnabled: false,
          },
        });
      },
      { timeout: 15_000 },
    );

    this.logger.log({ userId }, 'Account deleted');
  }

  // ---------- helpers ----------

  private async sendAccountDeletedEmail(
    userId: string,
    email: string,
  ): Promise<void> {
    try {
      await this.notifications.send(email, 'account-deleted', {});
    } catch {
      // Never log the email. Never block deletion on a courtesy email.
      this.logger.warn(
        { userId, reason: 'SEND_ERROR' },
        'Account deletion email failed',
      );
    }
  }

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

  private async assertPassword(
    userId: string,
    passwordHash: string | null,
    currentPassword: string,
    context: string,
  ): Promise<void> {
    if (passwordHash === null) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        'PASSWORD_NOT_SET',
        'This account has no password. Use the password reset flow to set one.',
      );
    }

    const ok = await bcrypt.compare(currentPassword, passwordHash);
    if (!ok) {
      this.logger.warn(
        { userId, reason: 'BAD_CURRENT_PASSWORD' },
        `${context} failed`,
      );
      throw new DomainException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_CURRENT_PASSWORD',
        'Current password is incorrect',
      );
    }
  }
}
