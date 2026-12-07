import type {
  ContentType,
  EntityChange,
  PlanSection,
  RevisionPlan,
  SectionChanges,
} from '../../envelope/strategy.types';
import { PATHWAY_STRATEGY_FIELD_LABELS } from './pathway.config';
import type { PathwaySnapshot } from './pathway.types';

function emptySection(
  section: PlanSection,
  contentType: ContentType,
): SectionChanges {
  return {
    section,
    contentType,
    changed: [],
    added: [],
    removed: [],
    moved: [],
  };
}

function hasChanges(s: SectionChanges): boolean {
  return (
    s.changed.length > 0 ||
    s.added.length > 0 ||
    s.removed.length > 0 ||
    s.moved.length > 0
  );
}

export function pathwayDiffSections(
  plan: RevisionPlan,
  snapshot: PathwaySnapshot,
): SectionChanges[] {
  const pathwaySection = emptySection('pathway', 'PATHWAY');
  const stagesSection = emptySection('stages', 'PATHWAY_STAGE');
  const stepsSection = emptySection('steps', 'PATHWAY_STEP');

  const updates = plan.operations.filter(
    (op) => op.section === 'pathway' && op.kind === 'update' && op.field,
  );
  if (updates.length > 0) {
    const entity: EntityChange = {
      entityId: updates[0].entityId ?? 'pathway',
      entityTitle: snapshot.title,
      changes: updates.map((op) => ({
        field: op.field!,
        label: PATHWAY_STRATEGY_FIELD_LABELS[op.field!] ?? op.field!,
        before: op.before,
        after: op.after,
      })),
    };
    pathwaySection.changed.push(entity);
  }

  for (const op of plan.operations) {
    if (op.section === 'pathway') {
      if (op.kind === 'create') {
        const after = op.after as { title?: string } | undefined;
        pathwaySection.added.push({
          id: op.entityId ?? '',
          title: after?.title ?? snapshot.title ?? 'Unknown',
        });
      } else if (op.kind === 'delete') {
        const before = op.before as { title?: string } | undefined;
        pathwaySection.removed.push({
          id: op.entityId ?? '',
          title: before?.title ?? 'Unknown',
        });
      }
    } else if (op.section === 'stages' && op.kind === 'move' && op.entityId) {
      stagesSection.moved.push({
        id: op.entityId,
        title: op.label ?? 'Unknown',
        fromOrder: op.before as number,
        toOrder: op.after as number,
      });
    } else if (op.section === 'steps' && op.kind === 'move' && op.entityId) {
      stepsSection.moved.push({
        id: op.entityId,
        title: op.label ?? 'Unknown',
        fromOrder: op.before as number,
        toOrder: op.after as number,
      });
    }
  }

  return [pathwaySection, stagesSection, stepsSection].filter(hasChanges);
}
