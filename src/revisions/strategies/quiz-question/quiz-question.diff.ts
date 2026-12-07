import type {
  EntityChange,
  EntityRef,
  FieldChange,
  MovedEntity,
  PlanOperation,
  RevisionPlan,
  SectionChanges,
} from '../../envelope/strategy.types';
import {
  CORRECT_INDEX_FIELD,
  OPTION_ORDER_FIELD,
  OPTION_TEXT_FIELD,
  QUIZ_QUESTION_STRATEGY_FIELD_LABELS,
} from './quiz-question.config';
import { isOptionOperation } from './quiz-question.plan';
import type { QuizQuestionSnapshot } from './quiz-question.types';

const toFieldChange = (op: PlanOperation): FieldChange => {
  const field = op.field!;
  const label = QUIZ_QUESTION_STRATEGY_FIELD_LABELS[field] ?? field;

  // The answer key is a reviewer-blind field: the diff says it changed and
  // never shows the old or new value
  if (field === CORRECT_INDEX_FIELD)
    return { field, label, before: undefined, after: undefined };

  return { field, label, before: op.before, after: op.after };
};

const textOf = (value: unknown): string | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const text = (value as Record<string, unknown>).text;
  return typeof text === 'string' ? text : undefined;
};

const optionTitle = (
  op: PlanOperation,
  snapshot: QuizQuestionSnapshot,
): string => {
  const draft = Array.isArray(snapshot.options)
    ? snapshot.options.find((o) => o.id !== undefined && o.id === op.entityId)
    : undefined;
  return (
    textOf(draft) ??
    textOf(op.after) ??
    textOf(op.before) ??
    op.entityId ??
    'Unknown'
  );
};

const promptOf = (value: unknown): string | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const prompt = (value as Record<string, unknown>).prompt;
  return typeof prompt === 'string' && prompt.length > 0 ? prompt : undefined;
};

export function quizQuestionDiffSections(
  plan: RevisionPlan,
  snapshot: QuizQuestionSnapshot,
  entityTitle: string,
): SectionChanges[] {
  const operations = plan.operations.filter(
    (op) => op.section === 'quizQuestions',
  );
  const questionCreates = operations.filter(
    (op) => !isOptionOperation(op) && op.kind === 'create',
  );
  const questionDeletes = operations.filter(
    (op) => !isOptionOperation(op) && op.kind === 'delete',
  );
  const questionUpdates = operations.filter(
    (op) => !isOptionOperation(op) && op.kind === 'update' && op.field,
  );
  const optionOps = operations.filter(isOptionOperation);

  const changed: EntityChange[] = [];
  const added: EntityRef[] = [];
  const removed: EntityRef[] = [];
  const moved: MovedEntity[] = [];

  for (const op of questionCreates) {
    added.push({
      id: op.entityId ?? '',
      title: promptOf(op.after) ?? entityTitle,
    });
  }

  for (const op of questionDeletes) {
    removed.push({
      id: op.entityId ?? '',
      title:
        entityTitle !== 'Unknown'
          ? entityTitle
          : (promptOf(op.before) ?? 'Unknown'),
    });
  }

  if (questionUpdates.length > 0) {
    changed.push({
      entityId: questionUpdates[0].entityId ?? 'quizQuestions',
      entityTitle,
      changes: questionUpdates.map(toFieldChange),
    });
  }

  for (const op of optionOps) {
    const id = op.entityId ?? '';
    const title = optionTitle(op, snapshot);

    if (op.kind === 'create') added.push({ id, title });
    else if (op.kind === 'delete') removed.push({ id, title });
    else if (op.field === OPTION_ORDER_FIELD)
      moved.push({
        id,
        title,
        fromOrder: op.before as number,
        toOrder: op.after as number,
      });
    else if (op.field === OPTION_TEXT_FIELD)
      changed.push({
        entityId: id,
        entityTitle: title,
        changes: [toFieldChange(op)],
      });
  }

  if (changed.length + added.length + removed.length + moved.length === 0)
    return [];

  return [
    {
      section: 'quizQuestions',
      contentType: 'QUIZ_QUESTION',
      changed,
      added,
      removed,
      moved,
    },
  ];
}
