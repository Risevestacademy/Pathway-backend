import type { Prisma } from '../../../generated/prisma/client';
import type {
  ApplyResult,
  PlanContext,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { OUTLOOK_FIELD_CONFIG } from './outlook.config';
import type { OutlookSnapshot } from './outlook.types';

const EDITABLE_FIELDS = new Set(OUTLOOK_FIELD_CONFIG.map((e) => e.field));

export async function applyOutlookPlan(
  tx: Prisma.TransactionClient,
  plan: RevisionPlan,
  contentId: string,
  ctx?: PlanContext,
): Promise<ApplyResult> {
  const createdIds = new Map<string, string>();

  // ── Delete ──────────────────────────────────────────────────────
  for (const op of plan.operations) {
    if (op.kind === 'delete' && op.section === 'outlook' && op.entityId) {
      await tx.outlookData.delete({ where: { id: op.entityId } });
      return { createdIds };
    }
  }

  // ── Create ──────────────────────────────────────────────────────
  for (const op of plan.operations) {
    if (op.kind === 'create' && op.section === 'outlook') {
      const snap = op.after as OutlookSnapshot;
      const {
        id: _tempId,
        deleted: _deleted,
        schemaVersion: _sv,
        careerId,
        ...rest
      } = snap;
      const parentId =
        careerId ?? (ctx?.contextType === 'CAREER' ? ctx.contextId : undefined);
      if (!parentId) {
        throw new Error('OUTLOOK apply: no careerId in snapshot or ctx');
      }
      const created = await tx.outlookData.create({
        data: {
          ...rest,
          careerId: parentId,
        } as Prisma.OutlookDataUncheckedCreateInput,
        select: { id: true },
      });
      createdIds.set(snap.id!, created.id);
    }
  }

  // ── Update ──────────────────────────────────────────────────────
  const data: Record<string, unknown> = {};
  for (const op of plan.operations) {
    if (
      op.section === 'outlook' &&
      op.kind === 'update' &&
      op.field &&
      EDITABLE_FIELDS.has(op.field)
    ) {
      data[op.field] = op.after;
    }
  }

  if (Object.keys(data).length > 0) {
    await tx.outlookData.update({ where: { id: contentId }, data });
  }

  return { createdIds };
}
