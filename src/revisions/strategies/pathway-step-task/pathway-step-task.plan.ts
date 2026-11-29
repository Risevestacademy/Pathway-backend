import type { PlanBlocker, PlanOperation } from '../../envelope/strategy.types';
import {
  compareFields,
  missingRequiredFields,
} from '../../envelope/field-compare';
import { PATHWAY_STEP_TASK_FIELD_CONFIG } from './pathway-step-task.config';
import type {
  LivePathwayStepTaskForPlan,
  PathwayStepTaskSnapshot,
} from './pathway-step-task.types';

export function planTaskFields(
  live: LivePathwayStepTaskForPlan,
  snapshot: PathwayStepTaskSnapshot,
  operations: PlanOperation[],
  blockers: PlanBlocker[],
): void {
  for (const entry of missingRequiredFields(
    PATHWAY_STEP_TASK_FIELD_CONFIG,
    snapshot,
  )) {
    blockers.push({
      code: 'MISSING_TASK_FIELD',
      message: `Task field "${entry.field}" is required`,
      section: 'tasks',
      entityId: live.id,
    });
  }

  compareFields(
    PATHWAY_STEP_TASK_FIELD_CONFIG,
    live,
    snapshot,
    live.id,
    operations,
  );
}

export function buildTaskPlan(args: {
  live: LivePathwayStepTaskForPlan;
  snapshot: PathwayStepTaskSnapshot;
}): { operations: PlanOperation[]; blockers: PlanBlocker[] } {
  const operations: PlanOperation[] = [];
  const blockers: PlanBlocker[] = [];

  // Task order is not editable (decision 2). A changed order is blocked, never
  // silently dropped, and no move operation is emitted: order is not in the
  // config. A snapshot that omits order is treated as unchanged. No reorder
  // helper in this ticket.
  if (
    typeof args.snapshot.order === 'number' &&
    args.snapshot.order !== args.live.order
  ) {
    blockers.push({
      code: 'SIBLING_REORDER_NOT_SUPPORTED',
      message: `Task order cannot be changed in a task revision (live ${args.live.order}, draft ${args.snapshot.order})`,
      section: 'tasks',
      entityId: args.live.id,
    });
  }

  planTaskFields(args.live, args.snapshot, operations, blockers);
  return { operations, blockers };
}
