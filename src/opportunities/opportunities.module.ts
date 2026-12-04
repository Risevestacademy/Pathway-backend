import { Module } from '@nestjs/common';
import { PathwaysModule } from '../catalog/pathways';
import { OpportunitiesService } from './opportunities.service';
import { OpportunitiesController } from './opportunities.controller';
import { MeOpportunitiesController } from './me-opportunities.controller';
import { AdminOpportunitiesController } from './admin-opportunities.controller';
import { AdminOpportunitiesService } from './admin-opportunities.service';
import { OpportunityStatusController } from './opportunity-status.controller';
import { OpportunityStatusService } from './opportunity-status.service';

@Module({
  imports: [PathwaysModule],
  controllers: [
    OpportunitiesController,
    MeOpportunitiesController,
    AdminOpportunitiesController,
    OpportunityStatusController,
  ],
  providers: [
    OpportunitiesService,
    AdminOpportunitiesService,
    OpportunityStatusService,
  ],
})
export class OpportunitiesModule {}
