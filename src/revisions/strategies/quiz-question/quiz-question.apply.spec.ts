import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type {
  PlanOperation,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import { applyQuizQuestionPlan } from './quiz-question.apply';

const asTx = (t: TxMock): Prisma.TransactionClient =>
  t as unknown as Prisma.TransactionClient;

const plan = (operations: PlanOperation[]): RevisionPlan => ({
  operations,
  blockers: [],
  advisories: [],
  stale: false,
});

const update = (field: string, after: unknown): PlanOperation => ({
  kind: 'update',
  section: 'quizQuestions',
  entityId: 'question-1',
  field,
  after,
});

describe('applyQuizQuestionPlan', () => {
  it('groups prompt, stepId and correctIndex into one tx.quizQuestion.update', async () => {
    const t = makeTxMock();

    const result = await applyQuizQuestionPlan(
      asTx(t),
      plan([
        update('prompt', 'New prompt'),
        update('stepId', null),
        update('correctIndex', 3),
      ]),
      'question-1',
    );

    expect(t.quizQuestion.update).toHaveBeenCalledTimes(1);
    expect(t.quizQuestion.update).toHaveBeenCalledWith({
      where: { id: 'question-1' },
      data: { prompt: 'New prompt', stepId: null, correctIndex: 3 },
    });
    expect(result.createdIds.size).toBe(0);
  });

  it('writes nothing for an empty plan', async () => {
    const t = makeTxMock();

    const result = await applyQuizQuestionPlan(asTx(t), plan([]), 'question-1');

    expect(t.quizQuestion.update).not.toHaveBeenCalled();
    expect(result.createdIds).toEqual(new Map());
  });

  it('never writes order or quizId, even if an operation names them', async () => {
    const t = makeTxMock();

    await applyQuizQuestionPlan(
      asTx(t),
      plan([
        update('order', 2),
        update('quizId', 'quiz-9'),
        update('prompt', 'New prompt'),
      ]),
      'question-1',
    );

    expect(t.quizQuestion.update).toHaveBeenCalledWith({
      where: { id: 'question-1' },
      data: { prompt: 'New prompt' },
    });
  });
});
