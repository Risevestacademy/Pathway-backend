import type { Prisma } from '../../../generated/prisma/client';
import type { ApplyResult, RevisionPlan } from '../../envelope/strategy.types';
import { PATHWAY_STEP_TASK_FIELD_CONFIG } from './pathway-step-task.config';

const EDITABLE_FIELDS = new Set(
  PATHWAY_STEP_TASK_FIELD_CONFIG.map((e) => e.field),
);

/**
 * One tx.pathwayStepTask.update for all field changes; an empty plan writes
 * nothing. The task revision edits the task row only: no checklist items, no
 * task resources, and no create or delete of the task. Only configured fields
 * are written, so order and stepId can never reach the update.
 */
export async function applyTaskPlan(
  tx: Prisma.TransactionClient,
  plan: RevisionPlan,
  contentId: string,
): Promise<ApplyResult> {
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

  return { createdIds: new Map() };
}
