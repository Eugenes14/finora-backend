import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';
import { ProviderGatewayService } from './provider-gateway.service';

@Module({
  imports: [AuthModule, NotificationsModule],
  controllers: [AccountsController],
  providers: [AccountsService, ProviderGatewayService],
  exports: [AccountsService],
})
export class AccountsModule {}
