import {
  isTempId,
  type PlanBlocker,
  type PlanContext,
  type PlanOperation,
} from '../../envelope/strategy.types';
import {
  compareFields,
  missingRequiredFields,
} from '../../envelope/field-compare';
import { PATHWAY_FIELD_CONFIG } from './pathway.config';
import type { LivePathwayForPlan, PathwaySnapshot } from './pathway.types';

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

  // ── Update ──────────────────────────────────────────────────────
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
  return { operations, blockers };
}
