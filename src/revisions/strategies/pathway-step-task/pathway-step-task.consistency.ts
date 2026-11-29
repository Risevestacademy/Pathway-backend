import { findFieldProblems } from '../../envelope/field-compare';
import { PATHWAY_STEP_TASK_FIELD_CONFIG } from './pathway-step-task.config';
import type { PathwayStepTaskSnapshot } from './pathway-step-task.types';

export const findSnapshotProblems = (
  snapshot: PathwayStepTaskSnapshot,
): string[] => findFieldProblems(PATHWAY_STEP_TASK_FIELD_CONFIG, snapshot);
