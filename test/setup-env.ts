process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgresql://postgres:postgres@localhost:5432/finora_test';
process.env.FRONTEND_ORIGIN = 'http://localhost:3000';
