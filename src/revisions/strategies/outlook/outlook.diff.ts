import type {
  EntityChange,
  RevisionPlan,
  SectionChanges,
} from '../../envelope/strategy.types';
import { OUTLOOK_STRATEGY_FIELD_LABELS } from './outlook.config';
import { outlookTitle } from './outlook.title';
import type { OutlookSnapshot } from './outlook.types';

export function outlookDiffSections(
  plan: RevisionPlan,
  snapshot: OutlookSnapshot,
): SectionChanges[] {
  const section: SectionChanges = {
    section: 'outlook',
    contentType: 'OUTLOOK',
    changed: [],
    added: [],
    removed: [],
    moved: [],
  };

  const updates = plan.operations.filter(
    (op) => op.section === 'outlook' && op.kind === 'update' && op.field,
  );
  if (updates.length > 0) {
    const entityId = updates[0].entityId ?? 'outlook';
    const entity: EntityChange = {
      entityId,
      entityTitle: outlookTitle(snapshot, entityId),
      changes: updates.map((op) => ({
        field: op.field!,
        label: OUTLOOK_STRATEGY_FIELD_LABELS[op.field!] ?? op.field!,
        before: op.before,
        after: op.after,
      })),
    };
    section.changed.push(entity);
  }

  for (const op of plan.operations) {
    if (op.section !== 'outlook') continue;
    if (op.kind === 'create') {
      section.added.push({
        id: op.entityId ?? '',
        title: outlookTitle(op.after ?? snapshot, 'Unknown'),
      });
    } else if (op.kind === 'delete') {
      section.removed.push({
        id: op.entityId ?? '',
        title: outlookTitle(op.before, 'Unknown'),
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
