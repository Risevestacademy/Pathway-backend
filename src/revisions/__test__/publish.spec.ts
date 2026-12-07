import { jest } from '@jest/globals';
import { describe, expect, it } from '@jest/globals';
import { DomainException } from '../../common';
import {
  CareerStatus,
  ContentType,
  NotificationType,
  RevisionStatus,
  Role,
} from '../../generated/prisma/client';
import type { PlanOperation } from '../envelope/strategy.types';
import { sessionRow } from './helpers/mocks';
import { usePublishingTestContext } from './helpers/setup';
import { m, makeFakeStrategy } from './helpers/strategy';
import { getStrategy, registerStrategy } from '../envelope/registry';

describe('PublishingService › publish', () => {
  const ctx = usePublishingTestContext();

  const approvedSession = sessionRow({
    status: RevisionStatus.APPROVED,
    createdCareer: false,
  });

  const lockTo = (
    txMock: ReturnType<typeof ctx>['txMock'],
    row: ReturnType<typeof sessionRow> | null,
  ) => {
    txMock.$queryRaw.mockResolvedValueOnce(row ? [row] : []);
  };

  const seedRevisions = (
    txMock: ReturnType<typeof ctx>['txMock'],
    rows: Array<{
      id: string;
      contentType: ContentType;
      contentId: string;
      baseVersion: number;
      snapshot: unknown;
      careerId?: string;
    }>,
  ) => {
    txMock.contentRevision.findMany.mockResolvedValue(rows);
  };

  it('does not bump Career.version nor transition the session on a stale publish', async () => {
    // Known service bug (fixed by the publish() rewrite). Flip to `it`
    // once the rewrite is verified green.
    const { service, txMock } = ctx();
    lockTo(txMock, approvedSession);
    seedRevisions(txMock, [
      {
        id: 'rev-1',
        contentType: 'CAREER',
        contentId: 'career-1',
        baseVersion: 0, // currentVersion = 1 → stale
        snapshot: {},
      },
    ]);
    txMock.contentRevisionPublishEvent.count.mockResolvedValue(1);

    const error = await service
      .publish('session-1', { id: 'actor-1', role: Role.EDITOR })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DomainException);
    expect(error).toMatchObject({ code: 'SESSION_STALE' });
    expect((error as DomainException).getStatus()).toBe(409);

    expect(txMock.career.update).not.toHaveBeenCalled();
    expect(txMock.revisionSession.update).not.toHaveBeenCalled();
    expect(txMock.contentRevisionPublishEvent.create).not.toHaveBeenCalled();
  });

  it('returns SESSION_STALE with details when a revision is stale (behavioural)', async () => {
    const { service, txMock } = ctx();
    lockTo(txMock, approvedSession);
    seedRevisions(txMock, [
      {
        id: 'rev-1',
        contentType: 'CAREER',
        contentId: 'career-1',
        baseVersion: 0,
        snapshot: {},
      },
    ]);
    txMock.contentRevisionPublishEvent.count.mockResolvedValue(1);

    const error = await service
      .publish('session-1', { id: 'actor-1', role: Role.EDITOR })
      .catch((e: unknown) => e);

    expect(error).toMatchObject({
      code: 'SESSION_STALE',
      details: {
        stale: [
          expect.objectContaining({
            revisionId: 'rev-1',
            baseVersion: 0,
            currentVersion: 1,
          }),
        ],
      },
    });
  });

  it('returns PLAN_BLOCKED and writes nothing when a plan has blockers', async () => {
    const { service, txMock, fakeCareerStrategy } = ctx();
    lockTo(txMock, approvedSession);
    seedRevisions(txMock, [
      {
        id: 'rev-1',
        contentType: 'CAREER',
        contentId: 'career-1',
        baseVersion: 0,
        snapshot: {},
      },
    ]);
    txMock.contentRevisionPublishEvent.count.mockResolvedValue(0);
    m(fakeCareerStrategy.plan).mockReturnValue({
      operations: [],
      blockers: [
        { code: 'LEARNERS_IN_PROGRESS', message: 'x', section: 'career' },
      ],
      advisories: [],
      stale: false,
    });

    const error = await service
      .publish('session-1', { id: 'actor-1', role: Role.EDITOR })
      .catch((e: unknown) => e);

    expect(error).toMatchObject({ code: 'PLAN_BLOCKED' });
    expect(txMock.career.update).not.toHaveBeenCalled();
    expect(txMock.revisionSession.update).not.toHaveBeenCalled();
    expect(txMock.contentRevisionPublishEvent.create).not.toHaveBeenCalled();
  });

  it('rolls back the transaction when a later revision is blocked', async () => {
    const { service, txMock, prismaMock, fakeCareerStrategy } = ctx();
    lockTo(txMock, approvedSession);
    seedRevisions(txMock, [
      {
        id: 'rev-1',
        contentType: 'CAREER',
        contentId: 'career-1',
        baseVersion: 0,
        snapshot: {},
      },
      {
        id: 'rev-2',
        contentType: 'CAREER',
        contentId: 'career-2',
        baseVersion: 0,
        snapshot: {},
      },
    ]);
    txMock.contentRevisionPublishEvent.count.mockResolvedValue(0);
    m(fakeCareerStrategy.plan)
      .mockReturnValueOnce({
        operations: [],
        blockers: [],
        advisories: [],
        stale: false,
      })
      .mockReturnValueOnce({
        operations: [],
        blockers: [{ code: 'NOT_FOUND', message: 'x', section: 'career' }],
        advisories: [],
        stale: false,
      });

    const error = await service
      .publish('session-1', { id: 'actor-1', role: Role.EDITOR })
      .catch((e: unknown) => e);

    expect(error).toMatchObject({
      code: 'PLAN_BLOCKED',
      details: { blockers: [{ code: 'NOT_FOUND' }] },
    });
    expect(fakeCareerStrategy.apply).toHaveBeenCalledTimes(1);
    await expect(
      prismaMock.$transaction.mock.results[0].value,
    ).rejects.toMatchObject({ code: 'PLAN_BLOCKED' });
  });

  it('locks every revision root before reading versions or live rows', async () => {
    const { service, txMock, fakeCareerStrategy } = ctx();
    lockTo(txMock, approvedSession);
    seedRevisions(txMock, [
      {
        id: 'rev-1',
        contentType: 'CAREER',
        contentId: 'career-1',
        baseVersion: 0,
        snapshot: {},
      },
    ]);
    txMock.contentRevisionPublishEvent.count.mockResolvedValue(0);
    txMock.revisionSession.update.mockResolvedValue(approvedSession);

    await service.publish('session-1', { id: 'actor-1', role: Role.EDITOR });

    const lockOrder = m(fakeCareerStrategy.lock).mock.invocationCallOrder[0];
    expect(fakeCareerStrategy.lock).toHaveBeenCalledWith(txMock, 'career-1');
    expect(lockOrder).toBeLessThan(
      txMock.contentRevisionPublishEvent.count.mock.invocationCallOrder[0],
    );
    expect(lockOrder).toBeLessThan(
      m(fakeCareerStrategy.loadLive).mock.invocationCallOrder[0],
    );
  });

  it('returns INVALID_SESSION_STATE when the session is not APPROVED', async () => {
    const { service, txMock } = ctx();
    lockTo(txMock, sessionRow({ status: RevisionStatus.DRAFT }));

    const error = await service
      .publish('session-1', { id: 'actor-1', role: Role.EDITOR })
      .catch((e: unknown) => e);

    expect(error).toMatchObject({ code: 'INVALID_SESSION_STATE' });
    expect(txMock.career.update).not.toHaveBeenCalled();
    expect(txMock.revisionSession.update).not.toHaveBeenCalled();
    expect(txMock.contentRevisionPublishEvent.create).not.toHaveBeenCalled();
  });

  it('returns INVALID_SESSION_STATE when the session has no revisions', async () => {
    const { service, txMock } = ctx();
    lockTo(txMock, approvedSession);
    seedRevisions(txMock, []);

    const error = await service
      .publish('session-1', { id: 'actor-1', role: Role.EDITOR })
      .catch((e: unknown) => e);

    expect(error).toMatchObject({ code: 'INVALID_SESSION_STATE' });
    expect(txMock.career.update).not.toHaveBeenCalled();
    expect(txMock.revisionSession.update).not.toHaveBeenCalled();
    expect(txMock.contentRevisionPublishEvent.create).not.toHaveBeenCalled();
  });

  it('throws UNKNOWN_CONTENT_TYPE_IN_PUBLISH when a revision is not in the publish order', async () => {
    const { service, txMock } = ctx();
    lockTo(txMock, approvedSession);
    seedRevisions(txMock, [
      {
        id: 'rev-1',
        contentType: 'BOGUS_TYPE' as ContentType,
        contentId: 'x',
        baseVersion: 0,
        snapshot: {},
      },
    ]);

    const error = await service
      .publish('session-1', { id: 'actor-1', role: Role.EDITOR })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DomainException);
    expect(error).toMatchObject({ code: 'UNKNOWN_CONTENT_TYPE_IN_PUBLISH' });
    expect((error as DomainException).getStatus()).toBe(500);
    expect(txMock.career.update).not.toHaveBeenCalled();
    expect(txMock.revisionSession.update).not.toHaveBeenCalled();
    expect(txMock.contentRevisionPublishEvent.create).not.toHaveBeenCalled();
  });

  it('happy path: bumps version, publishes the revision, transitions the session', async () => {
    const { service, txMock, analyticsMock, fakeCareerStrategy } = ctx();
    const session = sessionRow({
      status: RevisionStatus.APPROVED,
      createdCareer: false,
    });
    lockTo(txMock, session);
    seedRevisions(txMock, [
      {
        id: 'rev-1',
        contentType: 'CAREER',
        contentId: 'career-1',
        baseVersion: 0,
        snapshot: { title: 'x' },
      },
    ]);
    txMock.contentRevisionPublishEvent.count.mockResolvedValue(0);
    txMock.career.update.mockResolvedValue({});
    txMock.revisionSession.update.mockResolvedValue(session);
    txMock.contentRevision.update.mockResolvedValue({});
    txMock.contentRevisionPublishEvent.create.mockResolvedValue({});

    // The test asserts the temp-id `new-1` is resolved to `real-1`, so the
    // strategy's apply() must actually produce that mapping.
    m(fakeCareerStrategy.apply).mockResolvedValue({
      createdIds: new Map<string, string>([['new-1', 'real-1']]),
    });

    const result = await service.publish('session-1', {
      id: 'actor-1',
      role: Role.EDITOR,
    });

    expect(txMock.career.update).toHaveBeenCalledWith({
      where: { id: 'career-1' },
      data: { version: { increment: 1 } },
    });
    expect(txMock.contentRevisionPublishEvent.create).toHaveBeenCalledWith({
      data: {
        contentType: 'CAREER',
        contentId: 'career-1',
        revisionId: 'rev-1',
      },
    });
    expect(txMock.contentRevision.update).toHaveBeenCalledWith({
      where: { id: 'rev-1' },
      data: expect.objectContaining({ status: RevisionStatus.PUBLISHED }),
    });
    expect(txMock.revisionSession.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'session-1' },
        data: expect.objectContaining({
          status: RevisionStatus.PUBLISHED,
        }),
      }),
    );
    expect(result).toMatchObject({
      sessionId: 'session-1',
      status: RevisionStatus.PUBLISHED,
      idMap: { 'new-1': 'real-1' },
      published: [{ contentType: 'CAREER', contentId: 'career-1' }],
    });
    expect(analyticsMock.capture).toHaveBeenCalledWith(
      'revision_session_published',
      'actor-1',
      expect.objectContaining({ sessionId: 'session-1', revisionCount: 1 }),
    );
  });

  it("plans and applies each revision with its session's PlanContext", async () => {
    const { service, txMock, fakeCareerStrategy } = ctx();
    const session = sessionRow({
      status: RevisionStatus.APPROVED,
      contextType: 'CAREER',
      contextId: 'career-1',
      createdCareer: false,
    });
    lockTo(txMock, session);
    seedRevisions(txMock, [
      {
        id: 'rev-1',
        contentType: 'CAREER',
        contentId: 'career-1',
        baseVersion: 0,
        snapshot: { title: 'x' },
        careerId: 'career-1',
      },
    ]);
    txMock.contentRevisionPublishEvent.count.mockResolvedValue(0);
    txMock.revisionSession.update.mockResolvedValue(session);

    await service.publish('session-1', { id: 'actor-1', role: Role.EDITOR });

    const expectedCtx = {
      contextType: 'CAREER',
      contextId: 'career-1',
    };
    expect(fakeCareerStrategy.plan).toHaveBeenCalledWith(
      null,
      { title: 'x' },
      0,
      expectedCtx,
    );
    expect(fakeCareerStrategy.apply).toHaveBeenCalledWith(
      txMock,
      expect.any(Object),
      null,
      'career-1',
      expectedCtx,
    );
  });

  it('happy path (createdCareer): sets status PUBLISHED and publishedAt on Career', async () => {
    const { service, txMock, fakeCareerStrategy } = ctx();
    const session = sessionRow({
      status: RevisionStatus.APPROVED,
      createdCareer: true,
    });
    lockTo(txMock, session);
    seedRevisions(txMock, [
      {
        id: 'rev-1',
        contentType: 'CAREER',
        contentId: 'career-1',
        baseVersion: 0,
        snapshot: {},
      },
    ]);
    txMock.contentRevisionPublishEvent.count.mockResolvedValue(0);
    txMock.career.update.mockResolvedValue({});
    txMock.revisionSession.update.mockResolvedValue(session);
    txMock.contentRevision.update.mockResolvedValue({});
    txMock.contentRevisionPublishEvent.create.mockResolvedValue({});
    m(fakeCareerStrategy.apply).mockResolvedValue({
      createdIds: new Map<string, string>([['new-1', 'real-1']]),
    });

    await service.publish('session-1', {
      id: 'actor-1',
      role: Role.EDITOR,
    });

    expect(txMock.career.update).toHaveBeenCalledWith({
      where: { id: 'career-1' },
      data: expect.objectContaining({
        version: { increment: 1 },
        status: CareerStatus.PUBLISHED,
        publishedAt: expect.any(Date),
      }),
    });
  });

  it('rewrites temp IDs from the previous revision before planning the next', async () => {
    const { service, txMock, fakeCareerStrategy, fakeResourceStrategy } = ctx();
    const session = sessionRow({
      status: RevisionStatus.APPROVED,
      createdCareer: true,
    });
    lockTo(txMock, session);
    seedRevisions(txMock, [
      {
        id: 'rev-1',
        contentType: 'CAREER',
        contentId: 'career-1',
        baseVersion: 0,
        snapshot: {},
      },
      {
        id: 'rev-2',
        contentType: 'RESOURCE',
        contentId: 'res-1',
        baseVersion: 0,
        snapshot: { parentId: 'new-1' },
      },
    ]);
    txMock.contentRevisionPublishEvent.count.mockResolvedValue(0);
    txMock.career.update.mockResolvedValue({});
    txMock.revisionSession.update.mockResolvedValue(session);
    txMock.contentRevision.update.mockResolvedValue({});
    txMock.contentRevisionPublishEvent.create.mockResolvedValue({});

    const planCalls: Array<{ snapshot: unknown }> = [];

    (
      fakeCareerStrategy as unknown as { tempIdFields: unknown[] }
    ).tempIdFields = [{ path: 'childId', kind: 'scalar' }];
    m(fakeCareerStrategy.apply).mockResolvedValue({
      createdIds: new Map<string, string>([['new-1', 'real-1']]),
    });
    m(fakeCareerStrategy.plan).mockImplementation((_live, snapshot) => {
      planCalls.push({ snapshot });
      return {
        operations: [],
        blockers: [],
        advisories: [],
        stale: false,
      };
    });

    (
      fakeResourceStrategy as unknown as { tempIdFields: unknown[] }
    ).tempIdFields = [{ path: 'parentId', kind: 'scalar' }];
    m(fakeResourceStrategy.apply).mockResolvedValue({
      createdIds: new Map<string, string>(),
    });
    m(fakeResourceStrategy.plan).mockImplementation((_live, snapshot) => {
      planCalls.push({ snapshot });
      return {
        operations: [],
        blockers: [],
        advisories: [],
        stale: false,
      };
    });

    await service.publish('session-1', {
      id: 'actor-1',
      role: Role.EDITOR,
    });
    console.log('planCalls:', JSON.stringify(planCalls, null, 2));

    expect(planCalls).toHaveLength(2);
    expect(planCalls[1].snapshot).toMatchObject({ parentId: 'real-1' });
  });

  it('rewrites parent FK temp IDs across multi-create revisions (PATHWAY -> PATHWAY_STAGE)', async () => {
    const { service, txMock } = ctx();
    const session = sessionRow({
      status: RevisionStatus.APPROVED,
      createdCareer: true,
    });
    lockTo(txMock, session);
    txMock.career.findUnique.mockResolvedValue({
      status: CareerStatus.PUBLISHED,
      pathway: { _count: { steps: 1 } },
    } as never);
    seedRevisions(txMock, [
      {
        id: 'rev-pathway',
        contentType: 'PATHWAY',
        contentId: 'new-1',
        baseVersion: 0,
        snapshot: {
          id: 'new-1',
          careerId: 'career-1',
          title: 'P',
          description: null,
        },
      },
      {
        id: 'rev-stage',
        contentType: 'PATHWAY_STAGE',
        contentId: 'new-2',
        baseVersion: 0,
        snapshot: {
          id: 'new-2',
          pathwayId: 'new-1',
          order: 1,
          title: 'S',
          description: null,
        },
      },
    ]);
    txMock.contentRevisionPublishEvent.count.mockResolvedValue(0);
    txMock.career.update.mockResolvedValue({});
    txMock.revisionSession.update.mockResolvedValue(session);
    txMock.contentRevision.update.mockResolvedValue({});
    txMock.contentRevisionPublishEvent.create.mockResolvedValue({});

    let stagePlanSnapshot: unknown;

    const fakePathway = makeFakeStrategy({
      contentType: 'PATHWAY',
      contentTypeLabel: 'Pathway',
      sectionLabel: 'Pathway',
      tempIdFields: [{ path: 'id', kind: 'scalar' }],
      plan: jest.fn(() => ({
        operations: [{ kind: 'create', section: 'pathway', entityId: 'new-1' }],
        blockers: [],
        advisories: [],
        stale: false,
      })),
      apply: jest.fn(async () => ({
        createdIds: new Map<string, string>([['new-1', 'real-pathway-id']]),
      })),
    });

    const fakeStage = makeFakeStrategy({
      contentType: 'PATHWAY_STAGE',
      contentTypeLabel: 'Pathway Stage',
      sectionLabel: 'Stages',
      tempIdFields: [
        { path: 'id', kind: 'scalar' },
        { path: 'pathwayId', kind: 'scalar' },
      ],
      plan: jest.fn((_live, snapshot) => {
        stagePlanSnapshot = snapshot;
        return {
          operations: [
            { kind: 'create', section: 'stages', entityId: 'new-2' },
          ],
          blockers: [],
          advisories: [],
          stale: false,
        };
      }),
      apply: jest.fn(async () => ({
        createdIds: new Map<string, string>([['new-2', 'real-stage-id']]),
      })),
    });

    for (const fake of [fakePathway, fakeStage]) {
      try {
        registerStrategy(fake);
      } catch {
        // already registered if test is re-run in watch mode
      }
    }

    const result = await service.publish('session-1', {
      id: 'actor-1',
      role: Role.EDITOR,
    });

    expect(stagePlanSnapshot).toMatchObject({
      id: 'new-2',
      pathwayId: 'real-pathway-id',
      order: 1,
      title: 'S',
      description: null,
    });
    expect(result.idMap).toEqual({
      'new-1': 'real-pathway-id',
      'new-2': 'real-stage-id',
    });
  });

  it('writes ContentRevisionPublishEvent rows for nestedRootsTouched on reorder', async () => {
    const { service, txMock } = ctx();
    const session = sessionRow({
      status: RevisionStatus.APPROVED,
      createdCareer: false,
    });
    lockTo(txMock, session);
    txMock.career.findUnique.mockResolvedValue({
      status: CareerStatus.PUBLISHED,
      pathway: { _count: { steps: 1 } },
    } as never);
    seedRevisions(txMock, [
      {
        id: 'rev-pathway-reorder',
        contentType: 'PATHWAY',
        contentId: 'pathway-1',
        baseVersion: 0,
        snapshot: {
          schemaVersion: 1,
          title: 'P',
          description: null,
          stageOrder: ['stage-b', 'stage-a'],
        },
      },
    ]);
    txMock.contentRevisionPublishEvent.count.mockResolvedValue(0);
    txMock.career.update.mockResolvedValue({});
    txMock.revisionSession.update.mockResolvedValue(session);
    txMock.contentRevision.update.mockResolvedValue({});
    txMock.contentRevisionPublishEvent.create.mockResolvedValue({});

    try {
      registerStrategy(new PathwayRevisionStrategy());
    } catch {
      // already registered
    }

    const registeredPathway = getStrategy('PATHWAY');
    jest.spyOn(registeredPathway, 'loadLive').mockResolvedValue({
      id: 'pathway-1',
      careerId: 'career-1',
      title: 'P',
      description: null,
      stageCount: 2,
      stages: [
        { id: 'stage-a', order: 1, title: 'Stage A' },
        { id: 'stage-b', order: 2, title: 'Stage B' },
      ],
      steps: [],
    } as never);
    jest.spyOn(registeredPathway, 'plan').mockReturnValue({
      operations: [
        {
          kind: 'move',
          section: 'stages',
          entityId: 'stage-b',
          before: 2,
          after: 1,
        },
        {
          kind: 'move',
          section: 'stages',
          entityId: 'stage-a',
          before: 1,
          after: 2,
        },
      ],
      blockers: [],
      advisories: [],
      stale: false,
    });
    jest.spyOn(registeredPathway, 'nestedRootsTouched').mockReturnValue([
      { contentType: 'PATHWAY_STAGE', contentId: 'stage-b' },
      { contentType: 'PATHWAY_STAGE', contentId: 'stage-a' },
    ]);

    await service.publish('session-1', { id: 'actor-1', role: Role.EDITOR });

    expect(txMock.contentRevisionPublishEvent.create).toHaveBeenCalledWith({
      data: {
        contentType: 'PATHWAY',
        contentId: 'pathway-1',
        revisionId: 'rev-pathway-reorder',
      },
    });
    expect(txMock.contentRevisionPublishEvent.create).toHaveBeenCalledWith({
      data: {
        contentType: 'PATHWAY_STAGE',
        contentId: 'stage-b',
        revisionId: 'rev-pathway-reorder',
      },
    });
    expect(txMock.contentRevisionPublishEvent.create).toHaveBeenCalledWith({
      data: {
        contentType: 'PATHWAY_STAGE',
        contentId: 'stage-a',
        revisionId: 'rev-pathway-reorder',
      },
    });
  });

  it('locks each revision before applying it', async () => {
    const { service, txMock, fakeCareerStrategy } = ctx();
    const session = sessionRow({
      status: RevisionStatus.APPROVED,
      createdCareer: true,
    });
    lockTo(txMock, session);
    seedRevisions(txMock, [
      {
        id: 'rev-1',
        contentType: 'CAREER',
        contentId: 'career-1',
        baseVersion: 0,
        snapshot: {},
      },
    ]);
    txMock.contentRevisionPublishEvent.count.mockResolvedValue(0);
    txMock.career.update.mockResolvedValue({});
    txMock.revisionSession.update.mockResolvedValue(session);
    txMock.contentRevision.update.mockResolvedValue({});
    txMock.contentRevisionPublishEvent.create.mockResolvedValue({});
    m(fakeCareerStrategy.apply).mockResolvedValue({
      createdIds: new Map<string, string>(),
    });

    await service.publish('session-1', {
      id: 'actor-1',
      role: Role.EDITOR,
    });

    expect(fakeCareerStrategy.lock).toHaveBeenCalledTimes(1);
    expect(fakeCareerStrategy.apply).toHaveBeenCalledTimes(1);
    expect(m(fakeCareerStrategy.lock).mock.invocationCallOrder[0]).toBeLessThan(
      m(fakeCareerStrategy.apply).mock.invocationCallOrder[0],
    );
  });

  describe('pathway step check', () => {
    // Reads the step count live, so a test can change it inside apply
    const publishCareer = async (opts: {
      createdCareer: boolean;
      status?: CareerStatus;
      stepsBefore: number;
      stepsAfterApply: number;
    }) => {
      const context = ctx();
      const { txMock, fakeCareerStrategy } = context;
      const session = sessionRow({
        status: RevisionStatus.APPROVED,
        createdCareer: opts.createdCareer,
      });
      lockTo(txMock, session);
      seedRevisions(txMock, [
        {
          id: 'rev-1',
          contentType: 'CAREER',
          contentId: 'career-1',
          baseVersion: 0,
          snapshot: {},
        },
      ]);
      txMock.contentRevisionPublishEvent.count.mockResolvedValue(0);
      txMock.revisionSession.update.mockResolvedValue(session);

      let steps = opts.stepsBefore;
      m(fakeCareerStrategy.apply).mockImplementation(async () => {
        steps = opts.stepsAfterApply;
        return { createdIds: new Map<string, string>() };
      });
      txMock.career.findUnique.mockImplementation((async () => ({
        status: opts.status ?? CareerStatus.PUBLISHED,
        pathway: { _count: { steps } },
      })) as never);

      const result = await context.service
        .publish('session-1', { id: 'actor-1', role: Role.PUBLISHER })
        .catch((e: unknown) => e);
      return { ...context, result };
    };

    it('blocks a new career with no steps', async () => {
      const { result, txMock, warnSpy } = await publishCareer({
        createdCareer: true,
        stepsBefore: 0,
        stepsAfterApply: 0,
      });

      expect(result).toBeInstanceOf(DomainException);
      expect((result as DomainException).getStatus()).toBe(400);
      expect(result).toMatchObject({
        code: 'PLAN_BLOCKED',
        details: {
          blockers: [
            {
              code: 'NO_PATHWAY_STEPS',
              message: 'Career must have at least one pathway step',
              section: 'steps',
              entityId: 'career-1',
            },
          ],
        },
      });
      expect(txMock.revisionSession.update).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        { careerId: 'career-1', code: 'NO_PATHWAY_STEPS' },
        'Publish blocked',
      );
    });

    it('blocks a session that removes the last step', async () => {
      const { result, txMock } = await publishCareer({
        createdCareer: false,
        stepsBefore: 1,
        stepsAfterApply: 0,
      });

      expect(result).toMatchObject({
        code: 'PLAN_BLOCKED',
        details: {
          blockers: [expect.objectContaining({ code: 'NO_PATHWAY_STEPS' })],
        },
      });
      expect(txMock.revisionSession.update).not.toHaveBeenCalled();
    });

    it('publishes a session that adds the first step', async () => {
      const { result, txMock } = await publishCareer({
        createdCareer: true,
        stepsBefore: 0,
        stepsAfterApply: 1,
      });

      expect(result).toMatchObject({ status: RevisionStatus.PUBLISHED });
      expect(txMock.revisionSession.update).toHaveBeenCalled();
    });

    it('treats a career with no pathway as having no steps', async () => {
      const { txMock } = ctx();
      txMock.career.findUnique.mockResolvedValue({
        status: CareerStatus.PUBLISHED,
        pathway: null,
      } as never);
      lockTo(txMock, sessionRow({ status: RevisionStatus.APPROVED }));
      seedRevisions(txMock, [
        {
          id: 'rev-1',
          contentType: 'CAREER',
          contentId: 'career-1',
          baseVersion: 0,
          snapshot: {},
        },
      ]);
      txMock.contentRevisionPublishEvent.count.mockResolvedValue(0);

      const error = await ctx()
        .service.publish('session-1', { id: 'actor-1', role: Role.PUBLISHER })
        .catch((e: unknown) => e);

      expect(error).toMatchObject({ code: 'PLAN_BLOCKED' });
    });

    it('skips the check when the career does not end up PUBLISHED', async () => {
      const { result } = await publishCareer({
        createdCareer: false,
        status: CareerStatus.RETIRED,
        stepsBefore: 0,
        stepsAfterApply: 0,
      });

      expect(result).toMatchObject({ status: RevisionStatus.PUBLISHED });
    });
  });

  describe('roadmap update notification', () => {
    const stepTitleEdit = {
      kind: 'update' as const,
      section: 'steps' as const,
      entityId: 'step-1',
      field: 'title',
      before: 'Old',
      after: 'New',
    };
    const resourceLink = {
      kind: 'link' as const,
      section: 'stepResources' as const,
      entityId: 'resource-1',
    };
    const pendingEmail = {
      userId: 'user-1',
      type: NotificationType.ROADMAP_UPDATED,
      to: 'one@example.com',
      template: 'roadmap-updated' as const,
      data: { careerTitle: 'Frontend Engineer' },
    };

    const publishWith = async (opts: {
      careerOps: PlanOperation[];
      resourceOps?: PlanOperation[];
      status?: CareerStatus;
    }) => {
      const context = ctx();
      const { txMock, fakeCareerStrategy, fakeResourceStrategy } = context;
      const session = sessionRow({ status: RevisionStatus.APPROVED });
      lockTo(txMock, session);
      seedRevisions(txMock, [
        {
          id: 'rev-1',
          contentType: 'CAREER',
          contentId: 'career-1',
          baseVersion: 0,
          snapshot: {},
        },
        ...(opts.resourceOps
          ? [
              {
                id: 'rev-2',
                contentType: 'RESOURCE' as ContentType,
                contentId: 'resource-1',
                baseVersion: 0,
                snapshot: {},
              },
            ]
          : []),
      ]);
      txMock.contentRevisionPublishEvent.count.mockResolvedValue(0);
      txMock.revisionSession.update.mockResolvedValue(session);
      txMock.career.findUnique.mockResolvedValue({
        title: 'Frontend Engineer',
        status: opts.status ?? CareerStatus.PUBLISHED,
        pathway: { id: 'pathway-1', _count: { steps: 3 } },
        savedByUsers: [{ userId: 'user-1' }, { userId: 'user-2' }],
      } as never);
      const plan = (operations: PlanOperation[]) => ({
        operations,
        blockers: [],
        advisories: [],
        stale: false,
      });
      m(fakeCareerStrategy.plan).mockReturnValue(plan(opts.careerOps));
      m(fakeResourceStrategy.plan).mockReturnValue(
        plan(opts.resourceOps ?? []),
      );
      context.dispatcherMock.roadmapUpdated.mockResolvedValue([pendingEmail]);

      await context.service.publish('session-1', {
        id: 'actor-1',
        role: Role.PUBLISHER,
      });
      return context;
    };

    it('notifies the savers once, through the publish transaction', async () => {
      const { dispatcherMock, txMock } = await publishWith({
        careerOps: [stepTitleEdit],
      });

      expect(dispatcherMock.roadmapUpdated).toHaveBeenCalledTimes(1);
      expect(dispatcherMock.roadmapUpdated).toHaveBeenCalledWith(
        {
          careerId: 'career-1',
          careerTitle: 'Frontend Engineer',
          pathwayId: 'pathway-1',
          recipientUserIds: ['user-1', 'user-2'],
        },
        txMock,
      );
    });

    it('notifies once when several revisions change steps', async () => {
      const { dispatcherMock } = await publishWith({
        careerOps: [stepTitleEdit],
        resourceOps: [{ ...stepTitleEdit, entityId: 'step-2' }],
      });

      expect(dispatcherMock.roadmapUpdated).toHaveBeenCalledTimes(1);
    });

    it('sends the pending emails after the commit and logs the recipient count', async () => {
      const { dispatcherMock, logSpy, prismaMock } = await publishWith({
        careerOps: [stepTitleEdit],
      });

      expect(dispatcherMock.sendPendingEmails).toHaveBeenCalledWith([
        pendingEmail,
      ]);
      expect(
        dispatcherMock.sendPendingEmails.mock.invocationCallOrder[0],
      ).toBeGreaterThan(prismaMock.$transaction.mock.invocationCallOrder[0]);
      expect(logSpy).toHaveBeenCalledWith(
        { event: NotificationType.ROADMAP_UPDATED, recipientCount: 2 },
        'Roadmap update notifications written',
      );
    });

    it('does not notify for a resource-only change', async () => {
      const { dispatcherMock } = await publishWith({
        careerOps: [resourceLink],
      });

      expect(dispatcherMock.roadmapUpdated).not.toHaveBeenCalled();
      expect(dispatcherMock.sendPendingEmails).not.toHaveBeenCalled();
    });

    it('does not notify for a retired career', async () => {
      const { dispatcherMock } = await publishWith({
        careerOps: [stepTitleEdit],
        status: CareerStatus.RETIRED,
      });

      expect(dispatcherMock.roadmapUpdated).not.toHaveBeenCalled();
    });

    it('does not notify when the publish fails', async () => {
      const { txMock, fakeCareerStrategy, dispatcherMock, service } = ctx();
      lockTo(txMock, sessionRow({ status: RevisionStatus.APPROVED }));
      seedRevisions(txMock, [
        {
          id: 'rev-1',
          contentType: 'CAREER',
          contentId: 'career-1',
          baseVersion: 0,
          snapshot: {},
        },
      ]);
      txMock.contentRevisionPublishEvent.count.mockResolvedValue(0);
      txMock.career.findUnique.mockResolvedValue({
        status: CareerStatus.PUBLISHED,
        pathway: { _count: { steps: 0 } },
      } as never);
      m(fakeCareerStrategy.plan).mockReturnValue({
        operations: [stepTitleEdit],
        blockers: [],
        advisories: [],
        stale: false,
      });

      await service
        .publish('session-1', { id: 'actor-1', role: Role.PUBLISHER })
        .catch(() => undefined);

      expect(dispatcherMock.roadmapUpdated).not.toHaveBeenCalled();
      expect(dispatcherMock.sendPendingEmails).not.toHaveBeenCalled();
    });
  });
});
