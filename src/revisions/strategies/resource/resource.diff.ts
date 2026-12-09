import type {
  EntityChange,
  RevisionPlan,
  SectionChanges,
} from '../../envelope/strategy.types';
import { RESOURCE_STRATEGY_FIELD_LABELS } from './resource.config';
import type { ResourceSnapshot } from './resource.types';

export function resourceDiffSections(
  plan: RevisionPlan,
  snapshot: ResourceSnapshot,
): SectionChanges[] {
  const section: SectionChanges = {
    section: 'resources',
    contentType: 'RESOURCE',
    changed: [],
    added: [],
    removed: [],
    moved: [],
  };

  const updates = plan.operations.filter(
    (op) => op.section === 'resources' && op.kind === 'update' && op.field,
  );
  if (updates.length > 0) {
    const entity: EntityChange = {
      entityId: updates[0].entityId ?? 'resources',
      entityTitle: snapshot.title,
      changes: updates.map((op) => ({
        field: op.field!,
        label: RESOURCE_STRATEGY_FIELD_LABELS[op.field!] ?? op.field!,
        before: op.before,
        after: op.after,
      })),
    };
    section.changed.push(entity);
  }

  for (const op of plan.operations) {
    if (op.section !== 'resources') continue;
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
