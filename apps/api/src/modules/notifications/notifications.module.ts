import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals';
import { CompaniesModule } from '../companies';
import { PeopleModule } from '../people';
import { EmailsConsumer } from './emails.consumer';
import { NotificationsConsumer } from './notifications.consumer';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PreferencesController } from './preferences.controller';
import { PreferencesService } from './preferences.service';

@Module({
  imports: [ApprovalsModule, CompaniesModule, PeopleModule],
  controllers: [NotificationsController, PreferencesController],
  providers: [EmailsConsumer, NotificationsConsumer, NotificationsService, PreferencesService],
})
export class NotificationsModule {}
