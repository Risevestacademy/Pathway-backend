import type { Prisma } from '../../../generated/prisma/client';
import type {
  ApplyResult,
  PlanContext,
  RevisionPlan,
} from '../../envelope/strategy.types';
import type { SkillSnapshot } from './skill.types';

export async function applySkillPlan(
  tx: Prisma.TransactionClient,
  plan: RevisionPlan,
  contentId: string,
  _ctx?: PlanContext,
): Promise<ApplyResult> {
  const createdIds = new Map<string, string>();

  // ── Delete ──────────────────────────────────────────────────────
  for (const op of plan.operations) {
    if (op.kind === 'delete' && op.section === 'skills' && op.entityId) {
      await tx.skill.delete({ where: { id: op.entityId } });
      return { createdIds };
    }
  }

  // ── Create ──────────────────────────────────────────────────────
  for (const op of plan.operations) {
    if (op.kind === 'create' && op.section === 'skills') {
      const snap = op.after as SkillSnapshot;
      const {
        id: _tempId,
        deleted: _deleted,
        schemaVersion: _sv,
        ...data
      } = snap;
      const created = await tx.skill.create({
        data: data as Prisma.SkillCreateInput,
        select: { id: true },
      });
      createdIds.set(snap.id!, created.id);
    }
  }

  // ── Update ──────────────────────────────────────────────────────
  const data: Record<string, unknown> = {};
  for (const op of plan.operations) {
    if (op.section === 'skills' && op.kind === 'update' && op.field) {
      data[op.field] = op.after;
    }
  }

  if (Object.keys(data).length > 0) {
    await tx.skill.update({ where: { id: contentId }, data });
  }

  return { createdIds };
}
