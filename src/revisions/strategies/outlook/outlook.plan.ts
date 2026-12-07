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
import { OUTLOOK_FIELD_CONFIG } from './outlook.config';
import type { LiveOutlookForPlan, OutlookSnapshot } from './outlook.types';

export function planOutlookFields(
  live: LiveOutlookForPlan,
  snapshot: OutlookSnapshot,
  operations: PlanOperation[],
  blockers: PlanBlocker[],
): void {
  for (const entry of missingRequiredFields(OUTLOOK_FIELD_CONFIG, snapshot)) {
    blockers.push({
      code: 'MISSING_OUTLOOK_FIELD',
      message: `Outlook field "${entry.field}" is required`,
      section: 'outlook',
      entityId: live.id,
    });
  }

  compareFields(OUTLOOK_FIELD_CONFIG, live, snapshot, live.id, operations);
}

export function buildOutlookPlan(args: {
  live: LiveOutlookForPlan | null;
  snapshot: OutlookSnapshot;
  careerId?: string;
  context?: PlanContext;
  careerIdFromCtx?: string;
}): { operations: PlanOperation[]; blockers: PlanBlocker[] } {
  const { live, snapshot, context } = args;
  const ctxCareerId =
    args.careerIdFromCtx ??
    args.careerId ??
    (context?.contextType === 'CAREER' ? context.contextId : undefined);
  const operations: PlanOperation[] = [];
  const blockers: PlanBlocker[] = [];

  // ── Delete ──────────────────────────────────────────────────────
  if (snapshot.deleted === true) {
    if (!live) {
      blockers.push({
        code: 'OUTLOOK_NOT_FOUND',
        message: 'Cannot delete an outlook row that does not exist',
        section: 'outlook',
        ...(snapshot.id ? { entityId: snapshot.id } : {}),
      });
      return { operations, blockers };
    }
    if (ctxCareerId !== undefined && live.careerId !== ctxCareerId) {
      blockers.push({
        code: 'OUTLOOK_CAREER_MISMATCH',
        message: 'This outlook row belongs to a different career',
        section: 'outlook',
        entityId: live.id,
      });
      return { operations, blockers };
    }
    operations.push({
      kind: 'delete',
      section: 'outlook',
      entityId: live.id,
      before: live,
    });
    return { operations, blockers };
  }

  // ── Create ──────────────────────────────────────────────────────
  if (snapshot.id !== undefined && isTempId(snapshot.id)) {
    if (live) {
      blockers.push({
        code: 'OUTLOOK_TEMP_ID_WITH_LIVE_ROW',
        message: 'A temp-id outlook row must not have a live row',
        section: 'outlook',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    if (!snapshot.careerId && !ctxCareerId) {
      blockers.push({
        code: 'MISSING_PARENT',
        message: 'A new outlook row requires a careerId',
        section: 'outlook',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    for (const entry of missingRequiredFields(OUTLOOK_FIELD_CONFIG, snapshot)) {
      blockers.push({
        code: 'MISSING_OUTLOOK_FIELD',
        message: `Outlook field "${entry.field}" is required`,
        section: 'outlook',
        entityId: snapshot.id,
      });
    }
    if (blockers.length === 0) {
      operations.push({
        kind: 'create',
        section: 'outlook',
        entityId: snapshot.id,
        after: snapshot,
      });
    }
    return { operations, blockers };
  }

  // ── Update ──────────────────────────────────────────────────────
  if (!live) {
    blockers.push({
      code: 'OUTLOOK_NOT_FOUND',
      message: 'Outlook not found',
      section: 'outlook',
      ...(snapshot.id ? { entityId: snapshot.id } : {}),
    });
    return { operations, blockers };
  }

  if (ctxCareerId !== undefined && live.careerId !== ctxCareerId) {
    blockers.push({
      code: 'OUTLOOK_CAREER_MISMATCH',
      message: 'This outlook row belongs to a different career',
      section: 'outlook',
      entityId: live.id,
    });
  }

  if (snapshot.careerId && snapshot.careerId !== live.careerId) {
    blockers.push({
      code: 'PARENT_IMMUTABLE',
      message: 'An outlook row cannot be moved to a different career',
      section: 'outlook',
      entityId: live.id,
    });
    return { operations, blockers };
  }

  planOutlookFields(live, snapshot, operations, blockers);
  return { operations, blockers };
}
