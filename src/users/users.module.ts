import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications';
import { UsersController } from './users.controller';
import { MeController } from './me-controller';
import { UsersService } from './users.service';
import { UserSessionLookup } from './user-session-lookup.service';
import { UserAccountSettingsService } from './user-account-settings.service';
import { DataExportsService } from './data-exports.service';
import { DataExportBuilder } from './data-export.builder';
import { DataExportsController } from './data-exports.controller';

@Module({
  imports: [NotificationsModule],
  controllers: [UsersController, MeController, DataExportsController],
  providers: [
    UsersService,
    UserSessionLookup,
    UserAccountSettingsService,
    DataExportsService,
    DataExportBuilder,
  ],
  exports: [UsersService, UserSessionLookup, DataExportBuilder],
})
export class UsersModule {}
