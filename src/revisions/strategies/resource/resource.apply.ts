import type { Prisma } from '../../../generated/prisma/client';
import type {
  ApplyResult,
  PlanContext,
  RevisionPlan,
} from '../../envelope/strategy.types';
import type { ResourceSnapshot } from './resource.types';

export async function applyResourcePlan(
  tx: Prisma.TransactionClient,
  plan: RevisionPlan,
  contentId: string,
  _ctx?: PlanContext,
): Promise<ApplyResult> {
  const createdIds = new Map<string, string>();

  // ── Delete ──────────────────────────────────────────────────────
  for (const op of plan.operations) {
    if (op.kind === 'delete' && op.section === 'resources' && op.entityId) {
      await tx.resource.delete({ where: { id: op.entityId } });
      return { createdIds };
    }
  }

  // ── Create ──────────────────────────────────────────────────────
  for (const op of plan.operations) {
    if (op.kind === 'create' && op.section === 'resources') {
      const snap = op.after as ResourceSnapshot;
      const {
        id: _tempId,
        deleted: _deleted,
        schemaVersion: _sv,
        ...data
      } = snap;
      const created = await tx.resource.create({
        data: data as Prisma.ResourceCreateInput,
        select: { id: true },
      });
      createdIds.set(snap.id!, created.id);
    }
  }

  // ── Update ──────────────────────────────────────────────────────
  const data: Record<string, unknown> = {};
  for (const op of plan.operations) {
    if (op.section === 'resources' && op.kind === 'update' && op.field) {
      data[op.field] = op.after;
    }
  }

  if (Object.keys(data).length > 0) {
    await tx.resource.update({ where: { id: contentId }, data });
  }

  return { createdIds };
}
