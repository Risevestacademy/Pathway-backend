import { describe, expect, it } from '@jest/globals';
import type { PlanOperation } from './envelope/strategy.types';
import { isRoadmapChange } from './roadmap-change';

const op = (fields: Partial<PlanOperation>): PlanOperation => ({
  kind: 'update',
  section: 'steps',
  entityId: 'step-1',
  ...fields,
});

describe('isRoadmapChange', () => {
  it.each([
    ['a step added', op({ kind: 'create' })],
    ['a step removed', op({ kind: 'delete' })],
    ['a step reordered', op({ kind: 'move', before: 1, after: 2 })],
    ['a title edit', op({ field: 'title' })],
    ['a learning objective edit', op({ field: 'learningObjective' })],
    ['an expected activity edit', op({ field: 'expectedActivity' })],
  ])('counts %s', (_, operation) => {
    expect(isRoadmapChange(operation)).toBe(true);
  });

  it.each([
    ['a description edit', op({ field: 'description' })],
    ['a prerequisites edit', op({ field: 'prerequisites' })],
    ['a stage change', op({ field: 'stageId' })],
    ['a resource link', op({ kind: 'link', section: 'stepResources' })],
    ['a skill unlink', op({ kind: 'unlink', section: 'stepSkills' })],
    ['a resource edit', op({ section: 'resources', field: 'title' })],
    ['a pathway title edit', op({ section: 'pathway', field: 'title' })],
  ])('ignores %s', (_, operation) => {
    expect(isRoadmapChange(operation)).toBe(false);
  });
});
