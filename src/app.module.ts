import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AuditModule } from './audit/audit.service';
import { DatabaseModule } from './database/database.module';
import { PrismaModule } from './database/prisma.service';
import { AccountsModule } from './modules/accounts/accounts.module';
import { AuthModule } from './modules/auth/auth.module';
import { BillsModule } from './modules/bills/bills.module';
import { BudgetsModule } from './modules/budgets/budgets.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { GoalsModule } from './modules/goals/goals.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ReportsModule } from './modules/reports/reports.module';
import { TransactionsModule } from './modules/transactions/transactions.module';
import { MailModule } from './mail/mail.service';
import { RedisModule } from './redis/redis.service';
import { SchedulerModule } from './scheduler/scheduler.module';

@Module({
  imports: [
    DatabaseModule,
    PrismaModule,
    AuditModule,
    MailModule,
    RedisModule,
    AuthModule,
    NotificationsModule,
    AccountsModule,
    TransactionsModule,
    BudgetsModule,
    GoalsModule,
    BillsModule,
    DashboardModule,
    ReportsModule,
    SchedulerModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
