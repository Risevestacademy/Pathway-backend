import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type {
  PlanOperation,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import { REORDER_OFFSET } from '../../envelope/reorder';
import { applyQuizQuestionPlan } from './quiz-question.apply';
import type { QuizQuestionSnapshot } from './quiz-question.types';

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

  describe('create', () => {
    const createSnapshot: QuizQuestionSnapshot = {
      schemaVersion: 1,
      id: 'new-1',
      stageId: 'stage-1',
      prompt: 'What is 2 + 2?',
      stepId: 'step-1',
      order: 1,
      correctIndex: 1,
      options: [
        { id: 'new-2', text: '3', order: 0 },
        { id: 'new-3', text: '4', order: 1 },
      ],
    };

    it('reuses an existing StageQuiz, creates the question and options, and records createdIds', async () => {
      const t = makeTxMock();
      t.stageQuiz.findUnique.mockResolvedValue({
        id: 'quiz-existing',
      } as never);
      t.quizQuestion.create.mockResolvedValue({ id: 'real-q-1' } as never);
      t.quizOption.createMany.mockResolvedValue({ count: 2 } as never);

      const result = await applyQuizQuestionPlan(
        asTx(t),
        plan([
          {
            kind: 'create',
            section: 'quizQuestions',
            entityId: 'new-1',
            after: createSnapshot,
          },
        ]),
        'new-1',
      );

      expect(t.stageQuiz.findUnique).toHaveBeenCalledWith({
        where: { stageId: 'stage-1' },
        select: { id: true },
      });
      expect(t.stageQuiz.create).not.toHaveBeenCalled();
      expect(t.quizQuestion.create).toHaveBeenCalledWith({
        data: {
          quizId: 'quiz-existing',
          prompt: 'What is 2 + 2?',
          order: 1,
          correctIndex: 1,
          stepId: 'step-1',
        },
        select: { id: true },
      });
      expect(t.quizOption.createMany).toHaveBeenCalledWith({
        data: [
          { questionId: 'real-q-1', text: '3', order: 0 },
          { questionId: 'real-q-1', text: '4', order: 1 },
        ],
      });
      expect(result.createdIds).toEqual(new Map([['new-1', 'real-q-1']]));
    });

    it('creates a StageQuiz when none exists for the stage (falling back to ctx)', async () => {
      const t = makeTxMock();
      t.stageQuiz.findUnique.mockResolvedValue(null as never);
      t.stageQuiz.create.mockResolvedValue({ id: 'quiz-created' } as never);
      t.quizQuestion.create.mockResolvedValue({ id: 'real-q-2' } as never);
      t.quizOption.createMany.mockResolvedValue({ count: 2 } as never);

      const { stageId: _omitted, ...withoutStageId } = createSnapshot;
      const result = await applyQuizQuestionPlan(
        asTx(t),
        plan([
          {
            kind: 'create',
            section: 'quizQuestions',
            entityId: 'new-1',
            after: { ...withoutStageId, stepId: null },
          },
        ]),
        'new-1',
        { contextType: 'PATHWAY_STAGE', contextId: 'stage-from-ctx' },
      );

      expect(t.stageQuiz.findUnique).toHaveBeenCalledWith({
        where: { stageId: 'stage-from-ctx' },
        select: { id: true },
      });
      expect(t.stageQuiz.create).toHaveBeenCalledWith({
        data: { stageId: 'stage-from-ctx' },
        select: { id: true },
      });
      expect(t.quizQuestion.create).toHaveBeenCalledWith({
        data: {
          quizId: 'quiz-created',
          prompt: 'What is 2 + 2?',
          order: 1,
          correctIndex: 1,
          stepId: null,
        },
        select: { id: true },
      });
      expect(result.createdIds).toEqual(new Map([['new-1', 'real-q-2']]));
    });
  });

  describe('delete', () => {
    it('deletes the QuizQuestion row and returns empty createdIds', async () => {
      const t = makeTxMock();
      t.quizQuestion.delete.mockResolvedValue({} as never);

      const result = await applyQuizQuestionPlan(
        asTx(t),
        plan([
          {
            kind: 'delete',
            section: 'quizQuestions',
            entityId: 'question-1',
          },
        ]),
        'question-1',
      );

      expect(t.quizQuestion.delete).toHaveBeenCalledTimes(1);
      expect(t.quizQuestion.delete).toHaveBeenCalledWith({
        where: { id: 'question-1' },
      });
      expect(t.quizQuestion.update).not.toHaveBeenCalled();
      expect(result.createdIds.size).toBe(0);
    });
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
