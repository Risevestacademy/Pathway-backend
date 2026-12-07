import type { Prisma } from '../../../generated/prisma/client';
import { reorderWithOffset } from '../../envelope/reorder';
import type {
  ApplyResult,
  PlanContext,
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
import type { QuizQuestionSnapshot } from './quiz-question.types';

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
  ctx?: PlanContext,
): Promise<ApplyResult> {
  const createdIds = new Map<string, string>();

  // ── Delete ──────────────────────────────────────────────────────
  for (const op of plan.operations) {
    if (
      op.section === 'quizQuestions' &&
      !isOptionOperation(op) &&
      op.kind === 'delete' &&
      op.entityId
    ) {
      await tx.quizQuestion.delete({ where: { id: op.entityId } });
      return { createdIds };
    }
  }

  // ── Create ──────────────────────────────────────────────────────
  for (const op of plan.operations) {
    if (
      op.section === 'quizQuestions' &&
      !isOptionOperation(op) &&
      op.kind === 'create'
    ) {
      const snap = op.after as QuizQuestionSnapshot;
      const stageId =
        snap.stageId ??
        (ctx?.contextType === 'PATHWAY_STAGE' ? ctx.contextId : undefined);
      if (!stageId) {
        throw new Error('QUIZ_QUESTION apply: no stageId in snapshot or ctx');
      }

      let quiz = await tx.stageQuiz.findUnique({
        where: { stageId },
        select: { id: true },
      });
      if (!quiz) {
        quiz = await tx.stageQuiz.create({
          data: { stageId },
          select: { id: true },
        });
      }

      const created = await tx.quizQuestion.create({
        data: {
          quizId: quiz.id,
          prompt: snap.prompt,
          order: snap.order,
          correctIndex: snap.correctIndex,
          stepId: snap.stepId ?? null,
        },
        select: { id: true },
      });

      if (Array.isArray(snap.options) && snap.options.length > 0) {
        await tx.quizOption.createMany({
          data: snap.options.map((o) => ({
            questionId: created.id,
            text: o.text,
            order: o.order,
          })),
        });
      }

      const tempId = snap.id ?? op.entityId;
      if (tempId) createdIds.set(tempId, created.id);
      return { createdIds };
    }
  }

  // ── Update ──────────────────────────────────────────────────────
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

  return { createdIds };
}
