import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { UserSessionLookup } from './user-session-lookup.service';
import { UserAccountSettingsService } from './user-account-settings.service';
import { MeController } from './me-controller';

@Module({
  controllers: [UsersController, MeController],
  providers: [UsersService, UserSessionLookup, UserAccountSettingsService],
  exports: [UsersService, UserSessionLookup],
})
export class UsersModule {}
