process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgresql://postgres:postgres@localhost:5432/finora_test';
process.env.FRONTEND_ORIGIN = 'http://localhost:3000';
process.env.APP_URL = 'http://localhost:3000';
process.env.SCHEDULER_ENABLED = 'false';
delete process.env.SMTP_HOST;
delete process.env.REDIS_URL;
delete process.env.BCA_SANDBOX_BASE_URL;
delete process.env.BCA_SANDBOX_API_KEY;
delete process.env.MANDIRI_SANDBOX_BASE_URL;
delete process.env.MANDIRI_SANDBOX_API_KEY;
