import { HttpStatus, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type {
  Account,
  AppNotification,
  BillPayment,
  Budget,
  CategoryId,
  PublicUser,
  RecurringBill,
  SavingsGoal,
  SyncLog,
  Transaction,
  TransactionAudit,
  UserPreferences,
} from '../../common/contracts';
import { apiError } from '../../common/errors';
import {
  balanceTrend,
  cashflowBuckets,
  currentMonthWindow,
  expenseBreakdown,
  percentChange,
  rangeSummary,
  sumConnectedBalance,
  totalsInRange,
  type RangeKey,
} from '../../common/finance';
import {
  mapAccountRow,
  mapBillPaymentRow,
  mapBudgetRow,
  mapCategoryRow,
  mapNotificationRow,
  mapPreferencesRow,
  mapRecurringBillRow,
  mapSavingsGoalRow,
  mapSyncLogRow,
  mapTransactionRow,
  mapUserRow,
  type AccountRow,
  type BillPaymentRow,
  type BudgetRow,
  type CategoryRow,
  type NotificationRow,
  type PreferencesRow,
  type RecurringBillRow,
  type SavingsGoalRow,
  type SyncLogRow,
  type TransactionRow,
  type UserRow,
} from '../../common/mappers';
import { getUserTimezone } from '../../common/timezone';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';

type CategoryBreakdown = ReturnType<typeof expenseBreakdown>[number];

function serializeBreakdown(items: CategoryBreakdown[]) {
  return items;
}

function trendMeta(
  points: ReturnType<typeof balanceTrend>,
): { delta: number; percentChange: number | null } {
  if (points.length <= 1) return { delta: 0, percentChange: null };
  const first = points[0].balance;
  const last = points[points.length - 1].balance;
  const delta = last - first;
  return {
    delta,
    percentChange: first !== 0 ? Math.abs((delta / first) * 100) : null,
  };
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  private async loadAccounts(userId: string): Promise<Account[]> {
    const result = await this.db.query<AccountRow>(
      `SELECT * FROM financial_accounts
       WHERE user_id = $1
       ORDER BY connected_at DESC, id DESC`,
      [userId],
    );
    return result.rows.map(mapAccountRow);
  }

  private async loadTransactions(userId: string): Promise<Transaction[]> {
    const result = await this.db.query<TransactionRow>(
      `SELECT * FROM transactions
       WHERE user_id = $1
       ORDER BY occurred_at ASC, created_at ASC, id ASC`,
      [userId],
    );
    return result.rows.map(mapTransactionRow);
  }

  async getDashboard(userId: string, range: RangeKey) {
    await this.notifications.evaluate(userId);
    const timezone = await getUserTimezone(this.db, userId);
    const [accounts, transactions] = await Promise.all([
      this.loadAccounts(userId),
      this.loadTransactions(userId),
    ]);
    const now = new Date();
    const totalBalance = sumConnectedBalance(accounts);
    const connected = accounts.filter((account) => account.status === 'connected');
    const attentionAccounts = accounts.filter((account) =>
      ['pending', 'needs_reauth', 'error'].includes(account.status),
    );
    const lastSyncedAt =
      connected
        .map((account) => account.lastSyncedAt)
        .filter((value): value is string => Boolean(value))
        .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] ??
      null;

    const month = currentMonthWindow(now, timezone);
    const current = totalsInRange(transactions, month.start, month.end);
    const previous = totalsInRange(
      transactions,
      month.prevStart,
      month.prevEnd,
      true,
    );
    const points = balanceTrend(
      transactions,
      totalBalance,
      range,
      now,
      timezone,
    );
    const recent = [...transactions]
      .sort(
        (a, b) =>
          new Date(b.occurredAt).getTime() -
            new Date(a.occurredAt).getTime() ||
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      )
      .slice(0, 6);

    return {
      generatedAt: now.toISOString(),
      range,
      totalBalance,
      currency: 'IDR' as const,
      lastSyncedAt,
      connectedAccountCount: connected.length,
      attentionAccounts,
      month: {
        start: month.start.toISOString(),
        end: month.end.toISOString(),
        income: current.income,
        expense: current.expense,
        net: current.net,
        count: current.count,
        previous: previous,
        incomeChange: percentChange(current.income, previous.income),
        expenseChange: percentChange(current.expense, previous.expense),
        expenseRatio:
          current.income > 0 ? (current.expense / current.income) * 100 : null,
      },
      expenseByCategory: serializeBreakdown(
        expenseBreakdown(transactions, month.start, month.end),
      ),
      balanceTrend: {
        range,
        points,
        ...trendMeta(points),
      },
      recentTransactions: recent,
    };
  }

  async getAnalytics(
    userId: string,
    range: RangeKey,
    categoryId?: CategoryId,
  ) {
    if (categoryId) {
      const category = await this.db.query<{ id: string }>(
        `SELECT id FROM categories
         WHERE id = $1 AND type = 'expense'
           AND (user_id IS NULL OR user_id = $2)`,
        [categoryId, userId],
      );
      if (!category.rows[0]) apiError('Kategori tidak valid.');
    }
    const timezone = await getUserTimezone(this.db, userId);
    const [accounts, transactions] = await Promise.all([
      this.loadAccounts(userId),
      this.loadTransactions(userId),
    ]);
    const now = new Date();
    const summary = rangeSummary(transactions, range, now);
    const { period } = summary;
    const totalBalance = sumConnectedBalance(accounts);
    const points = balanceTrend(
      transactions,
      totalBalance,
      range,
      now,
      timezone,
    );
    const breakdown = expenseBreakdown(
      transactions,
      period.start,
      period.end,
    );
    const buckets = cashflowBuckets(transactions, range, now, timezone).map(
      (bucket) => ({
        ...bucket,
        start: bucket.start.toISOString(),
        end: bucket.end.toISOString(),
      }),
    );

    const selectedCategory =
      categoryId ?? breakdown[0]?.categoryId ?? null;
    let drilldown: {
      categoryId: CategoryId;
      amount: number;
      percentage: number;
      transactions: Transaction[];
    } | null = null;
    if (selectedCategory) {
      const breakdownItem = breakdown.find(
        (item) => item.categoryId === selectedCategory,
      );
      const drillTransactions =
        breakdownItem === undefined && categoryId !== undefined
          ? []
          : transactions
              .filter((tx) => {
                if (
                  tx.type !== 'expense' ||
                  tx.categoryId !== selectedCategory
                ) {
                  return false;
                }
                const ms = new Date(tx.occurredAt).getTime();
                return (
                  ms >= period.start.getTime() && ms <= period.end.getTime()
                );
              })
              .sort(
                (a, b) =>
                  new Date(b.occurredAt).getTime() -
                  new Date(a.occurredAt).getTime(),
              );
      drilldown = {
        categoryId: selectedCategory,
        amount: breakdownItem?.amount ?? 0,
        percentage: breakdownItem?.percentage ?? 0,
        transactions: drillTransactions,
      };
    }

    return {
      generatedAt: now.toISOString(),
      range,
      period: {
        start: period.start.toISOString(),
        end: period.end.toISOString(),
        prevStart: period.prevStart.toISOString(),
        prevEnd: period.prevEnd.toISOString(),
      },
      totals: summary.totals,
      previousTotals: summary.previousTotals,
      incomeChange: summary.incomeChange,
      expenseChange: summary.expenseChange,
      netDiff: summary.netDiff,
      cashflowBuckets: buckets,
      totalBalance,
      balanceTrend: {
        range,
        points,
        ...trendMeta(points),
      },
      expenseByCategory: breakdown,
      drilldown,
    };
  }

  private async loadSnapshot(client: PoolClient, userId: string) {
    const userResult = await client.query<UserRow>(
      'SELECT id, display_name, email, created_at FROM users WHERE id = $1',
      [userId],
    );
    const userRow = userResult.rows[0];
    if (!userRow) apiError('Profil tidak ditemukan.', HttpStatus.NOT_FOUND);

    await client.query(
      'INSERT INTO user_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
      [userId],
    );
    const preferencesRow = (
      await client.query<PreferencesRow>(
        'SELECT * FROM user_preferences WHERE user_id = $1',
        [userId],
      )
    ).rows[0];

    const accounts: Account[] = (
      await client.query<AccountRow>(
        'SELECT * FROM financial_accounts WHERE user_id = $1 ORDER BY connected_at ASC, id ASC',
        [userId],
      )
    ).rows.map(mapAccountRow);
    const categories = (
      await client.query<CategoryRow>(
        `SELECT id, name, type, color, soft_color, is_system
         FROM categories
         WHERE is_system = TRUE OR user_id = $1
         ORDER BY is_system DESC, sort_order ASC, created_at ASC, id ASC`,
        [userId],
      )
    ).rows.map(mapCategoryRow);
    const transactions: Transaction[] = (
      await client.query<TransactionRow>(
        'SELECT * FROM transactions WHERE user_id = $1 ORDER BY occurred_at ASC, created_at ASC, id ASC',
        [userId],
      )
    ).rows.map(mapTransactionRow);
    const syncLogs: SyncLog[] = (
      await client.query<SyncLogRow>(
        'SELECT * FROM sync_logs WHERE user_id = $1 ORDER BY started_at DESC, id DESC',
        [userId],
      )
    ).rows.map(mapSyncLogRow);
    const budgets: Budget[] = (
      await client.query<BudgetRow>(
        'SELECT * FROM budgets WHERE user_id = $1 ORDER BY created_at ASC, id ASC',
        [userId],
      )
    ).rows.map(mapBudgetRow);
    const goals: SavingsGoal[] = (
      await client.query<SavingsGoalRow>(
        'SELECT * FROM savings_goals WHERE user_id = $1 ORDER BY created_at ASC, id ASC',
        [userId],
      )
    ).rows.map(mapSavingsGoalRow);
    const bills: RecurringBill[] = (
      await client.query<RecurringBillRow>(
        'SELECT * FROM recurring_bills WHERE user_id = $1 ORDER BY created_at ASC, id ASC',
        [userId],
      )
    ).rows.map(mapRecurringBillRow);
    const billPayments: BillPayment[] = (
      await client.query<BillPaymentRow>(
        'SELECT * FROM bill_payments WHERE user_id = $1 ORDER BY paid_at DESC, id DESC',
        [userId],
      )
    ).rows.map(mapBillPaymentRow);
    const notifications: AppNotification[] = (
      await client.query<NotificationRow>(
        'SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC',
        [userId],
      )
    ).rows.map(mapNotificationRow);
    const transactionAudits: TransactionAudit[] = (
      await client.query<{
        id: string;
        transaction_id: string;
        user_id: string;
        changes: TransactionAudit['changes'];
        changed_at: Date | string;
      }>(
        'SELECT * FROM transaction_audits WHERE user_id = $1 ORDER BY changed_at DESC, id DESC',
        [userId],
      )
    ).rows.map((row) => ({
      id: row.id,
      transactionId: row.transaction_id,
      userId: row.user_id,
      changes:
        typeof row.changes === 'string'
          ? (JSON.parse(row.changes) as TransactionAudit['changes'])
          : row.changes,
      changedAt: new Date(row.changed_at).toISOString(),
    }));

    const preferences: UserPreferences = mapPreferencesRow(preferencesRow);
    const user: PublicUser = mapUserRow(userRow);
    return {
      user,
      accounts,
      categories,
      transactions,
      syncLogs,
      budgets,
      goals,
      bills,
      billPayments,
      notifications,
      transactionAudits,
      preferences,
    };
  }

  async getSnapshot(userId: string) {
    await this.notifications.evaluate(userId);
    return this.db.transaction(async (client) => {
      const snapshot = await this.loadSnapshot(client, userId);
      return {
        user: snapshot.user,
        accounts: snapshot.accounts,
        categories: snapshot.categories,
        transactions: snapshot.transactions,
        syncLogs: snapshot.syncLogs,
        budgets: snapshot.budgets,
        goals: snapshot.goals,
        bills: snapshot.bills,
        billPayments: snapshot.billPayments,
        notifications: snapshot.notifications,
        preferences: snapshot.preferences,
      };
    });
  }
}
