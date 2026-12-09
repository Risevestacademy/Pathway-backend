import type { Prisma } from '../../../generated/prisma/client';
import type {
  ApplyResult,
  PlanContext,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { PATHWAY_STEP_FIELD_CONFIG } from './pathway-step.config';
import type { PathwayStepSnapshot } from './pathway-step.types';

const EDITABLE_FIELDS = new Set(PATHWAY_STEP_FIELD_CONFIG.map((e) => e.field));

export async function applyStepPlan(
  tx: Prisma.TransactionClient,
  plan: RevisionPlan,
  contentId: string,
  ctx?: PlanContext,
): Promise<ApplyResult> {
  const createdIds = new Map<string, string>();
  const by = (section: string, kind: string) =>
    plan.operations.filter((o) => o.section === section && o.kind === kind);

  // ── Delete ──────────────────────────────────────────────────────
  for (const op of by('steps', 'delete')) {
    if (op.entityId) {
      await tx.pathwayStep.delete({ where: { id: op.entityId } });
      return { createdIds };
    }
  }

  // ── Create ──────────────────────────────────────────────────────
  for (const op of by('steps', 'create')) {
    const snap = op.after as PathwayStepSnapshot;
    const {
      id: _tempId,
      deleted: _deleted,
      schemaVersion: _sv,
      pathwayId,
      skillIds,
      resourceIds,
      ...rest
    } = snap;
    const parentId =
      pathwayId ?? (ctx?.contextType === 'PATHWAY' ? ctx.contextId : undefined);
    if (!parentId) {
      throw new Error('PATHWAY_STEP apply: no pathwayId in snapshot or ctx');
    }
    const created = await tx.pathwayStep.create({
      data: {
        ...rest,
        pathwayId: parentId,
        stageId: snap.stageId ?? null,
      } as Prisma.PathwayStepUncheckedCreateInput,
      select: { id: true },
    });
    if (skillIds.length > 0) {
      await tx.pathwayStepSkill.createMany({
        data: skillIds.map((skillId) => ({
          pathwayStepId: created.id,
          skillId,
        })),
      });
    }
    if (resourceIds.length > 0) {
      await tx.pathwayStepResource.createMany({
        data: resourceIds.map((resourceId) => ({
          pathwayStepId: created.id,
          resourceId,
        })),
      });
    }
    createdIds.set(snap.id!, created.id);
  }

  // ── Update ──────────────────────────────────────────────────────
  const data: Record<string, unknown> = {};
  for (const op of by('steps', 'update')) {
    if (op.field && EDITABLE_FIELDS.has(op.field)) data[op.field] = op.after;
  }
  if (Object.keys(data).length > 0) {
    await tx.pathwayStep.update({ where: { id: contentId }, data });
  }

  for (const op of by('stepSkills', 'link')) {
    await tx.pathwayStepSkill.create({
      data: { pathwayStepId: contentId, skillId: op.entityId! },
    });
  }
  for (const op of by('stepSkills', 'unlink')) {
    await tx.pathwayStepSkill.delete({
      where: {
        pathwayStepId_skillId: {
          pathwayStepId: contentId,
          skillId: op.entityId!,
        },
      },
    });
  }

  for (const op of by('stepResources', 'link')) {
    await tx.pathwayStepResource.create({
      data: { pathwayStepId: contentId, resourceId: op.entityId! },
    });
  }
  for (const op of by('stepResources', 'unlink')) {
    await tx.pathwayStepResource.delete({
      where: {
        pathwayStepId_resourceId: {
          pathwayStepId: contentId,
          resourceId: op.entityId!,
        },
      },
    });
  }

  return { createdIds };
}
