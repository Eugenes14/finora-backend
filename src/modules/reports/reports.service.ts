import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Report } from '../../common/contracts';
import { apiError } from '../../common/errors';
import {
  buildReportCsv,
  buildReportPayload,
  monthKeyInTimezone,
  monthPeriod,
  parseMonthKey,
  sumConnectedBalance,
} from '../../common/finance';
import {
  mapAccountRow,
  mapReportRow,
  mapTransactionRow,
  type AccountRow,
  type ReportRow,
  type TransactionRow,
} from '../../common/mappers';
import { getUserTimezone } from '../../common/timezone';
import { DatabaseService } from '../../database/database.service';

@Injectable()
export class ReportsService {
  constructor(private readonly db: DatabaseService) {}

  private async loadFinancials(client: PoolClient, userId: string) {
    const transactions = (
      await client.query<TransactionRow>(
        'SELECT * FROM transactions WHERE user_id = $1 ORDER BY occurred_at ASC, created_at ASC',
        [userId],
      )
    ).rows.map(mapTransactionRow);
    const accounts = (
      await client.query<AccountRow>(
        'SELECT * FROM financial_accounts WHERE user_id = $1',
        [userId],
      )
    ).rows.map(mapAccountRow);
    return { transactions, totalBalance: sumConnectedBalance(accounts) };
  }

  private buildRow(
    userId: string,
    monthKey: string,
    now: Date,
    timezone: string,
    transactions: ReturnType<typeof mapTransactionRow>[],
    totalBalance: number,
  ): ReportRow {
    const parsed = parseMonthKey(monthKey);
    if (!parsed) {
      throw new Error(`Kunci bulan laporan tidak valid: ${monthKey}`);
    }
    const period = monthPeriod(now, parsed.year, parsed.monthIndex, timezone);
    return {
      id: randomUUID(),
      user_id: userId,
      period_start: period.start.toISOString(),
      period_end: period.end.toISOString(),
      label: period.label,
      payload: buildReportPayload(
        transactions,
        totalBalance,
        period.start,
        period.end,
        now,
        timezone,
      ),
      generated_at: now.toISOString(),
    };
  }

  async ensureMonthlyReports(userId: string): Promise<Report[]> {
    const timezone = await getUserTimezone(this.db, userId);
    const now = new Date();
    return this.db.transaction(async (client) => {
      const locked = await client.query(
        'SELECT id FROM users WHERE id = $1 FOR UPDATE',
        [userId],
      );
      if ((locked.rowCount ?? 0) === 0) {
        apiError('Profil tidak ditemukan.', HttpStatus.NOT_FOUND);
      }
      const { transactions, totalBalance } = await this.loadFinancials(
        client,
        userId,
      );
      const existingRows = (
        await client.query<ReportRow>(
          'SELECT * FROM reports WHERE user_id = $1 ORDER BY period_start ASC, id ASC',
          [userId],
        )
      ).rows;
      const existingKeys = new Set(
        existingRows.map((row) =>
          monthKeyInTimezone(row.period_start, timezone),
        ),
      );
      const keys = new Set(
        transactions.map((tx) =>
          monthKeyInTimezone(tx.occurredAt, timezone),
        ),
      );
      for (const key of [...keys].sort()) {
        if (existingKeys.has(key)) continue;
        const row = this.buildRow(
          userId,
          key,
          now,
          timezone,
          transactions,
          totalBalance,
        );
        await client.query(
          `INSERT INTO reports
             (id, user_id, period_start, period_end, label, payload, generated_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
          [
            row.id,
            row.user_id,
            row.period_start,
            row.period_end,
            row.label,
            JSON.stringify(row.payload),
            row.generated_at,
          ],
        );
      }
      const rows = (
        await client.query<ReportRow>(
          'SELECT * FROM reports WHERE user_id = $1 ORDER BY period_start ASC, id ASC',
          [userId],
        )
      ).rows;
      return rows.map(mapReportRow);
    });
  }

  private async findReport(
    client: PoolClient,
    userId: string,
    reportId: string,
  ): Promise<ReportRow> {
    const result = await client.query<ReportRow>(
      'SELECT * FROM reports WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [reportId, userId],
    );
    const row = result.rows[0];
    if (!row) apiError('Laporan tidak ditemukan.', HttpStatus.NOT_FOUND);
    return row;
  }

  async getReport(userId: string, reportId: string): Promise<Report> {
    const result = await this.db.query<ReportRow>(
      'SELECT * FROM reports WHERE id = $1 AND user_id = $2',
      [reportId, userId],
    );
    const row = result.rows[0];
    if (!row) apiError('Laporan tidak ditemukan.', HttpStatus.NOT_FOUND);
    return mapReportRow(row);
  }

  async refreshReport(userId: string, reportId: string): Promise<Report> {
    const timezone = await getUserTimezone(this.db, userId);
    const now = new Date();
    return this.db.transaction(async (client) => {
      const row = await this.findReport(client, userId, reportId);
      const monthKey = monthKeyInTimezone(row.period_start, timezone);
      const parsed = parseMonthKey(monthKey);
      if (!parsed) {
        apiError('Laporan tidak ditemukan.', HttpStatus.NOT_FOUND);
      }
      const period = monthPeriod(
        now,
        parsed.year,
        parsed.monthIndex,
        timezone,
      );
      const { transactions, totalBalance } = await this.loadFinancials(
        client,
        userId,
      );
      const payload = buildReportPayload(
        transactions,
        totalBalance,
        period.start,
        period.end,
        now,
        timezone,
      );
      const updated = await client.query<ReportRow>(
        `UPDATE reports
         SET period_start = $2, period_end = $3, label = $4,
             payload = $5::jsonb, generated_at = $6
         WHERE id = $1
         RETURNING *`,
        [
          reportId,
          period.start.toISOString(),
          period.end.toISOString(),
          period.label,
          JSON.stringify(payload),
          now.toISOString(),
        ],
      );
      return mapReportRow(updated.rows[0]);
    });
  }

  async buildCsv(
    userId: string,
    reportId: string,
  ): Promise<{ csv: string; filename: string }> {
    const timezone = await getUserTimezone(this.db, userId);
    const report = await this.getReport(userId, reportId);
    const monthKey = monthKeyInTimezone(report.periodStart, timezone);
    const categoryRows = await this.db.query<{ id: string; name: string }>(
      `SELECT id, name FROM categories
       WHERE is_system = TRUE OR user_id = $1`,
      [userId],
    );
    const categoryLabels = Object.fromEntries(
      categoryRows.rows.map((row) => [row.id, row.name]),
    );
    return {
      csv: `\uFEFF${buildReportCsv(report, timezone, categoryLabels)}`,
      filename: `finora-laporan-${monthKey}.csv`,
    };
  }
}
