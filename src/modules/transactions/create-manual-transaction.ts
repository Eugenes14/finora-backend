import { HttpStatus } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type {
  CategoryId,
  Transaction,
  TxType,
} from '../../common/contracts';
import { apiError } from '../../common/errors';
import {
  mapTransactionRow,
  type AccountRow,
  type TransactionRow,
} from '../../common/mappers';

export type ManualTransactionInput = {
  type: TxType;
  amount: number;
  categoryId: string | null;
  description: string;
  occurredAt: Date;
  accountId: string | null;
  counterAccountId: string | null;
};

async function lockAccount(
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

async function findCategory(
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

/**
 * Membuat transaksi manual (income/expense/transfer internal) di dalam
 * transaksi database pemanggil, termasuk penyesuaian saldo akun terkait.
 */
export async function createManualTransaction(
  client: PoolClient,
  userId: string,
  input: ManualTransactionInput,
  now: Date = new Date(),
): Promise<Transaction> {
  const amountMessage = 'Nominal harus berupa angka bulat lebih dari 0.';
  if (!Number.isInteger(input.amount) || input.amount <= 0) {
    apiError(amountMessage);
  }
  const description = input.description.trim();
  if (description.length < 2) {
    apiError('Deskripsi transaksi minimal 2 karakter.');
  }
  if (description.length > 120) {
    apiError('Deskripsi transaksi maksimal 120 karakter.');
  }
  const occurred = input.occurredAt;
  if (Number.isNaN(occurred.getTime())) {
    apiError('Tanggal transaksi tidak valid.');
  }
  if (occurred.getTime() > now.getTime() + 60_000) {
    apiError('Tanggal transaksi tidak boleh di masa depan.');
  }

  const isTransfer = input.type === 'transfer';
  let account: AccountRow | null = null;
  let counter: AccountRow | null = null;
  let categoryId: CategoryId;

  if (isTransfer) {
    if (!input.accountId || !input.counterAccountId) {
      apiError('Transfer internal memerlukan akun sumber dan akun tujuan.');
    }
    account = await lockAccount(client, userId, input.accountId);
    counter = await lockAccount(client, userId, input.counterAccountId);
    if (!account || !counter) {
      apiError('Akun tidak ditemukan.', HttpStatus.NOT_FOUND);
    }
    if (account.id === counter.id) {
      apiError('Akun sumber dan tujuan tidak boleh sama.');
    }
    if (account.status !== 'connected' || counter.status !== 'connected') {
      apiError('Hanya akun terhubung yang dapat dipakai untuk transfer.');
    }
    categoryId = 'transfer';
  } else {
    if (!input.categoryId) {
      apiError('Kategori tidak sesuai dengan tipe transaksi.');
    }
    const category = await findCategory(client, userId, input.categoryId);
    if (!category || category.type !== input.type) {
      apiError('Kategori tidak sesuai dengan tipe transaksi.');
    }
    if (input.accountId) {
      account = await lockAccount(client, userId, input.accountId);
      if (!account) {
        apiError('Akun tidak ditemukan.', HttpStatus.NOT_FOUND);
      }
      if (account.status !== 'connected') {
        apiError('Hanya akun terhubung yang dapat dipilih.');
      }
    }
    categoryId = category.id;
  }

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
      description,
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
}
