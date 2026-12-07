import {
  isTempId,
  type PlanBlocker,
  type PlanOperation,
} from '../../envelope/strategy.types';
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
  live: LivePathwayStepTaskForPlan | null;
  snapshot: PathwayStepTaskSnapshot;
  stepIdFromCtx?: string;
}): { operations: PlanOperation[]; blockers: PlanBlocker[] } {
  const { live, snapshot } = args;
  const operations: PlanOperation[] = [];
  const blockers: PlanBlocker[] = [];

  // ── Delete ──────────────────────────────────────────────────────
  if (snapshot.deleted === true) {
    if (!live) {
      blockers.push({
        code: 'PATHWAY_STEP_TASK_NOT_FOUND',
        message: 'Cannot delete a pathway step task that does not exist',
        section: 'tasks',
        ...(snapshot.id ? { entityId: snapshot.id } : {}),
      });
      return { operations, blockers };
    }
    if (live.progressCount > 0) {
      blockers.push({
        code: 'TASK_HAS_PROGRESS',
        message: `Cannot delete a task with ${live.progressCount} learner completion${live.progressCount === 1 ? '' : 's'}`,
        section: 'tasks',
        entityId: live.id,
        entityTitle: live.title,
        learnersAffected: live.progressCount,
      });
    }
    if (blockers.length === 0) {
      operations.push({
        kind: 'delete',
        section: 'tasks',
        entityId: live.id,
        before: live,
      });
    }
    return { operations, blockers };
  }

  // ── Create ──────────────────────────────────────────────────────
  if (snapshot.id !== undefined && isTempId(snapshot.id)) {
    if (live) {
      blockers.push({
        code: 'PATHWAY_STEP_TASK_TEMP_ID_WITH_LIVE_ROW',
        message: 'A temp-id task must not have a live row',
        section: 'tasks',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    const parentId = snapshot.stepId ?? args.stepIdFromCtx;
    if (!parentId) {
      blockers.push({
        code: 'MISSING_PARENT',
        message: 'A new task requires a stepId',
        section: 'tasks',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    if (
      !isTempId(parentId) &&
      snapshot.stepId &&
      args.stepIdFromCtx !== undefined &&
      snapshot.stepId !== args.stepIdFromCtx
    ) {
      blockers.push({
        code: 'PARENT_MISMATCH',
        message: "The task's stepId does not match the session's step",
        section: 'tasks',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    for (const entry of missingRequiredFields(
      PATHWAY_STEP_TASK_FIELD_CONFIG,
      snapshot,
    )) {
      blockers.push({
        code: 'MISSING_TASK_FIELD',
        message: `Task field "${entry.field}" is required`,
        section: 'tasks',
        entityId: snapshot.id,
      });
    }
    // `order` is required on create (not in field config because update blocks
    // reorders). The frontend computes max + 1 from existing tasks; if omitted,
    // block with MISSING_TASK_FIELD rather than guessing in apply.
    if (typeof snapshot.order !== 'number') {
      blockers.push({
        code: 'MISSING_TASK_FIELD',
        message: 'Task field "order" is required for a new task',
        section: 'tasks',
        entityId: snapshot.id,
      });
    }
    if (blockers.length === 0) {
      operations.push({
        kind: 'create',
        section: 'tasks',
        entityId: snapshot.id,
        after: snapshot,
      });
    }
    return { operations, blockers };
  }

  // ── Update ──────────────────────────────────────────────────────
  if (!live) {
    blockers.push({
      code: 'PATHWAY_STEP_TASK_NOT_FOUND',
      message: 'Pathway step task not found',
      section: 'tasks',
      ...(snapshot.id ? { entityId: snapshot.id } : {}),
    });
    return { operations, blockers };
  }

  if (snapshot.stepId && snapshot.stepId !== live.stepId) {
    blockers.push({
      code: 'PARENT_IMMUTABLE',
      message: 'A task cannot be moved to a different step',
      section: 'tasks',
      entityId: live.id,
    });
  }

  // Task order is not editable (decision 2). A changed order is blocked, never
  // silently dropped, and no move operation is emitted: order is not in the
  // config. A snapshot that omits order is treated as unchanged. No reorder
  // helper in this ticket.
  if (
    typeof args.snapshot.order === 'number' &&
    args.snapshot.order !== live.order
  ) {
    blockers.push({
      code: 'SIBLING_REORDER_NOT_SUPPORTED',
      message: `Task order cannot be changed in a task revision (live ${live.order}, draft ${args.snapshot.order})`,
      section: 'tasks',
      entityId: live.id,
    });
  }

  planTaskFields(live, snapshot, operations, blockers);
  return { operations, blockers };
}
