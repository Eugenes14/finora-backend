import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';

async function migrate(): Promise<void> {
  const connectionString =
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@localhost:5432/finora';
  const pool = new Pool({ connectionString });
  try {
    const schema = readFileSync(join(__dirname, '..', '..', 'schema.sql'), 'utf8');
    await pool.query(schema);
    console.log('Skema database Finora berhasil diterapkan.');
  } finally {
    await pool.end();
  }
}

void migrate().catch((error) => {
  console.error('Migrasi database gagal.', error);
  process.exitCode = 1;
});
