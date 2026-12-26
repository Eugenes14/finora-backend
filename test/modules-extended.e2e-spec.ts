import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { prepareTestDatabase } from './setup-db';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';

type Agent = ReturnType<typeof request.agent>;

const PASSWORD = 'rahasia123';
const NEW_PASSWORD = 'rahasiaBaru123';
const UNKNOWN_UUID = '00000000-0000-4000-8000-000000000000';

let app: NestExpressApplication;
let db: DatabaseService;
let emailCounter = 0;

function makeAgent(): Agent {
  return request.agent(app.getHttpServer());
}

function nextEmail(prefix = 'lanjut'): string {
  emailCounter += 1;
  return `${prefix}-${emailCounter}@example.com`;
}

async function registerUser(
  agent: Agent,
  overrides: Partial<{
    displayName: string;
    email: string;
    password: string;
  }> = {},
) {
  const payload = {
    displayName: 'Pengguna Lanjut',
    email: nextEmail(),
    password: PASSWORD,
    ...overrides,
  };
  const response = await agent
    .post('/api/auth/register')
    .send(payload)
    .expect(201);
  return {
    payload,
    user: response.body.user,
    emailVerificationToken: response.body.emailVerificationToken as
      | string
      | undefined,
  };
}

async function connectAccount(
  agent: Agent,
  provider = 'bca',
  displayName = 'Akun Lanjut',
) {
  const begin = await agent
    .post('/api/accounts')
    .send({ provider, displayName })
    .expect(201);
  const accountId = begin.body.account.id as string;
  const completed = await agent
    .post(`/api/accounts/${accountId}/complete`)
    .expect(200);
  return completed.body.account as {
    id: string;
    balance: number;
    lastSyncedAt: string;
    status: string;
  };
}

async function addManualTransaction(
  agent: Agent,
  body: Record<string, unknown>,
) {
  const response = await agent
    .post('/api/transactions')
    .send({
      description: 'Transaksi manual',
      occurredAt: new Date().toISOString(),
      ...body,
    })
    .expect(201);
  return response.body.transaction;
}

function jakartaParts(date: Date = new Date()): Record<string, string> {
  const values: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  return values;
}

function dateKeyInJakarta(input: Date | string = new Date()): string {
  const parts = jakartaParts(new Date(input));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function monthKeyInJakarta(input: Date | string = new Date()): string {
  const parts = jakartaParts(new Date(input));
  return `${parts.year}-${parts.month}`;
}

function shiftDateKey(key: string, days: number): string {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function shiftMonthKeyClamped(key: string, months: number): string {
  const [year, month, day] = key.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

async function resetDatabase(): Promise<void> {
  await db.query(`
    DELETE FROM transaction_audits;
    DELETE FROM sync_logs;
    DELETE FROM transactions;
    DELETE FROM bill_payments;
    DELETE FROM recurring_bills;
    DELETE FROM budgets;
    DELETE FROM savings_goals;
    DELETE FROM notifications;
    DELETE FROM reports;
    DELETE FROM financial_accounts;
    DELETE FROM user_preferences;
    DELETE FROM email_verification_tokens;
    DELETE FROM password_reset_tokens;
    DELETE FROM sessions;
    DELETE FROM audit_logs;
    DELETE FROM users;
  `);
}

describe('Finora API — modul lanjutan (e2e)', () => {
  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);
    await prepareTestDatabase();
  });

  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await app.close();
  });

  it('verifikasi email: token registrasi, resend, dan status', async () => {
    const agent = makeAgent();
    const registro = await registerUser(agent, {
      email: 'verifikasi@example.com',
    });
    expect(typeof registro.emailVerificationToken).toBe('string');

    const statusBefore = await agent
      .get('/api/auth/email-status')
      .expect(200);
    expect(statusBefore.body).toEqual({ emailVerified: false });

    const invalid = await agent
      .post('/api/auth/verify-email')
      .send({ token: 'token-palsu' })
      .expect(400);
    expect(invalid.body).toEqual({
      error: 'Tautan verifikasi tidak valid atau sudah kedaluwarsa.',
    });

    const verified = await agent
      .post('/api/auth/verify-email')
      .send({ token: registro.emailVerificationToken })
      .expect(200);
    expect(verified.body).toEqual({ emailVerified: true });

    const statusAfter = await agent.get('/api/auth/email-status').expect(200);
    expect(statusAfter.body).toEqual({ emailVerified: true });

    const reused = await agent
      .post('/api/auth/verify-email')
      .send({ token: registro.emailVerificationToken })
      .expect(400);
    expect(reused.body).toEqual({
      error: 'Tautan verifikasi tidak valid atau sudah kedaluwarsa.',
    });

    const resendVerified = await agent
      .post('/api/auth/resend-verification')
      .expect(400);
    expect(resendVerified.body).toEqual({
      error: 'Email sudah terverifikasi.',
    });

    const agent2 = makeAgent();
    const second = await registerUser(agent2, {
      email: 'verifikasi2@example.com',
    });
    const resent = await agent2
      .post('/api/auth/resend-verification')
      .expect(200);
    expect(typeof resent.body.emailVerificationToken).toBe('string');
    expect(resent.body.emailVerificationToken).not.toBe(
      second.emailVerificationToken,
    );
    await agent2
      .post('/api/auth/verify-email')
      .send({ token: second.emailVerificationToken })
      .expect(400);
    await agent2
      .post('/api/auth/verify-email')
      .send({ token: resent.body.emailVerificationToken })
      .expect(200);

    const events = await agent2.get('/api/auth/audit-log').expect(200);
    expect(
      (events.body.events as Array<{ action: string }>).map((e) => e.action),
    ).toContain('auth.email.verified');

    await makeAgent().get('/api/auth/email-status').expect(401);
    await makeAgent().post('/api/auth/resend-verification').expect(401);
  });

  it('pemulihan kata sandi: forgot, reset, cabut sesi, token sekali pakai', async () => {
    const agentA = makeAgent();
    const { payload } = await registerUser(agentA, {
      email: 'reset@example.com',
    });
    const agentB = makeAgent();
    await agentB
      .post('/api/auth/login')
      .send({ email: payload.email, password: PASSWORD })
      .expect(200);

    const unknown = await makeAgent()
      .post('/api/auth/forgot-password')
      .send({ email: 'tidak-terdaftar@example.com' })
      .expect(200);
    expect(unknown.body).toEqual({
      message:
        'Jika email terdaftar, instruksi pemulihan kata sandi telah dibuat.',
    });
    expect(unknown.body.resetToken).toBeUndefined();

    const invalidFormat = await makeAgent()
      .post('/api/auth/forgot-password')
      .send({ email: 'bukan-email' })
      .expect(400);
    expect(invalidFormat.body).toEqual({
      error: 'Format email belum sesuai.',
    });

    const forgot = await makeAgent()
      .post('/api/auth/forgot-password')
      .send({ email: payload.email.toUpperCase() })
      .expect(200);
    expect(typeof forgot.body.resetToken).toBe('string');

    const badToken = await makeAgent()
      .post('/api/auth/reset-password')
      .send({ token: 'token-palsu', newPassword: NEW_PASSWORD })
      .expect(400);
    expect(badToken.body).toEqual({
      error: 'Tautan pemulihan tidak valid atau sudah kedaluwarsa.',
    });

    const shortPassword = await makeAgent()
      .post('/api/auth/reset-password')
      .send({ token: forgot.body.resetToken, newPassword: 'pendek' })
      .expect(400);
    expect(shortPassword.body).toEqual({
      error: 'Kata sandi baru harus 8–72 karakter.',
    });

    await makeAgent()
      .post('/api/auth/reset-password')
      .send({
        token: forgot.body.resetToken,
        newPassword: NEW_PASSWORD,
      })
      .expect(204);

    await agentA.get('/api/auth/me').expect(401);
    await agentB.get('/api/auth/me').expect(401);
    await makeAgent()
      .post('/api/auth/login')
      .send({ email: payload.email, password: PASSWORD })
      .expect(401);
    const agentC = makeAgent();
    await agentC
      .post('/api/auth/login')
      .send({ email: payload.email, password: NEW_PASSWORD })
      .expect(200);

    const reuse = await makeAgent()
      .post('/api/auth/reset-password')
      .send({
        token: forgot.body.resetToken,
        newPassword: 'passwordLain123',
      })
      .expect(400);
    expect(reuse.body).toEqual({
      error: 'Tautan pemulihan tidak valid atau sudah kedaluwarsa.',
    });

    const events = await agentC.get('/api/auth/audit-log').expect(200);
    const actions = (
      events.body.events as Array<{ action: string }>
    ).map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'auth.password.reset.requested',
        'auth.password.reset',
      ]),
    );
  });

  it('budget: buat, pantau pemakaian, notifikasi 80%/100%, duplikat, ubah, status', async () => {
    const agent = makeAgent();
    await registerUser(agent);
    const month = monthKeyInJakarta();

    const created = await agent
      .post('/api/budgets')
      .send({
        name: 'Anggaran bulanan',
        categoryId: null,
        amountLimit: 100_000,
        month,
      })
      .expect(201);
    const budget = created.body.budget;
    expect(budget).toMatchObject({
      name: 'Anggaran bulanan',
      categoryId: null,
      amountLimit: 100_000,
      status: 'active',
      usage: { spent: 0, remaining: 100_000, percent: 0 },
    });
    expect(typeof budget.id).toBe('string');
    expect(typeof budget.periodStart).toBe('string');
    expect(typeof budget.periodEnd).toBe('string');

    await addManualTransaction(agent, {
      type: 'expense',
      amount: 80_000,
      categoryId: 'food',
      description: 'Belanja 80%',
    });

    const listAfter80 = await agent.get('/api/budgets').expect(200);
    expect(listAfter80.body.budgets).toHaveLength(1);
    expect(listAfter80.body.budgets[0].usage).toEqual({
      spent: 80_000,
      remaining: 20_000,
      percent: 80,
    });

    const notify80 = await agent.get('/api/notifications').expect(200);
    const budgetNotifs80 = (
      notify80.body.notifications as Array<{
        type: string;
        title: string;
        body: string;
        href: string;
      }>
    ).filter((n) => n.type === 'budget');
    expect(budgetNotifs80).toHaveLength(1);
    expect(budgetNotifs80[0]).toMatchObject({
      title: 'Anggaran "Anggaran bulanan" hampir penuh',
      href: '/budgets',
    });
    expect(budgetNotifs80[0].body).toContain('80%');
    expect(budgetNotifs80[0].body).toContain('Rp20.000');

    await agent.get('/api/notifications').expect(200);
    const notifyAgain = await agent.get('/api/notifications').expect(200);
    expect(
      (notifyAgain.body.notifications as Array<{ type: string }>).filter(
        (n) => n.type === 'budget',
      ),
    ).toHaveLength(1);

    await addManualTransaction(agent, {
      type: 'expense',
      amount: 20_000,
      categoryId: 'food',
      description: 'Belanja 100%',
    });
    const usage100 = await agent.get('/api/budgets').expect(200);
    expect(usage100.body.budgets[0].usage).toEqual({
      spent: 100_000,
      remaining: 0,
      percent: 100,
    });
    const notify100 = await agent.get('/api/notifications').expect(200);
    const budgetNotifs100 = (
      notify100.body.notifications as Array<{
        type: string;
        title: string;
        body: string;
      }>
    ).filter((n) => n.type === 'budget');
    expect(budgetNotifs100).toHaveLength(2);
    expect(
      budgetNotifs100.some(
        (n) => n.title === 'Anggaran "Anggaran bulanan" terlampaui',
      ),
    ).toBe(true);
    expect(
      budgetNotifs100.find((n) =>
        n.title.includes('terlampaui'),
      )?.body,
    ).toContain('Kelebihan Rp0');

    const duplicate = await agent
      .post('/api/budgets')
      .send({
        name: 'Duplikat',
        categoryId: null,
        amountLimit: 50_000,
        month,
      })
      .expect(409);
    expect(duplicate.body).toEqual({
      error: 'Anggaran untuk kategori dan periode yang sama sudah ada.',
    });

    const transportBudget = await agent
      .post('/api/budgets')
      .send({
        name: 'Transportasi',
        categoryId: 'transport',
        amountLimit: 50_000,
        month,
      })
      .expect(201);
    const transportId = transportBudget.body.budget.id as string;
    await addManualTransaction(agent, {
      type: 'expense',
      amount: 10_000,
      categoryId: 'transport',
      description: 'Ojek',
    });
    const budgetsAfterTransport = await agent.get('/api/budgets').expect(200);
    const transport = (
      budgetsAfterTransport.body.budgets as Array<{
        id: string;
        usage: { spent: number; remaining: number; percent: number };
      }>
    ).find((item) => item.id === transportId);
    expect(transport?.usage.spent).toBe(10_000);
    expect(transport?.usage.remaining).toBe(40_000);
    expect(transport?.usage.percent).toBeCloseTo(20);

    const invalidInputs: Array<[Record<string, unknown>, string]> = [
      [{ name: '', categoryId: null, amountLimit: 1000, month }, 'Nama anggaran wajib diisi.'],
      [{ name: 'x'.repeat(61), categoryId: null, amountLimit: 1000, month }, 'Nama anggaran maksimal 60 karakter.'],
      [{ name: 'A', categoryId: null, amountLimit: 0, month }, 'Batas anggaran harus angka bulat lebih dari 0.'],
      [{ name: 'A', categoryId: null, amountLimit: 10.5, month }, 'Batas anggaran harus angka bulat lebih dari 0.'],
      [{ name: 'A', categoryId: 'salary', amountLimit: 1000, month }, 'Kategori anggaran harus kategori pengeluaran.'],
      [{ name: 'A', categoryId: null, amountLimit: 1000, month: '2026-13' }, 'Periode anggaran tidak valid.'],
    ];
    for (const [body, error] of invalidInputs) {
      const response = await agent
        .post('/api/budgets')
        .send(body)
        .expect(400);
      expect(response.body).toEqual({ error });
    }

    const updated = await agent
      .patch(`/api/budgets/${transportId}`)
      .send({
        name: 'Transportasi harian',
        categoryId: 'transport',
        amountLimit: 60_000,
        month,
      })
      .expect(200);
    expect(updated.body.budget).toMatchObject({
      id: transportId,
      name: 'Transportasi harian',
      amountLimit: 60_000,
    });

    const updateDuplicate = await agent
      .patch(`/api/budgets/${transportId}`)
      .send({
        name: 'Transportasi harian',
        categoryId: null,
        amountLimit: 60_000,
        month,
      })
      .expect(409);
    expect(updateDuplicate.body).toEqual({
      error: 'Anggaran untuk kategori dan periode yang sama sudah ada.',
    });

    const inactive = await agent
      .patch(`/api/budgets/${transportId}/status`)
      .send({ status: 'inactive' })
      .expect(200);
    expect(inactive.body.budget.status).toBe('inactive');
    const active = await agent
      .patch(`/api/budgets/${transportId}/status`)
      .send({ status: 'active' })
      .expect(200);
    expect(active.body.budget.status).toBe('active');
    const invalidStatus = await agent
      .patch(`/api/budgets/${transportId}/status`)
      .send({ status: 'deleted' })
      .expect(400);
    expect(invalidStatus.body).toEqual({
      error: 'Status anggaran tidak valid.',
    });

    const other = makeAgent();
    await registerUser(other, { email: 'budget-lain@example.com' });
    await other
      .patch(`/api/budgets/${transportId}`)
      .send({ name: 'Curi', categoryId: 'food', amountLimit: 1000, month })
      .expect(404);
    await other
      .patch(`/api/budgets/${transportId}/status`)
      .send({ status: 'inactive' })
      .expect(404);
    const badId = await agent
      .patch('/api/budgets/bukan-uuid')
      .send({ name: 'A', categoryId: null, amountLimit: 1000, month })
      .expect(400);
    expect(badId.body).toEqual({ error: 'Anggaran tidak valid.' });
  });

  it('savings goal: target, progres, milestone, status, validasi', async () => {
    const agent = makeAgent();
    await registerUser(agent);

    const created = await agent
      .post('/api/goals')
      .send({
        name: 'Dana darurat',
        targetAmount: 1_000_000,
        targetDate: null,
        icon: 'shield',
      })
      .expect(201);
    const goal = created.body.goal;
    expect(goal).toMatchObject({
      name: 'Dana darurat',
      targetAmount: 1_000_000,
      currentAmount: 0,
      targetDate: null,
      icon: 'shield',
      status: 'active',
    });

    const today = dateKeyInJakarta();
    const future = shiftDateKey(today, 30);
    const dated = await agent
      .post('/api/goals')
      .send({
        name: 'Liburan',
        targetAmount: 500_000,
        targetDate: future,
        icon: 'plane',
      })
      .expect(201);
    expect(dateKeyInJakarta(dated.body.goal.targetDate)).toBe(future);

    const invalidGoals: Array<[Record<string, unknown>, string]> = [
      [{ name: '', targetAmount: 1000, targetDate: null, icon: 'shield' }, 'Nama target wajib diisi.'],
      [{ name: 'x'.repeat(61), targetAmount: 1000, targetDate: null, icon: 'shield' }, 'Nama target maksimal 60 karakter.'],
      [{ name: 'Target', targetAmount: 0, targetDate: null, icon: 'shield' }, 'Nominal target harus angka bulat lebih dari 0.'],
      [{ name: 'Target', targetAmount: 10.5, targetDate: null, icon: 'shield' }, 'Nominal target harus angka bulat lebih dari 0.'],
      [{ name: 'Target', targetAmount: 1000, targetDate: null, icon: 'salah' }, 'Ikon target tidak valid.'],
      [{ name: 'Target', targetAmount: 1000, targetDate: '25-12-2026', icon: 'shield' }, 'Tanggal target tidak valid.'],
      [{ name: 'Target', targetAmount: 1000, targetDate: '2000-01-01', icon: 'shield' }, 'Tanggal target tidak boleh lebih awal dari hari ini.'],
    ];
    for (const [body, error] of invalidGoals) {
      const response = await agent.post('/api/goals').send(body).expect(400);
      expect(response.body).toEqual({ error });
    }

    const addProgress = async (id: string, amount: number, status = 200) =>
      agent
        .post(`/api/goals/${id}/progress`)
        .send({ amount })
        .expect(status);

    const overProgress = await addProgress(goal.id, 1_000_001, 400);
    expect(overProgress.body).toEqual({
      error: 'Progres target tidak boleh melebihi 100%.',
    });

    const p25 = await addProgress(goal.id, 250_000);
    expect(p25.body.goal.currentAmount).toBe(250_000);
    const notify25 = await agent.get('/api/notifications').expect(200);
    const goalNotifs25 = (
      notify25.body.notifications as Array<{
        type: string;
        title: string;
        body: string;
        href: string;
      }>
    ).filter((n) => n.type === 'goal');
    expect(goalNotifs25).toHaveLength(1);
    expect(goalNotifs25[0]).toMatchObject({
      title: 'Target "Dana darurat" mencapai 25%',
      href: '/goals',
    });
    expect(goalNotifs25[0].body).toContain('25%');
    expect(goalNotifs25[0].body).toContain('Rp750.000');

    await addProgress(goal.id, 250_000);
    await agent.get('/api/notifications').expect(200);
    await addProgress(goal.id, 500_000);
    const finalGoal = await agent.get('/api/goals').expect(200);
    const stored = (
      finalGoal.body.goals as Array<{
        id: string;
        currentAmount: number;
      }>
    ).find((item) => item.id === goal.id);
    expect(stored?.currentAmount).toBe(1_000_000);
    const notifyFinal = await agent.get('/api/notifications').expect(200);
    const goalNotifs = (
      notifyFinal.body.notifications as Array<{
        type: string;
        title: string;
      }>
    ).filter((n) => n.type === 'goal');
    expect(goalNotifs.map((n) => n.title)).toEqual(
      expect.arrayContaining([
        'Target "Dana darurat" mencapai 25%',
        'Target "Dana darurat" mencapai 50%',
        'Target "Dana darurat" mencapai 75%',
        'Target "Dana darurat" mencapai 100%',
      ]),
    );
    expect(goalNotifs).toHaveLength(4);
    await agent.get('/api/notifications').expect(200);
    const notifyDedupe = await agent.get('/api/notifications').expect(200);
    expect(
      (notifyDedupe.body.notifications as Array<{ type: string }>).filter(
        (n) => n.type === 'goal',
      ),
    ).toHaveLength(4);

    const targetBelowProgress = await agent
      .patch(`/api/goals/${goal.id}`)
      .send({
        name: 'Dana darurat',
        targetAmount: 500_000,
        targetDate: null,
        icon: 'shield',
      })
      .expect(400);
    expect(targetBelowProgress.body).toEqual({
      error: 'Nominal target tidak boleh lebih kecil dari progres terkumpul.',
    });

    for (const amount of [0, -10, 10.5]) {
      const response = await addProgress(goal.id, amount, 400);
      expect(response.body).toEqual({
        error: 'Nominal tabungan harus angka bulat lebih dari 0.',
      });
    }

    const achieved = await agent
      .patch(`/api/goals/${goal.id}/status`)
      .send({ status: 'achieved' })
      .expect(200);
    expect(achieved.body.goal.status).toBe('achieved');
    const blockedProgress = await addProgress(goal.id, 10_000, 400);
    expect(blockedProgress.body).toEqual({
      error: 'Progres hanya dapat ditambah untuk target yang masih aktif.',
    });
    const cancelled = await agent
      .patch(`/api/goals/${goal.id}/status`)
      .send({ status: 'cancelled' })
      .expect(200);
    expect(cancelled.body.goal.status).toBe('cancelled');
    const invalidStatus = await agent
      .patch(`/api/goals/${goal.id}/status`)
      .send({ status: 'archived' })
      .expect(400);
    expect(invalidStatus.body).toEqual({
      error: 'Status target tidak valid.',
    });

    const updated = await agent
      .patch(`/api/goals/${dated.body.goal.id}`)
      .send({
        name: 'Liburan baru',
        targetAmount: 600_000,
        targetDate: future,
        icon: 'home',
      })
      .expect(200);
    expect(updated.body.goal).toMatchObject({
      name: 'Liburan baru',
      targetAmount: 600_000,
      icon: 'home',
    });
    expect(dateKeyInJakarta(updated.body.goal.targetDate)).toBe(future);

    const pastUpdate = await agent
      .patch(`/api/goals/${dated.body.goal.id}`)
      .send({
        name: 'Liburan baru',
        targetAmount: 600_000,
        targetDate: '2000-01-01',
        icon: 'home',
      })
      .expect(400);
    expect(pastUpdate.body).toEqual({
      error: 'Tanggal target tidak boleh lebih awal dari hari ini.',
    });

    const other = makeAgent();
    await registerUser(other, { email: 'goal-lain@example.com' });
    await other
      .patch(`/api/goals/${dated.body.goal.id}`)
      .send({ name: 'Curi', targetAmount: 1000, targetDate: null, icon: 'shield' })
      .expect(404);
    await other
      .post(`/api/goals/${dated.body.goal.id}/progress`)
      .send({ amount: 1000 })
      .expect(404);
    await other
      .patch(`/api/goals/${dated.body.goal.id}/status`)
      .send({ status: 'cancelled' })
      .expect(404);
    const badId = await agent
      .patch('/api/goals/bukan-uuid')
      .send({ name: 'A', targetAmount: 1000, targetDate: null, icon: 'shield' })
      .expect(400);
    expect(badId.body).toEqual({ error: 'Target tidak valid.' });
  });

  it('recurring bills: buat, notifikasi jatuh tempo, bayar, lewati, status', async () => {
    const agent = makeAgent();
    const { user } = await registerUser(agent);
    const bank = await connectAccount(agent, 'bca', 'BCA Tagihan');
    const today = dateKeyInJakarta();
    const dueSoon = shiftDateKey(today, 2);

    const created = await agent
      .post('/api/bills')
      .send({
        name: 'Internet rumah',
        amount: 300_000,
        categoryId: 'others',
        frequency: 'monthly',
        nextDueAt: dueSoon,
        accountId: bank.id,
        reminderEnabled: true,
      })
      .expect(201);
    const bill = created.body.bill;
    expect(bill).toMatchObject({
      name: 'Internet rumah',
      amount: 300_000,
      categoryId: 'others',
      frequency: 'monthly',
      accountId: bank.id,
      reminderEnabled: true,
      status: 'active',
    });
    expect(dateKeyInJakarta(bill.nextDueAt)).toBe(dueSoon);

    const pending = await agent
      .post('/api/accounts')
      .send({ provider: 'bri', displayName: 'BRI Pending' })
      .expect(201);
    const invalidBills: Array<[Record<string, unknown>, number, string]> = [
      [{ name: '', amount: 1000, categoryId: 'others', frequency: 'monthly', nextDueAt: dueSoon }, 400, 'Nama tagihan wajib diisi.'],
      [{ name: 'x'.repeat(61), amount: 1000, categoryId: 'others', frequency: 'monthly', nextDueAt: dueSoon }, 400, 'Nama tagihan maksimal 60 karakter.'],
      [{ name: 'Tagihan', amount: 0, categoryId: 'others', frequency: 'monthly', nextDueAt: dueSoon }, 400, 'Nominal tagihan harus angka bulat lebih dari 0.'],
      [{ name: 'Tagihan', amount: 10.5, categoryId: 'others', frequency: 'monthly', nextDueAt: dueSoon }, 400, 'Nominal tagihan harus angka bulat lebih dari 0.'],
      [{ name: 'Tagihan', amount: 1000, categoryId: 'salary', frequency: 'monthly', nextDueAt: dueSoon }, 400, 'Kategori tagihan harus kategori pengeluaran.'],
      [{ name: 'Tagihan', amount: 1000, categoryId: 'others', frequency: 'daily', nextDueAt: dueSoon }, 400, 'Frekuensi tagihan tidak valid.'],
      [{ name: 'Tagihan', amount: 1000, categoryId: 'others', frequency: 'monthly', nextDueAt: 'bukan-tanggal' }, 400, 'Tanggal jatuh tempo tidak valid.'],
      [{ name: 'Tagihan', amount: 1000, categoryId: 'others', frequency: 'monthly', nextDueAt: dueSoon, accountId: UNKNOWN_UUID }, 404, 'Akun tidak ditemukan.'],
      [{ name: 'Tagihan', amount: 1000, categoryId: 'others', frequency: 'monthly', nextDueAt: dueSoon, accountId: pending.body.account.id }, 400, 'Akun pembayaran harus akun terhubung.'],
    ];
    for (const [body, status, error] of invalidBills) {
      const response = await agent
        .post('/api/bills')
        .send(body)
        .expect(status);
      expect(response.body).toEqual({ error });
    }

    const notificationsBefore = await agent
      .get('/api/notifications')
      .expect(200);
    const billNotifs = (
      notificationsBefore.body.notifications as Array<{
        type: string;
        title: string;
        body: string;
        href: string;
      }>
    ).filter((n) => n.type === 'bill');
    expect(billNotifs).toHaveLength(1);
    expect(billNotifs[0]).toMatchObject({
      title: 'Tagihan "Internet rumah" mendekati jatuh tempo',
      href: '/bills',
    });
    expect(billNotifs[0].body).toContain('Rp300.000');
    expect(billNotifs[0].body).toContain('2 hari');

    await agent.get('/api/notifications').expect(200);
    const notifDedupe = await agent.get('/api/notifications').expect(200);
    expect(
      (notifDedupe.body.notifications as Array<{ type: string }>).filter(
        (n) => n.type === 'bill',
      ),
    ).toHaveLength(1);

    const txBefore = await agent
      .get('/api/transactions?limit=100')
      .expect(200);
    const countBefore = txBefore.body.total as number;

    const paid = await agent
      .post(`/api/bills/${bill.id}/pay`)
      .send({
        paidOn: today,
        createTransaction: true,
        accountId: bank.id,
      })
      .expect(200);
    expect(paid.body.bill.id).toBe(bill.id);
    expect(dateKeyInJakarta(paid.body.bill.nextDueAt)).toBe(
      shiftMonthKeyClamped(dueSoon, 1),
    );
    expect(paid.body.payment).toMatchObject({
      billId: bill.id,
      amount: 300_000,
      userId: user.id,
    });
    expect(typeof paid.body.payment.transactionId).toBe('string');
    expect(paid.body.transaction).toMatchObject({
      type: 'expense',
      amount: 300_000,
      categoryId: 'others',
      description: 'Tagihan Internet rumah',
      accountId: bank.id,
      source: 'manual',
    });
    expect(paid.body.payment.transactionId).toBe(paid.body.transaction.id);

    const accountsAfterPay = await agent.get('/api/accounts').expect(200);
    const bankAfter = (
      accountsAfterPay.body.accounts as Array<{ id: string; balance: number }>
    ).find((acc) => acc.id === bank.id);
    expect(bankAfter?.balance).toBe(bank.balance - 300_000);

    const txAfter = await agent
      .get('/api/transactions?limit=100')
      .expect(200);
    expect(txAfter.body.total).toBe(countBefore + 1);
    const searchPaid = await agent
      .get('/api/transactions?search=Tagihan%20Internet')
      .expect(200);
    expect(searchPaid.body.total).toBe(1);

    const payments = await agent.get('/api/bill-payments').expect(200);
    expect(
      (payments.body.billPayments as Array<{ id: string }>).some(
        (payment) => payment.id === paid.body.payment.id,
      ),
    ).toBe(true);

    const weekly = await agent
      .post('/api/bills')
      .send({
        name: 'Iuran mingguan',
        amount: 50_000,
        categoryId: 'others',
        frequency: 'weekly',
        nextDueAt: shiftDateKey(today, 5),
        accountId: null,
        reminderEnabled: false,
      })
      .expect(201);
    const weeklyId = weekly.body.bill.id as string;
    const countBeforeNoTx = txAfter.body.total as number;
    const paidNoTx = await agent
      .post(`/api/bills/${weeklyId}/pay`)
      .send({
        paidOn: shiftDateKey(today, -1),
        createTransaction: false,
      })
      .expect(200);
    expect(paidNoTx.body.transaction).toBeNull();
    expect(paidNoTx.body.payment.transactionId).toBeNull();
    expect(dateKeyInJakarta(paidNoTx.body.bill.nextDueAt)).toBe(
      shiftDateKey(today, 12),
    );
    expect(
      (await agent.get('/api/transactions?limit=100').expect(200)).body.total,
    ).toBe(countBeforeNoTx);

    const futurePay = await agent
      .post(`/api/bills/${weeklyId}/pay`)
      .send({ paidOn: shiftDateKey(today, 1), createTransaction: false })
      .expect(400);
    expect(futurePay.body).toEqual({
      error: 'Tanggal pembayaran tidak boleh di masa depan.',
    });
    const invalidPayDate = await agent
      .post(`/api/bills/${weeklyId}/pay`)
      .send({ paidOn: 'bukan-tanggal', createTransaction: false })
      .expect(400);
    expect(invalidPayDate.body).toEqual({
      error: 'Tanggal pembayaran tidak valid.',
    });

    const skipped = await agent
      .post(`/api/bills/${weeklyId}/skip`)
      .expect(200);
    expect(dateKeyInJakarta(skipped.body.bill.nextDueAt)).toBe(
      shiftDateKey(today, 19),
    );

    const updated = await agent
      .patch(`/api/bills/${weeklyId}`)
      .send({
        name: 'Iuran kebersihan',
        amount: 60_000,
        categoryId: 'others',
        frequency: 'monthly',
        nextDueAt: shiftDateKey(today, 10),
        accountId: null,
        reminderEnabled: true,
      })
      .expect(200);
    expect(updated.body.bill).toMatchObject({
      name: 'Iuran kebersihan',
      amount: 60_000,
      frequency: 'monthly',
      reminderEnabled: true,
    });

    await agent
      .patch(`/api/bills/${weeklyId}/status`)
      .send({ status: 'archived' })
      .expect(200);
    const skipArchived = await agent
      .post(`/api/bills/${weeklyId}/skip`)
      .expect(400);
    expect(skipArchived.body).toEqual({
      error: 'Hanya tagihan aktif yang dapat dilewati periodenya.',
    });
    const payArchived = await agent
      .post(`/api/bills/${weeklyId}/pay`)
      .send({ paidOn: today, createTransaction: false })
      .expect(400);
    expect(payArchived.body).toEqual({
      error:
        'Tagihan nonaktif atau diarsipkan tidak dapat ditandai dibayar.',
    });
    const invalidStatus = await agent
      .patch(`/api/bills/${weeklyId}/status`)
      .send({ status: 'deleted' })
      .expect(400);
    expect(invalidStatus.body).toEqual({
      error: 'Status tagihan tidak valid.',
    });

    const noReminder = await agent
      .post('/api/bills')
      .send({
        name: 'Tagihan Tanpa Pengingat',
        amount: 10_000,
        categoryId: 'others',
        frequency: 'monthly',
        nextDueAt: shiftDateKey(today, 1),
        accountId: null,
        reminderEnabled: false,
      })
      .expect(201);
    const afterNoReminder = await agent
      .get('/api/notifications')
      .expect(200);
    expect(
      (afterNoReminder.body.notifications as Array<{ title: string }>).some(
        (n) => n.title.includes('Tagihan Tanpa Pengingat'),
      ),
    ).toBe(false);
    await agent
      .patch(`/api/bills/${noReminder.body.bill.id}`)
      .send({
        name: 'Tagihan Tanpa Pengingat',
        amount: 10_000,
        categoryId: 'others',
        frequency: 'monthly',
        nextDueAt: shiftDateKey(today, 1),
        accountId: null,
        reminderEnabled: true,
      })
      .expect(200);
    const afterEnableReminder = await agent
      .get('/api/notifications')
      .expect(200);
    expect(
      (afterEnableReminder.body.notifications as Array<{ title: string }>).some(
        (n) => n.title.includes('Tagihan Tanpa Pengingat'),
      ),
    ).toBe(true);

    const overdueMonthly = await agent
      .post('/api/bills')
      .send({
        name: 'Tagihan Terlambat Bulanan',
        amount: 25_000,
        categoryId: 'others',
        frequency: 'monthly',
        nextDueAt: shiftMonthKeyClamped(today, -2),
        accountId: null,
        reminderEnabled: false,
      })
      .expect(201);
    const paidOverdue = await agent
      .post(`/api/bills/${overdueMonthly.body.bill.id}/pay`)
      .send({ paidOn: today, createTransaction: false })
      .expect(200);
    expect(dateKeyInJakarta(paidOverdue.body.bill.nextDueAt) > today).toBe(
      true,
    );

    const overdueWeekly = await agent
      .post('/api/bills')
      .send({
        name: 'Tagihan Terlambat Mingguan',
        amount: 15_000,
        categoryId: 'others',
        frequency: 'weekly',
        nextDueAt: shiftDateKey(today, -10),
        accountId: null,
        reminderEnabled: false,
      })
      .expect(201);
    const skippedOverdue = await agent
      .post(`/api/bills/${overdueWeekly.body.bill.id}/skip`)
      .expect(200);
    expect(
      dateKeyInJakarta(skippedOverdue.body.bill.nextDueAt) > today,
    ).toBe(true);

    const other = makeAgent();
    await registerUser(other, { email: 'bill-lain@example.com' });
    await other
      .patch(`/api/bills/${bill.id}`)
      .send({
        name: 'Curi',
        amount: 1000,
        categoryId: 'others',
        frequency: 'monthly',
        nextDueAt: dueSoon,
      })
      .expect(404);
    await other
      .post(`/api/bills/${bill.id}/pay`)
      .send({ paidOn: today, createTransaction: false })
      .expect(404);
    await other.post(`/api/bills/${bill.id}/skip`).expect(404);
    await other
      .patch(`/api/bills/${bill.id}/status`)
      .send({ status: 'inactive' })
      .expect(404);
    const badId = await agent.post('/api/bills/bukan-uuid/skip').expect(400);
    expect(badId.body).toEqual({ error: 'Tagihan tidak valid.' });
  });

  it('notifikasi: ringkasan harian, read-all, preferensi mematikan pemicu, sinkronisasi gagal', async () => {
    const agent = makeAgent();
    await registerUser(agent);
    await agent
      .patch('/api/preferences')
      .send({ summaryFrequency: 'daily', timezone: 'Asia/Jakarta' })
      .expect(200);

    await addManualTransaction(agent, {
      type: 'expense',
      amount: 10_000,
      categoryId: 'food',
      description: 'Ringkasan test',
    });

    const list1 = await agent.get('/api/notifications').expect(200);
    const summaries1 = (
      list1.body.notifications as Array<{
        id: string;
        type: string;
        title: string;
        body: string;
        readAt: string | null;
        href: string;
      }>
    ).filter((n) => n.type === 'summary');
    expect(summaries1).toHaveLength(1);
    expect(summaries1[0].title).toBe('Ringkasan harian');
    expect(summaries1[0].href).toBe('/analytics');
    expect(summaries1[0].readAt).toBeNull();
    expect(summaries1[0].body).toContain('pemasukan Rp0');
    expect(summaries1[0].body).toContain('pengeluaran Rp10.000');
    expect(summaries1[0].body).toContain('arus kas bersih -Rp10.000');

    await agent.get('/api/notifications').expect(200);
    const list2 = await agent.get('/api/notifications').expect(200);
    expect(
      (list2.body.notifications as Array<{ type: string }>).filter(
        (n) => n.type === 'summary',
      ),
    ).toHaveLength(1);

    const markAll = await agent
      .post('/api/notifications/read-all')
      .expect(200);
    expect(markAll.body.updated).toBeGreaterThanOrEqual(1);
    const listRead = await agent.get('/api/notifications').expect(200);
    for (const notification of listRead.body.notifications as Array<{
      readAt: string | null;
    }>) {
      expect(notification.readAt).not.toBeNull();
    }
    const notificationId = summaries1[0].id;
    const firstRead = await agent
      .patch(`/api/notifications/${notificationId}/read`)
      .expect(200);
    expect(typeof firstRead.body.notification.readAt).toBe('string');
    const secondRead = await agent
      .patch(`/api/notifications/${notificationId}/read`)
      .expect(200);
    expect(secondRead.body.notification.readAt).toBe(
      firstRead.body.notification.readAt,
    );
    const badId = await agent
      .patch('/api/notifications/bukan-uuid/read')
      .expect(400);
    expect(badId.body).toEqual({ error: 'Notifikasi tidak valid.' });
    const missing = await agent
      .patch(`/api/notifications/${UNKNOWN_UUID}/read`)
      .expect(404);
    expect(missing.body).toEqual({ error: 'Notifikasi tidak ditemukan.' });

    await agent
      .patch('/api/preferences')
      .send({ notifyBills: false })
      .expect(200);
    const today = dateKeyInJakarta();
    const bill = await agent
      .post('/api/bills')
      .send({
        name: 'Tagihan Notif',
        amount: 10_000,
        categoryId: 'others',
        frequency: 'monthly',
        nextDueAt: shiftDateKey(today, 1),
        reminderEnabled: true,
      })
      .expect(201);
    const listBillsDisabled = await agent
      .get('/api/notifications')
      .expect(200);
    expect(
      (listBillsDisabled.body.notifications as Array<{ title: string }>).some(
        (n) => n.title.includes('Tagihan Notif'),
      ),
    ).toBe(false);
    await agent
      .patch('/api/preferences')
      .send({ notifyBills: true })
      .expect(200);
    const listBillsEnabled = await agent
      .get('/api/notifications')
      .expect(200);
    expect(
      (listBillsEnabled.body.notifications as Array<{ title: string }>).some(
        (n) => n.title.includes('Tagihan Notif'),
      ),
    ).toBe(true);

    for (const notification of listBillsEnabled.body.notifications as Array<{
      id: string;
    }>) {
      if (notification.id !== bill.body.bill.id) {
        // tidak melakukan apa pun; hanya memastikan bentuk respons terbaca
      }
    }

    const failedAccount = await agent
      .post('/api/accounts')
      .send({ provider: 'bri', displayName: 'BRI Gagal' })
      .expect(201);
    await agent
      .post(`/api/accounts/${failedAccount.body.account.id}/fail`)
      .send({ reason: 'provider_error' })
      .expect(200);
    const syncNotifs = await agent.get('/api/notifications').expect(200);
    const sync = (
      syncNotifs.body.notifications as Array<{
        type: string;
        title: string;
        body: string;
      }>
    ).find((n) => n.type === 'sync');
    expect(sync?.title).toBe('Sinkronisasi akun "BRI Gagal" gagal');
    expect(sync?.body).toContain('BRI tidak merespons');

    const other = makeAgent();
    await registerUser(other, { email: 'notif-lain@example.com' });
    await other
      .patch(`/api/notifications/${notificationId}/read`)
      .expect(404);
  });

  it('dashboard & analytics: ringkasan, rentang, bucket, breakdown 100%, drilldown, isolasi', async () => {
    const agent = makeAgent();
    const { user } = await registerUser(agent);
    const bank = await connectAccount(agent, 'bca', 'BCA Analitik');
    await addManualTransaction(agent, {
      type: 'income',
      amount: 1_000_000,
      categoryId: 'salary',
      description: 'Gaji manual',
    });
    await addManualTransaction(agent, {
      type: 'expense',
      amount: 200_000,
      categoryId: 'food',
      description: 'Makan manual',
    });
    await addManualTransaction(agent, {
      type: 'expense',
      amount: 100_000,
      categoryId: 'transport',
      description: 'Transport manual',
    });
    await addManualTransaction(agent, {
      type: 'expense',
      amount: 50_000,
      categoryId: 'shopping',
      description: 'Belanja manual',
    });

    const allTxResponse = await agent
      .get('/api/transactions?limit=100')
      .expect(200);
    const allTx = allTxResponse.body.transactions as Array<{
      type: string;
      amount: number;
      categoryId: string;
      occurredAt: string;
      description: string;
    }>;
    expect(allTx).toHaveLength(7);
    const sumType = (type: string) =>
      allTx
        .filter((tx) => tx.type === type)
        .reduce((sum, tx) => sum + tx.amount, 0);
    const totalIncome = sumType('income');
    const totalExpense = sumType('expense');
    const monthKey = monthKeyInJakarta();
    const monthTx = allTx.filter((tx) =>
      dateKeyInJakarta(tx.occurredAt).startsWith(monthKey),
    );
    const monthIncome = monthTx
      .filter((tx) => tx.type === 'income')
      .reduce((sum, tx) => sum + tx.amount, 0);
    const monthExpense = monthTx
      .filter((tx) => tx.type === 'expense')
      .reduce((sum, tx) => sum + tx.amount, 0);

    const dashboard = await agent.get('/api/dashboard').expect(200);
    expect(dashboard.body.range).toBe('1M');
    expect(dashboard.body.totalBalance).toBe(bank.balance);
    expect(dashboard.body.connectedAccountCount).toBe(1);
    expect(dashboard.body.lastSyncedAt).toBe(bank.lastSyncedAt);
    expect(dashboard.body.attentionAccounts).toEqual([]);
    expect(dashboard.body.month.income).toBe(monthIncome);
    expect(dashboard.body.month.expense).toBe(monthExpense);
    expect(dashboard.body.month.net).toBe(monthIncome - monthExpense);
    expect(dashboard.body.month.count).toBe(monthTx.length);
    expect(dashboard.body.balanceTrend.points).toHaveLength(6);
    expect(
      dashboard.body.balanceTrend.points[
        dashboard.body.balanceTrend.points.length - 1
      ].balance,
    ).toBe(bank.balance);
    expect(dashboard.body.recentTransactions).toHaveLength(6);
    const recentTimes = (
      dashboard.body.recentTransactions as Array<{ occurredAt: string }>
    ).map((tx) => Date.parse(tx.occurredAt));
    expect(recentTimes).toEqual([...recentTimes].sort((a, b) => b - a));

    const categories = dashboard.body.expenseByCategory as Array<{
      categoryId: string;
      amount: number;
      percentage: number;
    }>;
    expect(categories.reduce((sum, c) => sum + c.percentage, 0)).toBe(100);
    const categoryAmount = (id: string) =>
      categories.find((c) => c.categoryId === id)?.amount ?? 0;
    expect(categoryAmount('transport')).toBe(100_000);
    expect(categoryAmount('shopping')).toBe(50_000);
    expect(categoryAmount('food')).toBeGreaterThanOrEqual(200_000);

    const dashboard3m = await agent
      .get('/api/dashboard?range=3M')
      .expect(200);
    expect(dashboard3m.body.range).toBe('3M');
    expect(dashboard3m.body.balanceTrend.points).toHaveLength(4);
    const invalidDashboardRange = await agent
      .get('/api/dashboard?range=2Y')
      .expect(400);
    expect(invalidDashboardRange.body).toEqual({
      error: 'Rentang periode tidak valid.',
    });

    const analytics = await agent.get('/api/analytics').expect(200);
    expect(analytics.body.range).toBe('1M');
    expect(analytics.body.totals).toMatchObject({
      income: totalIncome,
      expense: totalExpense,
      net: totalIncome - totalExpense,
      count: 7,
    });
    expect(analytics.body.netDiff).toBe(
      analytics.body.totals.net - analytics.body.previousTotals.net,
    );
    expect(analytics.body.cashflowBuckets).toHaveLength(5);
    expect(
      (
        analytics.body.cashflowBuckets as Array<{ income: number }>
      ).reduce((sum, bucket) => sum + bucket.income, 0),
    ).toBe(totalIncome);
    expect(
      (
        analytics.body.cashflowBuckets as Array<{ expense: number }>
      ).reduce((sum, bucket) => sum + bucket.expense, 0),
    ).toBe(totalExpense);
    expect(analytics.body.balanceTrend.points).toHaveLength(6);
    expect(analytics.body.balanceTrend.points[0].balance).toBeDefined();
    const analyticsCategories = analytics.body.expenseByCategory as Array<{
      categoryId: string;
      amount: number;
      percentage: number;
    }>;
    expect(
      analyticsCategories.reduce((sum, c) => sum + c.percentage, 0),
    ).toBe(100);
    expect(analytics.body.drilldown.categoryId).toBe(
      analyticsCategories[0].categoryId,
    );
    expect(analytics.body.drilldown.amount).toBe(
      analyticsCategories[0].amount,
    );
    expect(
      (analytics.body.drilldown.transactions as Array<{ type: string }>).every(
        (tx) => tx.type === 'expense',
      ),
    ).toBe(true);
    expect(
      (
        analytics.body.drilldown.transactions as Array<{ amount: number }>
      ).reduce((sum, tx) => sum + tx.amount, 0),
    ).toBe(analytics.body.drilldown.amount);

    const transportDrill = await agent
      .get('/api/analytics?range=1M&categoryId=transport')
      .expect(200);
    expect(transportDrill.body.drilldown).toMatchObject({
      categoryId: 'transport',
      amount: 100_000,
    });
    expect(transportDrill.body.drilldown.transactions).toHaveLength(1);
    expect(transportDrill.body.drilldown.transactions[0]).toMatchObject({
      description: 'Transport manual',
      categoryId: 'transport',
    });

    const invalidCategory = await agent
      .get('/api/analytics?categoryId=salary')
      .expect(400);
    expect(invalidCategory.body).toEqual({ error: 'Kategori tidak valid.' });
    const invalidRange = await agent
      .get('/api/analytics?range=5Y')
      .expect(400);
    expect(invalidRange.body).toEqual({
      error: 'Rentang periode tidak valid.',
    });
    const analytics1y = await agent.get('/api/analytics?range=1Y').expect(200);
    expect(analytics1y.body.cashflowBuckets).toHaveLength(12);
    expect(analytics1y.body.balanceTrend.points).toHaveLength(13);

    const snapshot = await agent.get('/api/snapshot').expect(200);
    expect(snapshot.body.user.id).toBe(user.id);
    expect(snapshot.body.accounts).toHaveLength(1);
    expect(snapshot.body.transactions).toHaveLength(7);
    expect(snapshot.body.budgets).toEqual([]);
    expect(snapshot.body.goals).toEqual([]);
    expect(snapshot.body.bills).toEqual([]);
    expect(snapshot.body.preferences.userId).toBe(user.id);
    expect(Array.isArray(snapshot.body.notifications)).toBe(true);
    expect(Array.isArray(snapshot.body.syncLogs)).toBe(true);

    const other = makeAgent();
    await registerUser(other, { email: 'analitik-lain@example.com' });
    const otherDashboard = await other.get('/api/dashboard').expect(200);
    expect(otherDashboard.body.totalBalance).toBe(0);
    expect(otherDashboard.body.connectedAccountCount).toBe(0);
    expect(otherDashboard.body.month.income).toBe(0);
    expect(otherDashboard.body.recentTransactions).toEqual([]);
    const otherAnalytics = await other.get('/api/analytics').expect(200);
    expect(otherAnalytics.body.totals).toEqual({
      income: 0,
      expense: 0,
      net: 0,
      count: 0,
    });
    expect(otherAnalytics.body.drilldown).toBeNull();
    const otherSnapshot = await other.get('/api/snapshot').expect(200);
    expect(otherSnapshot.body.accounts).toEqual([]);
    expect(otherSnapshot.body.transactions).toEqual([]);
  });

  it('reports: snapshot bulanan otomatis, refresh, CSV, isolasi', async () => {
    const agent = makeAgent();
    const { user } = await registerUser(agent);
    expect((await agent.get('/api/reports').expect(200)).body).toEqual({
      reports: [],
    });

    await connectAccount(agent, 'bca', 'BCA Laporan');
    await addManualTransaction(agent, {
      type: 'income',
      amount: 500_000,
      categoryId: 'salary',
      description: 'Pemasukan laporan',
    });
    const pastDate = new Date(Date.now() - 40 * 86_400_000).toISOString();
    await addManualTransaction(agent, {
      type: 'expense',
      amount: 100_000,
      categoryId: 'food',
      description: 'Pengeluaran bulan lalu',
      occurredAt: pastDate,
    });

    const listed = await agent.get('/api/reports').expect(200);
    const reports = listed.body.reports as Array<{
      id: string;
      userId: string;
      periodStart: string;
      periodEnd: string;
      label: string;
      generatedAt: string;
      payload: {
        totalIncome: number;
        totalExpense: number;
        netCashFlow: number;
        transactionCount: number;
        categories: Array<{
          categoryId: string;
          amount: number;
          percentage: number;
        }>;
        trend: Array<{ label: string; date: string; balance: number }>;
      };
    }>;
    expect(reports.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < reports.length; i += 1) {
      expect(Date.parse(reports[i - 1].periodStart)).toBeLessThanOrEqual(
        Date.parse(reports[i].periodStart),
      );
    }
    const currentKey = monthKeyInJakarta();
    const currentReport = reports.find(
      (report) =>
        monthKeyInJakarta(report.periodStart) === currentKey,
    );
    expect(currentReport).toBeDefined();
    expect(currentReport!.userId).toBe(user.id);
    expect(currentReport!.payload.totalIncome).toBeGreaterThanOrEqual(500_000);
    expect(currentReport!.payload.totalExpense).toBeGreaterThan(0);
    expect(currentReport!.payload.netCashFlow).toBe(
      currentReport!.payload.totalIncome - currentReport!.payload.totalExpense,
    );
    expect(currentReport!.payload.categories.reduce(
      (sum, category) => sum + category.percentage,
      0,
    )).toBe(100);
    expect(currentReport!.payload.trend).toHaveLength(4);
    expect(typeof currentReport!.label).toBe('string');

    const previousReport = reports.find(
      (report) =>
        monthKeyInJakarta(report.periodStart) !== currentKey,
    );
    expect(previousReport).toBeDefined();
    expect(previousReport!.payload.totalExpense).toBeGreaterThanOrEqual(
      100_000,
    );

    const listedAgain = await agent.get('/api/reports').expect(200);
    expect(
      (listedAgain.body.reports as Array<{ id: string }>).map((r) => r.id),
    ).toEqual(reports.map((r) => r.id));

    const detail = await agent
      .get(`/api/reports/${currentReport!.id}`)
      .expect(200);
    expect(detail.body.report.id).toBe(currentReport!.id);

    await addManualTransaction(agent, {
      type: 'expense',
      amount: 250_000,
      categoryId: 'food',
      description: 'Pengeluaran tambahan',
    });
    const refreshed = await agent
      .post(`/api/reports/${currentReport!.id}/refresh`)
      .expect(200);
    expect(refreshed.body.report.payload.totalExpense).toBe(
      currentReport!.payload.totalExpense + 250_000,
    );
    expect(
      Date.parse(refreshed.body.report.generatedAt),
    ).toBeGreaterThanOrEqual(Date.parse(currentReport!.generatedAt));

    const csv = await agent
      .get(`/api/reports/${currentReport!.id}/csv`)
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain(
      `finora-laporan-${currentKey}.csv`,
    );
    const csvText = csv.text ?? String(csv.body);
    expect(csvText).toContain('Laporan Keuangan Finora');
    expect(csvText).toContain('Ringkasan');
    expect(csvText).toContain('Total pemasukan');
    expect(csvText).toContain('Kategori pengeluaran');
    expect(csvText).toContain('Food & Beverage');

    const other = makeAgent();
    await registerUser(other, { email: 'laporan-lain@example.com' });
    await other
      .get(`/api/reports/${currentReport!.id}`)
      .expect(404);
    await other
      .post(`/api/reports/${currentReport!.id}/refresh`)
      .expect(404);
    await other
      .get(`/api/reports/${currentReport!.id}/csv`)
      .expect(404);
    const badId = await agent.get('/api/reports/bukan-uuid').expect(400);
    expect(badId.body).toEqual({ error: 'Laporan tidak valid.' });
    const otherReports = await other.get('/api/reports').expect(200);
    expect(otherReports.body.reports).toEqual([]);
  });
});
