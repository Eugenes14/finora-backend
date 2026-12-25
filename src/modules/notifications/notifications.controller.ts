import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { PublicUser } from '../../common/contracts';
import { assertUuid } from '../../common/validation';
import { CurrentUser } from '../auth/auth.decorators';
import { AuthGuard } from '../auth/auth.guard';
import { NotificationsService } from './notifications.service';

@Controller('api/notifications')
@UseGuards(AuthGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  async list(@CurrentUser() user: PublicUser) {
    return { notifications: await this.notifications.list(user.id) };
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  async markAllRead(@CurrentUser() user: PublicUser) {
    return this.notifications.markAllRead(user.id);
  }

  @Patch(':notificationId/read')
  async markRead(
    @CurrentUser() user: PublicUser,
    @Param('notificationId') notificationId: string,
  ) {
    assertUuid(notificationId, 'Notifikasi tidak valid.');
    return {
      notification: await this.notifications.markRead(
        user.id,
        notificationId.toLowerCase(),
      ),
    };
  }
}
