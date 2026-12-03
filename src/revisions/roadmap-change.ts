import type { PlanOperation } from './envelope/strategy.types';

const ROADMAP_STEP_FIELDS: ReadonlySet<string> = new Set([
  'title',
  'learningObjective',
  'expectedActivity',
]);

// A step added, removed or reordered, or a learner-facing step field edited.
// Resource and skill links on a step don't count.
export const isRoadmapChange = (op: PlanOperation): boolean => {
  if (op.section !== 'steps') return false;

  if (op.kind === 'create' || op.kind === 'delete' || op.kind === 'move')
    return true;

  return (
    op.kind === 'update' &&
    op.field !== undefined &&
    ROADMAP_STEP_FIELDS.has(op.field)
  );
};
