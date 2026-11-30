import type { PlanBlocker, PlanOperation } from '../../envelope/strategy.types';
import {
  compareFields,
  missingRequiredFields,
} from '../../envelope/field-compare';
import {
  CORRECT_INDEX_FIELD,
  CORRECT_INDEX_LABEL,
  OPTION_ORDER_FIELD,
  OPTION_TEXT_FIELD,
  QUIZ_QUESTION_FIELD_CONFIG,
} from './quiz-question.config';
import type {
  LiveQuizQuestionForPlan,
  QuizQuestionSnapshot,
} from './quiz-question.types';

export function planQuizQuestionFields(
  live: LiveQuizQuestionForPlan,
  snapshot: QuizQuestionSnapshot,
  operations: PlanOperation[],
  blockers: PlanBlocker[],
): void {
  for (const entry of missingRequiredFields(
    QUIZ_QUESTION_FIELD_CONFIG,
    snapshot,
  )) {
    blockers.push({
      code: 'MISSING_QUIZ_QUESTION_FIELD',
      message: `Quiz question field "${entry.field}" is required`,
      section: 'quizQuestions',
      entityId: live.id,
    });
  }

  compareFields(
    QUIZ_QUESTION_FIELD_CONFIG,
    live,
    snapshot,
    live.id,
    operations,
  );
}

/**
 * The answer key. A change emits an update with no `before`, so the old answer
 * is never carried. `after` holds the new answer only because `apply` receives
 * the plan and not the snapshot; plans never leave the server, and the diff
 * renders this change without either value (see quiz-question.diff.ts).
 */
export function planCorrectIndex(
  live: LiveQuizQuestionForPlan,
  snapshot: QuizQuestionSnapshot,
  operations: PlanOperation[],
): void {
  if (!Number.isInteger(snapshot.correctIndex)) return;

  if (snapshot.correctIndex === live.correctIndex) return;

  operations.push({
    kind: 'update',
    section: 'quizQuestions',
    entityId: live.id,
    field: CORRECT_INDEX_FIELD,
    label: CORRECT_INDEX_LABEL,
    after: snapshot.correctIndex,
  });
}

// Option ops carry the question id as parentId; question ops have none
export const isOptionOperation = (op: PlanOperation): boolean =>
  op.parentId !== undefined;

/**
 * Options, in the style of career's planSkills with text and order as the
 * payload: no id is a create, a live id is an update per changed field, and a
 * live option missing from the snapshot is a delete. An id that isn't one of
 * this question's options is blocked, never dropped.
 *
 * A new option sent as `new-<n>` needs { path: 'options[].id', kind: 'scalar' }
 * in tempIdFields. That arrives with question creation.
 */
export function planQuizOptions(
  live: LiveQuizQuestionForPlan,
  snapshot: QuizQuestionSnapshot,
  operations: PlanOperation[],
  blockers: PlanBlocker[],
): void {
  if (!Array.isArray(snapshot.options)) return;

  const liveOptions = new Map(live.options.map((o) => [o.id, o]));
  const keptIds = new Set<string>();

  for (const option of snapshot.options) {
    if (option.id === undefined) {
      operations.push({
        kind: 'create',
        section: 'quizQuestions',
        parentId: live.id,
        after: { text: option.text, order: option.order },
      });
      continue;
    }

    const current = liveOptions.get(option.id);
    if (!current) {
      blockers.push({
        code: 'UNKNOWN_QUIZ_OPTION',
        message: `Option ${option.id} is not an option of this question`,
        section: 'quizQuestions',
        entityId: option.id,
      });
      continue;
    }

    keptIds.add(option.id);
    for (const field of [OPTION_TEXT_FIELD, OPTION_ORDER_FIELD] as const) {
      if (current[field] === option[field]) continue;

      operations.push({
        kind: 'update',
        section: 'quizQuestions',
        entityId: option.id,
        parentId: live.id,
        field,
        before: current[field],
        after: option[field],
      });
    }
  }

  for (const option of live.options) {
    if (keptIds.has(option.id)) continue;

    operations.push({
      kind: 'delete',
      section: 'quizQuestions',
      entityId: option.id,
      parentId: live.id,
      before: { text: option.text, order: option.order },
    });
  }
}

export function buildQuizQuestionPlan(args: {
  live: LiveQuizQuestionForPlan;
  snapshot: QuizQuestionSnapshot;
}): { operations: PlanOperation[]; blockers: PlanBlocker[] } {
  const operations: PlanOperation[] = [];
  const blockers: PlanBlocker[] = [];

  // An order edit is blocked, never silently dropped. A snapshot that omits
  // order is treated as unchanged, like any other field.
  if (
    typeof args.snapshot.order === 'number' &&
    args.snapshot.order !== args.live.order
  ) {
    blockers.push({
      code: 'SIBLING_REORDER_NOT_SUPPORTED',
      message: `Question order cannot be changed in a question revision (live ${args.live.order}, draft ${args.snapshot.order})`,
      section: 'quizQuestions',
      entityId: args.live.id,
    });
  }

  planQuizQuestionFields(args.live, args.snapshot, operations, blockers);
  planCorrectIndex(args.live, args.snapshot, operations);
  planQuizOptions(args.live, args.snapshot, operations, blockers);
  return { operations, blockers };
}
