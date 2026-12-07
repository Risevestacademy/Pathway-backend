import type {
  EntityChange,
  RevisionPlan,
  SectionChanges,
} from '../../envelope/strategy.types';
import { SOURCE_STRATEGY_FIELD_LABELS } from './source.config';
import type { SourceSnapshot } from './source.types';

export function sourceDiffSections(
  plan: RevisionPlan,
  snapshot: SourceSnapshot,
): SectionChanges[] {
  const section: SectionChanges = {
    section: 'sources',
    contentType: 'SOURCE',
    changed: [],
    added: [],
    removed: [],
    moved: [],
  };

  const updates = plan.operations.filter(
    (op) => op.section === 'sources' && op.kind === 'update' && op.field,
  );
  if (updates.length > 0) {
    const entity: EntityChange = {
      entityId: updates[0].entityId ?? 'sources',
      entityTitle: snapshot.name,
      changes: updates.map((op) => ({
        field: op.field!,
        label: SOURCE_STRATEGY_FIELD_LABELS[op.field!] ?? op.field!,
        before: op.before,
        after: op.after,
      })),
    };
    section.changed.push(entity);
  }

  for (const op of plan.operations) {
    if (op.section !== 'sources') continue;
    if (op.kind === 'create') {
      const after = op.after as { name?: string } | undefined;
      section.added.push({
        id: op.entityId ?? '',
        title: after?.name ?? snapshot.name ?? 'Unknown',
      });
    } else if (op.kind === 'delete') {
      const before = op.before as { name?: string } | undefined;
      section.removed.push({
        id: op.entityId ?? '',
        title: before?.name ?? 'Unknown',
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
