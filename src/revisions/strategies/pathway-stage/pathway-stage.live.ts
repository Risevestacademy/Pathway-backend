import type { Prisma } from '../../../generated/prisma/client';
import type { LivePathwayStageForPlan } from './pathway-stage.types';

export async function loadLivePathwayStage(
  tx: Prisma.TransactionClient,
  stageId: string,
): Promise<LivePathwayStageForPlan | null> {
  const stage = await tx.pathwayStage.findUnique({
    where: { id: stageId },
    include: {
      _count: { select: { steps: true } },
      quiz: { select: { id: true } },
    },
  });
  if (!stage) return null;
  return {
    id: stage.id,
    pathwayId: stage.pathwayId,
    title: stage.title,
    description: stage.description,
    order: stage.order,
    stepCount: stage._count.steps,
    hasQuiz: stage.quiz !== null,
  };
}

export async function lockPathwayStage(
  tx: Prisma.TransactionClient,
  stageId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "PathwayStage" WHERE "id" = ${stageId} FOR UPDATE`;
}
