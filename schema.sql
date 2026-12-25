-- Skema database Finora (FSD-FINORA-001 v1.0, Modul 1 & 2 + tabel modul berikutnya).
-- Idempotent: aman dijalankan ulang dengan `npm run migrate`.

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  display_name VARCHAR(80) NOT NULL,
  email VARCHAR(254) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  user_agent TEXT NOT NULL DEFAULT '',
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions(expires_at);

ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS email_verification_tokens_user_idx ON email_verification_tokens(user_id);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS password_reset_tokens_user_idx ON password_reset_tokens(user_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(64) NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS audit_logs_user_created_idx ON audit_logs(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  currency CHAR(3) NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Jakarta' CHECK (timezone IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')),
  theme VARCHAR(10) NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark')),
  notify_budget BOOLEAN NOT NULL DEFAULT TRUE,
  notify_bills BOOLEAN NOT NULL DEFAULT TRUE,
  notify_goals BOOLEAN NOT NULL DEFAULT TRUE,
  notify_sync BOOLEAN NOT NULL DEFAULT TRUE,
  summary_frequency VARCHAR(10) NOT NULL DEFAULT 'off' CHECK (summary_frequency IN ('off', 'daily', 'weekly', 'monthly')),
  bill_reminder_days SMALLINT NOT NULL DEFAULT 3 CHECK (bill_reminder_days BETWEEN 1 AND 14),
  last_cloud_sync_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS categories (
  id VARCHAR(32) PRIMARY KEY,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(60) NOT NULL,
  type VARCHAR(10) NOT NULL CHECK (type IN ('income', 'expense', 'transfer')),
  color VARCHAR(7) NOT NULL DEFAULT '#7b93a0',
  soft_color VARCHAR(7) NOT NULL DEFAULT '#edf2f4',
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order SMALLINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO categories (id, user_id, name, type, color, soft_color, is_system, sort_order) VALUES
  ('food', NULL, 'Food & Beverage', 'expense', '#e57852', '#fbebe4', TRUE, 1),
  ('transport', NULL, 'Transport', 'expense', '#2f6b4a', '#e7f1e9', TRUE, 2),
  ('shopping', NULL, 'Shopping', 'expense', '#c9a24b', '#f7efd9', TRUE, 3),
  ('others', NULL, 'Others', 'expense', '#7b93a0', '#edf2f4', TRUE, 4),
  ('salary', NULL, 'Gaji', 'income', '#2f6b4a', '#e7f1e9', TRUE, 5),
  ('freelance', NULL, 'Freelance', 'income', '#63836f', '#e9f0e4', TRUE, 6),
  ('income_other', NULL, 'Pemasukan lain', 'income', '#7b93a0', '#edf2f4', TRUE, 7),
  ('transfer', NULL, 'Transfer internal', 'transfer', '#7b93a0', '#edf2f4', TRUE, 8)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS financial_accounts (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider VARCHAR(32) NOT NULL,
  provider_ref VARCHAR(64) NOT NULL,
  display_name VARCHAR(60) NOT NULL,
  account_type VARCHAR(16) NOT NULL CHECK (account_type IN ('bank', 'ewallet')),
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'connected', 'needs_reauth', 'error', 'disconnected')),
  balance BIGINT,
  currency CHAR(3) NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  last_synced_at TIMESTAMPTZ,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS financial_accounts_user_idx ON financial_accounts(user_id);

CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID REFERENCES financial_accounts(id) ON DELETE SET NULL,
  counter_account_id UUID REFERENCES financial_accounts(id) ON DELETE SET NULL,
  provider_txn_id VARCHAR(128),
  type VARCHAR(10) NOT NULL CHECK (type IN ('income', 'expense', 'transfer')),
  category_id VARCHAR(32) NOT NULL REFERENCES categories(id),
  description VARCHAR(120) NOT NULL,
  amount BIGINT NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  occurred_at TIMESTAMPTZ NOT NULL,
  source VARCHAR(10) NOT NULL CHECK (source IN ('provider', 'manual')),
  edited BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS transactions_provider_dedupe_idx
  ON transactions (account_id, provider_txn_id) WHERE provider_txn_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS transactions_user_occurred_idx ON transactions(user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS transactions_account_idx ON transactions(account_id);
CREATE INDEX IF NOT EXISTS transactions_category_idx ON transactions(category_id);

CREATE TABLE IF NOT EXISTS sync_logs (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES financial_accounts(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  status VARCHAR(10) NOT NULL CHECK (status IN ('success', 'failed')),
  records_received INTEGER NOT NULL DEFAULT 0,
  records_imported INTEGER NOT NULL DEFAULT 0,
  records_skipped INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS sync_logs_user_started_idx ON sync_logs(user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS sync_logs_account_idx ON sync_logs(account_id);

CREATE TABLE IF NOT EXISTS transaction_audits (
  id UUID PRIMARY KEY,
  transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  changes JSONB NOT NULL DEFAULT '[]'::jsonb,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS transaction_audits_tx_idx ON transaction_audits(transaction_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS transaction_audits_user_idx ON transaction_audits(user_id);

-- Tabel modul berikutnya (disiapkan agar skema selaras FSD & frontend).
CREATE TABLE IF NOT EXISTS budgets (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(60) NOT NULL,
  category_id VARCHAR(32) REFERENCES categories(id),
  amount_limit BIGINT NOT NULL CHECK (amount_limit > 0),
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (period_start <= period_end)
);
CREATE INDEX IF NOT EXISTS budgets_user_period_idx ON budgets(user_id, period_start, period_end);

CREATE TABLE IF NOT EXISTS savings_goals (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(60) NOT NULL,
  target_amount BIGINT NOT NULL CHECK (target_amount > 0),
  current_amount BIGINT NOT NULL DEFAULT 0 CHECK (current_amount >= 0),
  target_date TIMESTAMPTZ,
  icon VARCHAR(20) NOT NULL DEFAULT 'shield',
  status VARCHAR(12) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'achieved', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS savings_goals_user_idx ON savings_goals(user_id);

CREATE TABLE IF NOT EXISTS recurring_bills (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(60) NOT NULL,
  amount BIGINT NOT NULL CHECK (amount > 0),
  category_id VARCHAR(32) NOT NULL REFERENCES categories(id),
  frequency VARCHAR(10) NOT NULL CHECK (frequency IN ('weekly', 'monthly', 'yearly')),
  next_due_at TIMESTAMPTZ NOT NULL,
  account_id UUID REFERENCES financial_accounts(id) ON DELETE SET NULL,
  reminder_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  status VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS recurring_bills_user_due_idx ON recurring_bills(user_id, next_due_at);

CREATE TABLE IF NOT EXISTS bill_payments (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bill_id UUID NOT NULL REFERENCES recurring_bills(id) ON DELETE CASCADE,
  amount BIGINT NOT NULL CHECK (amount > 0),
  paid_at TIMESTAMPTZ NOT NULL,
  transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS bill_payments_bill_idx ON bill_payments(bill_id, paid_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(10) NOT NULL CHECK (type IN ('budget', 'bill', 'goal', 'sync', 'summary')),
  title VARCHAR(160) NOT NULL,
  body TEXT NOT NULL,
  href TEXT,
  read_at TIMESTAMPTZ,
  dedupe_key VARCHAR(200) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS notifications_user_created_idx ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reports (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  label VARCHAR(80) NOT NULL,
  payload JSONB NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS reports_user_period_idx ON reports(user_id, period_start);
