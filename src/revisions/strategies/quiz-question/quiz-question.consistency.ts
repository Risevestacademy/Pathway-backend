import { findFieldProblems } from '../../envelope/field-compare';
import { QUIZ_QUESTION_FIELD_CONFIG } from './quiz-question.config';
import type {
  QuizOptionSnapshot,
  QuizQuestionSnapshot,
} from './quiz-question.types';

const isOption = (value: unknown): value is QuizOptionSnapshot => {
  if (!value || typeof value !== 'object') return false;
  const { id, text, order } = value as Record<string, unknown>;
  return (
    (id === undefined || typeof id === 'string') &&
    typeof text === 'string' &&
    Number.isInteger(order)
  );
};

// Messages name the field only, never the answer key's value
function answerKeyProblems(snapshot: QuizQuestionSnapshot): string[] {
  const { correctIndex, options } = snapshot;

  if (correctIndex === undefined || correctIndex === null)
    return ['correctIndex: required'];

  if (!Number.isInteger(correctIndex))
    return ['correctIndex: must be an integer'];

  if (!Array.isArray(options) || !options.every(isOption))
    return [
      'options: must be a list of options with text and an integer order',
    ];

  // Grading looks the correct option up by order, so a key with no matching
  // option would fail every submit for the stage
  return options.some((option) => option.order === correctIndex)
    ? []
    : ['correctIndex: must match the order of one of the options'];
}

export const findSnapshotProblems = (
  snapshot: QuizQuestionSnapshot,
): string[] => [
  ...findFieldProblems(QUIZ_QUESTION_FIELD_CONFIG, snapshot),
  ...answerKeyProblems(snapshot),
];
