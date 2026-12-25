import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { AppNotification, NotificationType } from '../../common/contracts';
import { apiError } from '../../common/errors';
import {
  budgetUsage,
  currentMonthWindow,
  dateKeyInTimezone,
  formatDateLong,
  formatDateShort,
  formatIDR,
  formatPercent,
  formatSignedIDR,
  localWeekday,
  monthKeyInTimezone,
  startOfLocalDay,
  totalsInRange,
  zonedDateTimeToUtc,
  zonedParts,
} from '../../common/finance';
import {
  mapAccountRow,
  mapBudgetRow,
  mapNotificationRow,
  mapPreferencesRow,
  mapRecurringBillRow,
  mapSavingsGoalRow,
  mapTransactionRow,
  type AccountRow,
  type BudgetRow,
  type NotificationRow,
  type PreferencesRow,
  type RecurringBillRow,
  type SavingsGoalRow,
  type TransactionRow,
} from '../../common/mappers';
import { DatabaseService } from '../../database/database.service';
import { MailService } from '../../mail/mail.service';
import { PROVIDER_MAP } from '../accounts/providers';

type NewNotification = {
  type: NotificationType;
  title: string;
  body: string;
  href: string | null;
  dedupeKey: string;
};

const DAY_MS = 86_400_000;

@Injectable()
export class NotificationsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly mail: MailService,
  ) {}

  private async loadContext(client: PoolClient, userId: string) {
    await client.query(
      `INSERT INTO user_preferences (user_id) VALUES ($1)
       ON CONFLICT (user_id) DO NOTHING`,
      [userId],
    );
    const preferencesRow = (
      await client.query<PreferencesRow>(
        'SELECT * FROM user_preferences WHERE user_id = $1',
        [userId],
      )
    ).rows[0];
    const preferences = mapPreferencesRow(preferencesRow);
    const transactions = (
      await client.query<TransactionRow>(
        'SELECT * FROM transactions WHERE user_id = $1 ORDER BY occurred_at ASC',
        [userId],
      )
    ).rows.map(mapTransactionRow);
    const budgets = (
      await client.query<BudgetRow>(
        'SELECT * FROM budgets WHERE user_id = $1',
        [userId],
      )
    ).rows.map(mapBudgetRow);
    const goals = (
      await client.query<SavingsGoalRow>(
        'SELECT * FROM savings_goals WHERE user_id = $1',
        [userId],
      )
    ).rows.map(mapSavingsGoalRow);
    const bills = (
      await client.query<RecurringBillRow>(
        'SELECT * FROM recurring_bills WHERE user_id = $1',
        [userId],
      )
    ).rows.map(mapRecurringBillRow);
    const accounts = (
      await client.query<AccountRow>(
        'SELECT * FROM financial_accounts WHERE user_id = $1',
        [userId],
      )
    ).rows.map(mapAccountRow);
    return { preferences, transactions, budgets, goals, bills, accounts };
  }

  async evaluate(userId: string, now: Date = new Date()): Promise<boolean> {
    let mailContext: {
      email: string;
      displayName: string;
      notifyEmail: boolean;
    } | null = null;
    const created: NewNotification[] = [];
    const changed = await this.db.transaction(async (client) => {
      const locked = await client.query<{
        id: string;
        email: string;
        display_name: string;
      }>(
        'SELECT id, email, display_name FROM users WHERE id = $1 FOR UPDATE',
        [userId],
      );
      const lockedUser = locked.rows[0];
      if (!lockedUser) return false;
      mailContext = {
        email: lockedUser.email,
        displayName: lockedUser.display_name,
        notifyEmail: false,
      };

      const { preferences, transactions, budgets, goals, bills, accounts } =
        await this.loadContext(client, userId);
      mailContext.notifyEmail = preferences.notifyEmail;
      const existing = new Set(
        (
          await client.query<{ dedupe_key: string }>(
            'SELECT dedupe_key FROM notifications WHERE user_id = $1',
            [userId],
          )
        ).rows.map((row) => row.dedupe_key),
      );
      const timezone = preferences.timezone;
      const pending: NewNotification[] = [];
      const push = (item: NewNotification) => {
        if (existing.has(item.dedupeKey)) return;
        existing.add(item.dedupeKey);
        pending.push(item);
      };

      if (preferences.notifyBudget) {
        for (const budget of budgets.filter(
          (item) => item.status === 'active',
        )) {
          if (
            new Date(budget.periodEnd).getTime() <
            now.getTime() - DAY_MS
          ) {
            continue;
          }
          const usage = budgetUsage(budget, transactions);
          const period = monthKeyInTimezone(budget.periodStart, timezone);
          if (usage.percent >= 100) {
            const excess = usage.spent - budget.amountLimit;
            push({
              type: 'budget',
              title: `Anggaran "${budget.name}" terlampaui`,
              body: `Pemakaian ${formatPercent(usage.percent)} (${formatIDR(usage.spent)} dari ${formatIDR(budget.amountLimit)}). Kelebihan ${formatIDR(excess)}.`,
              href: '/budgets',
              dedupeKey: `budget:${budget.id}:${period}:100`,
            });
          } else if (usage.percent >= 80) {
            push({
              type: 'budget',
              title: `Anggaran "${budget.name}" hampir penuh`,
              body: `Pemakaian ${formatPercent(usage.percent)} (${formatIDR(usage.spent)} dari ${formatIDR(budget.amountLimit)}). Sisa batas ${formatIDR(Math.max(0, usage.remaining))}.`,
              href: '/budgets',
              dedupeKey: `budget:${budget.id}:${period}:80`,
            });
          }
        }
      }

      if (preferences.notifyBills) {
        const todayStart = startOfLocalDay(now, timezone).getTime();
        const leadMs = preferences.billReminderDays * DAY_MS;
        for (const bill of bills.filter(
          (item) => item.status === 'active' && item.reminderEnabled,
        )) {
          const dueDay = startOfLocalDay(bill.nextDueAt, timezone).getTime();
          const dueKey = dateKeyInTimezone(bill.nextDueAt, timezone);
          let title: string;
          let timing: string;
          if (dueDay < todayStart) {
            title = `Tagihan "${bill.name}" lewat jatuh tempo`;
            timing = `sudah jatuh tempo pada ${formatDateLong(bill.nextDueAt, timezone)}`;
          } else if (dueDay === todayStart) {
            title = `Tagihan "${bill.name}" jatuh tempo hari ini`;
            timing = `jatuh tempo hari ini, ${formatDateLong(bill.nextDueAt, timezone)}`;
          } else if (dueDay <= todayStart + leadMs) {
            const days = Math.round((dueDay - todayStart) / DAY_MS);
            title = `Tagihan "${bill.name}" mendekati jatuh tempo`;
            timing = `jatuh tempo dalam ${days} hari (${formatDateLong(bill.nextDueAt, timezone)})`;
          } else {
            continue;
          }
          push({
            type: 'bill',
            title,
            body: `Estimasi ${formatIDR(bill.amount)} · ${timing}. Tandai dibayar setelah pembayaran dilakukan.`,
            href: '/bills',
            dedupeKey: `bill:${bill.id}:${dueKey}`,
          });
        }
      }

      if (preferences.notifyGoals) {
        for (const goal of goals.filter((item) => item.status === 'active')) {
          const percent =
            goal.targetAmount > 0
              ? Math.min(100, (goal.currentAmount / goal.targetAmount) * 100)
              : 0;
          const remaining = Math.max(0, goal.targetAmount - goal.currentAmount);
          for (const milestone of [25, 50, 75, 100]) {
            if (percent < milestone) continue;
            push({
              type: 'goal',
              title:
                milestone === 100
                  ? `Target "${goal.name}" mencapai 100%`
                  : `Target "${goal.name}" mencapai ${milestone}%`,
              body: `Progres ${formatPercent(percent)} (${formatIDR(goal.currentAmount)} dari ${formatIDR(goal.targetAmount)}). Selisih menuju target ${formatIDR(remaining)}.`,
              href: '/goals',
              dedupeKey: `goal:${goal.id}:${milestone}`,
            });
          }
        }
      }

      if (preferences.notifySync) {
        for (const account of accounts) {
          if (
            account.status !== 'error' &&
            account.status !== 'needs_reauth'
          ) {
            continue;
          }
          const isExpired = account.status === 'needs_reauth';
          const providerName = PROVIDER_MAP[account.provider]?.name ?? account.provider;
          push({
            type: 'sync',
            title: isExpired
              ? `Akun "${account.displayName}" perlu diotorisasi ulang`
              : `Sinkronisasi akun "${account.displayName}" gagal`,
            body: `${providerName} ${isExpired ? 'memerlukan otorisasi ulang agar sinkronisasi bisa berjalan lagi' : 'tidak merespons saat sinkronisasi terakhir'}. Data terakhir mungkin belum terbaru; buka halaman Akun untuk mencoba lagi.`,
            href: '/accounts',
            dedupeKey: `sync:${account.id}:${account.status}:${account.lastSyncedAt ?? account.connectedAt}`,
          });
        }
      }

      if (preferences.summaryFrequency !== 'off') {
        let start: Date;
        let key: string;
        let label: string;
        let title: string;
        if (preferences.summaryFrequency === 'daily') {
          start = startOfLocalDay(now, timezone);
          key = `summary:daily:${dateKeyInTimezone(now, timezone)}`;
          label = `hari ini (${formatDateLong(now, timezone)})`;
          title = 'Ringkasan harian';
        } else if (preferences.summaryFrequency === 'weekly') {
          const parts = zonedParts(now, timezone);
          const dayOffset = (localWeekday(now, timezone) + 6) % 7;
          const monday = new Date(
            Date.UTC(parts.year, parts.month - 1, parts.day - dayOffset),
          );
          start = zonedDateTimeToUtc(
            monday.getUTCFullYear(),
            monday.getUTCMonth() + 1,
            monday.getUTCDate(),
            0,
            0,
            0,
            0,
            timezone,
          );
          key = `summary:weekly:${dateKeyInTimezone(start, timezone)}`;
          label = `minggu ini (${formatDateShort(start, timezone)} – ${formatDateShort(now, timezone)})`;
          title = 'Ringkasan mingguan';
        } else {
          start = currentMonthWindow(now, timezone).start;
          key = `summary:monthly:${monthKeyInTimezone(now, timezone)}`;
          label = `bulan ${formatDateLong(start, timezone).replace(/^\d+\s/, '')}`;
          title = 'Ringkasan bulanan';
        }
        const totals = totalsInRange(transactions, start, now);
        push({
          type: 'summary',
          title,
          body: `Rekap ${label}: pemasukan ${formatIDR(totals.income)}, pengeluaran ${formatIDR(totals.expense)}, arus kas bersih ${formatSignedIDR(totals.net)}.`,
          href: '/analytics',
          dedupeKey: key,
        });
      }

      let didChange = false;
      for (const item of pending) {
        const inserted = await client.query(
          `INSERT INTO notifications
             (id, user_id, type, title, body, href, read_at, dedupe_key, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, $8)
           ON CONFLICT (user_id, dedupe_key) DO NOTHING`,
          [
            randomUUID(),
            userId,
            item.type,
            item.title,
            item.body,
            item.href,
            item.dedupeKey,
            now.toISOString(),
          ],
        );
        if ((inserted.rowCount ?? 0) > 0) {
          didChange = true;
          created.push(item);
        }
      }
      return didChange;
    });
    if (changed && mailContext) {
      const context = mailContext as {
        email: string;
        displayName: string;
        notifyEmail: boolean;
      };
      if (context.notifyEmail) {
        for (const item of created) {
          await this.mail.sendNotificationEmail(
            context.email,
            context.displayName,
            { title: item.title, body: item.body, href: item.href },
          );
        }
      }
    }
    return changed;
  }

  async list(userId: string): Promise<AppNotification[]> {
    await this.evaluate(userId);
    const result = await this.db.query<NotificationRow>(
      `SELECT * FROM notifications
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC`,
      [userId],
    );
    return result.rows.map(mapNotificationRow);
  }

  async markRead(
    userId: string,
    notificationId: string,
  ): Promise<AppNotification> {
    const result = await this.db.query<NotificationRow>(
      `UPDATE notifications
       SET read_at = COALESCE(read_at, NOW())
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [notificationId, userId],
    );
    const row = result.rows[0];
    if (!row) {
      apiError('Notifikasi tidak ditemukan.', HttpStatus.NOT_FOUND);
    }
    return mapNotificationRow(row);
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const result = await this.db.query(
      `UPDATE notifications
       SET read_at = NOW()
       WHERE user_id = $1 AND read_at IS NULL`,
      [userId],
    );
    return { updated: result.rowCount ?? 0 };
  }
}
