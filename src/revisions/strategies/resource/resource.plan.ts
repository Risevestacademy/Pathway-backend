import {
  isTempId,
  type PlanBlocker,
  type PlanOperation,
} from '../../envelope/strategy.types';
import {
  compareFields,
  missingRequiredFields,
} from '../../envelope/field-compare';
import { RESOURCE_FIELD_CONFIG } from './resource.config';
import type { LiveResourceForPlan, ResourceSnapshot } from './resource.types';

export function planResourceFields(
  live: LiveResourceForPlan,
  snapshot: ResourceSnapshot,
  operations: PlanOperation[],
  blockers: PlanBlocker[],
): void {
  for (const entry of missingRequiredFields(RESOURCE_FIELD_CONFIG, snapshot)) {
    blockers.push({
      code: 'MISSING_RESOURCE_FIELD',
      message: `Resource field "${entry.field}" is required`,
      section: 'resources',
      entityId: live.id,
    });
  }

  compareFields(RESOURCE_FIELD_CONFIG, live, snapshot, live.id, operations);
}

export function buildResourcePlan(args: {
  live: LiveResourceForPlan | null;
  snapshot: ResourceSnapshot;
}): { operations: PlanOperation[]; blockers: PlanBlocker[] } {
  const { live, snapshot } = args;
  const operations: PlanOperation[] = [];
  const blockers: PlanBlocker[] = [];

  // ── Delete ──────────────────────────────────────────────────────
  if (snapshot.deleted === true) {
    if (!live) {
      blockers.push({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Cannot delete a resource that does not exist',
        section: 'resources',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    // TODO: block on RESOURCE_USED_BY_STEPS when the advisory lands.
    operations.push({
      kind: 'delete',
      section: 'resources',
      entityId: live.id,
      before: live,
    });
    return { operations, blockers };
  }

  // ── Create ──────────────────────────────────────────────────────
  if (snapshot.id !== undefined && isTempId(snapshot.id)) {
    if (live) {
      blockers.push({
        code: 'RESOURCE_TEMP_ID_WITH_LIVE_ROW',
        message: 'A temp-id resource must not have a live row',
        section: 'resources',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    for (const entry of missingRequiredFields(
      RESOURCE_FIELD_CONFIG,
      snapshot,
    )) {
      blockers.push({
        code: 'MISSING_RESOURCE_FIELD',
        message: `Resource field "${entry.field}" is required`,
        section: 'resources',
        entityId: snapshot.id,
      });
    }
    if (blockers.length === 0) {
      operations.push({
        kind: 'create',
        section: 'resources',
        entityId: snapshot.id,
        after: snapshot,
      });
    }
    return { operations, blockers };
  }

  // ── Update ──────────────────────────────────────────────────────
  if (!live) {
    blockers.push({
      code: 'RESOURCE_NOT_FOUND',
      message: 'Resource not found',
      section: 'resources',
      ...(snapshot.id ? { entityId: snapshot.id } : {}),
    });
    return { operations, blockers };
  }

  planResourceFields(live, snapshot, operations, blockers);
  return { operations, blockers };
}
