import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import {
  notificationKindSchema,
  saveNotificationPreferenceSchema,
  type NotificationKind,
  type NotificationPreferenceDetails,
  type NotificationPreferenceList,
  type SaveNotificationPreference,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { PreferencesService } from './preferences.service';

@Controller('api/app/notification-preferences')
@Allow('user')
export class PreferencesController {
  constructor(private readonly preferences: PreferencesService) {}

  @Get()
  async list(@CurrentUser() actor: UserActor): Promise<NotificationPreferenceList> {
    return { items: await this.preferences.list(actor) };
  }

  @Put(':kind')
  save(
    @CurrentUser() actor: UserActor,
    @Param('kind', zod(notificationKindSchema)) kind: NotificationKind,
    @Body(zod(saveNotificationPreferenceSchema)) body: SaveNotificationPreference,
  ): Promise<NotificationPreferenceDetails> {
    return this.preferences.save(actor, kind, body);
  }
}
