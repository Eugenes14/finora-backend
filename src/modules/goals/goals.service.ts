import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { SavingsGoal } from '../../common/contracts';
import { apiError } from '../../common/errors';
import {
  dateKeyInTimezone,
  localDateKeyToUtc,
  startOfLocalDay,
} from '../../common/finance';
import {
  mapSavingsGoalRow,
  type SavingsGoalRow,
} from '../../common/mappers';
import { getUserTimezone } from '../../common/timezone';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { GoalInput } from './goals.schemas';

@Injectable()
export class GoalsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  private mapGoal(row: SavingsGoalRow): SavingsGoal {
    return mapSavingsGoalRow(row);
  }

  async listGoals(userId: string): Promise<SavingsGoal[]> {
    const result = await this.db.query<SavingsGoalRow>(
      `SELECT * FROM savings_goals
       WHERE user_id = $1
       ORDER BY created_at ASC, id ASC`,
      [userId],
    );
    return result.rows.map((row) => this.mapGoal(row));
  }

  private async findGoal(
    client: PoolClient,
    userId: string,
    goalId: string,
  ): Promise<SavingsGoalRow> {
    const result = await client.query<SavingsGoalRow>(
      'SELECT * FROM savings_goals WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [goalId, userId],
    );
    const row = result.rows[0];
    if (!row) apiError('Target tidak ditemukan.', HttpStatus.NOT_FOUND);
    return row;
  }

  private resolveTargetDate(
    inputDate: string | null | undefined,
    timezone: string,
    now: Date,
    existingDate?: Date | string | null,
  ): string | null {
    if (!inputDate) return null;
    if (
      existingDate &&
      dateKeyInTimezone(existingDate, timezone) === inputDate
    ) {
      return new Date(existingDate).toISOString();
    }
    const noon = localDateKeyToUtc(inputDate, 12, 0, timezone);
    const todayStart = startOfLocalDay(now, timezone);
    const dateStart = localDateKeyToUtc(inputDate, 0, 0, timezone);
    if (dateStart.getTime() < todayStart.getTime()) {
      apiError('Tanggal target tidak boleh lebih awal dari hari ini.');
    }
    return noon.toISOString();
  }

  async createGoal(userId: string, input: GoalInput): Promise<SavingsGoal> {
    const timezone = await getUserTimezone(this.db, userId);
    const now = new Date();
    const targetDate = this.resolveTargetDate(
      input.targetDate,
      timezone,
      now,
    );
    const result = await this.db.query<SavingsGoalRow>(
      `INSERT INTO savings_goals
         (id, user_id, name, target_amount, current_amount, target_date,
          icon, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 0, $5, $6, 'active', $7, $7)
       RETURNING *`,
      [
        randomUUID(),
        userId,
        input.name,
        input.targetAmount,
        targetDate,
        input.icon,
        now.toISOString(),
      ],
    );
    await this.notifications.evaluate(userId);
    return this.mapGoal(result.rows[0]);
  }

  async updateGoal(
    userId: string,
    goalId: string,
    input: GoalInput,
  ): Promise<SavingsGoal> {
    const timezone = await getUserTimezone(this.db, userId);
    const now = new Date();
    const updated = await this.db.transaction(async (client) => {
      const row = await this.findGoal(client, userId, goalId);
      if (input.targetAmount < Number(row.current_amount)) {
        apiError(
          'Nominal target tidak boleh lebih kecil dari progres terkumpul.',
        );
      }
      const targetDate = this.resolveTargetDate(
        input.targetDate,
        timezone,
        now,
        row.target_date,
      );
      const result = await client.query<SavingsGoalRow>(
        `UPDATE savings_goals
         SET name = $2, target_amount = $3, target_date = $4, icon = $5,
             updated_at = $6
         WHERE id = $1
         RETURNING *`,
        [
          goalId,
          input.name,
          input.targetAmount,
          targetDate,
          input.icon,
          now.toISOString(),
        ],
      );
      return result.rows[0];
    });
    await this.notifications.evaluate(userId);
    return this.mapGoal(updated);
  }

  async addGoalProgress(
    userId: string,
    goalId: string,
    amount: number,
  ): Promise<SavingsGoal> {
    const updated = await this.db.transaction(async (client) => {
      const row = await this.findGoal(client, userId, goalId);
      if (row.status !== 'active') {
        apiError('Progres hanya dapat ditambah untuk target yang masih aktif.');
      }
      const remaining =
        Number(row.target_amount) - Number(row.current_amount);
      if (amount > remaining) {
        apiError('Progres target tidak boleh melebihi 100%.');
      }
      const result = await client.query<SavingsGoalRow>(
        `UPDATE savings_goals
         SET current_amount = current_amount + $2, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [goalId, amount],
      );
      return result.rows[0];
    });
    await this.notifications.evaluate(userId);
    return this.mapGoal(updated);
  }

  async setGoalStatus(
    userId: string,
    goalId: string,
    status: 'active' | 'achieved' | 'cancelled',
  ): Promise<SavingsGoal> {
    const updated = await this.db.transaction(async (client) => {
      await this.findGoal(client, userId, goalId);
      const result = await client.query<SavingsGoalRow>(
        `UPDATE savings_goals
         SET status = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [goalId, status],
      );
      return result.rows[0];
    });
    await this.notifications.evaluate(userId);
    return this.mapGoal(updated);
  }
}
