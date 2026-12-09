import {
  labelsFrom,
  type FieldConfigEntry,
} from '../../envelope/field-compare';

export const PATHWAY_STEP_TASK_FIELD_CONFIG: readonly FieldConfigEntry[] = [
  {
    field: 'title',
    kind: 'scalar',
    section: 'tasks',
    label: 'Title',
    required: true,
    valueType: 'string',
  },
  {
    field: 'goal',
    kind: 'scalar',
    section: 'tasks',
    label: 'Goal',
    required: true,
    valueType: 'string',
  },
  {
    field: 'estimatedWeeks',
    kind: 'scalar',
    section: 'tasks',
    label: 'Estimated Weeks',
    valueType: 'int',
  },
  {
    field: 'whatToMake',
    kind: 'array',
    section: 'tasks',
    label: 'What To Make',
  },
  {
    field: 'hints',
    kind: 'array',
    section: 'tasks',
    label: 'Hints',
  },
] as const;

export const PATHWAY_STEP_TASK_STRATEGY_FIELD_LABELS = labelsFrom(
  PATHWAY_STEP_TASK_FIELD_CONFIG,
);
