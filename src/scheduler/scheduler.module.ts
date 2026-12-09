import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications';
import { PrismaModule } from '../prisma';
import { UsersModule } from '../users';
import { ExportBuilderJob } from './export-builder.job';
import { ExportCleanupJob } from './export-cleanup.job';

@Module({
  imports: [PrismaModule, NotificationsModule, UsersModule],
  providers: [ExportBuilderJob, ExportCleanupJob],
  exports: [ExportBuilderJob, ExportCleanupJob],
})
export class SchedulerModule {}
