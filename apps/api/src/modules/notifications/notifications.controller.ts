import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  idSchema,
  notificationQuerySchema,
  readNotificationsSchema,
  type NotificationPage,
  type NotificationQuery,
  type ReadNotifications,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { NotificationsService } from './notifications.service';

@Controller('api/app/notifications')
@Allow('user')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(
    @CurrentUser() actor: UserActor,
    @Query(zod(notificationQuerySchema)) query: NotificationQuery,
  ): Promise<NotificationPage> {
    return this.notifications.list(actor, query);
  }

  @Post('read')
  @HttpCode(204)
  readAll(
    @CurrentUser() actor: UserActor,
    @Body(zod(readNotificationsSchema)) { upTo }: ReadNotifications,
  ): Promise<void> {
    return this.notifications.readAll(actor, upTo);
  }

  @Post(':id/read')
  @HttpCode(204)
  read(@CurrentUser() actor: UserActor, @Param('id', zod(idSchema)) id: string): Promise<void> {
    return this.notifications.read(actor, id);
  }
}
