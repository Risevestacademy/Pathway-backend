import { describe, expect, it } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Role } from '../../generated/prisma/client';
import {
  GetTeamMembersQueryDto,
  UpdateTeamMemberRoleDto,
} from './team-members.dto';

const check = async (plain: object) => {
  const dto = plainToInstance(GetTeamMembersQueryDto, plain);
  return { dto, errors: await validate(dto) };
};

describe('GetTeamMembersQueryDto', () => {
  it('accepts no query', async () => {
    expect((await check({})).errors).toHaveLength(0);
  });

  it.each([Role.EDITOR, Role.REVIEWER, Role.PUBLISHER, Role.ADMIN])(
    'accepts the %s role filter',
    async (role) => {
      expect((await check({ role })).errors).toHaveLength(0);
    },
  );

  it.each([Role.USER, 'OWNER'])('rejects the %s role filter', async (role) => {
    expect((await check({ role })).errors).not.toHaveLength(0);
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

describe('UpdateTeamMemberRoleDto', () => {
  const errorsFor = (plain: object) =>
    validate(plainToInstance(UpdateTeamMemberRoleDto, plain));

  it.each([Role.EDITOR, Role.REVIEWER, Role.PUBLISHER, Role.ADMIN])(
    'accepts %s',
    async (role) => {
      expect(await errorsFor({ role })).toHaveLength(0);
    },
  );

  it.each([{ role: Role.USER }, { role: 'OWNER' }, {}])(
    'rejects %j',
    async (body) => {
      expect(await errorsFor(body)).not.toHaveLength(0);
    },
  );
});
