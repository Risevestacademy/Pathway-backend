import type {
  QuizOption,
  QuizQuestion,
} from '../../../generated/prisma/client';

export const QUIZ_QUESTION_SNAPSHOT_SCHEMA_VERSION = 1 as const;

export type QuizOptionSnapshot = {
  id?: string;
  text: string;
  order: number;
};

/**
 * The editable part of a question, its answer key and its options.
 *
 * - `quizId` is the parent FK; omitted on create (derived via `stageId`),
 *   optional/immutable on update.
 * - `stageId` identifies the owning stage on create so `apply` can find-or-create
 *   the `StageQuiz` row.
 * - `order` is required on create and carried for the defensive check on update.
 *   It is not in the field config and is never updated in place.
 * - `correctIndex` is the `order` of the correct option. It is the answer key:
 *   it must never reach a reviewer (see quiz-question.plan.ts and
 *   quiz-question.diff.ts).
 * - `options` is the whole list, so a reorder is fully described. An option
 *   without an `id` is new. Unlike question order, option order is editable.
 */
export type QuizQuestionSnapshot = {
  schemaVersion: typeof QUIZ_QUESTION_SNAPSHOT_SCHEMA_VERSION;
  prompt: string;
  stepId: string | null;
  order: number;
  correctIndex: number;
  options: QuizOptionSnapshot[];
  /** Present on a create: the temp ID (`new-<n>`). Absent on an update. */
  id?: string;
  /** Parent quiz FK on update (not editable). Omitted on create. */
  quizId?: string;
  /** Owning stage FK on create (used to find-or-create `StageQuiz`). */
  stageId?: string;
  /** Present on a delete: true. Absent otherwise. */
  deleted?: boolean;
};

export type LiveQuizQuestionForPlan = Pick<
  QuizQuestion,
  'id' | 'quizId' | 'prompt' | 'stepId' | 'order' | 'correctIndex'
> & {
  options: Pick<QuizOption, 'id' | 'text' | 'order'>[];
  /** Number of QuizAttempt rows for this question's parent StageQuiz. */
  attemptCount: number;
};
