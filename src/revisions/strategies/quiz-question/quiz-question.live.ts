import type { Prisma } from '../../../generated/prisma/client';
import type { LiveQuizQuestionForPlan } from './quiz-question.types';

// Options and quiz attempt count are loaded here in one query
export async function loadLiveQuizQuestion(
  tx: Prisma.TransactionClient,
  questionId: string,
): Promise<LiveQuizQuestionForPlan | null> {
  const question = await tx.quizQuestion.findUnique({
    where: { id: questionId },
    include: {
      options: { orderBy: { order: 'asc' } },
      quiz: { select: { _count: { select: { attempts: true } } } },
    },
  });
  if (!question) return null;

  return {
    id: question.id,
    quizId: question.quizId,
    prompt: question.prompt,
    stepId: question.stepId,
    order: question.order,
    correctIndex: question.correctIndex,
    options: question.options.map(({ id, text, order }) => ({
      id,
      text,
      order,
    })),
    attemptCount: question.quiz._count.attempts,
  };
}

export async function lockQuizQuestion(
  tx: Prisma.TransactionClient,
  questionId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "QuizQuestion" WHERE "id" = ${questionId} FOR UPDATE`;
}
