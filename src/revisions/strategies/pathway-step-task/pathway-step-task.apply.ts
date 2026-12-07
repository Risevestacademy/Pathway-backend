import type { Prisma } from '../../../generated/prisma/client';
import type {
  ApplyResult,
  PlanContext,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { PATHWAY_STEP_TASK_FIELD_CONFIG } from './pathway-step-task.config';
import type { PathwayStepTaskSnapshot } from './pathway-step-task.types';

const EDITABLE_FIELDS = new Set(
  PATHWAY_STEP_TASK_FIELD_CONFIG.map((e) => e.field),
);

export async function applyTaskPlan(
  tx: Prisma.TransactionClient,
  plan: RevisionPlan,
  contentId: string,
  ctx?: PlanContext,
): Promise<ApplyResult> {
  const createdIds = new Map<string, string>();

  // ── Delete ──────────────────────────────────────────────────────
  for (const op of plan.operations) {
    if (op.kind === 'delete' && op.section === 'tasks' && op.entityId) {
      await tx.pathwayStepTask.delete({ where: { id: op.entityId } });
      return { createdIds };
    }
  }

  // ── Create ──────────────────────────────────────────────────────
  for (const op of plan.operations) {
    if (op.kind === 'create' && op.section === 'tasks') {
      const snap = op.after as PathwayStepTaskSnapshot;
      const {
        id: _tempId,
        deleted: _deleted,
        schemaVersion: _sv,
        stepId,
        ...rest
      } = snap;
      const parentId =
        stepId ??
        (ctx?.contextType === 'PATHWAY_STEP' ? ctx.contextId : undefined);
      if (!parentId) {
        throw new Error(
          'PATHWAY_STEP_TASK apply: no stepId in snapshot or ctx',
        );
      }
      const created = await tx.pathwayStepTask.create({
        data: {
          ...rest,
          stepId: parentId,
        } as Prisma.PathwayStepTaskUncheckedCreateInput,
        select: { id: true },
      });
      createdIds.set(snap.id!, created.id);
    }
  }

  // ── Update ──────────────────────────────────────────────────────
  const data: Record<string, unknown> = {};
  for (const op of plan.operations) {
    if (
      op.section === 'tasks' &&
      op.kind === 'update' &&
      op.field &&
      EDITABLE_FIELDS.has(op.field)
    ) {
      data[op.field] = op.after;
    }
  }

  if (Object.keys(data).length > 0) {
    await tx.pathwayStepTask.update({ where: { id: contentId }, data });
  }

  return { createdIds };
}
