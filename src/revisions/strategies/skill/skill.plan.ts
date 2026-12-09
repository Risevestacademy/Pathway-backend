import {
  isTempId,
  type PlanBlocker,
  type PlanOperation,
} from '../../envelope/strategy.types';
import {
  compareFields,
  missingRequiredFields,
} from '../../envelope/field-compare';
import { SKILL_FIELD_CONFIG } from './skill.config';
import type { LiveSkillForPlan, SkillSnapshot } from './skill.types';

export function planSkillFields(
  live: LiveSkillForPlan,
  snapshot: SkillSnapshot,
  operations: PlanOperation[],
  blockers: PlanBlocker[],
): void {
  for (const entry of missingRequiredFields(SKILL_FIELD_CONFIG, snapshot)) {
    blockers.push({
      code: 'MISSING_SKILL_FIELD',
      message: `Skill field "${entry.field}" is required`,
      section: 'skills',
      entityId: live.id,
    });
  }

  compareFields(SKILL_FIELD_CONFIG, live, snapshot, live.id, operations);
}

export function buildSkillPlan(args: {
  live: LiveSkillForPlan | null;
  snapshot: SkillSnapshot;
}): { operations: PlanOperation[]; blockers: PlanBlocker[] } {
  const { live, snapshot } = args;
  const operations: PlanOperation[] = [];
  const blockers: PlanBlocker[] = [];

  // ── Delete ──────────────────────────────────────────────────────
  if (snapshot.deleted === true) {
    if (!live) {
      blockers.push({
        code: 'SKILL_NOT_FOUND',
        message: 'Cannot delete a skill that does not exist',
        section: 'skills',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    // TODO: block on SKILL_USED_BY_CAREERS when the advisory lands.
    operations.push({
      kind: 'delete',
      section: 'skills',
      entityId: live.id,
      before: live,
    });
    return { operations, blockers };
  }

  // ── Create ──────────────────────────────────────────────────────
  if (snapshot.id !== undefined && isTempId(snapshot.id)) {
    if (live) {
      blockers.push({
        code: 'SKILL_TEMP_ID_WITH_LIVE_ROW',
        message: 'A temp-id skill must not have a live row',
        section: 'skills',
        entityId: snapshot.id,
      });
      return { operations, blockers };
    }
    for (const entry of missingRequiredFields(SKILL_FIELD_CONFIG, snapshot)) {
      blockers.push({
        code: 'MISSING_SKILL_FIELD',
        message: `Skill field "${entry.field}" is required`,
        section: 'skills',
        entityId: snapshot.id,
      });
    }
    if (blockers.length === 0) {
      operations.push({
        kind: 'create',
        section: 'skills',
        entityId: snapshot.id,
        after: snapshot,
      });
    }
    return { operations, blockers };
  }

  // ── Update ──────────────────────────────────────────────────────
  if (!live) {
    blockers.push({
      code: 'SKILL_NOT_FOUND',
      message: 'Skill not found',
      section: 'skills',
      ...(snapshot.id ? { entityId: snapshot.id } : {}),
    });
    return { operations, blockers };
  }

  planSkillFields(live, snapshot, operations, blockers);
  return { operations, blockers };
}
