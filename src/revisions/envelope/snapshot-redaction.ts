import type { ContentType } from './strategy.types';

// Answer keys only the session creator and admins may read
const ANSWER_KEY_FIELDS: Partial<Record<ContentType, readonly string[]>> = {
  QUIZ_QUESTION: ['correctIndex'],
};

export const withoutAnswerKeys = (
  contentType: ContentType,
  snapshot: Record<string, unknown>,
): Record<string, unknown> => {
  const hidden = ANSWER_KEY_FIELDS[contentType];
  if (!hidden) return snapshot;

  return Object.fromEntries(
    Object.entries(snapshot).filter(([key]) => !hidden.includes(key)),
  );
};
