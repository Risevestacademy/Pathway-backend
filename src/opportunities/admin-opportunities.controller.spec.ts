import { describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { AdminOpportunitiesController } from './admin-opportunities.controller';
import { AdminOpportunitiesService } from './admin-opportunities.service';
import type { AdminOpportunityDto } from './dto/admin-opportunity.dto';

describe('AdminOpportunitiesController', () => {
  const service = {
    getOpportunity: jest.fn<(id: string) => Promise<AdminOpportunityDto>>(),
  };

  it('passes the id to adminOpportunitiesService.getOpportunity and returns its result', async () => {
    const module = await Test.createTestingModule({
      controllers: [AdminOpportunitiesController],
      providers: [{ provide: AdminOpportunitiesService, useValue: service }],
    }).compile();
    const controller = module.get(AdminOpportunitiesController);
    const opportunity = { id: 'opp-1' } as AdminOpportunityDto;
    service.getOpportunity.mockResolvedValue(opportunity);

    await expect(controller.getOpportunity('opp-1')).resolves.toBe(opportunity);
    expect(service.getOpportunity).toHaveBeenCalledWith('opp-1');
  });
});
