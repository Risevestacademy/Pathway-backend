import { duplicates } from '../../envelope/duplicates';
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

const isOptionList = (value: unknown): value is QuizOptionSnapshot[] =>
  Array.isArray(value) && value.every(isOption);

const optionPath = (index: number) => `options.${index}`;

function optionProblems(options: unknown): string[] {
  if (!isOptionList(options))
    return [
      'options: must be a list of options with text and an integer order',
    ];

  const withIds = options.flatMap((option, index) =>
    option.id === undefined ? [] : [{ id: option.id, index }],
  );

  return [
    ...duplicates(options, (o) => o.order, optionPath, 'order'),
    ...duplicates(
      withIds,
      (o) => o.id,
      (i) => optionPath(withIds[i].index),
      'id',
    ),
  ];
}

// Messages name the field only, never the answer key's value
function answerKeyProblems(snapshot: QuizQuestionSnapshot): string[] {
  const { correctIndex, options } = snapshot;

  if (correctIndex === undefined || correctIndex === null)
    return ['correctIndex: required'];

  if (!Number.isInteger(correctIndex))
    return ['correctIndex: must be an integer'];

  if (!isOptionList(options)) return [];

  // Grading looks the correct option up by order, so a key with no matching
  // option would fail every submit for the stage
  return options.some((option) => option.order === correctIndex)
    ? []
    : ['correctIndex: must match the order of one of the options'];
}

export const findSnapshotProblems = (
  snapshot: QuizQuestionSnapshot,
): string[] => {
  if (snapshot.deleted === true) return [];
  return [
    ...findFieldProblems(QUIZ_QUESTION_FIELD_CONFIG, snapshot),
    ...optionProblems(snapshot.options),
    ...answerKeyProblems(snapshot),
  ];
};
