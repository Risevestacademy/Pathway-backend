import type { Prisma } from '../../../generated/prisma/client';
import type {
  ApplyResult,
  PlanContext,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { PATHWAY_STAGE_FIELD_CONFIG } from './pathway-stage.config';
import type { PathwayStageSnapshot } from './pathway-stage.types';

const EDITABLE_FIELDS = new Set(PATHWAY_STAGE_FIELD_CONFIG.map((e) => e.field));

export async function applyStagePlan(
  tx: Prisma.TransactionClient,
  plan: RevisionPlan,
  contentId: string,
  ctx?: PlanContext,
): Promise<ApplyResult> {
  const createdIds = new Map<string, string>();

  // ── Delete ──────────────────────────────────────────────────────
  for (const op of plan.operations) {
    if (op.kind === 'delete' && op.section === 'stages' && op.entityId) {
      await tx.pathwayStage.delete({ where: { id: op.entityId } });
      return { createdIds };
    }
  }

  // ── Create ──────────────────────────────────────────────────────
  for (const op of plan.operations) {
    if (op.kind === 'create' && op.section === 'stages') {
      const snap = op.after as PathwayStageSnapshot;
      const {
        id: _tempId,
        deleted: _deleted,
        schemaVersion: _sv,
        pathwayId,
        ...rest
      } = snap;
      const parentId =
        pathwayId ??
        (ctx?.contextType === 'PATHWAY' ? ctx.contextId : undefined);
      if (!parentId) {
        throw new Error('PATHWAY_STAGE apply: no pathwayId in snapshot or ctx');
      }
      const created = await tx.pathwayStage.create({
        data: {
          ...rest,
          pathwayId: parentId,
        } as Prisma.PathwayStageUncheckedCreateInput,
        select: { id: true },
      });
      createdIds.set(snap.id!, created.id);
    }
  }

  // ── Update ──────────────────────────────────────────────────────
  const data: Record<string, unknown> = {};
  for (const op of plan.operations) {
    // Only configured fields are written, so order and pathwayId can never
    // reach the update.
    if (
      op.section === 'stages' &&
      op.kind === 'update' &&
      op.field &&
      EDITABLE_FIELDS.has(op.field)
    ) {
      data[op.field] = op.after;
    }
  }

  if (Object.keys(data).length > 0) {
    await tx.pathwayStage.update({ where: { id: contentId }, data });
  }

  return { createdIds };
}
