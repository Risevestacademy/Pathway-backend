import { describe, expect, it } from '@jest/globals';
import { makeTxMock } from '../../__test__/helpers/mocks';
import {
  runStrategyConformanceTests,
  type ConformanceSeed,
} from '../../__test__/helpers/strategy-conformance';
import type { DiffContext } from '../../envelope/strategy.types';
import { QUIZ_QUESTION_FIELD_CONFIG } from './quiz-question.config';
import { QuizQuestionRevisionStrategy } from './quiz-question.strategy';
import type {
  LiveQuizQuestionForPlan,
  QuizQuestionSnapshot,
} from './quiz-question.types';

const STEP_ID = '7f1c2a3b-4d5e-4f60-8a9b-0c1d2e3f4a5b';
const STAGE_ID = '11111111-2222-4333-8444-555555555555';

const baseSnapshot = (): QuizQuestionSnapshot => ({
  schemaVersion: 1,
  prompt: 'Q',
  stepId: null,
  order: 1,
  correctIndex: 0,
  options: [
    { id: 'option-1', text: 'A', order: 0 },
    { id: 'option-2', text: 'B', order: 1 },
    { id: 'option-3', text: 'C', order: 2 },
    { id: 'option-4', text: 'D', order: 3 },
  ],
});

const liveFromSnapshot = (
  s: QuizQuestionSnapshot,
): LiveQuizQuestionForPlan => ({
  id: 'question-1',
  quizId: 'quiz-1',
  prompt: s.prompt,
  stepId: s.stepId,
  order: s.order,
  correctIndex: s.correctIndex,
  options: s.options.map((option, i) => ({
    id: option.id ?? `option-${i + 1}`,
    text: option.text,
    order: option.order,
  })),
  attemptCount: 0,
});

const questionSeed: ConformanceSeed<
  QuizQuestionSnapshot,
  LiveQuizQuestionForPlan
> = {
  contentId: 'question-1',
  validSnapshot: () => ({
    ...baseSnapshot(),
    id: 'question-1',
    stageId: STAGE_ID,
    stepId: STEP_ID,
  }),
  invalidSnapshot: () => ({ ...baseSnapshot(), prompt: '' }),
  liveMatching: (snapshot) => liveFromSnapshot(snapshot),
  liveWithOneFieldChanged: (snapshot) => ({
    live: { ...liveFromSnapshot(snapshot), prompt: 'Changed' },
    changedField: 'prompt',
  }),
  makeTx: () => makeTxMock(),
  seedLive: (t, live) => {
    if (!live) {
      t.quizQuestion.findUnique.mockResolvedValue(null as never);
      return;
    }
    t.quizQuestion.findUnique.mockResolvedValue({
      ...live,
      quiz: { _count: { attempts: live.attemptCount } },
    } as never);
  },
  createSnapshot: () => ({
    ...baseSnapshot(),
    id: 'new-1',
    stageId: STAGE_ID,
    options: [
      { id: 'new-2', text: 'A', order: 0 },
      { id: 'new-3', text: 'B', order: 1 },
    ],
  }),
  deleteSnapshot: (live) => ({
    ...baseSnapshot(),
    id: live.id,
    deleted: true,
  }),
  makeCreateTx: () => {
    const t = makeTxMock();
    t.stageQuiz.findUnique.mockResolvedValue({ id: 'quiz-1' } as never);
    t.quizQuestion.create.mockResolvedValue({ id: 'real-1' } as never);
    t.quizOption.createMany.mockResolvedValue({ count: 2 } as never);
    return t;
  },
  makeDeleteTx: () => {
    const t = makeTxMock();
    t.quizQuestion.delete.mockResolvedValue({} as never);
    return t;
  },
};

runStrategyConformanceTests({
  strategy: new QuizQuestionRevisionStrategy(),
  seed: questionSeed,
});

const strategy = new QuizQuestionRevisionStrategy();
const ctx: DiffContext = {
  revisionId: 'revision-1',
  baseVersion: 0,
  liveVersion: 0,
  sessionId: 'session-1',
};
const emptyPlan = {
  operations: [],
  blockers: [],
  advisories: [],
  stale: false,
};

describe('QuizQuestionRevisionStrategy', () => {
  describe('config', () => {
    it('has only prompt and stepId, with prompt required', () => {
      expect(QUIZ_QUESTION_FIELD_CONFIG.map((e) => e.field)).toEqual([
        'prompt',
        'stepId',
      ]);
      expect(
        QUIZ_QUESTION_FIELD_CONFIG.filter((e) => e.required).map(
          (e) => e.field,
        ),
      ).toEqual(['prompt']);
    });

    it('leaves out correctIndex, options, order and quizId', () => {
      const fields = QUIZ_QUESTION_FIELD_CONFIG.map((e) => e.field);
      for (const field of ['correctIndex', 'options', 'order', 'quizId'])
        expect(fields).not.toContain(field);
    });

    it('labels the answer key without a value', () => {
      expect(strategy.fieldLabels).toEqual({
        prompt: 'Prompt',
        stepId: 'Step',
        correctIndex: 'Answer',
        text: 'Option text',
      });
    });
  });

  describe('validate', () => {
    it('reports an empty prompt', () => {
      expect(strategy.validate({ ...baseSnapshot(), prompt: '' })).toEqual([
        'prompt: required',
      ]);
    });

    it('accepts a step link', () => {
      expect(strategy.validate({ ...baseSnapshot(), stepId: STEP_ID })).toEqual(
        [],
      );
    });

    it('accepts a delete snapshot without checking fields', () => {
      expect(
        strategy.validate({
          ...baseSnapshot(),
          prompt: '',
          id: 'question-1',
          deleted: true,
        }),
      ).toEqual([]);
    });

    it('reports a missing or non-integer correctIndex', () => {
      const withoutKey: Partial<QuizQuestionSnapshot> = baseSnapshot();
      delete withoutKey.correctIndex;
      expect(strategy.validate(withoutKey as QuizQuestionSnapshot)).toEqual([
        'correctIndex: required',
      ]);
      expect(
        strategy.validate({ ...baseSnapshot(), correctIndex: 1.5 }),
      ).toEqual(['correctIndex: must be an integer']);
    });

    it('reports a correctIndex that matches no option, without its value', () => {
      const problems = strategy.validate({
        ...baseSnapshot(),
        correctIndex: 7,
      });

      expect(problems).toEqual([
        'correctIndex: must match the order of one of the options',
      ]);
      expect(problems.join(' ')).not.toContain('7');
    });

    it('reports malformed options', () => {
      expect(
        strategy.validate({
          ...baseSnapshot(),
          options: [{ text: 'A', order: 'first' }],
        } as unknown as QuizQuestionSnapshot),
      ).toEqual([
        'options: must be a list of options with text and an integer order',
      ]);
    });

    it('reports two options sharing an order', () => {
      const snapshot = baseSnapshot();
      snapshot.options[2].order = 0;

      expect(strategy.validate(snapshot)).toEqual([
        'options.2: duplicate order of options.0',
      ]);
    });

    it('reports two options sharing an id', () => {
      expect(
        strategy.validate({
          ...baseSnapshot(),
          options: [
            { id: 'option-1', text: 'A', order: 0 },
            { text: 'New', order: 1 },
            { id: 'option-1', text: 'C', order: 2 },
          ],
        }),
      ).toEqual(['options.2: duplicate id of options.0']);
    });
  });

  describe('plan', () => {
    it('blocks with QUIZ_QUESTION_NOT_FOUND when the live row is missing', () => {
      expect(strategy.plan(null, baseSnapshot(), 0)).toEqual({
        operations: [],
        blockers: [
          {
            code: 'QUIZ_QUESTION_NOT_FOUND',
            message: 'Quiz question not found',
            section: 'quizQuestions',
          },
        ],
        advisories: [],
        stale: false,
      });
    });

    it('emits nothing when the live row matches', () => {
      expect(
        strategy.plan(liveFromSnapshot(baseSnapshot()), baseSnapshot(), 0),
      ).toEqual(emptyPlan);
    });
  });

  describe('diff', () => {
    it('renders a created question in added without leaking correctIndex', async () => {
      const snapshot: QuizQuestionSnapshot = {
        ...baseSnapshot(),
        id: 'new-1',
        stageId: STAGE_ID,
        prompt: 'What is HTTP?',
        correctIndex: 2,
      };
      const plan = strategy.plan(null, snapshot, 0);
      const sections = await strategy.diff(plan, snapshot, ctx);

      expect(sections).toEqual([
        {
          section: 'quizQuestions',
          contentType: 'QUIZ_QUESTION',
          changed: [],
          added: [{ id: 'new-1', title: 'What is HTTP?' }],
          removed: [],
          moved: [],
        },
      ]);
      expect(JSON.stringify(sections)).not.toContain('correctIndex');
    });

    it('renders a deleted question in removed', async () => {
      const live = liveFromSnapshot(baseSnapshot());
      const snapshot: QuizQuestionSnapshot = {
        ...baseSnapshot(),
        id: live.id,
        prompt: '',
        deleted: true,
      };
      const plan = strategy.plan(live, snapshot, 0);

      expect(await strategy.diff(plan, snapshot, ctx)).toEqual([
        {
          section: 'quizQuestions',
          contentType: 'QUIZ_QUESTION',
          changed: [],
          added: [],
          removed: [{ id: 'question-1', title: 'Q' }],
          moved: [],
        },
      ]);
    });

    it('labels a prompt change under the question title', async () => {
      const live = liveFromSnapshot(baseSnapshot());
      const snapshot = {
        ...baseSnapshot(),
        prompt: 'What does CSS stand for?',
      };
      const plan = strategy.plan(live, snapshot, 0);

      expect(await strategy.diff(plan, snapshot, ctx)).toEqual([
        {
          section: 'quizQuestions',
          contentType: 'QUIZ_QUESTION',
          changed: [
            {
              entityId: 'question-1',
              entityTitle: 'What does CSS stand for?',
              changes: [
                {
                  field: 'prompt',
                  label: 'Prompt',
                  before: 'Q',
                  after: 'What does CSS stand for?',
                },
              ],
            },
          ],
          added: [],
          removed: [],
          moved: [],
        },
      ]);
    });

    it('lists added, removed, moved and edited options', async () => {
      const live = liveFromSnapshot(baseSnapshot());
      const snapshot: QuizQuestionSnapshot = {
        ...baseSnapshot(),
        options: [
          { id: 'option-1', text: 'Aye', order: 0 },
          { id: 'option-2', text: 'B', order: 2 },
          { id: 'option-3', text: 'C', order: 1 },
          { text: 'E', order: 3 },
        ],
      };

      expect(
        await strategy.diff(strategy.plan(live, snapshot, 0), snapshot, ctx),
      ).toEqual([
        {
          section: 'quizQuestions',
          contentType: 'QUIZ_QUESTION',
          changed: [
            {
              entityId: 'option-1',
              entityTitle: 'Aye',
              changes: [
                {
                  field: 'text',
                  label: 'Option text',
                  before: 'A',
                  after: 'Aye',
                },
              ],
            },
          ],
          added: [{ id: '', title: 'E' }],
          removed: [{ id: 'option-4', title: 'D' }],
          moved: [
            { id: 'option-2', title: 'B', fromOrder: 1, toOrder: 2 },
            { id: 'option-3', title: 'C', fromOrder: 2, toOrder: 1 },
          ],
        },
      ]);
    });

    it('returns no sections for an empty plan', async () => {
      expect(await strategy.diff(emptyPlan, baseSnapshot(), ctx)).toEqual([]);
    });
  });

  describe('answer key security', () => {
    const liveIndex = 2;
    const draftIndex = 3;
    const live = {
      ...liveFromSnapshot(baseSnapshot()),
      correctIndex: liveIndex,
    };
    const snapshot = {
      ...baseSnapshot(),
      prompt: 'Changed',
      correctIndex: draftIndex,
    };

    it('renders an answer change with neither the old nor the new value', async () => {
      const sections = await strategy.diff(
        strategy.plan(live, snapshot, 0),
        snapshot,
        ctx,
      );
      const changes = sections.flatMap((s) =>
        s.changed.flatMap((entity) => entity.changes),
      );
      const answer = changes.find((c) => c.field === 'correctIndex');

      expect(answer).toEqual({
        field: 'correctIndex',
        label: 'Answer',
        before: undefined,
        after: undefined,
      });
      for (const change of changes) {
        expect([liveIndex, draftIndex]).not.toContain(change.before);
        expect([liveIndex, draftIndex]).not.toContain(change.after);
      }
    });

    it('keeps the answer out of the serialized diff', async () => {
      const sections = await strategy.diff(
        strategy.plan(live, snapshot, 0),
        snapshot,
        ctx,
      );
      const json = JSON.stringify(sections);

      expect(json).toContain('"field":"correctIndex"');
      expect(json).not.toMatch(/"(before|after)":[23]\b/);
    });

    it('keeps the answer out of a diff that also edits options', async () => {
      const withOptionEdits: QuizQuestionSnapshot = {
        ...snapshot,
        options: [
          { id: 'option-1', text: 'A', order: 1 },
          { id: 'option-2', text: 'B', order: 0 },
          { id: 'option-3', text: 'C', order: 2 },
          { text: 'E', order: 3 },
        ],
      };
      const sections = await strategy.diff(
        strategy.plan(live, withOptionEdits, 0),
        withOptionEdits,
        ctx,
      );
      const changes = sections.flatMap((s) =>
        s.changed.flatMap((entity) => entity.changes),
      );

      expect(changes.find((c) => c.field === 'correctIndex')).toEqual({
        field: 'correctIndex',
        label: 'Answer',
        before: undefined,
        after: undefined,
      });
      expect(JSON.stringify(sections)).not.toContain('correctIndex":');
    });
  });

  describe('titleFor', () => {
    it('reads the prompt', () => {
      expect(strategy.titleFor(baseSnapshot())).toBe('Q');
    });

    it('truncates a long prompt to 60 characters', () => {
      const title = strategy.titleFor({ prompt: 'x'.repeat(100) });

      expect(title).toHaveLength(60);
      expect(title.endsWith('…')).toBe(true);
    });

    it('falls back to Unknown', () => {
      expect(strategy.titleFor(null)).toBe('Unknown');
      expect(strategy.titleFor({ prompt: '' })).toBe('Unknown');
    });
  });

  it('declares temp-id fields and touches no nested roots', () => {
    expect(strategy.tempIdFields).toEqual([
      { path: 'id', kind: 'scalar' },
      { path: 'stageId', kind: 'scalar' },
      { path: 'stepId', kind: 'scalar' },
    ]);
    expect(strategy.nestedRootsTouched(emptyPlan)).toEqual([]);
  });
});
