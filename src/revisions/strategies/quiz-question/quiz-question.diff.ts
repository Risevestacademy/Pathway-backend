import type {
  EntityChange,
  FieldChange,
  PlanOperation,
  RevisionPlan,
  SectionChanges,
} from '../../envelope/strategy.types';
import {
  CORRECT_INDEX_FIELD,
  QUIZ_QUESTION_STRATEGY_FIELD_LABELS,
} from './quiz-question.config';

const toFieldChange = (op: PlanOperation): FieldChange => {
  const field = op.field!;
  const label = QUIZ_QUESTION_STRATEGY_FIELD_LABELS[field] ?? field;

  // The answer key is a reviewer-blind field: the diff says it changed and
  // never shows the old or new value
  if (field === CORRECT_INDEX_FIELD)
    return { field, label, before: undefined, after: undefined };

  return { field, label, before: op.before, after: op.after };
};

export function quizQuestionDiffSections(
  plan: RevisionPlan,
  entityTitle: string,
): SectionChanges[] {
  const updates = plan.operations.filter(
    (op) => op.section === 'quizQuestions' && op.kind === 'update' && op.field,
  );
  if (updates.length === 0) return [];

  const entity: EntityChange = {
    entityId: updates[0].entityId ?? 'quizQuestions',
    entityTitle,
    changes: updates.map(toFieldChange),
  };

  return [
    {
      section: 'quizQuestions',
      contentType: 'QUIZ_QUESTION',
      changed: [entity],
      added: [],
      removed: [],
      moved: [],
    },
  ];
}
