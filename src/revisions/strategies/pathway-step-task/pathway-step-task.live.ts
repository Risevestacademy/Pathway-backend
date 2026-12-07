import type { Prisma } from '../../../generated/prisma/client';
import type { LivePathwayStepTaskForPlan } from './pathway-step-task.types';

export async function loadLivePathwayStepTask(
  tx: Prisma.TransactionClient,
  taskId: string,
): Promise<LivePathwayStepTaskForPlan | null> {
  const task = await tx.pathwayStepTask.findUnique({
    where: { id: taskId },
    include: { _count: { select: { completions: true } } },
  });
  if (!task) return null;

  return {
    id: task.id,
    stepId: task.stepId,
    title: task.title,
    goal: task.goal,
    estimatedWeeks: task.estimatedWeeks,
    order: task.order,
    whatToMake: task.whatToMake,
    hints: task.hints,
    progressCount: task._count.completions,
  };
}

export async function lockPathwayStepTask(
  tx: Prisma.TransactionClient,
  taskId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "PathwayStepTask" WHERE "id" = ${taskId} FOR UPDATE`;
}
