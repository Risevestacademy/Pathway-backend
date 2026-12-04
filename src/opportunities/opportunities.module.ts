import { Module } from '@nestjs/common';
import { PathwaysModule } from '../catalog/pathways';
import { OpportunitiesService } from './opportunities.service';
import { OpportunitiesController } from './opportunities.controller';
import { MeOpportunitiesController } from './me-opportunities.controller';
import { AdminOpportunitiesController } from './admin-opportunities.controller';
import { AdminOpportunitiesService } from './admin-opportunities.service';

@Module({
  imports: [PathwaysModule],
  controllers: [
    OpportunitiesController,
    MeOpportunitiesController,
    AdminOpportunitiesController,
  ],
  providers: [OpportunitiesService, AdminOpportunitiesService],
})
export class OpportunitiesModule {}
