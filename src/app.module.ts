import { Module } from '@nestjs/common';
import { CommonModule } from './common';
import { AppConfigModule } from './config';
import { HealthModule } from './health';
import { PrismaModule } from './prisma';
import { UsersModule } from './users';
import { AppLoggerModule } from './logger';
import { AuthModule } from './auth';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { throttlerOptionsFactory } from './common/throttler';
import { FieldsModule } from './fields';
import { CareersModule } from './catalog/careers';
import { PathwayStepsModule } from './catalog/pathway-steps';
import { SkillsModule } from './skills';
import { NotificationsModule } from './notifications/notifications.module';
import { PathwaysModule } from './catalog/pathways/pathways.module';
import { ReferenceModule } from './reference/reference.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { FeedbackModule } from './feedback';
import { TeamsModule } from './teams';
import { ContentRevisionsModule } from './catalog/content-revisions/content-revisions.module';
import { OpportunitiesModule } from './opportunities';
import { CloudinaryModule } from './cloudinary/cloudinary.module';
import { DashboardModule } from './dashboard';
import { RevisionsModule } from './revisions/revisions.module';
import { SchedulerModule } from './scheduler/scheduler.module';
import { ScheduleModule } from '@nestjs/schedule';

@Module({
  imports: [
    AppConfigModule,
    AppLoggerModule,
    CommonModule,
    PrismaModule,
    HealthModule,
    UsersModule,
    AuthModule,
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: throttlerOptionsFactory,
    }),
    FieldsModule,
    CareersModule,
    PathwayStepsModule,
    SkillsModule,
    NotificationsModule,
    PathwaysModule,
    ReferenceModule,
    AnalyticsModule,
    FeedbackModule,
    TeamsModule,
    ContentRevisionsModule,
    OpportunitiesModule,
    CloudinaryModule,
    DashboardModule,
    RevisionsModule,
    ScheduleModule.forRoot(),
    SchedulerModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
