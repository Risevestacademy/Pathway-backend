import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import { loadLiveQuizQuestion, lockQuizQuestion } from './quiz-question.live';

const asTx = (t: TxMock): Prisma.TransactionClient =>
  t as unknown as Prisma.TransactionClient;

describe('loadLiveQuizQuestion', () => {
  it('queries the question by id with its options in order and quiz attempt count', async () => {
    const t = makeTxMock();
    t.quizQuestion.findUnique.mockResolvedValue(null as never);

    await loadLiveQuizQuestion(asTx(t), 'question-1');

    expect(t.quizQuestion.findUnique).toHaveBeenCalledTimes(1);
    expect(t.quizQuestion.findUnique).toHaveBeenCalledWith({
      where: { id: 'question-1' },
      include: {
        options: { orderBy: { order: 'asc' } },
        quiz: { select: { _count: { select: { attempts: true } } } },
      },
    });
  });

  it('maps the row to the plan shape', async () => {
    const t = makeTxMock();
    t.quizQuestion.findUnique.mockResolvedValue({
      id: 'question-1',
      quizId: 'quiz-1',
      prompt: 'Q',
      order: 1,
      correctIndex: 2,
      stepId: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      options: [
        { id: 'option-1', questionId: 'question-1', text: 'A', order: 0 },
      ],
      quiz: { _count: { attempts: 3 } },
    } as never);

    expect(await loadLiveQuizQuestion(asTx(t), 'question-1')).toEqual({
      id: 'question-1',
      quizId: 'quiz-1',
      prompt: 'Q',
      stepId: null,
      order: 1,
      correctIndex: 2,
      options: [{ id: 'option-1', text: 'A', order: 0 }],
      attemptCount: 3,
    });
  });

  it('returns null when the row is missing', async () => {
    const t = makeTxMock();
    t.quizQuestion.findUnique.mockResolvedValue(null as never);

    expect(await loadLiveQuizQuestion(asTx(t), 'question-1')).toBeNull();
  });
});

describe('lockQuizQuestion', () => {
  it('locks the QuizQuestion row for update', async () => {
    const t = makeTxMock();

    await lockQuizQuestion(asTx(t), 'question-1');

    expect(t.$queryRaw).toHaveBeenCalledTimes(1);
    const [strings, id] = t.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      string,
    ];
    expect(strings.join('?')).toBe(
      'SELECT 1 FROM "QuizQuestion" WHERE "id" = ? FOR UPDATE',
    );
    expect(id).toBe('question-1');
  });
});
