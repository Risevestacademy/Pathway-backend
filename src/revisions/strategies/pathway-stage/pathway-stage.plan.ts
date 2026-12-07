import {
  isTempId,
  type PlanBlocker,
  type PlanOperation,
} from '../../envelope/strategy.types';
import {
  compareFields,
  missingRequiredFields,
} from '../../envelope/field-compare';
import { PATHWAY_STAGE_FIELD_CONFIG } from './pathway-stage.config';
import type {
  LivePathwayStageForPlan,
  PathwayStageSnapshot,
} from './pathway-stage.types';

export function planStageFields(
  live: LivePathwayStageForPlan,
  snapshot: PathwayStageSnapshot,
  operations: PlanOperation[],
  blockers: PlanBlocker[],
): void {
  for (const entry of missingRequiredFields(
    PATHWAY_STAGE_FIELD_CONFIG,
    snapshot,
  )) {
    blockers.push({
      code: 'MISSING_STAGE_FIELD',
      message: `Stage field "${entry.field}" is required`,
      section: 'stages',
      entityId: live.id,
    });
  }

  compareFields(
    PATHWAY_STAGE_FIELD_CONFIG,
    live,
    snapshot,
    live.id,
    operations,
  );
}

export function buildStagePlan(args: {
  live: LivePathwayStageForPlan | null;
  snapshot: PathwayStageSnapshot;
  pathwayIdFromCtx?: string;
}): { operations: PlanOperation[]; blockers: PlanBlocker[] } {
  const { live, snapshot } = args;
  const operations: PlanOperation[] = [];
  const blockers: PlanBlocker[] = [];

  // ── Delete ──────────────────────────────────────────────────────
  if (snapshot.deleted === true) {
    if (!live) {
      blockers.push({
        code: 'PATHWAY_STAGE_NOT_FOUND',
        message: 'Cannot delete a pathway stage that does not exist',
        section: 'stages',
        ...(snapshot.id ? { entityId: snapshot.id } : {}),
      });
      return { operations, blockers };
    }
    if (live.stepCount > 0) {
      blockers.push({
        code: 'STAGE_HAS_STEPS',
        message: `Cannot delete a stage with ${live.stepCount} step${live.stepCount === 1 ? '' : 's'}; move or delete them first`,
        section: 'stages',
        entityId: live.id,
        entityTitle: live.title,
        learnersAffected: live.stepCount,
      });
    }
    if (live.hasQuiz) {
      blockers.push({
        code: 'STAGE_HAS_QUIZ',
        message: 'Cannot delete a stage with a quiz; delete the quiz first',
        section: 'stages',
        entityId: live.id,
        entityTitle: live.title,
      });
    }
    if (blockers.length === 0) {
      operations.push({
        kind: 'delete',
        section: 'stages',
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
        code: 'PATHWAY_STAGE_TEMP_ID_WITH_LIVE_ROW',
        message: 'A temp-id stage must not have a live row',
        section: 'stages',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    const parentId = snapshot.pathwayId ?? args.pathwayIdFromCtx;
    if (!parentId) {
      blockers.push({
        code: 'MISSING_PARENT',
        message: 'A new stage requires a pathwayId',
        section: 'stages',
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
        message: "The stage's pathwayId does not match the session's pathway",
        section: 'stages',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    for (const entry of missingRequiredFields(
      PATHWAY_STAGE_FIELD_CONFIG,
      snapshot,
    )) {
      blockers.push({
        code: 'MISSING_STAGE_FIELD',
        message: `Stage field "${entry.field}" is required`,
        section: 'stages',
        entityId: snapshot.id,
      });
    }
    // `order` is required on create (not in field config because update blocks
    // reorders). The frontend computes max + 1 from existing stages; if omitted,
    // block with MISSING_STAGE_FIELD rather than guessing in apply.
    if (typeof snapshot.order !== 'number') {
      blockers.push({
        code: 'MISSING_STAGE_FIELD',
        message: 'Stage field "order" is required for a new stage',
        section: 'stages',
        entityId: snapshot.id,
      });
    }
    if (blockers.length === 0) {
      operations.push({
        kind: 'create',
        section: 'stages',
        entityId: snapshot.id,
        after: snapshot,
      });
    }
    return { operations, blockers };
  }

  // ── Update ──────────────────────────────────────────────────────
  if (!live) {
    blockers.push({
      code: 'PATHWAY_STAGE_NOT_FOUND',
      message: 'Pathway stage not found',
      section: 'stages',
      ...(snapshot.id ? { entityId: snapshot.id } : {}),
    });
    return { operations, blockers };
  }

  if (snapshot.pathwayId && snapshot.pathwayId !== live.pathwayId) {
    blockers.push({
      code: 'PARENT_IMMUTABLE',
      message: 'A stage cannot be moved to a different pathway',
      section: 'stages',
      entityId: live.id,
    });
  }

  // An order edit is blocked, never silently dropped. No move operation is
  // emitted: order is not in the config, so compareFields cannot produce one.
  // A snapshot that omits order is treated as unchanged, like any other field.
  if (typeof snapshot.order === 'number' && snapshot.order !== live.order) {
    blockers.push({
      code: 'SIBLING_REORDER_NOT_SUPPORTED',
      message: `Stage order cannot be changed in a stage revision (live ${live.order}, draft ${snapshot.order})`,
      section: 'stages',
      entityId: live.id,
    });
  }

  planStageFields(live, snapshot, operations, blockers);
  return { operations, blockers };
}
