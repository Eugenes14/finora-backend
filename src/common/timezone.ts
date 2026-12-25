import type { DatabaseService } from '../database/database.service';

export const DEFAULT_TIMEZONE = 'Asia/Jakarta';

export async function getUserTimezone(
  db: DatabaseService,
  userId: string,
): Promise<string> {
  const result = await db.query<{ timezone: string }>(
    'SELECT timezone FROM user_preferences WHERE user_id = $1',
    [userId],
  );
  return result.rows[0]?.timezone ?? DEFAULT_TIMEZONE;
}
