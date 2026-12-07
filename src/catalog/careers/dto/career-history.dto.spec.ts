import { describe, expect, it } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GetCareerHistoryQueryDto } from './career-history.dto';

const check = async (plain: object) => {
  const dto = plainToInstance(GetCareerHistoryQueryDto, plain);
  return { dto, errors: await validate(dto) };
};

describe('GetCareerHistoryQueryDto', () => {
  it('accepts no query', async () => {
    expect((await check({})).errors).toHaveLength(0);
  });

  it('coerces a query-string limit and allows 100', async () => {
    const { dto, errors } = await check({ limit: '100' });

    expect(errors).toHaveLength(0);
    expect(dto.limit).toBe(100);
  });

  it.each([{ limit: 0 }, { limit: 101 }, { limit: 'ten' }])(
    'rejects %j',
    async (query) => {
      expect((await check(query)).errors).not.toHaveLength(0);
    },
  );

  it('rejects a cursor over 512 characters', async () => {
    expect((await check({ cursor: 'a'.repeat(513) })).errors).not.toHaveLength(
      0,
    );
  });
});
