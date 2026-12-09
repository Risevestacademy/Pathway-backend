import {
  isTempId,
  type PlanBlocker,
  type PlanOperation,
} from '../../envelope/strategy.types';
import {
  compareFields,
  missingRequiredFields,
} from '../../envelope/field-compare';
import { SOURCE_FIELD_CONFIG } from './source.config';
import type { LiveSourceForPlan, SourceSnapshot } from './source.types';

export function planSourceFields(
  live: LiveSourceForPlan,
  snapshot: SourceSnapshot,
  operations: PlanOperation[],
  blockers: PlanBlocker[],
): void {
  for (const entry of missingRequiredFields(SOURCE_FIELD_CONFIG, snapshot)) {
    blockers.push({
      code: 'MISSING_SOURCE_FIELD',
      message: `Source field "${entry.field}" is required`,
      section: 'sources',
      entityId: live.id,
    });
  }

  compareFields(SOURCE_FIELD_CONFIG, live, snapshot, live.id, operations);
}

export function buildSourcePlan(args: {
  live: LiveSourceForPlan | null;
  snapshot: SourceSnapshot;
}): { operations: PlanOperation[]; blockers: PlanBlocker[] } {
  const { live, snapshot } = args;
  const operations: PlanOperation[] = [];
  const blockers: PlanBlocker[] = [];

  // ── Delete ──────────────────────────────────────────────────────
  if (snapshot.deleted === true) {
    if (!live) {
      blockers.push({
        code: 'SOURCE_NOT_FOUND',
        message: 'Cannot delete a source that does not exist',
        section: 'sources',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    // TODO: block on SOURCE_USED_BY_OUTLOOK when the advisory lands.
    operations.push({
      kind: 'delete',
      section: 'sources',
      entityId: live.id,
      before: live,
    });
    return { operations, blockers };
  }

  // ── Create ──────────────────────────────────────────────────────
  if (snapshot.id !== undefined && isTempId(snapshot.id)) {
    if (live) {
      blockers.push({
        code: 'SOURCE_TEMP_ID_WITH_LIVE_ROW',
        message: 'A temp-id source must not have a live row',
        section: 'sources',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    for (const entry of missingRequiredFields(SOURCE_FIELD_CONFIG, snapshot)) {
      blockers.push({
        code: 'MISSING_SOURCE_FIELD',
        message: `Source field "${entry.field}" is required`,
        section: 'sources',
        entityId: snapshot.id,
      });
    }
    if (blockers.length === 0) {
      operations.push({
        kind: 'create',
        section: 'sources',
        entityId: snapshot.id,
        after: snapshot,
      });
    }
    return { operations, blockers };
  }

  // ── Update ──────────────────────────────────────────────────────
  if (!live) {
    blockers.push({
      code: 'SOURCE_NOT_FOUND',
      message: 'Source not found',
      section: 'sources',
      ...(snapshot.id ? { entityId: snapshot.id } : {}),
    });
    return { operations, blockers };
  }

  planSourceFields(live, snapshot, operations, blockers);
  return { operations, blockers };
}
