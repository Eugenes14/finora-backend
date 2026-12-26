import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { prepareTestDatabase } from './setup-db';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { MailService } from '../src/mail/mail.service';
import { SchedulerService } from '../src/scheduler/scheduler.service';

type Agent = ReturnType<typeof request.agent>;

let app: NestExpressApplication;
let db: DatabaseService;
let mail: MailService;
let emailCounter = 0;

function makeAgent(): Agent {
  return request.agent(app.getHttpServer());
}

function nextEmail(prefix = 'integrasi'): string {
  emailCounter += 1;
  return `${prefix}-${emailCounter}@example.com`;
}

function monthKeyInJakarta(date = new Date()): string {
  const values: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date)) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  return `${values.year}-${values.month}`;
}

function dateKeyInJakarta(input = new Date()): string {
  const values: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(input)) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  return `${values.year}-${values.month}-${values.day}`;
}

function shiftDateKey(key: string, days: number): string {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

async function registerUser(
  agent: Agent,
  overrides: Partial<{ email: string; displayName: string }> = {},
) {
  const payload = {
    displayName: 'Pengguna Integrasi',
    email: nextEmail(),
    password: 'rahasia123',
    ...overrides,
  };
  const response = await agent
    .post('/api/auth/register')
    .send(payload)
    .expect(201);
  return {
    payload,
    user: response.body.user as { id: string; email: string },
    emailVerificationToken: response.body.emailVerificationToken as
      | string
      | undefined,
  };
}

async function connectAccount(agent: Agent, provider = 'bca') {
  const begin = await agent
    .post('/api/accounts')
    .send({ provider, displayName: 'Akun Integrasi' })
    .expect(201);
  const id = begin.body.account.id as string;
  await agent.post(`/api/accounts/${id}/complete`).expect(200);
  return id;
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
    DELETE FROM categories WHERE user_id IS NOT NULL;
  `);
}

describe('Finora API — email, scheduler, kategori kustom (e2e)', () => {
  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);
    mail = app.get(MailService);
    await prepareTestDatabase();
  });

  beforeEach(async () => {
    await resetDatabase();
    mail.clearSentMessages();
  });

  afterAll(async () => {
    await app.close();
  });

  it('preferensi notifyEmail dan pengiriman email verifikasi/reset melalui MailService', async () => {
    expect(mail.transportMode).toBe('json');
    const agent = makeAgent();
    const registro = await registerUser(agent, {
      email: 'mail-test@example.com',
      displayName: 'Mail Test',
    });

    const prefs = await agent.get('/api/preferences').expect(200);
    expect(prefs.body.preferences.notifyEmail).toBe(true);
    const updatedPrefs = await agent
      .patch('/api/preferences')
      .send({ notifyEmail: false })
      .expect(200);
    expect(updatedPrefs.body.preferences.notifyEmail).toBe(false);
    const invalidPref = await agent
      .patch('/api/preferences')
      .send({ notifyEmail: 'ya' })
      .expect(400);
    expect(invalidPref.body).toEqual({
      error: 'Preferensi notifikasi email tidak valid.',
    });
    await agent
      .patch('/api/preferences')
      .send({ notifyEmail: true })
      .expect(200);

    const verificationMail = mail.sentMessages.find(
      (message) =>
        message.to === 'mail-test@example.com' &&
        message.subject === 'Verifikasi email Finora',
    );
    expect(verificationMail).toBeDefined();
    expect(verificationMail!.text).toContain('/verifikasi-email?token=');
    expect(verificationMail!.text).toContain(
      registro.emailVerificationToken!,
    );

    mail.clearSentMessages();
    await agent.post('/api/auth/resend-verification').expect(200);
    const resent = mail.sentMessages.filter(
      (message) => message.subject === 'Verifikasi email Finora',
    );
    expect(resent).toHaveLength(1);
    expect(resent[0].to).toBe('mail-test@example.com');

    mail.clearSentMessages();
    const forgot = await makeAgent()
      .post('/api/auth/forgot-password')
      .send({ email: 'mail-test@example.com' })
      .expect(200);
    const resetMail = mail.sentMessages.find(
      (message) => message.subject === 'Reset kata sandi Finora',
    );
    expect(resetMail).toBeDefined();
    expect(resetMail!.text).toContain('/reset-password?token=');
    expect(resetMail!.text).toContain(forgot.body.resetToken);
  });

  it('notifikasi email dikirim saat notifikasi baru dan berhenti saat notifyEmail nonaktif', async () => {
    const agent = makeAgent();
    const { user } = await registerUser(agent, {
      email: 'notif-email@example.com',
    });
    mail.clearSentMessages();
    const month = monthKeyInJakarta();
    await agent
      .post('/api/budgets')
      .send({
        name: 'Notif Email',
        categoryId: null,
        amountLimit: 100_000,
        month,
      })
      .expect(201);
    await agent
      .post('/api/transactions')
      .send({
        type: 'expense',
        amount: 80_000,
        categoryId: 'food',
        description: 'Memicu 80%',
        occurredAt: new Date().toISOString(),
      })
      .expect(201);
    const sent80 = mail.sentMessages.find(
      (message) =>
        message.to === user.email &&
        message.subject ===
          '[Finora] Anggaran "Notif Email" hampir penuh',
    );
    expect(sent80).toBeDefined();
    expect(sent80!.text).toContain('80%');

    await agent
      .patch('/api/preferences')
      .send({ notifyEmail: false })
      .expect(200);
    const countBefore = mail.sentMessages.length;
    await agent
      .post('/api/transactions')
      .send({
        type: 'expense',
        amount: 20_000,
        categoryId: 'food',
        description: 'Memicu 100%',
        occurredAt: new Date().toISOString(),
      })
      .expect(201);
    expect(mail.sentMessages.length).toBe(countBefore);
    const notif = await agent.get('/api/notifications').expect(200);
    expect(
      (notif.body.notifications as Array<{ title: string }>).some(
        (item) => item.title === 'Anggaran "Notif Email" terlampaui',
      ),
    ).toBe(true);
  });

  it('scheduler worker menjalankan sinkronisasi, evaluasi notifikasi, dan laporan', async () => {
    const scheduler = app.get(SchedulerService);
    const agent = makeAgent();
    await registerUser(agent, { email: 'worker@example.com' });
    const accountId = await connectAccount(agent);
    const logsBefore = await agent
      .get(`/api/sync-logs?accountId=${accountId}`)
      .expect(200);
    await agent
      .patch('/api/preferences')
      .send({ notifyBills: false })
      .expect(200);
    await agent
      .post('/api/bills')
      .send({
        name: 'Tagihan Worker',
        amount: 50_000,
        categoryId: 'others',
        frequency: 'monthly',
        nextDueAt: shiftDateKey(dateKeyInJakarta(), 1),
        accountId: null,
        reminderEnabled: true,
      })
      .expect(201);
    await agent
      .patch('/api/preferences')
      .send({ notifyBills: true })
      .expect(200);
    mail.clearSentMessages();

    const result = await scheduler.runOnce(new Date());
    expect(result.skipped).toBe(false);
    expect(result.users).toBeGreaterThanOrEqual(1);
    expect(result.syncedAccounts).toBeGreaterThanOrEqual(1);
    expect(result.reports).toBeGreaterThanOrEqual(1);

    const logsAfter = await agent
      .get(`/api/sync-logs?accountId=${accountId}`)
      .expect(200);
    expect(logsAfter.body.logs.length).toBe(
      logsBefore.body.logs.length + 1,
    );
    const notifications = await agent.get('/api/notifications').expect(200);
    expect(
      (notifications.body.notifications as Array<{ title: string }>).some(
        (item) => item.title.includes('Tagihan Worker'),
      ),
    ).toBe(true);
    const workerMail = mail.sentMessages.find((message) =>
      message.subject.includes('Tagihan Worker'),
    );
    expect(workerMail).toBeDefined();
    const reports = await agent.get('/api/reports').expect(200);
    expect((reports.body.reports as unknown[]).length).toBeGreaterThanOrEqual(
      1,
    );
  });

  it('custom kategori: CRUD, proteksi sistem, dipakai transaksi/budget, dan breakdown', async () => {
    const agent = makeAgent();
    await registerUser(agent);

    const initial = await agent.get('/api/categories').expect(200);
    expect(initial.body.categories).toHaveLength(8);
    for (const category of initial.body.categories as Array<{
      isSystem: boolean;
    }>) {
      expect(category.isSystem).toBe(true);
    }

    const created = await agent
      .post('/api/categories')
      .send({
        name: 'Hobi',
        type: 'expense',
        color: '#123456',
        soft: '#abcdef',
      })
      .expect(201);
    const custom = created.body.category;
    expect(custom).toMatchObject({
      label: 'Hobi',
      type: 'expense',
      color: '#123456',
      soft: '#abcdef',
      isSystem: false,
    });
    expect(custom.id).toMatch(/^custom_[0-9a-f]{24}$/);

    const invalidCategory: Array<[Record<string, unknown>, string]> = [
      [{ name: '', type: 'expense' }, 'Nama kategori wajib diisi.'],
      [{ name: 'x'.repeat(61), type: 'expense' }, 'Nama kategori maksimal 60 karakter.'],
      [{ name: 'A', type: 'transfer' }, 'Tipe kategori tidak valid.'],
      [{ name: 'A', type: 'expense', color: 'red' }, 'Warna kategori tidak valid.'],
    ];
    for (const [body, error] of invalidCategory) {
      const response = await agent
        .post('/api/categories')
        .send(body)
        .expect(400);
      expect(response.body).toEqual({ error });
    }

    const listed = await agent.get('/api/categories').expect(200);
    expect(listed.body.categories).toHaveLength(9);

    const updated = await agent
      .patch(`/api/categories/${custom.id}`)
      .send({ name: 'Hobi & Rekreasi', color: '#654321' })
      .expect(200);
    expect(updated.body.category).toMatchObject({
      id: custom.id,
      label: 'Hobi & Rekreasi',
      color: '#654321',
    });

    const systemUpdate = await agent
      .patch('/api/categories/food')
      .send({ name: 'Ubah Sistem' })
      .expect(400);
    expect(systemUpdate.body).toEqual({
      error: 'Kategori sistem tidak dapat diubah atau dihapus.',
    });
    const systemDelete = await agent
      .delete('/api/categories/food')
      .expect(400);
    expect(systemDelete.body).toEqual({
      error: 'Kategori sistem tidak dapat diubah atau dihapus.',
    });
    const missing = await agent
      .patch('/api/categories/custom_000000000000000000000000')
      .send({ name: 'Tidak ada' })
      .expect(404);
    expect(missing.body).toEqual({ error: 'Kategori tidak ditemukan.' });

    const other = makeAgent();
    await registerUser(other, { email: 'kategori-lain@example.com' });
    await other
      .patch(`/api/categories/${custom.id}`)
      .send({ name: 'Ambil alih' })
      .expect(404);

    const tx = await agent
      .post('/api/transactions')
      .send({
        type: 'expense',
        amount: 50_000,
        categoryId: custom.id,
        description: 'Beli alat hobi',
        occurredAt: new Date().toISOString(),
      })
      .expect(201);
    expect(tx.body.transaction.categoryId).toBe(custom.id);

    const month = monthKeyInJakarta();
    const budget = await agent
      .post('/api/budgets')
      .send({
        name: 'Budget Hobi',
        categoryId: custom.id,
        amountLimit: 100_000,
        month,
      })
      .expect(201);
    expect(budget.body.budget.usage).toMatchObject({
      spent: 50_000,
      remaining: 50_000,
      percent: 50,
    });

    const analytics = await agent
      .get('/api/analytics?range=1M')
      .expect(200);
    const customBreakdown = (
      analytics.body.expenseByCategory as Array<{
        categoryId: string;
        amount: number;
        percentage: number;
      }>
    ).find((item) => item.categoryId === custom.id);
    expect(customBreakdown?.amount).toBe(50_000);
    expect(
      (
        analytics.body.expenseByCategory as Array<{ percentage: number }>
      ).reduce((sum, item) => sum + item.percentage, 0),
    ).toBe(100);

    const customDrilldown = await agent
      .get(`/api/analytics?range=1M&categoryId=${custom.id}`)
      .expect(200);
    expect(customDrilldown.body.drilldown).toMatchObject({
      categoryId: custom.id,
      amount: 50_000,
      percentage: 100,
    });
    expect(customDrilldown.body.drilldown.transactions).toHaveLength(1);

    const customTransactions = await agent
      .get(`/api/transactions?categoryId=${custom.id}`)
      .expect(200);
    expect(customTransactions.body.total).toBe(1);
    expect(customTransactions.body.transactions[0].categoryId).toBe(custom.id);

    const typeChangeBlocked = await agent
      .patch(`/api/categories/${custom.id}`)
      .send({ type: 'income' })
      .expect(400);
    expect(typeChangeBlocked.body).toEqual({
      error:
        'Tipe kategori tidak dapat diubah karena sudah dipakai transaksi.',
    });
    const deleteUsed = await agent
      .delete(`/api/categories/${custom.id}`)
      .expect(409);
    expect(deleteUsed.body).toEqual({
      error: 'Kategori masih dipakai transaksi.',
    });

    const unused = await agent
      .post('/api/categories')
      .send({ name: 'Sementara', type: 'income' })
      .expect(201);
    await agent
      .delete(`/api/categories/${unused.body.category.id}`)
      .expect(204);
    const finalList = await agent.get('/api/categories').expect(200);
    expect(finalList.body.categories).toHaveLength(9);
  });

  it('sandbox HTTP provider BCA & Mandiri memakai konfigurasi .env masing-masing', async () => {
    const requests: Array<{
      url: string;
      authorization: string;
      provider: string;
    }> = [];
    const occurredAt = new Date().toISOString();
    const feedPayload = {
      balance: 4_321_000,
      transactions: [
        {
          providerTxnId: 'http-feed-1',
          type: 'expense',
          categoryId: 'food',
          description: 'Transaksi Sandbox HTTP',
          amount: 123_000,
          occurredAt,
        },
        {
          providerTxnId: 'http-feed-2',
          type: 'income',
          categoryId: 'salary',
          description: 'Gaji Sandbox HTTP',
          amount: 1_000_000,
          occurredAt,
        },
      ],
    };
    const server = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += String(chunk);
      });
      req.on('end', () => {
        let provider = '';
        try {
          provider = String(
            (JSON.parse(raw) as { provider?: unknown }).provider ?? '',
          );
        } catch {
          provider = '';
        }
        requests.push({
          url: req.url ?? '',
          authorization: req.headers.authorization ?? '',
          provider,
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(feedPayload));
      });
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const port = (server.address() as AddressInfo).port;
    process.env.BCA_SANDBOX_BASE_URL = `http://127.0.0.1:${port}`;
    process.env.BCA_SANDBOX_API_KEY = 'bca-test-key';
    process.env.MANDIRI_SANDBOX_BASE_URL = `http://127.0.0.1:${port}`;
    process.env.MANDIRI_SANDBOX_API_KEY = 'mandiri-test-key';

    try {
      const agent = makeAgent();
      await registerUser(agent, { email: 'provider-http@example.com' });
      const providers = await agent.get('/api/providers').expect(200);
      const providerList = providers.body.providers as Array<{
        id: string;
        mode: string;
      }>;
      expect(
        providerList.find((provider) => provider.id === 'bca')?.mode,
      ).toBe('sandbox-http');
      expect(
        providerList.find((provider) => provider.id === 'mandiri')?.mode,
      ).toBe('sandbox-http');
      expect(
        providerList.find((provider) => provider.id === 'gopay')?.mode,
      ).toBe('sandbox-dummy');

      const createAccount = async (provider: string) => {
        const begin = await agent
          .post('/api/accounts')
          .send({ provider, displayName: `${provider} HTTP` })
          .expect(201);
        const id = begin.body.account.id as string;
        const complete = await agent
          .post(`/api/accounts/${id}/complete`)
          .expect(200);
        expect(complete.body.account).toMatchObject({
          status: 'connected',
          balance: 4_321_000,
        });
        return id;
      };

      const bcaId = await createAccount('bca');
      const mandiriId = await createAccount('mandiri');
      expect(bcaId).not.toBe(mandiriId);

      const bcaTransactions = await agent
        .get(`/api/transactions?accountId=${bcaId}`)
        .expect(200);
      expect(bcaTransactions.body.total).toBe(2);
      expect(
        (bcaTransactions.body.transactions as Array<{ description: string }>)
          .map((tx) => tx.description)
          .sort(),
      ).toEqual(['Gaji Sandbox HTTP', 'Transaksi Sandbox HTTP']);

      feedPayload.balance = 5_250_000;
      feedPayload.transactions.push({
        providerTxnId: 'http-feed-3',
        type: 'expense',
        categoryId: 'transport',
        description: 'Transaksi Sandbox Baru',
        amount: 77_000,
        occurredAt,
      });
      const synced = await agent
        .post(`/api/accounts/${bcaId}/sync`)
        .expect(200);
      expect(synced.body.log).toMatchObject({
        status: 'success',
        recordsReceived: 3,
        recordsImported: 1,
        recordsSkipped: 2,
      });
      expect(synced.body.account).toMatchObject({
        status: 'connected',
        balance: 5_250_000,
      });
      const bcaSyncLogs = await agent
        .get(`/api/sync-logs?accountId=${bcaId}`)
        .expect(200);
      expect(
        (bcaSyncLogs.body.logs as Array<{ status: string }>).some(
          (log) => log.status === 'success',
        ),
      ).toBe(true);
      const bcaTxAfterSync = await agent
        .get(`/api/transactions?accountId=${bcaId}`)
        .expect(200);
      expect(bcaTxAfterSync.body.total).toBe(3);

      const syncedAgain = await agent
        .post(`/api/accounts/${bcaId}/sync`)
        .expect(200);
      expect(syncedAgain.body.log).toMatchObject({
        status: 'success',
        recordsReceived: 3,
        recordsImported: 0,
        recordsSkipped: 3,
      });
      const bcaTxAfterRepeat = await agent
        .get(`/api/transactions?accountId=${bcaId}`)
        .expect(200);
      expect(bcaTxAfterRepeat.body.total).toBe(3);

      expect(requests.length).toBeGreaterThanOrEqual(3);
      expect(requests.some((request) => request.url === '/sandbox/authorize')).toBe(true);
      expect(requests.some((request) => request.url === '/sandbox/sync')).toBe(true);
      expect(
        requests.some(
          (request) =>
            request.provider === 'bca' &&
            request.authorization === 'Bearer bca-test-key',
        ),
      ).toBe(true);
      expect(
        requests.some(
          (request) =>
            request.provider === 'mandiri' &&
            request.authorization === 'Bearer mandiri-test-key',
        ),
      ).toBe(true);
    } finally {
      delete process.env.BCA_SANDBOX_BASE_URL;
      delete process.env.BCA_SANDBOX_API_KEY;
      delete process.env.MANDIRI_SANDBOX_BASE_URL;
      delete process.env.MANDIRI_SANDBOX_API_KEY;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
