import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type {
  BillPayment,
  RecurringBill,
  Transaction,
} from '../../common/contracts';
import { apiError } from '../../common/errors';
import {
  advanceDueDate,
  dateKeyInTimezone,
  localDateKeyToUtc,
} from '../../common/finance';
import {
  mapBillPaymentRow,
  mapRecurringBillRow,
  type AccountRow,
  type BillPaymentRow,
  type RecurringBillRow,
} from '../../common/mappers';
import { getUserTimezone } from '../../common/timezone';
import { isDateKey } from '../../common/validation';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { createManualTransaction } from '../transactions/create-manual-transaction';
import type { BillInput, BillPayInput } from './bills.schemas';

@Injectable()
export class BillsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  async listBills(userId: string): Promise<RecurringBill[]> {
    const result = await this.db.query<RecurringBillRow>(
      `SELECT * FROM recurring_bills
       WHERE user_id = $1
       ORDER BY next_due_at ASC, created_at ASC, id ASC`,
      [userId],
    );
    return result.rows.map(mapRecurringBillRow);
  }

  async listBillPayments(userId: string): Promise<BillPayment[]> {
    const result = await this.db.query<BillPaymentRow>(
      `SELECT * FROM bill_payments
       WHERE user_id = $1
       ORDER BY paid_at DESC, id DESC`,
      [userId],
    );
    return result.rows.map(mapBillPaymentRow);
  }

  private async findBill(
    client: PoolClient,
    userId: string,
    billId: string,
  ): Promise<RecurringBillRow> {
    const result = await client.query<RecurringBillRow>(
      'SELECT * FROM recurring_bills WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [billId, userId],
    );
    const row = result.rows[0];
    if (!row) apiError('Tagihan tidak ditemukan.', HttpStatus.NOT_FOUND);
    return row;
  }

  private async validateCategory(
    client: PoolClient,
    userId: string,
    categoryId: string,
  ): Promise<string> {
    const result = await client.query<{ id: string; type: string }>(
      `SELECT id, type FROM categories
       WHERE id = $1 AND (user_id IS NULL OR user_id = $2)`,
      [categoryId, userId],
    );
    const category = result.rows[0];
    if (!category || category.type !== 'expense') {
      apiError('Kategori tagihan harus kategori pengeluaran.');
    }
    return category.id;
  }

  private async validateAccount(
    client: PoolClient,
    userId: string,
    accountId: string | null | undefined,
  ): Promise<string | null> {
    if (!accountId) return null;
    const result = await client.query<AccountRow>(
      'SELECT * FROM financial_accounts WHERE id = $1 AND user_id = $2',
      [accountId, userId],
    );
    const account = result.rows[0];
    if (!account) apiError('Akun tidak ditemukan.', HttpStatus.NOT_FOUND);
    if (account.status !== 'connected') {
      apiError('Akun pembayaran harus akun terhubung.');
    }
    return account.id;
  }

  private advanceNextDue(
    currentDueAt: Date | string,
    frequency: RecurringBill['frequency'],
    timezone: string,
    notBeforeDateKey: string,
  ): string {
    let next = advanceDueDate(currentDueAt, frequency, timezone);
    let guard = 0;
    while (
      dateKeyInTimezone(next, timezone) <= notBeforeDateKey &&
      guard < 600
    ) {
      next = advanceDueDate(next, frequency, timezone);
      guard += 1;
    }
    return next.toISOString();
  }

  private resolveNextDueAt(value: string, timezone: string): string {
    if (isDateKey(value)) {
      return localDateKeyToUtc(value, 9, 0, timezone).toISOString();
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      apiError('Tanggal jatuh tempo tidak valid.');
    }
    return parsed.toISOString();
  }

  async createBill(
    userId: string,
    input: BillInput,
  ): Promise<RecurringBill> {
    const timezone = await getUserTimezone(this.db, userId);
    const nextDueAt = this.resolveNextDueAt(input.nextDueAt, timezone);
    const row = await this.db.transaction(async (client) => {
      const categoryId = await this.validateCategory(
        client,
        userId,
        input.categoryId,
      );
      const accountId = await this.validateAccount(
        client,
        userId,
        input.accountId,
      );
      const result = await client.query<RecurringBillRow>(
        `INSERT INTO recurring_bills
           (id, user_id, name, amount, category_id, frequency, next_due_at,
            account_id, reminder_enabled, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', NOW(), NOW())
         RETURNING *`,
        [
          randomUUID(),
          userId,
          input.name,
          input.amount,
          categoryId,
          input.frequency,
          nextDueAt,
          accountId,
          input.reminderEnabled ?? true,
        ],
      );
      return result.rows[0];
    });
    await this.notifications.evaluate(userId);
    return mapRecurringBillRow(row);
  }

  async updateBill(
    userId: string,
    billId: string,
    input: BillInput,
  ): Promise<RecurringBill> {
    const timezone = await getUserTimezone(this.db, userId);
    const nextDueAt = this.resolveNextDueAt(input.nextDueAt, timezone);
    const row = await this.db.transaction(async (client) => {
      await this.findBill(client, userId, billId);
      const categoryId = await this.validateCategory(
        client,
        userId,
        input.categoryId,
      );
      const accountId = await this.validateAccount(
        client,
        userId,
        input.accountId,
      );
      const result = await client.query<RecurringBillRow>(
        `UPDATE recurring_bills
         SET name = $2, amount = $3, category_id = $4, frequency = $5,
             next_due_at = $6, account_id = $7, reminder_enabled = $8,
             updated_at = NOW()
         WHERE id = $1 AND user_id = $9
         RETURNING *`,
        [
          billId,
          input.name,
          input.amount,
          categoryId,
          input.frequency,
          nextDueAt,
          accountId,
          input.reminderEnabled ?? true,
          userId,
        ],
      );
      return result.rows[0];
    });
    await this.notifications.evaluate(userId);
    return mapRecurringBillRow(row);
  }

  async markBillPaid(
    userId: string,
    billId: string,
    input: BillPayInput,
  ): Promise<{
    bill: RecurringBill;
    payment: BillPayment;
    transaction: Transaction | null;
  }> {
    const timezone = await getUserTimezone(this.db, userId);
    const now = new Date();
    const todayKey = dateKeyInTimezone(now, timezone);
    if (input.paidOn > todayKey) {
      apiError('Tanggal pembayaran tidak boleh di masa depan.');
    }
    const result = await this.db.transaction(async (client) => {
      const bill = await this.findBill(client, userId, billId);
      if (bill.status !== 'active') {
        apiError(
          'Tagihan nonaktif atau diarsipkan tidak dapat ditandai dibayar.',
        );
      }
      const paidDate =
        input.paidOn === todayKey
          ? now
          : localDateKeyToUtc(input.paidOn, 12, 0, timezone);

      let transaction: Transaction | null = null;
      if (input.createTransaction) {
        const accountId = input.accountId ?? bill.account_id ?? null;
        transaction = await createManualTransaction(
          client,
          userId,
          {
            type: 'expense',
            amount: Number(bill.amount),
            categoryId: bill.category_id,
            description: `Tagihan ${bill.name}`,
            occurredAt: paidDate,
            accountId,
            counterAccountId: null,
          },
          now,
        );
      }

      const paymentResult = await client.query<BillPaymentRow>(
        `INSERT INTO bill_payments
           (id, user_id, bill_id, amount, paid_at, transaction_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [
          randomUUID(),
          userId,
          bill.id,
          bill.amount,
          paidDate.toISOString(),
          transaction?.id ?? null,
        ],
      );

      const nextDueAt = this.advanceNextDue(
        bill.next_due_at,
        bill.frequency,
        timezone,
        todayKey,
      );
      const updatedBill = await client.query<RecurringBillRow>(
        `UPDATE recurring_bills
         SET next_due_at = $2, updated_at = $3
         WHERE id = $1
         RETURNING *`,
        [bill.id, nextDueAt, now.toISOString()],
      );

      return {
        bill: mapRecurringBillRow(updatedBill.rows[0]),
        payment: mapBillPaymentRow(paymentResult.rows[0]),
        transaction,
      };
    });
    await this.notifications.evaluate(userId);
    return result;
  }

  async skipBillPeriod(
    userId: string,
    billId: string,
  ): Promise<RecurringBill> {
    const timezone = await getUserTimezone(this.db, userId);
    const todayKey = dateKeyInTimezone(new Date(), timezone);
    const row = await this.db.transaction(async (client) => {
      const bill = await this.findBill(client, userId, billId);
      if (bill.status !== 'active') {
        apiError('Hanya tagihan aktif yang dapat dilewati periodenya.');
      }
      const nextDueAt = this.advanceNextDue(
        bill.next_due_at,
        bill.frequency,
        timezone,
        todayKey,
      );
      const result = await client.query<RecurringBillRow>(
        `UPDATE recurring_bills
         SET next_due_at = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [bill.id, nextDueAt],
      );
      return result.rows[0];
    });
    await this.notifications.evaluate(userId);
    return mapRecurringBillRow(row);
  }

  async setBillStatus(
    userId: string,
    billId: string,
    status: 'active' | 'inactive' | 'archived',
  ): Promise<RecurringBill> {
    const row = await this.db.transaction(async (client) => {
      await this.findBill(client, userId, billId);
      const result = await client.query<RecurringBillRow>(
        `UPDATE recurring_bills
         SET status = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [billId, status],
      );
      return result.rows[0];
    });
    await this.notifications.evaluate(userId);
    return mapRecurringBillRow(row);
  }
}
