import type { Prisma } from '../../../generated/prisma/client';
import type { ApplyResult, RevisionPlan } from '../../envelope/strategy.types';
import {
  CORRECT_INDEX_FIELD,
  QUIZ_QUESTION_FIELD_CONFIG,
} from './quiz-question.config';

const EDITABLE_FIELDS = new Set([
  ...QUIZ_QUESTION_FIELD_CONFIG.map((e) => e.field),
  CORRECT_INDEX_FIELD,
]);

export async function applyQuizQuestionPlan(
  tx: Prisma.TransactionClient,
  plan: RevisionPlan,
  contentId: string,
): Promise<ApplyResult> {
  const data: Record<string, unknown> = {};
  for (const op of plan.operations) {
    // Only editable fields are written, so order and quizId can never reach
    // the update
    if (
      op.section === 'quizQuestions' &&
      op.kind === 'update' &&
      op.field &&
      EDITABLE_FIELDS.has(op.field)
    ) {
      data[op.field] = op.after;
    }
  }

  if (Object.keys(data).length > 0)
    await tx.quizQuestion.update({ where: { id: contentId }, data });

  return { createdIds: new Map() };
}
