import type {
  EntityChange,
  RevisionPlan,
  SectionChanges,
} from '../../envelope/strategy.types';
import { PATHWAY_STEP_TASK_STRATEGY_FIELD_LABELS } from './pathway-step-task.config';
import type { PathwayStepTaskSnapshot } from './pathway-step-task.types';

export function taskDiffSections(
  plan: RevisionPlan,
  snapshot: PathwayStepTaskSnapshot,
): SectionChanges[] {
  const updates = plan.operations.filter(
    (op) => op.section === 'tasks' && op.kind === 'update' && op.field,
  );
  if (updates.length === 0) return [];

  const entity: EntityChange = {
    entityId: updates[0].entityId ?? 'tasks',
    entityTitle: snapshot.title,
    changes: updates.map((op) => ({
      field: op.field!,
      label: PATHWAY_STEP_TASK_STRATEGY_FIELD_LABELS[op.field!] ?? op.field!,
      before: op.before,
      after: op.after,
    })),
  };

  return [
    {
      section: 'tasks',
      contentType: 'PATHWAY_STEP_TASK',
      changed: [entity],
      added: [],
      removed: [],
      moved: [],
    },
  ];
}
