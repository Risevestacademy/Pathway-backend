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
  const section: SectionChanges = {
    section: 'tasks',
    contentType: 'PATHWAY_STEP_TASK',
    changed: [],
    added: [],
    removed: [],
    moved: [],
  };

  const updates = plan.operations.filter(
    (op) => op.section === 'tasks' && op.kind === 'update' && op.field,
  );
  if (updates.length > 0) {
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
    section.changed.push(entity);
  }

  for (const op of plan.operations) {
    if (op.section !== 'tasks') continue;
    if (op.kind === 'create') {
      const after = op.after as { title?: string } | undefined;
      section.added.push({
        id: op.entityId ?? '',
        title: after?.title ?? snapshot.title ?? 'Unknown',
      });
    } else if (op.kind === 'delete') {
      const before = op.before as { title?: string } | undefined;
      section.removed.push({
        id: op.entityId ?? '',
        title: before?.title ?? 'Unknown',
      });
    }
  }

  if (
    section.changed.length === 0 &&
    section.added.length === 0 &&
    section.removed.length === 0 &&
    section.moved.length === 0
  ) {
    return [];
  }

  return [section];
}
