import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { RedisService } from '../redis/redis.service';
import { AccountsService } from '../modules/accounts/accounts.service';
import { NotificationsService } from '../modules/notifications/notifications.service';
import { ReportsService } from '../modules/reports/reports.service';

export type SchedulerRunResult = {
  skipped: boolean;
  users: number;
  syncedAccounts: number;
  notificationsUpdated: number;
  reports: number;
};

const LOCK_KEY = 'finora:scheduler:lock';

@Injectable()
export class SchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SchedulerService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly accounts: AccountsService,
    private readonly notifications: NotificationsService,
    private readonly reports: ReportsService,
  ) {}

  private enabled(): boolean {
    const fallback = process.env.NODE_ENV === 'test' ? 'false' : 'true';
    return (process.env.SCHEDULER_ENABLED ?? fallback) === 'true';
  }

  private intervalMs(): number {
    const configured = Number(
      process.env.SCHEDULER_INTERVAL_MS ?? 15 * 60 * 1000,
    );
    return Number.isFinite(configured)
      ? Math.max(5_000, configured)
      : 15 * 60 * 1000;
  }

  onApplicationBootstrap(): void {
    if (!this.enabled()) return;
    const interval = this.intervalMs();
    this.logger.log(
      `Scheduler aktif setiap ${Math.round(interval / 1000)} detik (${this.redis.enabled ? 'lock Redis' : 'lock lokal'}).`,
    );
    void this.runOnce();
    this.timer = setInterval(() => {
      void this.runOnce();
    }, interval);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runOnce(now: Date = new Date()): Promise<SchedulerRunResult> {
    const empty: SchedulerRunResult = {
      skipped: false,
      users: 0,
      syncedAccounts: 0,
      notificationsUpdated: 0,
      reports: 0,
    };
    if (this.running) return { ...empty, skipped: true };
    this.running = true;
    let lockToken: string | null = null;
    if (this.redis.enabled) {
      const ttl = Math.max(
        60,
        Math.ceil(this.intervalMs() / 1000) * 2,
      );
      lockToken = await this.redis.acquireLock(LOCK_KEY, ttl);
      if (!lockToken) {
        this.running = false;
        return { ...empty, skipped: true };
      }
    }
    try {
      const users = await this.db.query<{ id: string }>(
        'SELECT id FROM users ORDER BY created_at ASC',
      );
      for (const user of users.rows) {
        try {
          const syncResult = await this.accounts.syncAllAccounts(user.id);
          const notificationChanged = await this.notifications.evaluate(
            user.id,
            now,
          );
          const reports = await this.reports.ensureMonthlyReports(user.id);
          empty.users += 1;
          empty.syncedAccounts += syncResult.synced;
          if (notificationChanged) empty.notificationsUpdated += 1;
          empty.reports += reports.length;
        } catch (error) {
          this.logger.warn(
            `Worker gagal memproses pengguna ${user.id}: ${error instanceof Error ? error.message : 'kesalahan tidak diketahui'}`,
          );
        }
      }
      return empty;
    } finally {
      if (lockToken) await this.redis.releaseLock(LOCK_KEY, lockToken);
      this.running = false;
    }
  }
}
