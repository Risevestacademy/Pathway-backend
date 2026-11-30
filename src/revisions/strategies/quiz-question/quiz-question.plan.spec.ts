import { describe, expect, it } from '@jest/globals';
import { buildQuizQuestionPlan } from './quiz-question.plan';
import type {
  LiveQuizQuestionForPlan,
  QuizQuestionSnapshot,
} from './quiz-question.types';

const STEP_ID = '7f1c2a3b-4d5e-4f60-8a9b-0c1d2e3f4a5b';

const snapshot = (
  overrides: Partial<QuizQuestionSnapshot> = {},
): QuizQuestionSnapshot => ({
  schemaVersion: 1,
  prompt: 'Q',
  stepId: null,
  order: 1,
  correctIndex: 0,
  options: [
    { id: 'option-1', text: 'A', order: 0 },
    { id: 'option-2', text: 'B', order: 1 },
  ],
  ...overrides,
});

const live: LiveQuizQuestionForPlan = {
  id: 'question-1',
  quizId: 'quiz-1',
  prompt: 'Q',
  stepId: null,
  order: 1,
  correctIndex: 0,
  options: [
    { id: 'option-1', text: 'A', order: 0 },
    { id: 'option-2', text: 'B', order: 1 },
  ],
};

describe('buildQuizQuestionPlan', () => {
  it('emits a correctIndex update with the label and no old value', () => {
    const { operations, blockers } = buildQuizQuestionPlan({
      live,
      snapshot: snapshot({ correctIndex: 1 }),
    });

    expect(blockers).toEqual([]);
    expect(operations).toEqual([
      {
        kind: 'update',
        section: 'quizQuestions',
        entityId: 'question-1',
        field: 'correctIndex',
        label: 'Answer',
        after: 1,
      },
    ]);
    expect(operations[0]).not.toHaveProperty('before');
  });

  it('emits nothing for an unchanged correctIndex', () => {
    expect(buildQuizQuestionPlan({ live, snapshot: snapshot() })).toEqual({
      operations: [],
      blockers: [],
    });
  });

  it('emits the order blocker and no update when order changed', () => {
    const { operations, blockers } = buildQuizQuestionPlan({
      live,
      snapshot: snapshot({ order: 2 }),
    });

    expect(operations).toEqual([]);
    expect(blockers).toEqual([
      {
        code: 'SIBLING_REORDER_NOT_SUPPORTED',
        message:
          'Question order cannot be changed in a question revision (live 1, draft 2)',
        section: 'quizQuestions',
        entityId: 'question-1',
      },
    ]);
  });

  it('treats an omitted order as unchanged', () => {
    const withoutOrder: Partial<QuizQuestionSnapshot> = snapshot();
    delete withoutOrder.order;

    expect(
      buildQuizQuestionPlan({
        live,
        snapshot: withoutOrder as QuizQuestionSnapshot,
      }),
    ).toEqual({ operations: [], blockers: [] });
  });

  it.each([
    ['null to a step', live, snapshot({ stepId: STEP_ID })],
    [
      'a step to null',
      { ...live, stepId: STEP_ID },
      snapshot({ stepId: null }),
    ],
  ])('emits a stepId update from %s', (_, liveRow, draft) => {
    const { operations } = buildQuizQuestionPlan({
      live: liveRow,
      snapshot: draft,
    });

    expect(operations).toEqual([
      {
        kind: 'update',
        section: 'quizQuestions',
        entityId: 'question-1',
        field: 'stepId',
        before: liveRow.stepId,
        after: draft.stepId,
      },
    ]);
  });

  it('emits a MISSING_QUIZ_QUESTION_FIELD blocker for an empty prompt', () => {
    const { blockers } = buildQuizQuestionPlan({
      live,
      snapshot: snapshot({ prompt: '' }),
    });

    expect(blockers).toEqual([
      {
        code: 'MISSING_QUIZ_QUESTION_FIELD',
        message: 'Quiz question field "prompt" is required',
        section: 'quizQuestions',
        entityId: 'question-1',
      },
    ]);
  });

  describe('options', () => {
    const plan = (options: QuizQuestionSnapshot['options']) =>
      buildQuizQuestionPlan({ live, snapshot: snapshot({ options }) });

    it('emits a create for an option without an id', () => {
      expect(
        plan([
          { id: 'option-1', text: 'A', order: 0 },
          { id: 'option-2', text: 'B', order: 1 },
          { text: 'C', order: 2 },
        ]),
      ).toEqual({
        operations: [
          {
            kind: 'create',
            section: 'quizQuestions',
            parentId: 'question-1',
            after: { text: 'C', order: 2 },
          },
        ],
        blockers: [],
      });
    });

    it('emits a delete for a live option missing from the snapshot', () => {
      expect(plan([{ id: 'option-1', text: 'A', order: 0 }])).toEqual({
        operations: [
          {
            kind: 'delete',
            section: 'quizQuestions',
            entityId: 'option-2',
            parentId: 'question-1',
            before: { text: 'B', order: 1 },
          },
        ],
        blockers: [],
      });
    });

    it('emits a text update', () => {
      expect(
        plan([
          { id: 'option-1', text: 'A', order: 0 },
          { id: 'option-2', text: 'Bee', order: 1 },
        ]).operations,
      ).toEqual([
        {
          kind: 'update',
          section: 'quizQuestions',
          entityId: 'option-2',
          parentId: 'question-1',
          field: 'text',
          before: 'B',
          after: 'Bee',
        },
      ]);
    });

    it('emits an order update for each option in a reorder', () => {
      expect(
        plan([
          { id: 'option-1', text: 'A', order: 1 },
          { id: 'option-2', text: 'B', order: 0 },
        ]).operations,
      ).toEqual([
        {
          kind: 'update',
          section: 'quizQuestions',
          entityId: 'option-1',
          parentId: 'question-1',
          field: 'order',
          before: 0,
          after: 1,
        },
        {
          kind: 'update',
          section: 'quizQuestions',
          entityId: 'option-2',
          parentId: 'question-1',
          field: 'order',
          before: 1,
          after: 0,
        },
      ]);
    });

    it('emits nothing for unchanged options in a different list position', () => {
      expect(
        plan([
          { id: 'option-2', text: 'B', order: 1 },
          { id: 'option-1', text: 'A', order: 0 },
        ]),
      ).toEqual({ operations: [], blockers: [] });
    });

    it('blocks an id that is not an option of this question', () => {
      const { operations, blockers } = plan([
        { id: 'option-1', text: 'A', order: 0 },
        { id: 'option-2', text: 'B', order: 1 },
        { id: 'option-9', text: 'Z', order: 2 },
      ]);

      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'UNKNOWN_QUIZ_OPTION',
          message: 'Option option-9 is not an option of this question',
          section: 'quizQuestions',
          entityId: 'option-9',
        },
      ]);
    });
  });
});
