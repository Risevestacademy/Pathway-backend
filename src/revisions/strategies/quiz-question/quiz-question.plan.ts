import type { PlanBlocker, PlanOperation } from '../../envelope/strategy.types';
import {
  compareFields,
  missingRequiredFields,
} from '../../envelope/field-compare';
import {
  CORRECT_INDEX_FIELD,
  CORRECT_INDEX_LABEL,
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
  return { operations, blockers };
}
