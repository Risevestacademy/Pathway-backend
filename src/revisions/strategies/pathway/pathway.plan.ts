import {
  isTempId,
  type PlanBlocker,
  type PlanContext,
  type PlanOperation,
  type PlanSection,
} from '../../envelope/strategy.types';
import {
  compareFields,
  missingRequiredFields,
} from '../../envelope/field-compare';
import { PATHWAY_FIELD_CONFIG } from './pathway.config';
import type {
  LivePathwayChild,
  LivePathwayForPlan,
  PathwaySnapshot,
} from './pathway.types';

export function planPathwayFields(
  live: LivePathwayForPlan,
  snapshot: PathwaySnapshot,
  operations: PlanOperation[],
  blockers: PlanBlocker[],
): void {
  for (const entry of missingRequiredFields(PATHWAY_FIELD_CONFIG, snapshot)) {
    blockers.push({
      code: 'MISSING_PATHWAY_FIELD',
      message: `Pathway field "${entry.field}" is required`,
      section: 'pathway',
      entityId: live.id,
    });
  }

  compareFields(PATHWAY_FIELD_CONFIG, live, snapshot, live.id, operations);
}

function planReorderChildren(args: {
  liveChildren: readonly LivePathwayChild[];
  snapOrder: readonly string[];
  pathwayId: string;
  section: Extract<PlanSection, 'stages' | 'steps'>;
  mismatchCode: 'STAGE_ORDER_MISMATCH' | 'STEP_ORDER_MISMATCH';
  mismatchMessage: string;
  operations: PlanOperation[];
  blockers: PlanBlocker[];
}): void {
  const {
    liveChildren,
    snapOrder,
    pathwayId,
    section,
    mismatchCode,
    mismatchMessage,
    operations,
    blockers,
  } = args;

  const liveIds = new Set(liveChildren.map((c) => c.id));
  const snapIds = new Set(snapOrder);

  // Must be an exact permutation (no duplicates, no missing IDs, no extra IDs).
  if (
    snapOrder.length !== liveIds.size ||
    liveIds.size !== snapIds.size ||
    ![...liveIds].every((id) => snapIds.has(id))
  ) {
    blockers.push({
      code: mismatchCode,
      message: mismatchMessage,
      section,
      entityId: pathwayId,
    });
    return;
  }

  const liveById = new Map(liveChildren.map((c) => [c.id, c]));
  snapOrder.forEach((childId, newIndex) => {
    const live = liveById.get(childId)!;
    const newOrder = newIndex + 1; // 1-based, matching schema Int order
    if (live.order !== newOrder) {
      // `label` carries the live entity title so `diff` can render `MovedEntity.title`
      // without needing live DB state.
      operations.push({
        kind: 'move',
        section,
        entityId: childId,
        parentId: pathwayId,
        before: live.order,
        after: newOrder,
        label: live.title,
      });
    }
  });
}

export function buildPathwayPlan(args: {
  live: LivePathwayForPlan | null;
  snapshot: PathwaySnapshot;
  context?: PlanContext;
  careerIdFromCtx?: string;
}): { operations: PlanOperation[]; blockers: PlanBlocker[] } {
  const { live, snapshot, context } = args;
  const ctxCareerId =
    args.careerIdFromCtx ??
    (context?.contextType === 'CAREER' ? context.contextId : undefined);
  const operations: PlanOperation[] = [];
  const blockers: PlanBlocker[] = [];

  // ── Delete ──────────────────────────────────────────────────────
  if (snapshot.deleted === true) {
    if (!live) {
      blockers.push({
        code: 'PATHWAY_NOT_FOUND',
        message: 'Cannot delete a pathway that does not exist',
        section: 'pathway',
        ...(snapshot.id ? { entityId: snapshot.id } : {}),
      });
      return { operations, blockers };
    }
    if (
      context?.contextType === 'CAREER' &&
      live.careerId !== context.contextId
    ) {
      blockers.push({
        code: 'PATHWAY_CAREER_MISMATCH',
        message:
          'Pathway does not belong to the career this session was opened for',
        section: 'pathway',
        entityId: live.id,
      });
      return { operations, blockers };
    }
    if (live.stageCount > 0) {
      blockers.push({
        code: 'PATHWAY_HAS_STAGES',
        message: `Cannot delete a pathway with ${live.stageCount} stage(s); delete them first`,
        section: 'pathway',
        entityId: live.id,
        entityTitle: live.title,
      });
      return { operations, blockers };
    }
    operations.push({
      kind: 'delete',
      section: 'pathway',
      entityId: live.id,
      before: live,
    });
    return { operations, blockers };
  }

  // ── Create ──────────────────────────────────────────────────────
  if (snapshot.id !== undefined && isTempId(snapshot.id)) {
    if (live) {
      blockers.push({
        code: 'PATHWAY_TEMP_ID_WITH_LIVE_ROW',
        message: 'A temp-id pathway must not have a live row',
        section: 'pathway',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    if (!snapshot.careerId && !ctxCareerId) {
      blockers.push({
        code: 'MISSING_PARENT',
        message: 'A new pathway requires a careerId',
        section: 'pathway',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    for (const entry of missingRequiredFields(PATHWAY_FIELD_CONFIG, snapshot)) {
      blockers.push({
        code: 'MISSING_PATHWAY_FIELD',
        message: `Pathway field "${entry.field}" is required`,
        section: 'pathway',
        entityId: snapshot.id,
      });
    }
    if (blockers.length === 0) {
      operations.push({
        kind: 'create',
        section: 'pathway',
        entityId: snapshot.id,
        after: snapshot,
      });
    }
    return { operations, blockers };
  }

  // ── Update (+ optional reorder) ─────────────────────────────────
  if (!live) {
    blockers.push({
      code: 'PATHWAY_NOT_FOUND',
      message: 'Pathway not found',
      section: 'pathway',
      ...(snapshot.id ? { entityId: snapshot.id } : {}),
    });
    return { operations, blockers };
  }

  if (
    context?.contextType === 'CAREER' &&
    live.careerId !== context.contextId
  ) {
    blockers.push({
      code: 'PATHWAY_CAREER_MISMATCH',
      message:
        'Pathway does not belong to the career this session was opened for',
      section: 'pathway',
      entityId: live.id,
    });
  }

  if (snapshot.careerId && snapshot.careerId !== live.careerId) {
    blockers.push({
      code: 'PARENT_IMMUTABLE',
      message: 'A pathway cannot be moved to a different career',
      section: 'pathway',
      entityId: live.id,
    });
    return { operations, blockers };
  }

  planPathwayFields(live, snapshot, operations, blockers);

  if (snapshot.stageOrder !== undefined) {
    planReorderChildren({
      liveChildren: live.stages,
      snapOrder: snapshot.stageOrder,
      pathwayId: live.id,
      section: 'stages',
      mismatchCode: 'STAGE_ORDER_MISMATCH',
      mismatchMessage:
        "The stage order must include exactly the pathway's existing stages; add or remove via stage revisions",
      operations,
      blockers,
    });
  }

  if (snapshot.stepOrder !== undefined) {
    planReorderChildren({
      liveChildren: live.steps,
      snapOrder: snapshot.stepOrder,
      pathwayId: live.id,
      section: 'steps',
      mismatchCode: 'STEP_ORDER_MISMATCH',
      mismatchMessage:
        "The step order must include exactly the pathway's existing steps; add or remove via step revisions",
      operations,
      blockers,
    });
  }

  return { operations, blockers };
}
