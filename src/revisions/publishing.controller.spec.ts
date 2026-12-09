import { describe, expect, it, jest } from '@jest/globals';
import { ROLE_RANK } from '../common';
import { MIN_ROLE_KEY } from '../common/decorators/min-role.decorator';
import { Role } from '../generated/prisma/client';
import { PublishingController } from './publishing.controller';
import type { PublishingService } from './publishing.service';
import type { ApprovedSessionsResponseDto } from './dto/approved-sessions.dto';

describe('PublishingController › listApproved', () => {
  const listApprovedSessions =
    jest.fn<PublishingService['listApprovedSessions']>();
  const controller = new PublishingController({
    listApprovedSessions,
  } as unknown as PublishingService);

  it('passes the parsed query to the service and returns its page', async () => {
    const page: ApprovedSessionsResponseDto = {
      sessions: [],
      nextCursor: null,
    };
    listApprovedSessions.mockResolvedValue(page);

    const result = await controller.listApproved({ limit: 5, cursor: 'c' });

    expect(listApprovedSessions).toHaveBeenCalledWith({
      limit: 5,
      cursor: 'c',
    });
    expect(result).toBe(page);
  });

  it('requires at least PUBLISHER', () => {
    expect(
      Reflect.getMetadata(
        MIN_ROLE_KEY,
        PublishingController.prototype.listApproved,
      ),
    ).toBe(ROLE_RANK[Role.PUBLISHER]);
  });
});
