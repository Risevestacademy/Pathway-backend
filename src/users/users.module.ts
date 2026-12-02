import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications';
import { UsersController } from './users.controller';
import { MeController } from './me-controller';
import { UsersService } from './users.service';
import { UserSessionLookup } from './user-session-lookup.service';
import { UserAccountSettingsService } from './user-account-settings.service';

@Module({
  imports: [NotificationsModule],
  controllers: [UsersController, MeController],
  providers: [UsersService, UserSessionLookup, UserAccountSettingsService],
  exports: [UsersService, UserSessionLookup],
})
export class UsersModule {}
