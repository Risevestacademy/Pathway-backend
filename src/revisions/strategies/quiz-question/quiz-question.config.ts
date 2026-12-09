import {
  labelsFrom,
  type FieldConfigEntry,
} from '../../envelope/field-compare';

/**
 * The question row's own editable columns. Not here, on purpose:
 * - `correctIndex`: the answer key, compared by planCorrectIndex so its value
 *   never reaches the diff.
 * - `options`: a sub-entity, not a column.
 * - `order`: not editable; plan blocks a changed order instead.
 * - `quizId`: the parent FK, not editable.
 *
 * `stepId` is a nullable FK compared as a scalar, not a link.
 */
export const QUIZ_QUESTION_FIELD_CONFIG: readonly FieldConfigEntry[] = [
  {
    field: 'prompt',
    kind: 'scalar',
    section: 'quizQuestions',
    label: 'Prompt',
    required: true,
    valueType: 'string',
  },
  {
    field: 'stepId',
    kind: 'scalar',
    section: 'quizQuestions',
    label: 'Step',
    valueType: 'string',
  },
] as const;

export const CORRECT_INDEX_FIELD = 'correctIndex';
export const CORRECT_INDEX_LABEL = 'Answer';

export const OPTION_TEXT_FIELD = 'text';
export const OPTION_ORDER_FIELD = 'order';

export const QUIZ_QUESTION_STRATEGY_FIELD_LABELS: Readonly<
  Record<string, string>
> = {
  ...labelsFrom(QUIZ_QUESTION_FIELD_CONFIG),
  [CORRECT_INDEX_FIELD]: CORRECT_INDEX_LABEL,
  [OPTION_TEXT_FIELD]: 'Option text',
};
