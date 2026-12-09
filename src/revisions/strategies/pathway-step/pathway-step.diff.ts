import type {
  DiffContext,
  EntityChange,
  PlanSection,
  RevisionPlan,
  SectionChanges,
} from '../../envelope/strategy.types';
import { PATHWAY_STEP_STRATEGY_FIELD_LABELS } from './pathway-step.config';
import type { PathwayStepSnapshot } from './pathway-step.types';

const emptySection = (section: PlanSection): SectionChanges => ({
  section,
  contentType: 'PATHWAY_STEP',
  changed: [],
  added: [],
  removed: [],
  moved: [],
});

/**
 * Renders the step's field changes under `steps`, and link/unlink operations as
 * added/removed entries under `stepSkills` and `stepResources`. Added and
 * removed links are labelled with their id; resolving skill and resource names
 * is not done here (the career diff does the same).
 */
export function stepDiffSections(
  plan: RevisionPlan,
  snapshot: PathwayStepSnapshot,
  ctx?: DiffContext,
): SectionChanges[] {
  const sections: SectionChanges[] = [];
  const stepSection = emptySection('steps');

  const updates = plan.operations.filter(
    (op) => op.section === 'steps' && op.kind === 'update' && op.field,
  );
  if (updates.length > 0) {
    const entity: EntityChange = {
      entityId: updates[0].entityId ?? 'steps',
      entityTitle: snapshot.title,
      changes: updates.map((op) => ({
        field: op.field!,
        label: PATHWAY_STEP_STRATEGY_FIELD_LABELS[op.field!] ?? op.field!,
        before: op.before,
        after: op.after,
      })),
    };
    stepSection.changed.push(entity);
  }

  for (const op of plan.operations) {
    if (op.section !== 'steps') continue;
    if (op.kind === 'create') {
      const after = op.after as { title?: string } | undefined;
      stepSection.added.push({
        id: op.entityId ?? '',
        title: after?.title ?? snapshot.title ?? 'Unknown',
      });
    } else if (op.kind === 'delete') {
      const before = op.before as { title?: string } | undefined;
      stepSection.removed.push({
        id: op.entityId ?? '',
        title: before?.title ?? 'Unknown',
      });
    }
  }

  if (
    stepSection.changed.length > 0 ||
    stepSection.added.length > 0 ||
    stepSection.removed.length > 0 ||
    stepSection.moved.length > 0
  ) {
    sections.push(stepSection);
  }

  for (const section of ['stepSkills', 'stepResources'] as const) {
    const links = plan.operations.filter(
      (op) =>
        op.section === section && (op.kind === 'link' || op.kind === 'unlink'),
    );
    if (links.length === 0) continue;
    const out = emptySection(section);
    for (const op of links) {
      const id = op.entityId ?? '';
      const title = op.entityId
        ? (ctx?.namesById?.get(op.entityId) ??
          ctx?.missingLabelById?.get(op.entityId) ??
          op.entityId)
        : 'Unknown';
      const ref = { id, title };
      if (op.kind === 'link') out.added.push(ref);
      else out.removed.push(ref);
    }
    sections.push(out);
  }

  return sections;
}
