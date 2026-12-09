import { describe, expect, it } from '@jest/globals';
import { buildQuizQuestionPlan } from './quiz-question.plan';
import type {
  LiveQuizQuestionForPlan,
  QuizQuestionSnapshot,
} from './quiz-question.types';

const STEP_ID = '7f1c2a3b-4d5e-4f60-8a9b-0c1d2e3f4a5b';
const STAGE_ID = '11111111-2222-4333-8444-555555555555';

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
  attemptCount: 0,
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

  it('blocks with PARENT_IMMUTABLE when quizId is changed on update', () => {
    const { operations, blockers } = buildQuizQuestionPlan({
      live,
      snapshot: snapshot({ quizId: 'quiz-999' }),
    });

    expect(operations).toEqual([]);
    expect(blockers).toEqual([
      {
        code: 'PARENT_IMMUTABLE',
        message: 'A quiz question cannot be moved to a different quiz',
        section: 'quizQuestions',
        entityId: 'question-1',
      },
    ]);
  });

  describe('create', () => {
    it('emits a create op when snapshot has a temp ID and explicit stageId', () => {
      const snap = snapshot({ id: 'new-1', stageId: STAGE_ID });
      const { operations, blockers } = buildQuizQuestionPlan({
        live: null,
        snapshot: snap,
      });

      expect(blockers).toEqual([]);
      expect(operations).toEqual([
        {
          kind: 'create',
          section: 'quizQuestions',
          entityId: 'new-1',
          after: snap,
        },
      ]);
    });

    it('falls back to PATHWAY_STAGE session context when stageId is omitted', () => {
      const snap = snapshot({ id: 'new-1' });
      const { operations, blockers } = buildQuizQuestionPlan({
        live: null,
        snapshot: snap,
        context: { contextType: 'PATHWAY_STAGE', contextId: STAGE_ID },
      });

      expect(blockers).toEqual([]);
      expect(operations).toEqual([
        {
          kind: 'create',
          section: 'quizQuestions',
          entityId: 'new-1',
          after: snap,
        },
      ]);
    });

    it('blocks with MISSING_PARENT when neither snapshot nor context supplies stageId', () => {
      const snap = snapshot({ id: 'new-1' });
      const { operations, blockers } = buildQuizQuestionPlan({
        live: null,
        snapshot: snap,
      });

      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'MISSING_PARENT',
          message: 'A new quiz question requires a stageId',
          section: 'quizQuestions',
          entityId: 'new-1',
        },
      ]);
    });

    it('blocks with QUIZ_QUESTION_TEMP_ID_WITH_LIVE_ROW when live row exists', () => {
      const snap = snapshot({ id: 'new-1', stageId: STAGE_ID });
      const { operations, blockers } = buildQuizQuestionPlan({
        live,
        snapshot: snap,
      });

      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'QUIZ_QUESTION_TEMP_ID_WITH_LIVE_ROW',
          message: 'A temp-id quiz question must not have a live row',
          section: 'quizQuestions',
          entityId: 'new-1',
        },
      ]);
    });

    it('blocks create when required fields, correctIndex, options, or order are invalid', () => {
      const { operations, blockers } = buildQuizQuestionPlan({
        live: null,
        snapshot: {
          schemaVersion: 1,
          id: 'new-1',
          stageId: STAGE_ID,
          prompt: '',
          stepId: null,
          order: undefined as unknown as number,
          correctIndex: 5,
          options: [],
        },
      });

      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'MISSING_QUIZ_QUESTION_FIELD',
          message: 'Quiz question field "prompt" is required',
          section: 'quizQuestions',
          entityId: 'new-1',
        },
        {
          code: 'MISSING_QUIZ_QUESTION_FIELD',
          message: 'correctIndex must be an integer 0..3',
          section: 'quizQuestions',
          entityId: 'new-1',
        },
        {
          code: 'MISSING_QUIZ_QUESTION_FIELD',
          message: 'A question must have at least one option',
          section: 'quizQuestions',
          entityId: 'new-1',
        },
        {
          code: 'MISSING_QUIZ_QUESTION_FIELD',
          message: 'Quiz question field "order" is required for a new question',
          section: 'quizQuestions',
          entityId: 'new-1',
        },
      ]);
    });
  });

  describe('delete', () => {
    it('emits a delete op when attemptCount is 0', () => {
      const { operations, blockers } = buildQuizQuestionPlan({
        live,
        snapshot: snapshot({ id: 'question-1', deleted: true }),
      });

      expect(blockers).toEqual([]);
      expect(operations).toEqual([
        {
          kind: 'delete',
          section: 'quizQuestions',
          entityId: 'question-1',
          before: live,
        },
      ]);
    });

    it('blocks with QUIZ_QUESTION_NOT_FOUND when live is null', () => {
      const { operations, blockers } = buildQuizQuestionPlan({
        live: null,
        snapshot: snapshot({ id: 'question-1', deleted: true }),
      });

      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'QUIZ_QUESTION_NOT_FOUND',
          message: 'Cannot delete a quiz question that does not exist',
          section: 'quizQuestions',
          entityId: 'question-1',
        },
      ]);
    });

    it('blocks with QUESTION_HAS_ATTEMPTS when parent quiz has attempts', () => {
      const { operations, blockers } = buildQuizQuestionPlan({
        live: { ...live, attemptCount: 4 },
        snapshot: snapshot({ id: 'question-1', deleted: true }),
      });

      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'QUESTION_HAS_ATTEMPTS',
          message: 'Cannot delete a question whose quiz has 4 attempt(s)',
          section: 'quizQuestions',
          entityId: 'question-1',
          entityTitle: 'Q',
          learnersAffected: 4,
        },
      ]);
    });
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
