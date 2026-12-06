import type { Prisma } from '../../../generated/prisma/client';
import type { LivePathwayForPlan } from './pathway.types';

export async function loadLivePathway(
  tx: Prisma.TransactionClient,
  pathwayId: string,
): Promise<LivePathwayForPlan | null> {
  const pathway = await tx.pathway.findUnique({
    where: { id: pathwayId },
    include: { _count: { select: { stages: true } } },
  });
  if (!pathway) return null;
  return {
    id: pathway.id,
    careerId: pathway.careerId,
    title: pathway.title,
    description: pathway.description,
    stageCount: pathway._count.stages,
  };
}

export async function lockPathway(
  tx: Prisma.TransactionClient,
  pathwayId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "Pathway" WHERE "id" = ${pathwayId} FOR UPDATE`;
}
