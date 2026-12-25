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
  type AccountRow,
  type CategoryRow,
  type CategoryView,
  type TransactionAuditRow,
  type TransactionRow,
} from '../../common/mappers';
import { DatabaseService } from '../../database/database.service';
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
  constructor(private readonly db: DatabaseService) {}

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

  private async lockAccount(
    client: PoolClient,
    userId: string,
    accountId: string,
  ): Promise<AccountRow | null> {
    const result = await client.query<AccountRow>(
      `SELECT * FROM financial_accounts
       WHERE id = $1 AND user_id = $2
       FOR UPDATE`,
      [accountId, userId],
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
    const occurred = new Date(input.occurredAt);
    if (occurred.getTime() > Date.now() + 60_000) {
      apiError('Tanggal transaksi tidak boleh di masa depan.');
    }
    const isTransfer = input.type === 'transfer';

    return this.db.transaction(async (client) => {
      let account: AccountRow | null = null;
      let counter: AccountRow | null = null;
      let categoryId: CategoryId;

      if (isTransfer) {
        if (!input.accountId || !input.counterAccountId) {
          apiError(
            'Transfer internal memerlukan akun sumber dan akun tujuan.',
          );
        }
        account = await this.lockAccount(client, userId, input.accountId);
        counter = await this.lockAccount(
          client,
          userId,
          input.counterAccountId,
        );
        if (!account || !counter) {
          apiError('Akun tidak ditemukan.', HttpStatus.NOT_FOUND);
        }
        if (account.id === counter.id) {
          apiError('Akun sumber dan tujuan tidak boleh sama.');
        }
        if (
          account.status !== 'connected' ||
          counter.status !== 'connected'
        ) {
          apiError(
            'Hanya akun terhubung yang dapat dipakai untuk transfer.',
          );
        }
        categoryId = 'transfer';
      } else {
        if (!input.categoryId) {
          apiError('Kategori tidak sesuai dengan tipe transaksi.');
        }
        const category = await this.findCategory(
          client,
          userId,
          input.categoryId,
        );
        if (!category || category.type !== input.type) {
          apiError('Kategori tidak sesuai dengan tipe transaksi.');
        }
        if (input.accountId) {
          account = await this.lockAccount(client, userId, input.accountId);
          if (!account) {
            apiError('Akun tidak ditemukan.', HttpStatus.NOT_FOUND);
          }
          if (account.status !== 'connected') {
            apiError('Hanya akun terhubung yang dapat dipilih.');
          }
        }
        categoryId = category.id;
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const occurredIso = occurred.toISOString();
      const inserted = await client.query<TransactionRow>(
        `INSERT INTO transactions
           (id, user_id, account_id, counter_account_id, provider_txn_id,
            type, category_id, description, amount, currency, occurred_at,
            source, edited, created_at, updated_at)
         VALUES ($1, $2, $3, $4, NULL, $5, $6, $7, $8, 'IDR', $9,
                 'manual', FALSE, $10, $10)
         RETURNING *`,
        [
          randomUUID(),
          userId,
          account?.id ?? null,
          isTransfer ? counter?.id ?? null : null,
          input.type,
          categoryId,
          input.description,
          input.amount,
          occurredIso,
          nowIso,
        ],
      );

      if (isTransfer && account && counter) {
        await client.query(
          `UPDATE financial_accounts
           SET balance = COALESCE(balance, 0) - $2, updated_at = NOW()
           WHERE id = $1`,
          [account.id, input.amount],
        );
        await client.query(
          `UPDATE financial_accounts
           SET balance = COALESCE(balance, 0) + $2, updated_at = NOW()
           WHERE id = $1`,
          [counter.id, input.amount],
        );
      } else if (account) {
        const delta = input.type === 'income' ? input.amount : -input.amount;
        await client.query(
          `UPDATE financial_accounts
           SET balance = COALESCE(balance, 0) + $2, updated_at = NOW()
           WHERE id = $1`,
          [account.id, delta],
        );
      }

      return mapTransactionRow(inserted.rows[0]);
    });
  }

  async updateTransaction(
    userId: string,
    transactionId: string,
    input: UpdateTransactionInput,
  ): Promise<Transaction> {
    return this.db.transaction(async (client) => {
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
  }
}
