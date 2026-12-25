import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { seedDemoDataForUser } from './seed-demo';

async function migrate(): Promise<void> {
  const connectionString =
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@localhost:5432/finora';
  const pool = new Pool({ connectionString });
  try {
    const schema = readFileSync(join(__dirname, '..', '..', 'schema.sql'), 'utf8');
    await pool.query(schema);
    console.log('Skema database Finora berhasil diterapkan.');

    const existing = await pool.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      ['dev@developer.com'],
    );
    if (existing.rows.length === 0) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const userId = randomUUID();
        const passwordHash = await bcrypt.hash('developer', 12);
        await client.query(
          'INSERT INTO users (id, display_name, email, password_hash) VALUES ($1, $2, $3, $4)',
          [userId, 'Developer', 'dev@developer.com', passwordHash],
        );
        await client.query(
          'INSERT INTO user_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
          [userId],
        );
        await client.query(
          'INSERT INTO audit_logs (id, user_id, action) VALUES ($1, $2, $3)',
          [randomUUID(), userId, 'auth.registered'],
        );
        await client.query(
          `INSERT INTO email_verification_tokens (id, user_id, token_hash, expires_at)
           VALUES ($1, $2, $3, NOW() + INTERVAL '24 hours')`,
          [randomUUID(), userId, randomBytes(32).toString('hex')],
        );
        await seedDemoDataForUser(client, userId);
        await client.query(
          'UPDATE users SET email_verified_at = NOW() WHERE id = $1',
          [userId],
        );
        await client.query('COMMIT');
        console.log('Akun demo dev@developer.com / developer dibuat.');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
  } finally {
    await pool.end();
  }
}

void migrate().catch((error) => {
  console.error('Migrasi database gagal.', error);
  process.exitCode = 1;
});
