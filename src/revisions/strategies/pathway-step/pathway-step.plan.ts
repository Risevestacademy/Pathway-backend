import {
  isTempId,
  type PlanBlocker,
  type PlanOperation,
} from '../../envelope/strategy.types';
import {
  compareFields,
  compareLinkSet,
  missingRequiredFields,
  type FieldConfigEntry,
} from '../../envelope/field-compare';
import { PATHWAY_STEP_FIELD_CONFIG } from './pathway-step.config';
import type {
  LivePathwayStepForPlan,
  PathwayStepSnapshot,
} from './pathway-step.types';

const STEP_SKILLS: FieldConfigEntry = {
  field: 'skillIds',
  kind: 'link-set',
  section: 'stepSkills',
  label: 'Skills',
  linkLive: 'skills',
  linkSnapshot: 'skillIds',
};

// the link carries no payload in v1, so this is a
// plain link-set. A link created by a revision has a null usageNote, and
// unlinking then re-linking a resource loses its note.

const STEP_RESOURCES: FieldConfigEntry = {
  field: 'resourceIds',
  kind: 'link-set',
  section: 'stepResources',
  label: 'Resources',
  linkLive: 'resources',
  linkSnapshot: 'resourceIds',
};

export function planStepFields(
  live: LivePathwayStepForPlan,
  snapshot: PathwayStepSnapshot,
  operations: PlanOperation[],
  blockers: PlanBlocker[],
): void {
  for (const entry of missingRequiredFields(
    PATHWAY_STEP_FIELD_CONFIG,
    snapshot,
  )) {
    blockers.push({
      code: 'MISSING_STEP_FIELD',
      message: `Step field "${entry.field}" is required`,
      section: 'steps',
      entityId: live.id,
    });
  }

  compareFields(PATHWAY_STEP_FIELD_CONFIG, live, snapshot, live.id, operations);
}

export function planStepSkills(
  live: LivePathwayStepForPlan,
  snapshot: PathwayStepSnapshot,
  operations: PlanOperation[],
): void {
  compareLinkSet(STEP_SKILLS, live, snapshot, live.id, operations, false);
}

export function planStepResources(
  live: LivePathwayStepForPlan,
  snapshot: PathwayStepSnapshot,
  operations: PlanOperation[],
): void {
  compareLinkSet(STEP_RESOURCES, live, snapshot, live.id, operations, false);
}

export function buildStepPlan(args: {
  live: LivePathwayStepForPlan | null;
  snapshot: PathwayStepSnapshot;
  pathwayIdFromCtx?: string;
}): { operations: PlanOperation[]; blockers: PlanBlocker[] } {
  const { live, snapshot } = args;
  const operations: PlanOperation[] = [];
  const blockers: PlanBlocker[] = [];

  // ── Delete ──────────────────────────────────────────────────────
  if (snapshot.deleted === true) {
    if (!live) {
      blockers.push({
        code: 'PATHWAY_STEP_NOT_FOUND',
        message: 'Cannot delete a pathway step that does not exist',
        section: 'steps',
        ...(snapshot.id ? { entityId: snapshot.id } : {}),
      });
      return { operations, blockers };
    }
    if (live.progressCount > 0) {
      blockers.push({
        code: 'STEP_HAS_PROGRESS',
        message: `Cannot delete a step with ${live.progressCount} learner${live.progressCount === 1 ? '' : 's'} in progress`,
        section: 'steps',
        entityId: live.id,
        entityTitle: live.title,
        learnersAffected: live.progressCount,
      });
    }
    if (live.taskCount > 0) {
      blockers.push({
        code: 'STEP_HAS_TASKS',
        message: `Cannot delete a step with ${live.taskCount} task${live.taskCount === 1 ? '' : 's'}; delete the tasks first`,
        section: 'steps',
        entityId: live.id,
        entityTitle: live.title,
      });
    }
    if (blockers.length === 0) {
      operations.push({
        kind: 'delete',
        section: 'steps',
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
        code: 'PATHWAY_STEP_TEMP_ID_WITH_LIVE_ROW',
        message: 'A temp-id step must not have a live row',
        section: 'steps',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    const parentId = snapshot.pathwayId ?? args.pathwayIdFromCtx;
    if (!parentId) {
      blockers.push({
        code: 'MISSING_PARENT',
        message: 'A new step requires a pathwayId',
        section: 'steps',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    if (
      !isTempId(parentId) &&
      snapshot.pathwayId &&
      args.pathwayIdFromCtx !== undefined &&
      snapshot.pathwayId !== args.pathwayIdFromCtx
    ) {
      blockers.push({
        code: 'PARENT_MISMATCH',
        message: "The step's pathwayId does not match the session's pathway",
        section: 'steps',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    for (const entry of missingRequiredFields(
      PATHWAY_STEP_FIELD_CONFIG,
      snapshot,
    )) {
      blockers.push({
        code: 'MISSING_STEP_FIELD',
        message: `Step field "${entry.field}" is required`,
        section: 'steps',
        entityId: snapshot.id,
      });
    }
    // `order` is required on create (not in field config because update blocks
    // reorders). The frontend computes max + 1 from existing steps; if omitted,
    // block with MISSING_STEP_FIELD rather than guessing in apply.
    if (typeof snapshot.order !== 'number') {
      blockers.push({
        code: 'MISSING_STEP_FIELD',
        message: 'Step field "order" is required for a new step',
        section: 'steps',
        entityId: snapshot.id,
      });
    }
    if (blockers.length === 0) {
      operations.push({
        kind: 'create',
        section: 'steps',
        entityId: snapshot.id,
        after: snapshot,
      });
    }
    return { operations, blockers };
  }

  // ── Update ──────────────────────────────────────────────────────
  if (!live) {
    blockers.push({
      code: 'PATHWAY_STEP_NOT_FOUND',
      message: 'Pathway step not found',
      section: 'steps',
      ...(snapshot.id ? { entityId: snapshot.id } : {}),
    });
    return { operations, blockers };
  }

  if (snapshot.pathwayId && snapshot.pathwayId !== live.pathwayId) {
    blockers.push({
      code: 'PARENT_IMMUTABLE',
      message: 'A step cannot be moved to a different pathway',
      section: 'steps',
      entityId: live.id,
    });
  }

  // Step order is not editable. A changed order is blocked, never
  // silently dropped, and no move operation is emitted: order is not in the
  // config. A snapshot that omits order is treated as unchanged.
  if (typeof snapshot.order === 'number' && snapshot.order !== live.order) {
    blockers.push({
      code: 'SIBLING_REORDER_NOT_SUPPORTED',
      message: `Step order cannot be changed in a step revision (live ${live.order}, draft ${snapshot.order})`,
      section: 'steps',
      entityId: live.id,
    });
  }

  planStepFields(live, snapshot, operations, blockers);
  planStepSkills(live, snapshot, operations);
  planStepResources(live, snapshot, operations);
  return { operations, blockers };
}
