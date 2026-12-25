import { HttpStatus, Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/audit.service';
import type {
  Account,
  AppNotification,
  BillPayment,
  Budget,
  RecurringBill,
  Report,
  SavingsGoal,
  Transaction,
  TransactionAudit,
  UserPreferences,
} from '../../common/contracts';
import { apiError } from '../../common/errors';
import {
  iso,
  mapAccountRow,
  mapBillPaymentRow,
  mapBudgetRow,
  mapNotificationRow,
  mapPreferencesRow,
  mapRecurringBillRow,
  mapReportRow,
  mapSavingsGoalRow,
  mapTransactionAuditRow,
  mapTransactionRow,
  mapUserRow,
  type AccountRow,
  type BillPaymentRow,
  type BudgetRow,
  type NotificationRow,
  type PreferencesRow,
  type RecurringBillRow,
  type ReportRow,
  type SavingsGoalRow,
  type TransactionAuditRow,
  type TransactionRow,
  type UserRow,
} from '../../common/mappers';
import { DatabaseService } from '../../database/database.service';
import { seedDemoDataForUser } from '../../database/seed-demo';
import type { UpdatePreferencesInput } from './auth.schemas';

@Injectable()
export class ProfileService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async getPreferences(userId: string): Promise<UserPreferences> {
    const result = await this.db.query<PreferencesRow>(
      `INSERT INTO user_preferences (user_id) VALUES ($1)
       ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id
       RETURNING *`,
      [userId],
    );
    return mapPreferencesRow(result.rows[0]);
  }

  async updatePreferences(
    userId: string,
    input: UpdatePreferencesInput,
  ): Promise<UserPreferences> {
    const current = await this.getPreferences(userId);
    const next = {
      timezone: input.timezone ?? current.timezone,
      theme: input.theme ?? current.theme,
      notifyBudget: input.notifyBudget ?? current.notifyBudget,
      notifyBills: input.notifyBills ?? current.notifyBills,
      notifyGoals: input.notifyGoals ?? current.notifyGoals,
      notifySync: input.notifySync ?? current.notifySync,
      summaryFrequency: input.summaryFrequency ?? current.summaryFrequency,
      billReminderDays: input.billReminderDays ?? current.billReminderDays,
    };
    const result = await this.db.query<PreferencesRow>(
      `UPDATE user_preferences
       SET timezone = $2, theme = $3, notify_budget = $4, notify_bills = $5,
           notify_goals = $6, notify_sync = $7, summary_frequency = $8,
           bill_reminder_days = $9, updated_at = NOW()
       WHERE user_id = $1
       RETURNING *`,
      [
        userId,
        next.timezone,
        next.theme,
        next.notifyBudget,
        next.notifyBills,
        next.notifyGoals,
        next.notifySync,
        next.summaryFrequency,
        next.billReminderDays,
      ],
    );
    return mapPreferencesRow(result.rows[0]);
  }

  async syncCloud(userId: string): Promise<UserPreferences> {
    const result = await this.db.query<PreferencesRow>(
      `INSERT INTO user_preferences (user_id, last_cloud_sync_at)
       VALUES ($1, NOW())
       ON CONFLICT (user_id) DO UPDATE
       SET last_cloud_sync_at = NOW(), updated_at = NOW()
       RETURNING *`,
      [userId],
    );
    return mapPreferencesRow(result.rows[0]);
  }

  async exportData(userId: string) {
    return this.db.transaction(async (client) => {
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

      const transactions: Transaction[] = (
        await client.query<TransactionRow>(
          'SELECT * FROM transactions WHERE user_id = $1 ORDER BY occurred_at ASC, created_at ASC',
          [userId],
        )
      ).rows.map(mapTransactionRow);

      const transactionAudits: TransactionAudit[] = (
        await client.query<TransactionAuditRow>(
          'SELECT * FROM transaction_audits WHERE user_id = $1 ORDER BY changed_at ASC',
          [userId],
        )
      ).rows.map(mapTransactionAuditRow);

      const budgets: Budget[] = (
        await client.query<BudgetRow>(
          'SELECT * FROM budgets WHERE user_id = $1 ORDER BY created_at ASC',
          [userId],
        )
      ).rows.map(mapBudgetRow);

      const goals: SavingsGoal[] = (
        await client.query<SavingsGoalRow>(
          'SELECT * FROM savings_goals WHERE user_id = $1 ORDER BY created_at ASC',
          [userId],
        )
      ).rows.map(mapSavingsGoalRow);

      const bills: RecurringBill[] = (
        await client.query<RecurringBillRow>(
          'SELECT * FROM recurring_bills WHERE user_id = $1 ORDER BY created_at ASC',
          [userId],
        )
      ).rows.map(mapRecurringBillRow);

      const billPayments: BillPayment[] = (
        await client.query<BillPaymentRow>(
          'SELECT * FROM bill_payments WHERE user_id = $1 ORDER BY paid_at ASC',
          [userId],
        )
      ).rows.map(mapBillPaymentRow);

      const notifications: AppNotification[] = (
        await client.query<NotificationRow>(
          'SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at ASC',
          [userId],
        )
      ).rows.map(mapNotificationRow);

      const reports: Report[] = (
        await client.query<ReportRow>(
          'SELECT * FROM reports WHERE user_id = $1 ORDER BY period_start ASC',
          [userId],
        )
      ).rows.map(mapReportRow);

      const securityActivity = (
        await client.query<{
          id: string;
          action: string;
          details: Record<string, unknown>;
          created_at: Date | string;
        }>(
          'SELECT id, action, details, created_at FROM audit_logs WHERE user_id = $1 ORDER BY created_at ASC',
          [userId],
        )
      ).rows.map((row) => ({
        id: row.id,
        action: row.action,
        details: row.details,
        createdAt: iso(row.created_at),
      }));

      return {
        exportedAt: new Date().toISOString(),
        profile: mapUserRow(userRow),
        preferences: preferencesRow
          ? mapPreferencesRow(preferencesRow)
          : null,
        accounts,
        transactions,
        budgets,
        goals,
        bills,
        billPayments,
        notifications,
        reports,
        transactionAudits,
        securityActivity,
      };
    });
  }

  async deleteAccount(userId: string): Promise<void> {
    await this.db.transaction(async (client) => {
      await this.audit.write(client, userId, 'account.deleted');
      const deleted = await client.query(
        'DELETE FROM users WHERE id = $1',
        [userId],
      );
      if ((deleted.rowCount ?? 0) === 0) {
        apiError('Profil tidak ditemukan.', HttpStatus.NOT_FOUND);
      }
    });
  }

  async resetDemoData(userId: string): Promise<void> {
    await this.db.transaction(async (client) => {
      const user = await client.query(
        'SELECT id FROM users WHERE id = $1',
        [userId],
      );
      if ((user.rowCount ?? 0) === 0) {
        apiError('Profil tidak ditemukan.', HttpStatus.NOT_FOUND);
      }
      await client.query('DELETE FROM notifications WHERE user_id = $1', [
        userId,
      ]);
      await client.query('DELETE FROM reports WHERE user_id = $1', [userId]);
      await client.query(
        'DELETE FROM transaction_audits WHERE user_id = $1',
        [userId],
      );
      await client.query('DELETE FROM bill_payments WHERE user_id = $1', [
        userId,
      ]);
      await client.query('DELETE FROM recurring_bills WHERE user_id = $1', [
        userId,
      ]);
      await client.query('DELETE FROM budgets WHERE user_id = $1', [userId]);
      await client.query('DELETE FROM savings_goals WHERE user_id = $1', [
        userId,
      ]);
      await client.query('DELETE FROM transactions WHERE user_id = $1', [
        userId,
      ]);
      await client.query('DELETE FROM sync_logs WHERE user_id = $1', [userId]);
      await client.query('DELETE FROM financial_accounts WHERE user_id = $1', [
        userId,
      ]);
      await seedDemoDataForUser(client, userId);
    });
  }
}
