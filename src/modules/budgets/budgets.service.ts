import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Transaction } from '../../common/contracts';
import { apiError } from '../../common/errors';
import {
  budgetUsage,
  monthBounds,
  monthKeyInTimezone,
  parseMonthKey,
} from '../../common/finance';
import {
  mapBudgetRow,
  mapTransactionRow,
  type BudgetRow,
  type TransactionRow,
} from '../../common/mappers';
import { getUserTimezone } from '../../common/timezone';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { BudgetInput } from './budgets.schemas';

export type BudgetUsage = {
  spent: number;
  remaining: number;
  percent: number;
};

export type BudgetWithUsage = ReturnType<typeof mapBudgetRow> & {
  usage: BudgetUsage;
};

@Injectable()
export class BudgetsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  private async loadTransactions(client: PoolClient, userId: string) {
    return (
      await client.query<TransactionRow>(
        'SELECT * FROM transactions WHERE user_id = $1 ORDER BY occurred_at ASC',
        [userId],
      )
    ).rows.map(mapTransactionRow);
  }

  private async enrich(
    client: PoolClient,
    rows: BudgetRow[],
    transactions?: Transaction[],
  ): Promise<BudgetWithUsage[]> {
    const txs =
      transactions ??
      (await this.loadTransactions(client, rows[0]?.user_id ?? ''));
    return rows.map((row) => {
      const budget = mapBudgetRow(row);
      return { ...budget, usage: budgetUsage(budget, txs) };
    });
  }

  private async validateCategory(
    client: PoolClient,
    userId: string,
    categoryId: string | null | undefined,
  ): Promise<string | null> {
    if (categoryId === null || categoryId === undefined) return null;
    const result = await client.query<{ id: string }>(
      `SELECT id FROM categories
       WHERE id = $1 AND type = 'expense'
         AND (user_id IS NULL OR user_id = $2)`,
      [categoryId, userId],
    );
    if (!result.rows[0]) {
      apiError('Kategori anggaran harus kategori pengeluaran.');
    }
    return result.rows[0].id;
  }

  private periodFor(
    month: string,
    timezone: string,
  ): { start: Date; end: Date } {
    const parsed = parseMonthKey(month);
    if (!parsed) apiError('Periode anggaran tidak valid.');
    return monthBounds(parsed.year, parsed.monthIndex, timezone);
  }

  async listBudgets(userId: string): Promise<BudgetWithUsage[]> {
    return this.db.transaction(async (client) => {
      const rows = (
        await client.query<BudgetRow>(
          `SELECT * FROM budgets
           WHERE user_id = $1
           ORDER BY period_start DESC, name ASC, id ASC`,
          [userId],
        )
      ).rows;
      if (rows.length === 0) return [];
      const transactions = await this.loadTransactions(client, userId);
      return this.enrich(client, rows, transactions);
    });
  }

  private async findBudget(
    client: PoolClient,
    userId: string,
    budgetId: string,
  ): Promise<BudgetRow> {
    const result = await client.query<BudgetRow>(
      'SELECT * FROM budgets WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [budgetId, userId],
    );
    const row = result.rows[0];
    if (!row) apiError('Anggaran tidak ditemukan.', HttpStatus.NOT_FOUND);
    return row;
  }

  private async ensureNoDuplicate(
    client: PoolClient,
    userId: string,
    month: string,
    categoryId: string | null,
    timezone: string,
    excludeId?: string,
  ): Promise<void> {
    const rows = (
      await client.query<BudgetRow>(
        'SELECT * FROM budgets WHERE user_id = $1',
        [userId],
      )
    ).rows;
    const duplicate = rows.some(
      (row) =>
        row.id !== excludeId &&
        monthKeyInTimezone(row.period_start, timezone) === month &&
        (row.category_id ?? null) === categoryId,
    );
    if (duplicate) {
      apiError(
        'Anggaran untuk kategori dan periode yang sama sudah ada.',
        HttpStatus.CONFLICT,
      );
    }
  }

  async createBudget(
    userId: string,
    input: BudgetInput,
  ): Promise<BudgetWithUsage> {
    const timezone = await getUserTimezone(this.db, userId);
    const period = this.periodFor(input.month, timezone);
    const id = randomUUID();
    await this.db.transaction(async (client) => {
      await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [
        userId,
      ]);
      const categoryId = await this.validateCategory(
        client,
        userId,
        input.categoryId,
      );
      await this.ensureNoDuplicate(
        client,
        userId,
        input.month,
        categoryId,
        timezone,
      );
      await client.query(
        `INSERT INTO budgets
           (id, user_id, name, category_id, amount_limit, period_start,
            period_end, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', NOW(), NOW())`,
        [
          id,
          userId,
          input.name,
          categoryId,
          input.amountLimit,
          period.start,
          period.end,
        ],
      );
    });
    await this.notifications.evaluate(userId);
    return this.getBudget(userId, id);
  }

  async updateBudget(
    userId: string,
    budgetId: string,
    input: BudgetInput,
  ): Promise<BudgetWithUsage> {
    const timezone = await getUserTimezone(this.db, userId);
    const period = this.periodFor(input.month, timezone);
    await this.db.transaction(async (client) => {
      await this.findBudget(client, userId, budgetId);
      const categoryId = await this.validateCategory(
        client,
        userId,
        input.categoryId,
      );
      await this.ensureNoDuplicate(
        client,
        userId,
        input.month,
        categoryId,
        timezone,
        budgetId,
      );
      await client.query(
        `UPDATE budgets
         SET name = $2, category_id = $3, amount_limit = $4,
             period_start = $5, period_end = $6, updated_at = NOW()
         WHERE id = $1 AND user_id = $7`,
        [
          budgetId,
          input.name,
          categoryId,
          input.amountLimit,
          period.start,
          period.end,
          userId,
        ],
      );
    });
    await this.notifications.evaluate(userId);
    return this.getBudget(userId, budgetId);
  }

  async setBudgetStatus(
    userId: string,
    budgetId: string,
    status: 'active' | 'inactive',
  ): Promise<BudgetWithUsage> {
    await this.db.transaction(async (client) => {
      await this.findBudget(client, userId, budgetId);
      await client.query(
        `UPDATE budgets
         SET status = $2, updated_at = NOW()
         WHERE id = $1 AND user_id = $3`,
        [budgetId, status, userId],
      );
    });
    await this.notifications.evaluate(userId);
    return this.getBudget(userId, budgetId);
  }

  private async getBudget(
    userId: string,
    budgetId: string,
  ): Promise<BudgetWithUsage> {
    return this.db.transaction(async (client) => {
      const row = await this.findBudget(client, userId, budgetId);
      const transactions = await this.loadTransactions(client, userId);
      const [enriched] = await this.enrich(client, [row], transactions);
      return enriched;
    });
  }
}
