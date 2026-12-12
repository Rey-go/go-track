import type { Schema } from '@go-track/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser, type Principal } from '../auth/principal.js';
import { Operation } from '../common/contract.js';
import { DEFAULT_PAGE_SIZE } from '../common/pagination.js';
import { type NotificationListQuery, NotificationsService } from './notifications.service.js';

/** Cada persona solo ve y configura sus propias notificaciones: no requiere permisos. */
@Controller()
export class NotificationsController {
  constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService) {}

  @Get('notifications')
  @Operation('listNotifications')
  list(
    @CurrentUser() user: Principal,
    @Query() query: Partial<NotificationListQuery>,
  ): Promise<Schema<'NotificationPage'>> {
    return this.notifications.list(user, { ...query, limit: query.limit ?? DEFAULT_PAGE_SIZE });
  }

  @Post('notifications/read')
  @HttpCode(200)
  @Operation('markNotificationsRead')
  markRead(
    @CurrentUser() user: Principal,
    @Body() body: Schema<'MarkReadRequest'>,
  ): Promise<Schema<'UnreadCount'>> {
    return this.notifications.markRead(user, body);
  }

  @Get('me/notification-settings')
  @Operation('getNotificationSettings')
  settings(@CurrentUser() user: Principal): Promise<Schema<'NotificationSettings'>> {
    return this.notifications.settings(user);
  }

  @Put('me/notification-settings')
  @Operation('updateNotificationSettings')
  updateSettings(
    @CurrentUser() user: Principal,
    @Body() body: Schema<'UpdateNotificationSettingsRequest'>,
  ): Promise<Schema<'NotificationSettings'>> {
    return this.notifications.updateSettings(user, body);
  }

  @Get('me/push-subscriptions')
  @Operation('getPushConfig')
  pushConfig(@CurrentUser() user: Principal): Promise<Schema<'PushConfig'>> {
    return this.notifications.pushConfig(user);
  }

  @Post('me/push-subscriptions')
  @Operation('createPushSubscription')
  subscribe(
    @CurrentUser() user: Principal,
    @Body() body: Schema<'CreatePushSubscriptionRequest'>,
  ): Promise<Schema<'PushSubscription'>> {
    return this.notifications.subscribe(user, body);
  }

  @Delete('me/push-subscriptions/:subscriptionId')
  @HttpCode(204)
  @Operation('deletePushSubscription')
  async unsubscribe(
    @CurrentUser() user: Principal,
    @Param('subscriptionId') id: string,
  ): Promise<void> {
    await this.notifications.unsubscribe(user, id);
  }
}
