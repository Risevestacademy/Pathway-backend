import {
  Injectable,
  NotFoundException,
  Logger,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma';
import {
  CareerStatus,
  ResourceStatus,
  PathwayStepStatus,
  Prisma,
} from '../../generated/prisma/client';
import { PathwayStepDetailDto } from './dto/pathway-step-detail.dto';
import {
  type StepCompletionStatus,
  StepStatusResponseDto,
} from './dto/step-status-response.dto';
import { AnalyticsService } from '../../analytics';
import { ActivityService } from '../../activity';
import * as Progress from '../pathways/progress';
import { StepCompletionResponseDto } from './dto/step-completion-response.dto';
import { toStepCompletionResponse } from './mappers/step-completion.mapper';
import { readableCareerWhere } from '../pathways';

interface WritableStep {
  stepId: string;
  pathwayId: string;
  startStepId: string | null;
}

@Injectable()
export class PathwayStepsService {
  private readonly logger = new Logger(PathwayStepsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly analytics: AnalyticsService,
    private readonly activity: ActivityService,
  ) {}

  async getPathwayStepById(stepId: string): Promise<PathwayStepDetailDto> {
    const step = await this.prisma.pathwayStep.findFirst({
      where: {
        id: stepId,
        pathway: { career: { status: CareerStatus.PUBLISHED } },
      },
      select: {
        id: true,
        pathwayId: true,
        title: true,
        description: true,
        learningObjective: true,
        prerequisites: true,
        expectedActivity: true,
        order: true,
        pathway: { select: { careerId: true } },
        skills: {
          select: { skill: { select: { id: true, name: true } } },
        },
        resources: {
          where: { resource: { status: ResourceStatus.ACTIVE } },
          select: {
            resource: {
              select: {
                id: true,
                title: true,
                description: true,
                url: true,
                type: true,
                provider: true,
                costStatus: true,
                certificationCost: true,
                certificationCurrency: true,
                curationRationale: true,
                lastCheckedDate: true,
                skills: {
                  select: { skill: { select: { id: true, name: true } } },
                },
              },
            },
          },
        },
      },
    });

    if (!step) {
      throw new NotFoundException('Pathway step not found');
    }

    return {
      id: step.id,
      pathwayId: step.pathwayId,
      careerId: step.pathway.careerId,
      title: step.title,
      description: step.description,
      learningObjective: step.learningObjective,
      prerequisites: step.prerequisites,
      expectedActivity: step.expectedActivity,
      order: step.order,
      skills: step.skills.map(({ skill }) => skill),
      resources: step.resources.map(({ resource }) => ({
        id: resource.id,
        title: resource.title,
        description: resource.description,
        url: resource.url,
        type: resource.type,
        provider: resource.provider,
        costStatus: resource.costStatus,
        certificationCost: resource.certificationCost?.toString() ?? null,
        certificationCurrency: resource.certificationCurrency,
        curationRationale: resource.curationRationale,
        lastCheckedDate: resource.lastCheckedDate,
        skills: resource.skills.map(({ skill }) => skill),
      })),
    };
  }

  async setStepStatus(
    userId: string,
    stepId: string,
    status: StepCompletionStatus,
  ): Promise<StepStatusResponseDto> {
    const step = await this.findWritableStep(userId, stepId);

    const {
      read: [steps, userSteps],
    } = await this.commitStepStatus(userId, step, status, (tx) =>
      Promise.all([
        tx.pathwayStep.findMany({
          where: { pathwayId: step.pathwayId },
          select: { id: true, order: true },
        }),
        this.findUserSteps(tx, userId, step.pathwayId),
      ]),
    );

    const progress = Progress.computeProgress(
      steps,
      userSteps,
      Progress.findStepOrder(steps, step.startStepId),
    );

    return {
      stepId,
      status,
      progress: { ...progress, startStepId: step.startStepId },
    };
  }

  async setStepCompletion(
    userId: string,
    pathwayId: string,
    stepId: string,
    completed: boolean,
  ): Promise<StepCompletionResponseDto> {
    const step = await this.findWritableStep(userId, stepId, pathwayId);
    const status = completed
      ? PathwayStepStatus.COMPLETED
      : PathwayStepStatus.NOT_STARTED;

    const {
      xpAwarded,
      read: [mark, stages, userSteps],
    } = await this.commitStepStatus(userId, step, status, (tx) =>
      Promise.all([
        tx.userPathwayStep.findUnique({
          where: { userId_pathwayStepId: { userId, pathwayStepId: stepId } },
          select: { completedAt: true },
        }),
        tx.pathwayStage.findMany({
          where: { pathwayId },
          select: {
            id: true,
            order: true,
            steps: { select: { id: true, order: true } },
          },
        }),
        this.findUserSteps(tx, userId, pathwayId),
      ]),
    );

    return toStepCompletionResponse({
      stepId,
      completedAt: mark?.completedAt ?? null,
      xpAwarded,
      stages,
      userSteps,
      startStepId: step.startStepId,
    });
  }

  private async findWritableStep(
    userId: string,
    stepId: string,
    pathwayId?: string,
  ): Promise<WritableStep> {
    const step = await this.prisma.pathwayStep.findFirst({
      where: {
        id: stepId,
        ...(pathwayId ? { pathwayId } : {}),
        pathway: { career: readableCareerWhere(userId) },
      },
      select: { pathwayId: true, pathway: { select: { careerId: true } } },
    });

    if (!step) {
      this.logger.warn(
        { userId, stepId, reason: 'STEP_NOT_FOUND' },
        'Step status update rejected',
      );
      throw new NotFoundException('Step not found');
    }

    const { careerId } = step.pathway;

    const userPathway = await this.prisma.userPathway.findUnique({
      where: { userId_careerId: { userId, careerId } },
      select: { startStepId: true },
    });

    if (!userPathway) {
      this.logger.warn(
        { userId, stepId, reason: 'CAREER_NOT_SAVED' },
        'Step status update rejected',
      );
      throw new ConflictException('Save this career before tracking its steps');
    }

    return {
      stepId,
      pathwayId: step.pathwayId,
      startStepId: userPathway.startStepId,
    };
  }

  private async commitStepStatus<T>(
    userId: string,
    step: WritableStep,
    status: StepCompletionStatus,
    read: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<{ xpAwarded: number; read: T }> {
    const { stepId, pathwayId } = step;

    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await this.writeStepStatus(tx, userId, stepId, status);

      let xpAwarded = 0;
      if (status === PathwayStepStatus.COMPLETED) {
        xpAwarded = await this.activity.recordStepCompleted(userId, stepId, tx);
        if (xpAwarded > 0) {
          await this.activity.awardEarnedBadges(userId, tx);
        }
      }

      return { changed, xpAwarded, read: await read(tx) };
    });

    if (result.changed) {
      this.logger.log({ userId, stepId, status }, 'Step status changed');
      this.analytics.capture('step_completion_changed', userId, {
        pathwayId,
        stepId,
        status,
      });
    }

    return { xpAwarded: result.xpAwarded, read: result.read };
  }

  private findUserSteps(
    tx: Prisma.TransactionClient,
    userId: string,
    pathwayId: string,
  ) {
    return tx.userPathwayStep.findMany({
      where: { userId, pathwayStep: { pathwayId } },
      select: { pathwayStepId: true, status: true },
    });
  }

  // Conditional writes, so only a real change returns true
  private async writeStepStatus(
    tx: Prisma.TransactionClient,
    userId: string,
    pathwayStepId: string,
    status: StepCompletionStatus,
  ): Promise<boolean> {
    const completedAt =
      status === PathwayStepStatus.COMPLETED ? new Date() : null;

    const updated = await tx.userPathwayStep.updateMany({
      where: { userId, pathwayStepId, status: { not: status } },
      data: { status, completedAt },
    });

    if (updated.count > 0) {
      return true;
    }

    // A missing row already reads as NOT_STARTED
    if (status === PathwayStepStatus.NOT_STARTED) {
      return false;
    }

    const created = await tx.userPathwayStep.createMany({
      data: [{ userId, pathwayStepId, status, completedAt }],
      skipDuplicates: true,
    });

    return created.count > 0;
  }
}
