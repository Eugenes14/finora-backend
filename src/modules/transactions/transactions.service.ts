import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type {
  CategoryId,
  Transaction,
  TransactionAudit,
  TransactionAuditChange,
  TxType,
} from '../../common/contracts';
import { apiError } from '../../common/errors';
import {
  mapCategoryRow,
  mapTransactionAuditRow,
  mapTransactionRow,
  type CategoryRow,
  type CategoryView,
  type TransactionAuditRow,
  type TransactionRow,
} from '../../common/mappers';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { createManualTransaction } from './create-manual-transaction';
import type {
  CreateTransactionInput,
  UpdateTransactionInput,
} from './transactions.schemas';

export type ListTransactionsFilters = {
  search?: string;
  type?: TxType;
  accountId?: string;
  categoryId?: CategoryId;
  from?: string;
  to?: string;
  minAmount?: number;
  maxAmount?: number;
  limit: number;
  offset: number;
};

function escapeLike(value: string): string {
  return value.replace(/[!%_]/g, '!$&');
}

@Injectable()
export class TransactionsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  async listCategories(userId: string): Promise<CategoryView[]> {
    const result = await this.db.query<CategoryRow>(
      `SELECT id, name, type, color, soft_color
       FROM categories
       WHERE is_system = TRUE OR user_id = $1
       ORDER BY sort_order ASC, id ASC`,
      [userId],
    );
    return result.rows.map(mapCategoryRow);
  }

  private async findCategory(
    client: PoolClient,
    userId: string,
    categoryId: string,
  ): Promise<{ id: CategoryId; type: TxType } | null> {
    const result = await client.query<{ id: CategoryId; type: TxType }>(
      `SELECT id, type FROM categories
       WHERE id = $1 AND (user_id IS NULL OR user_id = $2)`,
      [categoryId, userId],
    );
    return result.rows[0] ?? null;
  }

  async listTransactions(
    userId: string,
    filters: ListTransactionsFilters,
  ): Promise<{
    transactions: Transaction[];
    total: number;
    limit: number;
    offset: number;
  }> {
    const params: unknown[] = [userId];
    const where: string[] = ['t.user_id = $1'];

    if (filters.search) {
      params.push(`%${escapeLike(filters.search.toLowerCase())}%`);
      where.push(
        `LOWER(CONCAT_WS(' ', t.description, c.name,
            COALESCE(a.display_name, 'tanpa akun'),
            COALESCE(ca.display_name, 'tanpa akun'),
            t.source)) LIKE $${params.length} ESCAPE '!'`,
      );
    }
    if (filters.type) {
      params.push(filters.type);
      where.push(`t.type = $${params.length}`);
    }
    if (filters.accountId === 'none') {
      where.push('t.account_id IS NULL');
    } else if (filters.accountId) {
      params.push(filters.accountId);
      where.push(
        `(t.account_id = $${params.length} OR t.counter_account_id = $${params.length})`,
      );
    }
    if (filters.categoryId) {
      params.push(filters.categoryId);
      where.push(`t.category_id = $${params.length}`);
    }
    if (filters.from || filters.to) {
      const prefResult = await this.db.query<{ timezone: string }>(
        'SELECT timezone FROM user_preferences WHERE user_id = $1',
        [userId],
      );
      const timezone = prefResult.rows[0]?.timezone ?? 'Asia/Jakarta';
      if (filters.from) {
        params.push(timezone);
        const tzIndex = params.length;
        params.push(filters.from);
        where.push(
          `(t.occurred_at AT TIME ZONE $${tzIndex})::date >= $${params.length}::date`,
        );
      }
      if (filters.to) {
        params.push(timezone);
        const tzIndex = params.length;
        params.push(filters.to);
        where.push(
          `(t.occurred_at AT TIME ZONE $${tzIndex})::date <= $${params.length}::date`,
        );
      }
    }
    if (filters.minAmount !== undefined) {
      params.push(filters.minAmount);
      where.push(`t.amount >= $${params.length}`);
    }
    if (filters.maxAmount !== undefined) {
      params.push(filters.maxAmount);
      where.push(`t.amount <= $${params.length}`);
    }

    const joins = `
      FROM transactions t
      LEFT JOIN categories c ON c.id = t.category_id
      LEFT JOIN financial_accounts a ON a.id = t.account_id
      LEFT JOIN financial_accounts ca ON ca.id = t.counter_account_id
    `;
    const whereSql = where.join(' AND ');

    const countResult = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count ${joins} WHERE ${whereSql}`,
      params,
    );

    params.push(filters.limit);
    const limitIndex = params.length;
    params.push(filters.offset);
    const offsetIndex = params.length;
    const rowsResult = await this.db.query<TransactionRow>(
      `SELECT t.* ${joins}
       WHERE ${whereSql}
       ORDER BY t.occurred_at DESC, t.created_at DESC, t.id DESC
       LIMIT $${limitIndex} OFFSET $${offsetIndex}`,
      params,
    );

    return {
      transactions: rowsResult.rows.map(mapTransactionRow),
      total: Number(countResult.rows[0]?.count ?? 0),
      limit: filters.limit,
      offset: filters.offset,
    };
  }

  private async listAuditsForTransaction(
    client: PoolClient,
    userId: string,
    transactionId: string,
  ): Promise<TransactionAudit[]> {
    const result = await client.query<TransactionAuditRow>(
      `SELECT * FROM transaction_audits
       WHERE transaction_id = $1 AND user_id = $2
       ORDER BY changed_at DESC, id DESC`,
      [transactionId, userId],
    );
    return result.rows.map(mapTransactionAuditRow);
  }

  async getTransaction(
    userId: string,
    transactionId: string,
  ): Promise<{ transaction: Transaction; audits: TransactionAudit[] }> {
    return this.db.transaction(async (client) => {
      const result = await client.query<TransactionRow>(
        'SELECT * FROM transactions WHERE id = $1 AND user_id = $2',
        [transactionId, userId],
      );
      const row = result.rows[0];
      if (!row) apiError('Transaksi tidak ditemukan.', HttpStatus.NOT_FOUND);
      const audits = await this.listAuditsForTransaction(
        client,
        userId,
        transactionId,
      );
      return { transaction: mapTransactionRow(row), audits };
    });
  }

  async listTransactionAudits(
    userId: string,
    transactionId: string,
  ): Promise<TransactionAudit[]> {
    return this.db.transaction(async (client) => {
      const exists = await client.query(
        'SELECT 1 FROM transactions WHERE id = $1 AND user_id = $2',
        [transactionId, userId],
      );
      if ((exists.rowCount ?? 0) === 0) {
        apiError('Transaksi tidak ditemukan.', HttpStatus.NOT_FOUND);
      }
      return this.listAuditsForTransaction(client, userId, transactionId);
    });
  }

  async createTransaction(
    userId: string,
    input: CreateTransactionInput,
  ): Promise<Transaction> {
    const transaction = await this.db.transaction((client) =>
      createManualTransaction(
        client,
        userId,
        {
          type: input.type,
          amount: input.amount,
          categoryId: input.categoryId ?? null,
          description: input.description,
          occurredAt: new Date(input.occurredAt),
          accountId: input.accountId ?? null,
          counterAccountId: input.counterAccountId ?? null,
        },
        new Date(),
      ),
    );
    await this.notifications.evaluate(userId);
    return transaction;
  }

  async updateTransaction(
    userId: string,
    transactionId: string,
    input: UpdateTransactionInput,
  ): Promise<Transaction> {
    const transaction = await this.db.transaction(async (client) => {
      const result = await client.query<TransactionRow>(
        `SELECT * FROM transactions
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [transactionId, userId],
      );
      const row = result.rows[0];
      if (!row) apiError('Transaksi tidak ditemukan.', HttpStatus.NOT_FOUND);

      const category = await this.findCategory(
        client,
        userId,
        input.categoryId,
      );
      if (!category || category.type !== row.type) {
        apiError('Kategori tidak sesuai dengan tipe transaksi.');
      }

      const changes: TransactionAuditChange[] = [];
      if (row.category_id !== input.categoryId) {
        changes.push({
          field: 'category',
          from: row.category_id,
          to: input.categoryId,
        });
      }
      if (row.description !== input.description) {
        changes.push({
          field: 'description',
          from: row.description,
          to: input.description,
        });
      }
      if (changes.length === 0) return mapTransactionRow(row);

      const now = new Date().toISOString();
      const updated = await client.query<TransactionRow>(
        `UPDATE transactions
         SET category_id = $2, description = $3, edited = TRUE, updated_at = $4
         WHERE id = $1
         RETURNING *`,
        [row.id, input.categoryId, input.description, now],
      );
      await client.query(
        `INSERT INTO transaction_audits
           (id, transaction_id, user_id, changes, changed_at)
         VALUES ($1, $2, $3, $4::jsonb, $5)`,
        [
          randomUUID(),
          row.id,
          userId,
          JSON.stringify(changes),
          now,
        ],
      );
      return mapTransactionRow(updated.rows[0]);
    });
    await this.notifications.evaluate(userId);
    return transaction;
  }
}
