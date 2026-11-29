import type { Prisma } from '../../../generated/prisma/client';
import type { LivePathwayStepTaskForPlan } from './pathway-step-task.types';

export async function loadLivePathwayStepTask(
  tx: Prisma.TransactionClient,
  taskId: string,
): Promise<LivePathwayStepTaskForPlan | null> {
  return tx.pathwayStepTask.findUnique({ where: { id: taskId } });
}

export async function lockPathwayStepTask(
  tx: Prisma.TransactionClient,
  taskId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "PathwayStepTask" WHERE "id" = ${taskId} FOR UPDATE`;
}
