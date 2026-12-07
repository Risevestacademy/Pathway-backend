import type { Prisma } from '../../../generated/prisma/client';
import { REORDER_OFFSET } from '../../envelope/reorder';
import type {
  ApplyResult,
  PlanContext,
  PlanOperation,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { PATHWAY_FIELD_CONFIG } from './pathway.config';
import type { PathwaySnapshot } from './pathway.types';

const EDITABLE_FIELDS = new Set(PATHWAY_FIELD_CONFIG.map((e) => e.field));

async function reorderStages(
  tx: Prisma.TransactionClient,
  moves: readonly PlanOperation[],
): Promise<void> {
  // 1. Park moved rows above 1..N so @@unique([pathwayId, order]) cannot collide mid-loop.
  await tx.pathwayStage.updateMany({
    where: { id: { in: moves.map((m) => m.entityId!) } },
    data: { order: { increment: REORDER_OFFSET } },
  });

  // 2. Write final 1-based target orders.
  for (const move of moves) {
    await tx.pathwayStage.update({
      where: { id: move.entityId! },
      data: { order: move.after as number },
    });
  }
}

async function reorderSteps(
  tx: Prisma.TransactionClient,
  moves: readonly PlanOperation[],
): Promise<void> {
  await tx.pathwayStep.updateMany({
    where: { id: { in: moves.map((m) => m.entityId!) } },
    data: { order: { increment: REORDER_OFFSET } },
  });

  for (const move of moves) {
    await tx.pathwayStep.update({
      where: { id: move.entityId! },
      data: { order: move.after as number },
    });
  }
}

export async function applyPathwayPlan(
  tx: Prisma.TransactionClient,
  plan: RevisionPlan,
  contentId: string,
  ctx?: PlanContext,
): Promise<ApplyResult> {
  const createdIds = new Map<string, string>();

  // ── Delete ──────────────────────────────────────────────────────
  for (const op of plan.operations) {
    if (op.kind === 'delete' && op.section === 'pathway' && op.entityId) {
      await tx.pathway.delete({ where: { id: op.entityId } });
      return { createdIds };
    }
  }

  // ── Create ──────────────────────────────────────────────────────
  for (const op of plan.operations) {
    if (op.kind === 'create' && op.section === 'pathway') {
      const snap = op.after as PathwaySnapshot;
      const {
        id: _tempId,
        deleted: _deleted,
        schemaVersion: _sv,
        stageOrder: _stageOrder,
        stepOrder: _stepOrder,
        careerId,
        ...rest
      } = snap;
      const parentId =
        careerId ?? (ctx?.contextType === 'CAREER' ? ctx.contextId : undefined);
      if (!parentId) {
        throw new Error('PATHWAY apply: no careerId in snapshot or ctx');
      }
      const created = await tx.pathway.create({
        data: {
          ...rest,
          careerId: parentId,
        } as Prisma.PathwayUncheckedCreateInput,
        select: { id: true },
      });
      createdIds.set(snap.id!, created.id);
    }
  }

  // ── Update ──────────────────────────────────────────────────────
  const data: Record<string, unknown> = {};
  for (const op of plan.operations) {
    // Only configured fields are written. careerId is not in the config, so
    // it can never reach the update even if an operation named it.
    if (
      op.section === 'pathway' &&
      op.kind === 'update' &&
      op.field &&
      EDITABLE_FIELDS.has(op.field)
    ) {
      data[op.field] = op.after;
    }
  }

  if (Object.keys(data).length > 0) {
    await tx.pathway.update({ where: { id: contentId }, data });
  }

  // ── Reorder (two-phase offset dance) ────────────────────────────
  const stageMoves = plan.operations.filter(
    (op) => op.kind === 'move' && op.section === 'stages',
  );
  if (stageMoves.length > 0) {
    await reorderStages(tx, stageMoves);
  }

  const stepMoves = plan.operations.filter(
    (op) => op.kind === 'move' && op.section === 'steps',
  );
  if (stepMoves.length > 0) {
    await reorderSteps(tx, stepMoves);
  }

  return { createdIds };
}
