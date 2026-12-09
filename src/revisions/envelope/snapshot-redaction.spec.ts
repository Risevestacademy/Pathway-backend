import { describe, expect, it } from '@jest/globals';
import { withoutAnswerKeys } from './snapshot-redaction';

describe('withoutAnswerKeys', () => {
  it('removes correctIndex from a quiz question snapshot', () => {
    const snapshot = { prompt: 'Q', correctIndex: 2, options: [] };

    expect(withoutAnswerKeys('QUIZ_QUESTION', snapshot)).toEqual({
      prompt: 'Q',
      options: [],
    });
    expect(snapshot).toHaveProperty('correctIndex', 2);
  });

  it('returns other content types unchanged', () => {
    const snapshot = { title: 'Backend Engineer', correctIndex: 2 };

    expect(withoutAnswerKeys('CAREER', snapshot)).toBe(snapshot);
  });
});
