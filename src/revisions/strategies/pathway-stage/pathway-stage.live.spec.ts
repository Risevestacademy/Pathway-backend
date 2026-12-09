import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import { loadLivePathwayStage, lockPathwayStage } from './pathway-stage.live';

const asTx = (t: TxMock): Prisma.TransactionClient =>
  t as unknown as Prisma.TransactionClient;

describe('loadLivePathwayStage', () => {
  it('queries the PathwayStage row by id with step count and quiz presence', async () => {
    const t = makeTxMock();
    t.pathwayStage.findUnique.mockResolvedValue({
      id: 'stage-1',
      pathwayId: 'pathway-1',
      title: 'Foundations',
      description: null,
      order: 1,
      _count: { steps: 3 },
      quiz: { id: 'quiz-1' },
    } as never);

    const result = await loadLivePathwayStage(asTx(t), 'stage-1');

    expect(t.pathwayStage.findUnique).toHaveBeenCalledTimes(1);
    expect(t.pathwayStage.findUnique).toHaveBeenCalledWith({
      where: { id: 'stage-1' },
      include: {
        _count: { select: { steps: true } },
        quiz: { select: { id: true } },
      },
    });
    expect(result).toEqual({
      id: 'stage-1',
      pathwayId: 'pathway-1',
      title: 'Foundations',
      description: null,
      order: 1,
      stepCount: 3,
      hasQuiz: true,
    });
  });

  it('sets hasQuiz to false when quiz is null', async () => {
    const t = makeTxMock();
    t.pathwayStage.findUnique.mockResolvedValue({
      id: 'stage-1',
      pathwayId: 'pathway-1',
      title: 'Foundations',
      description: null,
      order: 1,
      _count: { steps: 0 },
      quiz: null,
    } as never);

    const result = await loadLivePathwayStage(asTx(t), 'stage-1');
    expect(result).toMatchObject({ stepCount: 0, hasQuiz: false });
  });

  it('returns null when the row is missing', async () => {
    const t = makeTxMock();
    t.pathwayStage.findUnique.mockResolvedValue(null as never);

    expect(await loadLivePathwayStage(asTx(t), 'stage-1')).toBeNull();
  });
});

describe('lockPathwayStage', () => {
  it('locks the PathwayStage row for update', async () => {
    const t = makeTxMock();

    await lockPathwayStage(asTx(t), 'stage-1');

    expect(t.$queryRaw).toHaveBeenCalledTimes(1);
    const [strings, id] = t.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      string,
    ];
    expect(strings.join('?')).toBe(
      'SELECT 1 FROM "PathwayStage" WHERE "id" = ? FOR UPDATE',
    );
    expect(id).toBe('stage-1');
  });
});
