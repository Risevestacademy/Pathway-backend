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
 * - `quizId` is the parent FK and is not in the snapshot.
 * - `order` is carried for the defensive check only. It is not in the field
 *   config and is never written (see quiz-question.plan.ts).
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
};

export type LiveQuizQuestionForPlan = Pick<
  QuizQuestion,
  'id' | 'quizId' | 'prompt' | 'stepId' | 'order' | 'correctIndex'
> & {
  options: Pick<QuizOption, 'id' | 'text' | 'order'>[];
};
