import { CareerStatus } from '../../generated/prisma/client';
import {
  ADMIN_CAREER_MAX_STAGES,
  ADMIN_CAREER_MAX_STEPS,
  ADMIN_STEP_MAX_RESOURCES,
  type AdminCareerDetailRow,
  type AdminResourceRow,
  adminCareerDetailSelect,
  adminResourceSelect,
  buildAdminCareerWhere,
  toAdminCareerDetail,
  toAdminResource,
} from './admin-career-read';

describe('buildAdminCareerWhere', () => {
  it('matches every career, drafts included, when no filter is given', () => {
    expect(buildAdminCareerWhere({})).toEqual({});
  });

  it('filters by status', () => {
    expect(buildAdminCareerWhere({ status: CareerStatus.DRAFT })).toEqual({
      status: CareerStatus.DRAFT,
    });
  });

  it('searches the title or slug, ignoring case', () => {
    expect(buildAdminCareerWhere({ search: 'Data' })).toEqual({
      OR: [
        { title: { contains: 'Data', mode: 'insensitive' } },
        { slug: { contains: 'Data', mode: 'insensitive' } },
      ],
    });
  });

  it('trims the search and ignores a blank one', () => {
    expect(buildAdminCareerWhere({ search: '  data  ' })).toEqual(
      buildAdminCareerWhere({ search: 'data' }),
    );
    expect(buildAdminCareerWhere({ search: '   ' })).toEqual({});
  });

  it('combines status and search', () => {
    const where = buildAdminCareerWhere({
      status: CareerStatus.RETIRED,
      search: 'x',
    });

    expect(where.status).toBe(CareerStatus.RETIRED);
    expect(where.OR).toHaveLength(2);
  });
});

describe('adminCareerDetailSelect', () => {
  const pathway = adminCareerDetailSelect.pathway.select;

  it('caps the steps and the resources per step', () => {
    const steps = pathway.steps;

    expect(steps.take).toBe(ADMIN_CAREER_MAX_STEPS);
    expect(steps.select.resources.take).toBe(ADMIN_STEP_MAX_RESOURCES);
  });

  it.each([
    'revisions',
    'feedback',
    'userPathways',
    'publishedBy',
    'reviewedBy',
  ])('never selects %s', (relation) => {
    expect(adminCareerDetailSelect).not.toHaveProperty(relation);
  });

  it('reads the stages in order, with only their own fields, and caps them', () => {
    expect(pathway.stages.orderBy).toEqual({ order: 'asc' });
    expect(pathway.stages.take).toBe(ADMIN_CAREER_MAX_STAGES);
    expect(pathway.stages.select).toEqual({
      id: true,
      title: true,
      description: true,
      order: true,
    });
  });

  it('reads the steps in order and selects each one stageId', () => {
    expect(pathway.steps.orderBy).toEqual({ order: 'asc' });
    expect(pathway.steps.select.stageId).toBe(true);
  });

  it('uses the admin resource select for a step resource', () => {
    expect(pathway.steps.select.resources.select.resource.select).toBe(
      adminResourceSelect,
    );
  });
});

describe('adminResourceSelect', () => {
  it.each([
    'description',
    'curationRationale',
    'certificationCost',
    'certificationCurrency',
    'estimatedWeeks',
    'outcomes',
  ])('selects %s', (field) => {
    expect(adminResourceSelect).toHaveProperty(field, true);
  });

  it.each([
    'id',
    'title',
    'url',
    'type',
    'provider',
    'costStatus',
    'status',
    'lastCheckedDate',
  ])('still selects the existing field %s', (field) => {
    expect(adminResourceSelect).toHaveProperty(field, true);
  });
});

describe('toAdminResource', () => {
  const lastCheckedDate = new Date('2026-12-01T00:00:00.000Z');

  const resource = (overrides: Partial<AdminResourceRow> = {}) =>
    ({
      id: 'r1',
      title: 'Certified Practitioner',
      description: 'An exam-based certification.',
      url: 'https://example.com/cert',
      type: 'CERTIFICATION',
      provider: 'Example',
      costStatus: 'PAID',
      certificationCost: { toString: () => '149.5' },
      certificationCurrency: 'USD',
      curationRationale: 'Recruiters ask for it',
      lastCheckedDate,
      status: 'ACTIVE',
      estimatedWeeks: 8,
      outcomes: ['Pass the exam', 'Earn the badge', 'Share it'],
      ...overrides,
    }) as AdminResourceRow;

  it('includes the six fields an editor needs, with the cost as a string', () => {
    expect(toAdminResource(resource())).toEqual({
      id: 'r1',
      title: 'Certified Practitioner',
      description: 'An exam-based certification.',
      url: 'https://example.com/cert',
      type: 'CERTIFICATION',
      provider: 'Example',
      costStatus: 'PAID',
      certificationCost: '149.5',
      certificationCurrency: 'USD',
      curationRationale: 'Recruiters ask for it',
      lastCheckedDate,
      status: 'ACTIVE',
      estimatedWeeks: 8,
      outcomes: ['Pass the exam', 'Earn the badge', 'Share it'],
    });
  });

  it('returns null for the cost and currency of a free resource', () => {
    const result = toAdminResource(
      resource({
        costStatus: 'FREE',
        certificationCost: null,
        certificationCurrency: null,
      }),
    );

    expect(result.certificationCost).toBeNull();
    expect(result.certificationCurrency).toBeNull();
  });

  it('keeps the outcomes in order', () => {
    expect(
      toAdminResource(resource({ outcomes: ['c', 'a', 'b'] })).outcomes,
    ).toEqual(['c', 'a', 'b']);
  });

  it('passes through a missing description, missing weeks and no outcomes', () => {
    const result = toAdminResource(
      resource({ description: null, estimatedWeeks: null, outcomes: [] }),
    );

    expect(result.description).toBeNull();
    expect(result.estimatedWeeks).toBeNull();
    expect(result.outcomes).toEqual([]);
  });
});

describe('toAdminCareerDetail', () => {
  const decimal = (value: string) => ({ toString: () => value });

  const resourceRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'r1',
    status: 'WITHDRAWN',
    certificationCost: null,
    ...overrides,
  });

  const row = {
    id: 'c1',
    slug: 'draft',
    title: 'Draft',
    skills: [
      { importance: 'REQUIRED', skill: { id: 's1', name: 'TypeScript' } },
    ],
    outlook: [
      {
        id: 'o1',
        median: decimal('95000.00'),
        percentile25: null,
        percentile75: null,
        growthPercent: decimal('8.00'),
        source: { id: 'src1', name: 'BLS', url: null, lastCheckedAt: null },
      },
    ],
    pathway: {
      id: 'p1',
      title: 'Path',
      description: null,
      stages: [
        { id: 'sg1', title: 'Basics', description: null, order: 1 },
        { id: 'sg2', title: 'Build', description: 'Make things', order: 2 },
      ],
      steps: [
        {
          id: 'st1',
          stageId: 'sg1',
          order: 1,
          skills: [{ skill: { id: 's1', name: 'TypeScript' } }],
          resources: [{ resource: resourceRow() }],
        },
        {
          id: 'st2',
          stageId: null,
          order: 2,
          skills: [],
          resources: [],
        },
      ],
    },
  } as unknown as AdminCareerDetailRow;

  it('flattens skills and serializes decimals as strings', () => {
    const result = toAdminCareerDetail(row);

    expect(result.skills).toEqual([
      { id: 's1', name: 'TypeScript', importance: 'REQUIRED' },
    ]);
    expect(result.outlook[0].median).toBe('95000.00');
    expect(result.outlook[0].percentile25).toBeNull();
    expect(result.outlook[0].growthPercent).toBe('8.00');
  });

  it('flattens step skills and keeps withdrawn resources', () => {
    const [step] = toAdminCareerDetail(row).pathway!.steps;

    expect(step.skills).toEqual([{ id: 's1', name: 'TypeScript' }]);
    expect(step.resources).toEqual([
      { id: 'r1', status: 'WITHDRAWN', certificationCost: null },
    ]);
  });

  it('passes a missing pathway through as null', () => {
    expect(
      toAdminCareerDetail({ ...row, pathway: null } as AdminCareerDetailRow)
        .pathway,
    ).toBeNull();
  });

  it('returns the stages in the order they were read', () => {
    const { stages } = toAdminCareerDetail(row).pathway!;

    expect(stages.map((stage) => stage.id)).toEqual(['sg1', 'sg2']);
    expect(stages[1]).toEqual({
      id: 'sg2',
      title: 'Build',
      description: 'Make things',
      order: 2,
    });
  });

  it('carries each step stageId, null when the step has no stage', () => {
    const { steps } = toAdminCareerDetail(row).pathway!;

    expect(steps.map((step) => step.stageId)).toEqual(['sg1', null]);
  });

  it('runs every step resource through the admin resource mapper', () => {
    const withCost = {
      ...row,
      pathway: {
        ...row.pathway!,
        steps: [
          {
            ...row.pathway!.steps[0],
            resources: [
              {
                resource: resourceRow({ certificationCost: decimal('149.5') }),
              },
            ],
          },
        ],
      },
    } as unknown as AdminCareerDetailRow;

    const [step] = toAdminCareerDetail(withCost).pathway!.steps;

    expect(step.resources[0].certificationCost).toBe('149.5');
  });

  it('returns no stages for a pathway that has none', () => {
    const noStages = {
      ...row,
      pathway: { ...row.pathway!, stages: [] },
    } as unknown as AdminCareerDetailRow;

    expect(toAdminCareerDetail(noStages).pathway!.stages).toEqual([]);
  });
});
