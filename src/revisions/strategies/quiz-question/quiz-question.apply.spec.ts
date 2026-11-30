import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type {
  PlanOperation,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import { REORDER_OFFSET } from '../../envelope/reorder';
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
    expect(t.quizOption.create).not.toHaveBeenCalled();
    expect(t.quizOption.update).not.toHaveBeenCalled();
    expect(t.quizOption.delete).not.toHaveBeenCalled();
    expect(result.createdIds).toEqual(new Map());
  });

  describe('options', () => {
    const optionOp = (
      kind: PlanOperation['kind'],
      fields: Partial<PlanOperation>,
    ): PlanOperation => ({
      kind,
      section: 'quizQuestions',
      parentId: 'question-1',
      ...fields,
    });

    it('creates, updates and deletes options with the right args', async () => {
      const t = makeTxMock();

      await applyQuizQuestionPlan(
        asTx(t),
        plan([
          optionOp('create', { after: { text: 'C', order: 2 } }),
          optionOp('update', {
            entityId: 'option-1',
            field: 'text',
            before: 'A',
            after: 'Aye',
          }),
          optionOp('delete', {
            entityId: 'option-4',
            before: { text: 'D', order: 3 },
          }),
        ]),
        'question-1',
      );

      expect(t.quizOption.delete).toHaveBeenCalledWith({
        where: { id: 'option-4' },
      });
      expect(t.quizOption.create).toHaveBeenCalledWith({
        data: { questionId: 'question-1', text: 'C', order: 2 },
      });
      expect(t.quizOption.update).toHaveBeenCalledWith({
        where: { id: 'option-1' },
        data: { text: 'Aye' },
      });
      expect(t.quizQuestion.update).not.toHaveBeenCalled();
    });

    it('parks swapped options at an offset before their final orders', async () => {
      const t = makeTxMock();

      await applyQuizQuestionPlan(
        asTx(t),
        plan([
          optionOp('update', {
            entityId: 'option-1',
            field: 'order',
            before: 0,
            after: 1,
          }),
          optionOp('update', {
            entityId: 'option-2',
            field: 'order',
            before: 1,
            after: 0,
          }),
        ]),
        'question-1',
      );

      expect(t.quizOption.update.mock.calls).toEqual([
        [{ where: { id: 'option-1' }, data: { order: 1 + REORDER_OFFSET } }],
        [{ where: { id: 'option-2' }, data: { order: REORDER_OFFSET } }],
        [{ where: { id: 'option-1' }, data: { order: 1 } }],
        [{ where: { id: 'option-2' }, data: { order: 0 } }],
      ]);
    });

    it('deletes before reordering and creates after', async () => {
      const t = makeTxMock();
      const calls: string[] = [];
      t.quizOption.delete.mockImplementation(() => {
        calls.push('delete');
        return Promise.resolve({}) as never;
      });
      t.quizOption.update.mockImplementation(() => {
        calls.push('update');
        return Promise.resolve({}) as never;
      });
      t.quizOption.create.mockImplementation(() => {
        calls.push('create');
        return Promise.resolve({}) as never;
      });

      await applyQuizQuestionPlan(
        asTx(t),
        plan([
          optionOp('create', { after: { text: 'New', order: 0 } }),
          optionOp('update', {
            entityId: 'option-1',
            field: 'order',
            before: 0,
            after: 1,
          }),
          optionOp('delete', {
            entityId: 'option-2',
            before: { text: 'B', order: 1 },
          }),
        ]),
        'question-1',
      );

      expect(calls).toEqual(['delete', 'update', 'update', 'create']);
    });

    it('keeps option ops out of the question update', async () => {
      const t = makeTxMock();

      await applyQuizQuestionPlan(
        asTx(t),
        plan([
          update('prompt', 'New prompt'),
          optionOp('update', {
            entityId: 'option-1',
            field: 'text',
            before: 'A',
            after: 'Aye',
          }),
        ]),
        'question-1',
      );

      expect(t.quizQuestion.update).toHaveBeenCalledWith({
        where: { id: 'question-1' },
        data: { prompt: 'New prompt' },
      });
    });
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
