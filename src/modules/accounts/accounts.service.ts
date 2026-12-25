import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { AuditService } from '../../audit/audit.service';
import type { Account, SyncLog } from '../../common/contracts';
import { apiError } from '../../common/errors';
import {
  mapAccountRow,
  mapSyncLogRow,
  type AccountRow,
  type SyncLogRow,
} from '../../common/mappers';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import type {
  BeginConnectionInput,
  FailReason,
} from './accounts.schemas';
import { PROVIDER_MAP, PROVIDER_LIST } from './providers';
import {
  ProviderApiError,
  ProviderGatewayService,
} from './provider-gateway.service';

const FAILURE_MESSAGES: Record<FailReason, string> = {
  cancelled: 'Otorisasi dibatalkan sebelum akun terhubung.',
  expired:
    'Token otorisasi kedaluwarsa. Hubungkan ulang akun untuk melanjutkan sinkronisasi.',
  provider_error:
    'Provider tidak merespons saat sinkronisasi awal. Coba lagi beberapa saat lagi.',
};

@Injectable()
export class AccountsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly gateway: ProviderGatewayService,
  ) {}

  listProviders() {
    return PROVIDER_LIST;
  }

  async listAccounts(userId: string): Promise<Account[]> {
    const result = await this.db.query<AccountRow>(
      `SELECT * FROM financial_accounts
       WHERE user_id = $1
       ORDER BY connected_at DESC, id DESC`,
      [userId],
    );
    return result.rows.map(mapAccountRow);
  }

  async beginConnection(
    userId: string,
    input: BeginConnectionInput,
  ): Promise<Account> {
    const meta = PROVIDER_MAP[input.provider];
    if (!meta) apiError('Provider belum didukung.');
    const providerRef = `•••• ${Math.floor(1000 + Math.random() * 9000)}`;
    const result = await this.db.query<AccountRow>(
      `INSERT INTO financial_accounts
         (id, user_id, provider, provider_ref, display_name, account_type, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending')
       RETURNING *`,
      [
        randomUUID(),
        userId,
        input.provider,
        providerRef,
        input.displayName,
        meta.type,
      ],
    );
    return mapAccountRow(result.rows[0]);
  }

  private async lockAccount(
    client: PoolClient,
    userId: string,
    accountId: string,
  ): Promise<AccountRow> {
    const result = await client.query<AccountRow>(
      `SELECT * FROM financial_accounts
       WHERE id = $1 AND user_id = $2
       FOR UPDATE`,
      [accountId, userId],
    );
    const account = result.rows[0];
    if (!account) apiError('Akun tidak ditemukan.', HttpStatus.NOT_FOUND);
    return account;
  }

  async completeConnection(
    userId: string,
    accountId: string,
  ): Promise<Account> {
    try {
      const accountResult = await this.db.transaction(async (client) => {
      const account = await this.lockAccount(client, userId, accountId);
      if (account.status === 'connected' && account.balance !== null) {
        return mapAccountRow(account);
      }

      const now = new Date();
      const feed = await this.gateway.fetchFeed(account, 'authorize', now);
      const existingResult = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM transactions
         WHERE user_id = $1 AND account_id = $2 AND provider_txn_id IS NOT NULL`,
        [userId, account.id],
      );
      const existingCount = Number(existingResult.rows[0]?.count ?? 0);

      let received = existingCount;
      let imported = 0;
      if (existingCount === 0) {
        for (const item of feed.items) {
          const inserted = await client.query(
            `INSERT INTO transactions
               (id, user_id, account_id, provider_txn_id, type, category_id,
                description, amount, currency, occurred_at, source, edited,
                created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'IDR', $9, 'provider', FALSE, $9, $9)
             ON CONFLICT (account_id, provider_txn_id) DO NOTHING`,
            [
              randomUUID(),
              userId,
              account.id,
              item.providerTxnId,
              item.type,
              item.categoryId,
              item.description,
              item.amount,
              item.occurredAt,
            ],
          );
          imported += inserted.rowCount ?? 0;
        }
        received = feed.items.length;
      }
      const skipped = Math.max(0, received - imported);

      const updatedResult = await client.query<AccountRow>(
        `UPDATE financial_accounts
         SET status = 'connected', balance = $2, last_synced_at = $3, updated_at = $3
         WHERE id = $1
         RETURNING *`,
        [account.id, feed.balance, now],
      );

      const startedAt = new Date(now.getTime() - 2_000);
      await client.query(
        `INSERT INTO sync_logs
           (id, user_id, account_id, started_at, finished_at, status,
            records_received, records_imported, records_skipped, error_message)
         VALUES ($1, $2, $3, $4, $5, 'success', $6, $7, $8, NULL)`,
        [
          randomUUID(),
          userId,
          account.id,
          startedAt,
          now,
          received,
          imported,
          skipped,
        ],
      );
      await this.audit.write(client, userId, 'account.connected', {
        account_id: account.id,
        provider: account.provider,
      });
      return mapAccountRow(updatedResult.rows[0]);
      });
      await this.notifications.evaluate(userId);
      return accountResult;
    } catch (error) {
      if (error instanceof ProviderApiError) {
        await this.db.transaction(async (client) => {
          const locked = await client.query<AccountRow>(
            'SELECT * FROM financial_accounts WHERE id = $1 AND user_id = $2 FOR UPDATE',
            [accountId, userId],
          );
          const account = locked.rows[0];
          if (!account) return;
          const now = new Date();
          await client.query(
            `UPDATE financial_accounts
             SET status = 'error', balance = NULL, last_synced_at = NULL, updated_at = $2
             WHERE id = $1`,
            [account.id, now],
          );
          await client.query(
            `INSERT INTO sync_logs
               (id, user_id, account_id, started_at, finished_at, status,
                records_received, records_imported, records_skipped, error_message)
             VALUES ($1, $2, $3, $4, $4, 'failed', 0, 0, 0, $5)`,
            [randomUUID(), userId, account.id, now, error.message],
          );
        });
        await this.notifications.evaluate(userId);
        apiError(error.message, HttpStatus.BAD_GATEWAY);
      }
      throw error;
    }
  }

  async failConnection(
    userId: string,
    accountId: string,
    reason: FailReason,
  ): Promise<Account> {
    const accountResult = await this.db.transaction(async (client) => {
      const account = await this.lockAccount(client, userId, accountId);
      const nextStatus = reason === 'expired' ? 'needs_reauth' : 'error';
      const updatedResult = await client.query<AccountRow>(
        `UPDATE financial_accounts
         SET status = $2, balance = NULL, last_synced_at = NULL, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [account.id, nextStatus],
      );
      const now = new Date();
      await client.query(
        `INSERT INTO sync_logs
           (id, user_id, account_id, started_at, finished_at, status,
            records_received, records_imported, records_skipped, error_message)
         VALUES ($1, $2, $3, $4, $4, 'failed', 0, 0, 0, $5)`,
        [randomUUID(), userId, account.id, now, FAILURE_MESSAGES[reason]],
      );
      return mapAccountRow(updatedResult.rows[0]);
    });
    await this.notifications.evaluate(userId);
    return accountResult;
  }

  private async syncConnectedAccount(
    client: PoolClient,
    account: AccountRow,
    now: Date,
  ): Promise<{ account: AccountRow; log: SyncLog }> {
    if (account.status !== 'connected') {
      apiError(
        'Akun belum terhubung. Hubungkan ulang terlebih dahulu.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const startedAt = new Date();
    let feed;
    try {
      feed = await this.gateway.fetchFeed(account, 'sync', now);
    } catch (error) {
      if (!(error instanceof ProviderApiError)) throw error;
      const failedLog: SyncLogRow = {
        id: randomUUID(),
        user_id: account.user_id,
        account_id: account.id,
        started_at: startedAt,
        finished_at: new Date(),
        status: 'failed',
        records_received: 0,
        records_imported: 0,
        records_skipped: 0,
        error_message: error.message,
      };
      await client.query(
        `INSERT INTO sync_logs
           (id, user_id, account_id, started_at, finished_at, status,
            records_received, records_imported, records_skipped, error_message)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          failedLog.id,
          failedLog.user_id,
          failedLog.account_id,
          failedLog.started_at,
          failedLog.finished_at,
          failedLog.status,
          failedLog.records_received,
          failedLog.records_imported,
          failedLog.records_skipped,
          failedLog.error_message,
        ],
      );
      const updatedResult = await client.query<AccountRow>(
        `UPDATE financial_accounts
         SET status = $2, updated_at = $3
         WHERE id = $1
         RETURNING *`,
        [account.id, 'error', now],
      );
      return {
        account: updatedResult.rows[0],
        log: mapSyncLogRow(failedLog),
      };
    }
    const countResult = await client.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM transactions
       WHERE user_id = $1 AND account_id = $2 AND provider_txn_id IS NOT NULL`,
      [account.user_id, account.id],
    );
    const existing = Number(countResult.rows[0]?.count ?? 0);
    const finishedAt = new Date();
    const logRow: SyncLogRow = {
      id: randomUUID(),
      user_id: account.user_id,
      account_id: account.id,
      started_at: startedAt,
      finished_at: finishedAt,
      status: 'success',
      records_received: feed.items.length,
      records_imported: 0,
      records_skipped: existing,
      error_message: null,
    };
    await client.query(
      `INSERT INTO sync_logs
         (id, user_id, account_id, started_at, finished_at, status,
          records_received, records_imported, records_skipped, error_message)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        logRow.id,
        logRow.user_id,
        logRow.account_id,
        logRow.started_at,
        logRow.finished_at,
        logRow.status,
        logRow.records_received,
        logRow.records_imported,
        logRow.records_skipped,
        logRow.error_message,
      ],
    );
    const updatedResult = await client.query<AccountRow>(
      `UPDATE financial_accounts
       SET last_synced_at = $2, updated_at = $2
       WHERE id = $1
       RETURNING *`,
      [account.id, now],
    );
    return {
      account: updatedResult.rows[0],
      log: mapSyncLogRow(logRow),
    };
  }

  async syncAccount(
    userId: string,
    accountId: string,
  ): Promise<{ account: Account; log: SyncLog }> {
    const result = await this.db.transaction(async (client) => {
      const account = await this.lockAccount(client, userId, accountId);
      const synced = await this.syncConnectedAccount(
        client,
        account,
        new Date(),
      );
      return {
        account: mapAccountRow(synced.account),
        log: synced.log,
      };
    });
    await this.notifications.evaluate(userId);
    return result;
  }

  async syncAllAccounts(userId: string): Promise<{ synced: number }> {
    const result = await this.db.query<{ id: string }>(
      `SELECT id FROM financial_accounts
       WHERE user_id = $1 AND status = 'connected'
       ORDER BY id`,
      [userId],
    );
    let synced = 0;
    for (const row of result.rows) {
      const didSync = await this.db.transaction(async (client) => {
        const account = await this.lockAccount(client, userId, row.id);
        if (account.status !== 'connected') return false;
        await this.syncConnectedAccount(client, account, new Date());
        return true;
      });
      if (didSync) synced += 1;
    }
    if (synced > 0) await this.notifications.evaluate(userId);
    return { synced };
  }

  async reauthorizeAccount(
    userId: string,
    accountId: string,
  ): Promise<Account> {
    const result = await this.db.query<AccountRow>(
      'SELECT * FROM financial_accounts WHERE id = $1 AND user_id = $2',
      [accountId, userId],
    );
    const account = result.rows[0];
    if (!account) apiError('Akun tidak ditemukan.', HttpStatus.NOT_FOUND);
    if (account.status === 'connected') {
      const synced = await this.syncAccount(userId, accountId);
      return synced.account;
    }
    return this.completeConnection(userId, accountId);
  }

  async disconnectAccount(
    userId: string,
    accountId: string,
  ): Promise<Account> {
    const accountResult = await this.db.transaction(async (client) => {
      const account = await this.lockAccount(client, userId, accountId);
      if (account.status === 'disconnected') return mapAccountRow(account);
      const updatedResult = await client.query<AccountRow>(
        `UPDATE financial_accounts
         SET status = 'disconnected', updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [account.id],
      );
      await this.audit.write(client, userId, 'account.disconnected', {
        account_id: account.id,
      });
      return mapAccountRow(updatedResult.rows[0]);
    });
    await this.notifications.evaluate(userId);
    return accountResult;
  }

  async listSyncLogs(
    userId: string,
    accountId?: string,
  ): Promise<SyncLog[]> {
    const result = accountId
      ? await this.db.query<SyncLogRow>(
          `SELECT * FROM sync_logs
           WHERE user_id = $1 AND account_id = $2
           ORDER BY started_at DESC, id DESC`,
          [userId, accountId],
        )
      : await this.db.query<SyncLogRow>(
          `SELECT * FROM sync_logs
           WHERE user_id = $1
           ORDER BY started_at DESC, id DESC`,
          [userId],
        );
    return result.rows.map(mapSyncLogRow);
  }
}
