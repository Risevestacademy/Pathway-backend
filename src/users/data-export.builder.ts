import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma';
import { EXPORTED_MODELS, ExportedModel } from './data-export.constants';

type Loader = (userId: string) => Promise<unknown>;

@Injectable()
export class DataExportBuilder {
  private readonly loaders: Record<ExportedModel, Loader>;

  constructor(private readonly prisma: PrismaService) {
    this.loaders = {
      profile: (userId) =>
        this.prisma.userProfile.findUnique({ where: { userId } }),

      identities: (userId) =>
        this.prisma.authIdentity.findMany({
          where: { userId },
          select: { provider: true, providerUserId: true, createdAt: true },
        }),

      userSkills: (userId) =>
        this.prisma.userSkill.findMany({
          where: { userId },
          include: { skill: { select: { id: true, name: true } } },
        }),

      pathways: (userId) =>
        this.prisma.userPathway.findMany({ where: { userId } }),

      pathwayProgress: (userId) =>
        this.prisma.userPathwayStep.findMany({ where: { userId } }),

      activityLedger: (userId) =>
        this.prisma.activityLedger.findMany({ where: { userId } }),

      badges: (userId) =>
        this.prisma.userBadge.findMany({
          where: { userId },
          include: {
            badge: {
              select: {
                id: true,
                name: true,
                description: true,
                xpThreshold: true,
              },
            },
          },
        }),

      savedCareers: (userId) =>
        this.prisma.userCareer.findMany({
          where: { userId },
          include: {
            career: { select: { id: true, slug: true, title: true } },
          },
        }),

      savedOpportunities: (userId) =>
        this.prisma.userSavedOpportunity.findMany({
          where: { userId },
          include: {
            opportunity: {
              select: {
                id: true,
                title: true,
                organisation: true,
                type: true,
              },
            },
          },
        }),

      submittedFeedback: (userId) =>
        this.prisma.contentFeedback.findMany({
          where: { submittedById: userId },
        }),

      notifications: (userId) =>
        this.prisma.notification.findMany({ where: { userId } }),

      notificationPreferences: (userId) =>
        this.prisma.notificationPreference.findMany({ where: { userId } }),
    };
  }

  async build(userId: string): Promise<Record<string, unknown>> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        emailVerifiedAt: true,
        analyticsEnabled: true,
        createdAt: true,
        updatedAt: true,
        deletedAt: true,
      },
    });

    const result: Record<string, unknown> = { user };

    for (const model of EXPORTED_MODELS) {
      result[model] = await this.loaders[model](userId);
    }

    return result;
  }
}
