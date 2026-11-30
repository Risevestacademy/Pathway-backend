import type { Prisma } from '../../../generated/prisma/client';
import { reorderWithOffset } from '../../envelope/reorder';
import type {
  ApplyResult,
  PlanOperation,
  RevisionPlan,
} from '../../envelope/strategy.types';
import {
  CORRECT_INDEX_FIELD,
  OPTION_ORDER_FIELD,
  OPTION_TEXT_FIELD,
  QUIZ_QUESTION_FIELD_CONFIG,
} from './quiz-question.config';
import { isOptionOperation } from './quiz-question.plan';

const EDITABLE_FIELDS = new Set([
  ...QUIZ_QUESTION_FIELD_CONFIG.map((e) => e.field),
  CORRECT_INDEX_FIELD,
]);

type OptionPayload = { text: string; order: number };

// Deletes free their orders, reorders move under the unique key, then creates
// take the orders left free
async function applyOptionOperations(
  tx: Prisma.TransactionClient,
  operations: PlanOperation[],
  contentId: string,
): Promise<void> {
  const ofKind = (kind: PlanOperation['kind'], field?: string) =>
    operations.filter(
      (op) =>
        op.section === 'quizQuestions' &&
        isOptionOperation(op) &&
        op.kind === kind &&
        (field === undefined || op.field === field),
    );

  for (const op of ofKind('delete'))
    await tx.quizOption.delete({ where: { id: op.entityId } });

  await reorderWithOffset(
    ofKind('update', OPTION_ORDER_FIELD).map((op) => ({
      id: op.entityId!,
      order: op.after as number,
    })),
    (id, order) => tx.quizOption.update({ where: { id }, data: { order } }),
  );

  for (const op of ofKind('create')) {
    const { text, order } = op.after as OptionPayload;
    await tx.quizOption.create({
      data: { questionId: contentId, text, order },
    });
  }

  for (const op of ofKind('update', OPTION_TEXT_FIELD)) {
    await tx.quizOption.update({
      where: { id: op.entityId },
      data: { text: op.after as string },
    });
  }
}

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
      !isOptionOperation(op) &&
      op.field &&
      EDITABLE_FIELDS.has(op.field)
    ) {
      data[op.field] = op.after;
    }
  }

  if (Object.keys(data).length > 0)
    await tx.quizQuestion.update({ where: { id: contentId }, data });

  await applyOptionOperations(tx, plan.operations, contentId);

  return { createdIds: new Map() };
}
