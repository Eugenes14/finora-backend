import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';

type Agent = ReturnType<typeof request.agent>;

const PASSWORD = 'rahasia123';
const NEW_PASSWORD = 'rahasia456';
const UNKNOWN_UUID = '00000000-0000-4000-8000-000000000000';

let app: NestExpressApplication;
let db: DatabaseService;
let emailCounter = 0;

function makeAgent(): Agent {
  return request.agent(app.getHttpServer());
}

function nextEmail(prefix = 'user'): string {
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
    displayName: 'Pengguna Uji',
    email: nextEmail(),
    password: PASSWORD,
    ...overrides,
  };
  const response = await agent
    .post('/api/auth/register')
    .send(payload)
    .expect(201);
  return { payload, user: response.body.user };
}

async function connectAccount(
  agent: Agent,
  provider = 'bca',
  displayName = 'Akun Uji',
) {
  const begin = await agent
    .post('/api/accounts')
    .send({ provider, displayName })
    .expect(201);
  const accountId = begin.body.account.id as string;
  const completed = await agent
    .post(`/api/accounts/${accountId}/complete`)
    .expect(200);
  return completed.body.account;
}

async function getAccountsMap(agent: Agent) {
  const response = await agent.get('/api/accounts').expect(200);
  return new Map<string, { id: string; balance: number; status: string }>(
    (
      response.body.accounts as Array<{
        id: string;
        balance: number;
        status: string;
      }>
    ).map((account) => [account.id, account]),
  );
}

function nowIso(offsetMs = 0): string {
  return new Date(Date.now() + offsetMs).toISOString();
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
    DELETE FROM sessions;
    DELETE FROM audit_logs;
    DELETE FROM users;
  `);
}

describe('Finora API (e2e)', () => {
  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);
    const schema = readFileSync(join(process.cwd(), 'schema.sql'), 'utf8');
    await db.query(schema);
  });

  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health melaporkan database tersambung', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .expect(200);
    expect(response.body).toEqual({ status: 'ok', database: 'connected' });
  });

  it('menolak endpoint privat tanpa sesi', async () => {
    const agent = makeAgent();
    for (const path of [
      '/api/auth/me',
      '/api/preferences',
      '/api/accounts',
      '/api/providers',
      '/api/sync-logs',
      '/api/categories',
      '/api/transactions',
      '/api/account/export',
    ]) {
      const response = await agent.get(path).expect(401);
      expect(response.body).toEqual({
        error: 'Sesi tidak ditemukan. Silakan masuk kembali.',
      });
    }
  });

  describe('Modul 1 — Akun & Profil', () => {
    it('registrasi membuat sesi, preferensi default, dan audit', async () => {
      const agent = makeAgent();
      const response = await agent
        .post('/api/auth/register')
        .send({
          displayName: '  Darren  ',
          email: 'Darren@Example.com',
          password: PASSWORD,
        })
        .expect(201);

      const setCookie = response.headers['set-cookie'] as unknown as
        | string[]
        | undefined;
      expect(setCookie?.[0]).toContain('finora_session=');
      expect(setCookie?.[0]).toContain('HttpOnly');

      const user = response.body.user;
      expect(user).toMatchObject({
        displayName: 'Darren',
        email: 'darren@example.com',
      });
      expect(typeof user.id).toBe('string');
      expect(typeof user.createdAt).toBe('string');

      const me = await agent.get('/api/auth/me').expect(200);
      expect(me.body.user).toEqual(user);

      const preferences = await agent.get('/api/preferences').expect(200);
      expect(preferences.body.preferences).toMatchObject({
        userId: user.id,
        currency: 'IDR',
        timezone: 'Asia/Jakarta',
        theme: 'light',
        notifyBudget: true,
        notifyBills: true,
        notifyGoals: true,
        notifySync: true,
        summaryFrequency: 'off',
        billReminderDays: 3,
        lastCloudSyncAt: null,
      });

      const events = await agent.get('/api/auth/audit-log').expect(200);
      expect(events.body.events[0]).toMatchObject({
        action: 'auth.registered',
      });

      const sessions = await agent.get('/api/auth/sessions').expect(200);
      expect(sessions.body.sessions).toHaveLength(1);
      expect(sessions.body.sessions[0]).toMatchObject({
        isCurrent: true,
      });
      expect(typeof sessions.body.sessions[0].id).toBe('string');

      const accounts = await agent.get('/api/accounts').expect(200);
      expect(accounts.body.accounts).toEqual([]);
      const transactions = await agent.get('/api/transactions').expect(200);
      expect(transactions.body.total).toBe(0);
    });

    it('memvalidasi input registrasi dan menolak email duplikat', async () => {
      const agent = makeAgent();
      const shortName = await agent
        .post('/api/auth/register')
        .send({ displayName: 'A', email: nextEmail(), password: PASSWORD })
        .expect(400);
      expect(shortName.body).toEqual({
        error: 'Nama tampilan harus 2–80 karakter.',
      });

      const badEmail = await agent
        .post('/api/auth/register')
        .send({
          displayName: 'Darren',
          email: 'bukan-email',
          password: PASSWORD,
        })
        .expect(400);
      expect(badEmail.body).toEqual({
        error: 'Format email belum sesuai.',
      });

      const shortPassword = await agent
        .post('/api/auth/register')
        .send({
          displayName: 'Darren',
          email: nextEmail(),
          password: 'pendek',
        })
        .expect(400);
      expect(shortPassword.body).toEqual({
        error: 'Kata sandi harus 8–72 karakter.',
      });

      await registerUser(agent, { email: 'sama@example.com' });
      const duplicate = await makeAgent()
        .post('/api/auth/register')
        .send({
          displayName: 'Pengguna Lain',
          email: 'SAMA@example.com',
          password: PASSWORD,
        })
        .expect(409);
      expect(duplicate.body).toEqual({
        error: 'Email sudah terdaftar. Silakan masuk.',
      });
    });

    it('login, logout, dan audit percobaan login', async () => {
      const agent = makeAgent();
      const { payload, user } = await registerUser(agent, {
        email: 'login@example.com',
      });

      await agent.post('/api/auth/logout').expect(204);
      await agent.get('/api/auth/me').expect(401);

      const wrong = await agent
        .post('/api/auth/login')
        .send({ email: payload.email, password: 'salahsekali' })
        .expect(401);
      expect(wrong.body).toEqual({
        error: 'Email atau kata sandi belum sesuai.',
      });

      const login = await agent
        .post('/api/auth/login')
        .send({ email: payload.email.toUpperCase(), password: PASSWORD })
        .expect(200);
      expect(login.body.user).toEqual(user);

      const events = await agent.get('/api/auth/audit-log').expect(200);
      const actions = (
        events.body.events as Array<{ action: string }>
      ).map((event) => event.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'auth.registered',
          'auth.logout',
          'auth.login.failed',
          'auth.login.succeeded',
        ]),
      );
    });

    it('memperbarui profil dan mencatat audit', async () => {
      const agent = makeAgent();
      await registerUser(agent);

      const updated = await agent
        .patch('/api/auth/me')
        .send({ displayName: '  Nama Baru  ' })
        .expect(200);
      expect(updated.body.user.displayName).toBe('Nama Baru');

      const invalid = await agent
        .patch('/api/auth/me')
        .send({ displayName: 'x' })
        .expect(400);
      expect(invalid.body).toEqual({
        error: 'Nama tampilan harus 2–80 karakter.',
      });

      const events = await agent.get('/api/auth/audit-log').expect(200);
      const actions = (
        events.body.events as Array<{ action: string }>
      ).map((event) => event.action);
      expect(actions).toContain('profile.updated');
    });

    it('ganti kata sandi mencabut sesi lain dan memverifikasi kata sandi lama', async () => {
      const agentA = makeAgent();
      const { payload } = await registerUser(agentA, {
        email: 'password@example.com',
      });
      const agentB = makeAgent();
      await agentB
        .post('/api/auth/login')
        .send({ email: payload.email, password: PASSWORD })
        .expect(200);

      const sessions = await agentA.get('/api/auth/sessions').expect(200);
      expect(sessions.body.sessions).toHaveLength(2);
      expect(
        (
          sessions.body.sessions as Array<{ isCurrent: boolean }>
        ).filter((session) => session.isCurrent),
      ).toHaveLength(1);

      const wrong = await agentA
        .patch('/api/auth/password')
        .send({
          currentPassword: 'salahsekali',
          newPassword: NEW_PASSWORD,
        })
        .expect(401);
      expect(wrong.body).toEqual({
        error: 'Kata sandi saat ini belum sesuai.',
      });

      const same = await agentA
        .patch('/api/auth/password')
        .send({ currentPassword: PASSWORD, newPassword: PASSWORD })
        .expect(400);
      expect(same.body).toEqual({
        error: 'Kata sandi baru harus berbeda.',
      });

      await agentA
        .patch('/api/auth/password')
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(204);

      await agentA.get('/api/auth/me').expect(200);
      await agentB.get('/api/auth/me').expect(401);

      await makeAgent()
        .post('/api/auth/login')
        .send({ email: payload.email, password: PASSWORD })
        .expect(401);
      await makeAgent()
        .post('/api/auth/login')
        .send({ email: payload.email, password: NEW_PASSWORD })
        .expect(200);

      const events = await agentA.get('/api/auth/audit-log').expect(200);
      const actions = (
        events.body.events as Array<{ action: string }>
      ).map((event) => event.action);
      expect(actions).toContain('auth.password.changed');
    });

    it('melihat dan mencabut sesi aktif', async () => {
      const agentA = makeAgent();
      const { payload } = await registerUser(agentA, {
        email: 'sesi@example.com',
      });
      const agentB = makeAgent();
      await agentB
        .post('/api/auth/login')
        .send({ email: payload.email, password: PASSWORD })
        .expect(200);

      const sessionsResponse = await agentA
        .get('/api/auth/sessions')
        .expect(200);
      const sessions = sessionsResponse.body.sessions as Array<{
        id: string;
        isCurrent: boolean;
      }>;
      const current = sessions.find((session) => session.isCurrent);
      const other = sessions.find((session) => !session.isCurrent);
      expect(current).toBeDefined();
      expect(other).toBeDefined();

      const revokedOther = await agentA
        .delete(`/api/auth/sessions/${other!.id}`)
        .expect(200);
      expect(revokedOther.body).toEqual({ currentRevoked: false });
      await agentB.get('/api/auth/me').expect(401);

      const invalidId = await agentA
        .delete('/api/auth/sessions/bukan-uuid')
        .expect(400);
      expect(invalidId.body).toEqual({ error: 'Sesi tidak valid.' });

      const missing = await agentA
        .delete(`/api/auth/sessions/${UNKNOWN_UUID}`)
        .expect(404);
      expect(missing.body).toEqual({ error: 'Sesi tidak ditemukan.' });

      const revokedCurrent = await agentA
        .delete(`/api/auth/sessions/${current!.id}`)
        .expect(200);
      expect(revokedCurrent.body).toEqual({ currentRevoked: true });
      await agentA.get('/api/auth/me').expect(401);
    });

    it('mengelola preferensi, cloud sync, ekspor data, dan hapus akun', async () => {
      const agent = makeAgent();
      const { payload, user } = await registerUser(agent, {
        email: 'preferensi@example.com',
      });

      const updated = await agent
        .patch('/api/preferences')
        .send({
          timezone: 'Asia/Makassar',
          theme: 'dark',
          notifyBudget: false,
          notifyBills: false,
          notifyGoals: true,
          notifySync: false,
          summaryFrequency: 'weekly',
          billReminderDays: 7,
        })
        .expect(200);
      expect(updated.body.preferences).toMatchObject({
        userId: user.id,
        timezone: 'Asia/Makassar',
        theme: 'dark',
        notifyBudget: false,
        notifyBills: false,
        notifyGoals: true,
        notifySync: false,
        summaryFrequency: 'weekly',
        billReminderDays: 7,
      });

      const invalidCases: Array<[Record<string, unknown>, string]> = [
        [{ timezone: 'UTC' }, 'Zona waktu tidak valid.'],
        [{ theme: 'biru' }, 'Tema tidak valid.'],
        [{ summaryFrequency: 'harian' }, 'Frekuensi ringkasan tidak valid.'],
        [
          { billReminderDays: 0 },
          'Pengingat tagihan harus 1–14 hari sebelum jatuh tempo.',
        ],
        [
          { billReminderDays: 15 },
          'Pengingat tagihan harus 1–14 hari sebelum jatuh tempo.',
        ],
        [
          { billReminderDays: 2.5 },
          'Pengingat tagihan harus 1–14 hari sebelum jatuh tempo.',
        ],
        [
          { notifyBudget: 'ya' },
          'Preferensi notifikasi anggaran tidak valid.',
        ],
      ];
      for (const [body, error] of invalidCases) {
        const response = await agent
          .patch('/api/preferences')
          .send(body)
          .expect(400);
        expect(response.body).toEqual({ error });
      }

      const cloudSync = await agent.post('/api/cloud-sync').expect(200);
      expect(typeof cloudSync.body.preferences.lastCloudSyncAt).toBe('string');

      await connectAccount(agent, 'bca', 'BCA Ekspor');
      await agent
        .post('/api/transactions')
        .send({
          type: 'expense',
          amount: 12_000,
          categoryId: 'food',
          description: 'Kopi',
          occurredAt: nowIso(),
        })
        .expect(201);

      const exported = await agent.get('/api/account/export').expect(200);
      expect(exported.headers['content-disposition']).toContain(
        'attachment; filename="finora-data-preferensi.json"',
      );
      expect(exported.body.profile).toEqual(user);
      expect(exported.body.preferences.theme).toBe('dark');
      expect(exported.body.accounts).toHaveLength(1);
      expect(exported.body.transactions).toHaveLength(4);
      expect(Array.isArray(exported.body.securityActivity)).toBe(true);
      const exportActions = (
        exported.body.securityActivity as Array<{ action: string }>
      ).map((event) => event.action);
      expect(exportActions).toContain('account.connected');
      expect(exported.body.transactionAudits).toEqual([]);

      await agent.delete('/api/account').expect(204);
      await agent.get('/api/auth/me').expect(401);
      await makeAgent()
        .post('/api/auth/login')
        .send({ email: payload.email, password: PASSWORD })
        .expect(401);

      const deletedAudit = await db.query<{
        action: string;
        user_id: string | null;
      }>(
        'SELECT action, user_id FROM audit_logs WHERE action = $1',
        ['account.deleted'],
      );
      expect(deletedAudit.rows).toHaveLength(1);
      expect(deletedAudit.rows[0].user_id).toBeNull();
      const users = await db.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM users',
      );
      expect(users.rows[0].count).toBe(0);
    });
  });

  describe('Modul 2 — Multi-Akun', () => {
    it('alur koneksi akun: pending → connected → sinkronisasi idempoten → sync-all', async () => {
      const agent = makeAgent();
      await registerUser(agent);

      const providers = await agent.get('/api/providers').expect(200);
      expect(providers.body.providers).toHaveLength(8);
      expect(
        (providers.body.providers as Array<{ id: string }>).map(
          (provider) => provider.id,
        ),
      ).toEqual(expect.arrayContaining(['bca', 'gopay']));

      const invalidProvider = await agent
        .post('/api/accounts')
        .send({ provider: 'bank-palsu', displayName: 'Rekening' })
        .expect(400);
      expect(invalidProvider.body).toEqual({
        error: 'Provider belum didukung.',
      });
      const invalidName = await agent
        .post('/api/accounts')
        .send({ provider: 'bca', displayName: 'A' })
        .expect(400);
      expect(invalidName.body).toEqual({
        error: 'Nama tampilan akun harus 2–60 karakter.',
      });

      const begin = await agent
        .post('/api/accounts')
        .send({ provider: 'bca', displayName: 'BCA Uji' })
        .expect(201);
      const pending = begin.body.account;
      expect(pending).toMatchObject({
        provider: 'bca',
        displayName: 'BCA Uji',
        accountType: 'bank',
        status: 'pending',
        balance: null,
        currency: 'IDR',
        lastSyncedAt: null,
      });
      expect(pending.providerRef).toMatch(/^•••• \d{4}$/);
      expect(typeof pending.connectedAt).toBe('string');

      const completed = await agent
        .post(`/api/accounts/${pending.id}/complete`)
        .expect(200);
      const connected = completed.body.account;
      expect(connected).toMatchObject({
        id: pending.id,
        status: 'connected',
        accountType: 'bank',
        currency: 'IDR',
      });
      expect(typeof connected.balance).toBe('number');
      expect(connected.balance).toBeGreaterThan(0);
      expect(typeof connected.lastSyncedAt).toBe('string');

      const transactions = await agent
        .get('/api/transactions')
        .expect(200);
      expect(transactions.body.total).toBe(3);
      for (const tx of transactions.body.transactions as Array<{
        accountId: string;
        source: string;
        providerTxnId: string | null;
        type: string;
      }>) {
        expect(tx.accountId).toBe(pending.id);
        expect(tx.source).toBe('provider');
        expect(tx.providerTxnId).toMatch(`sim_${pending.id}_`);
        expect(['income', 'expense']).toContain(tx.type);
      }

      const logsAfterComplete = await agent
        .get(`/api/sync-logs?accountId=${pending.id}`)
        .expect(200);
      expect(logsAfterComplete.body.logs).toHaveLength(1);
      expect(logsAfterComplete.body.logs[0]).toMatchObject({
        accountId: pending.id,
        status: 'success',
        recordsReceived: 3,
        recordsImported: 3,
        recordsSkipped: 0,
        errorMessage: null,
      });

      const completeAgain = await agent
        .post(`/api/accounts/${pending.id}/complete`)
        .expect(200);
      expect(completeAgain.body.account.balance).toBe(connected.balance);
      expect(
        (await agent.get('/api/transactions').expect(200)).body.total,
      ).toBe(3);
      expect(
        (await agent.get(`/api/sync-logs?accountId=${pending.id}`).expect(200))
          .body.logs,
      ).toHaveLength(1);

      const synced = await agent
        .post(`/api/accounts/${pending.id}/sync`)
        .expect(200);
      expect(synced.body.log).toMatchObject({
        accountId: pending.id,
        status: 'success',
        recordsReceived: 3,
        recordsImported: 0,
        recordsSkipped: 3,
        errorMessage: null,
      });
      expect(typeof synced.body.account.lastSyncedAt).toBe('string');

      const syncedAgain = await agent
        .post(`/api/accounts/${pending.id}/sync`)
        .expect(200);
      expect(syncedAgain.body.log.recordsImported).toBe(0);
      expect(
        (await agent.get('/api/transactions').expect(200)).body.total,
      ).toBe(3);
      expect(
        (await agent.get(`/api/sync-logs?accountId=${pending.id}`).expect(200))
          .body.logs,
      ).toHaveLength(3);

      const syncAll = await agent
        .post('/api/accounts/sync-all')
        .expect(200);
      expect(syncAll.body).toEqual({ synced: 1 });
      expect(
        (await agent.get('/api/transactions').expect(200)).body.total,
      ).toBe(3);

      const accounts = await agent.get('/api/accounts').expect(200);
      expect(accounts.body.accounts).toHaveLength(1);
      expect(accounts.body.accounts[0].status).toBe('connected');

      const events = await agent.get('/api/auth/audit-log').expect(200);
      const actions = (
        events.body.events as Array<{ action: string }>
      ).map((event) => event.action);
      expect(actions).toContain('account.connected');
    });

    it('kegagalan koneksi, reauthorize, dan disconnect mengikuti status', async () => {
      const agent = makeAgent();
      await registerUser(agent);

      const beginOvo = await agent
        .post('/api/accounts')
        .send({ provider: 'ovo', displayName: 'OVO Pribadi' })
        .expect(201);
      const ovoId = beginOvo.body.account.id as string;
      expect(beginOvo.body.account.accountType).toBe('ewallet');

      const invalidReason = await agent
        .post(`/api/accounts/${ovoId}/fail`)
        .send({ reason: 'timeout' })
        .expect(400);
      expect(invalidReason.body).toEqual({
        error: 'Alasan kegagalan koneksi tidak valid.',
      });

      const failedExpired = await agent
        .post(`/api/accounts/${ovoId}/fail`)
        .send({ reason: 'expired' })
        .expect(200);
      expect(failedExpired.body.account).toMatchObject({
        status: 'needs_reauth',
        balance: null,
        lastSyncedAt: null,
      });
      const failedLogs = await agent
        .get(`/api/sync-logs?accountId=${ovoId}`)
        .expect(200);
      expect(failedLogs.body.logs).toHaveLength(1);
      expect(failedLogs.body.logs[0]).toMatchObject({
        status: 'failed',
        recordsReceived: 0,
        recordsImported: 0,
        recordsSkipped: 0,
        errorMessage:
          'Token otorisasi kedaluwarsa. Hubungkan ulang akun untuk melanjutkan sinkronisasi.',
      });

      const blockedSync = await agent
        .post(`/api/accounts/${ovoId}/sync`)
        .expect(400);
      expect(blockedSync.body).toEqual({
        error: 'Akun belum terhubung. Hubungkan ulang terlebih dahulu.',
      });

      const reauthorized = await agent
        .post(`/api/accounts/${ovoId}/reauthorize`)
        .expect(200);
      expect(reauthorized.body.account).toMatchObject({
        status: 'connected',
      });
      expect(typeof reauthorized.body.account.balance).toBe('number');
      expect(
        (await agent.get('/api/transactions').expect(200)).body.total,
      ).toBe(4);
      expect(
        (await agent.get(`/api/sync-logs?accountId=${ovoId}`).expect(200))
          .body.logs,
      ).toHaveLength(2);

      const reauthConnected = await agent
        .post(`/api/accounts/${ovoId}/reauthorize`)
        .expect(200);
      expect(reauthConnected.body.account.status).toBe('connected');
      expect(
        (await agent.get(`/api/sync-logs?accountId=${ovoId}`).expect(200))
          .body.logs,
      ).toHaveLength(3);

      const beginGopay = await agent
        .post('/api/accounts')
        .send({ provider: 'gopay', displayName: 'GoPay Pribadi' })
        .expect(201);
      const gopayId = beginGopay.body.account.id as string;
      const failedCancelled = await agent
        .post(`/api/accounts/${gopayId}/fail`)
        .send({ reason: 'cancelled' })
        .expect(200);
      expect(failedCancelled.body.account.status).toBe('error');
      const cancelledLog = await agent
        .get(`/api/sync-logs?accountId=${gopayId}`)
        .expect(200);
      expect(cancelledLog.body.logs[0]).toMatchObject({
        status: 'failed',
        errorMessage: 'Otorisasi dibatalkan sebelum akun terhubung.',
      });

      const beginDana = await agent
        .post('/api/accounts')
        .send({ provider: 'dana', displayName: 'DANA Cadangan' })
        .expect(201);
      const danaId = beginDana.body.account.id as string;
      const failedProvider = await agent
        .post(`/api/accounts/${danaId}/fail`)
        .send({ reason: 'provider_error' })
        .expect(200);
      expect(failedProvider.body.account.status).toBe('error');
      const providerLog = await agent
        .get(`/api/sync-logs?accountId=${danaId}`)
        .expect(200);
      expect(providerLog.body.logs[0]).toMatchObject({
        status: 'failed',
        errorMessage:
          'Provider tidak merespons saat sinkronisasi awal. Coba lagi beberapa saat lagi.',
      });

      const disconnected = await agent
        .post(`/api/accounts/${danaId}/disconnect`)
        .expect(200);
      expect(disconnected.body.account.status).toBe('disconnected');
      const disconnectedAgain = await agent
        .post(`/api/accounts/${danaId}/disconnect`)
        .expect(200);
      expect(disconnectedAgain.body.account.status).toBe('disconnected');

      const syncDisconnected = await agent
        .post(`/api/accounts/${danaId}/sync`)
        .expect(400);
      expect(syncDisconnected.body).toEqual({
        error: 'Akun belum terhubung. Hubungkan ulang terlebih dahulu.',
      });

      const syncAll = await agent
        .post('/api/accounts/sync-all')
        .expect(200);
      expect(syncAll.body).toEqual({ synced: 1 });

      const events = await agent.get('/api/auth/audit-log').expect(200);
      const actions = (
        events.body.events as Array<{ action: string }>
      ).map((event) => event.action);
      expect(
        actions.filter((action) => action === 'account.disconnected'),
      ).toHaveLength(1);
    });

    it('isolasi kepemilikan akun dan transaksi antar pengguna (AT-07)', async () => {
      const agentA = makeAgent();
      await registerUser(agentA, { email: 'a@example.com' });
      const accountA = await connectAccount(agentA, 'bca', 'BCA Pengguna A');
      const txListA = await agentA.get('/api/transactions').expect(200);
      const txA = txListA.body.transactions[0];

      const agentB = makeAgent();
      await registerUser(agentB, { email: 'b@example.com' });

      expect(
        (await agentB.get('/api/accounts').expect(200)).body.accounts,
      ).toEqual([]);
      expect(
        (await agentB.get('/api/transactions').expect(200)).body.total,
      ).toBe(0);

      const foreignAccountActions: Array<[string, Record<string, unknown>?]> = [
        [`/api/accounts/${accountA.id}/complete`],
        [`/api/accounts/${accountA.id}/fail`, { reason: 'expired' }],
        [`/api/accounts/${accountA.id}/reauthorize`],
        [`/api/accounts/${accountA.id}/sync`],
        [`/api/accounts/${accountA.id}/disconnect`],
      ];
      for (const [path, body] of foreignAccountActions) {
        const response = await agentB
          .post(path)
          .send(body ?? {})
          .expect(404);
        expect(response.body).toEqual({ error: 'Akun tidak ditemukan.' });
      }

      const foreignLogs = await agentB
        .get(`/api/sync-logs?accountId=${accountA.id}`)
        .expect(200);
      expect(foreignLogs.body.logs).toEqual([]);

      const foreignDetail = await agentB
        .get(`/api/transactions/${txA.id}`)
        .expect(404);
      expect(foreignDetail.body).toEqual({
        error: 'Transaksi tidak ditemukan.',
      });
      await agentB
        .get(`/api/transactions/${txA.id}/audits`)
        .expect(404);
      const foreignPatch = await agentB
        .patch(`/api/transactions/${txA.id}`)
        .send({ categoryId: 'shopping', description: 'Coba ubah' })
        .expect(404);
      expect(foreignPatch.body).toEqual({
        error: 'Transaksi tidak ditemukan.',
      });

      const foreignCreate = await agentB
        .post('/api/transactions')
        .send({
          type: 'expense',
          amount: 10_000,
          categoryId: 'food',
          description: 'Pakai akun orang lain',
          occurredAt: nowIso(),
          accountId: accountA.id,
        })
        .expect(404);
      expect(foreignCreate.body).toEqual({
        error: 'Akun tidak ditemukan.',
      });

      const badAccountId = await agentA
        .post('/api/accounts/bukan-uuid/complete')
        .expect(400);
      expect(badAccountId.body).toEqual({ error: 'Akun tidak valid.' });
      const badTxId = await agentA
        .get('/api/transactions/bukan-uuid')
        .expect(400);
      expect(badTxId.body).toEqual({ error: 'Transaksi tidak valid.' });
      const badLogAccount = await agentA
        .get('/api/sync-logs?accountId=bukan-uuid')
        .expect(400);
      expect(badLogAccount.body).toEqual({ error: 'Akun tidak valid.' });
    });
  });

  describe('Modul 2 — Transaksi', () => {
    it('mencatat transaksi manual, menyesuaikan saldo akun, dan memvalidasi input', async () => {
      const agent = makeAgent();
      await registerUser(agent);
      const bank = await connectAccount(agent, 'bca', 'BCA Utama');
      const wallet = await connectAccount(agent, 'gopay', 'GoPay Utama');

      const expense = await agent
        .post('/api/transactions')
        .send({
          type: 'expense',
          amount: 50_000,
          categoryId: 'food',
          description: '  Makan siang  ',
          occurredAt: nowIso(),
          accountId: bank.id,
        })
        .expect(201);
      expect(expense.body.transaction).toMatchObject({
        type: 'expense',
        categoryId: 'food',
        description: 'Makan siang',
        amount: 50_000,
        currency: 'IDR',
        accountId: bank.id,
        counterAccountId: null,
        providerTxnId: null,
        source: 'manual',
        edited: false,
      });
      expect(typeof expense.body.transaction.id).toBe('string');

      let accounts = await getAccountsMap(agent);
      expect(accounts.get(bank.id)!.balance).toBe(bank.balance - 50_000);
      expect(accounts.get(wallet.id)!.balance).toBe(wallet.balance);

      const incomeWithoutAccount = await agent
        .post('/api/transactions')
        .send({
          type: 'income',
          amount: 75_000,
          categoryId: 'salary',
          description: 'Bonus tanpa akun',
          occurredAt: nowIso(),
        })
        .expect(201);
      expect(incomeWithoutAccount.body.transaction).toMatchObject({
        type: 'income',
        accountId: null,
        counterAccountId: null,
        source: 'manual',
      });
      accounts = await getAccountsMap(agent);
      expect(accounts.get(bank.id)!.balance).toBe(bank.balance - 50_000);
      expect(accounts.get(wallet.id)!.balance).toBe(wallet.balance);

      await agent
        .post('/api/transactions')
        .send({
          type: 'income',
          amount: 25_000,
          categoryId: 'freelance',
          description: 'Proyek kecil',
          occurredAt: nowIso(),
          accountId: wallet.id,
        })
        .expect(201);
      accounts = await getAccountsMap(agent);
      expect(accounts.get(wallet.id)!.balance).toBe(wallet.balance + 25_000);

      const pending = await agent
        .post('/api/accounts')
        .send({ provider: 'bri', displayName: 'BRI Pending' })
        .expect(201);
      const pendingId = pending.body.account.id as string;

      const amountMessage = 'Nominal harus berupa angka bulat lebih dari 0.';
      const invalidInputs: Array<[Record<string, unknown>, number, string]> = [
        [
          {
            type: 'expense',
            amount: 0,
            categoryId: 'food',
            description: 'Nol',
            occurredAt: nowIso(),
          },
          400,
          amountMessage,
        ],
        [
          {
            type: 'expense',
            amount: 10.5,
            categoryId: 'food',
            description: 'Desimal',
            occurredAt: nowIso(),
          },
          400,
          amountMessage,
        ],
        [
          {
            type: 'expense',
            amount: -1,
            categoryId: 'food',
            description: 'Negatif',
            occurredAt: nowIso(),
          },
          400,
          amountMessage,
        ],
        [
          {
            type: 'expense',
            amount: '50000',
            categoryId: 'food',
            description: 'String',
            occurredAt: nowIso(),
          },
          400,
          amountMessage,
        ],
        [
          {
            type: 'expense',
            amount: 5000,
            categoryId: 'food',
            description: 'a',
            occurredAt: nowIso(),
          },
          400,
          'Deskripsi transaksi minimal 2 karakter.',
        ],
        [
          {
            type: 'expense',
            amount: 5000,
            categoryId: 'food',
            description: 'x'.repeat(121),
            occurredAt: nowIso(),
          },
          400,
          'Deskripsi transaksi maksimal 120 karakter.',
        ],
        [
          {
            type: 'expense',
            amount: 5000,
            categoryId: 'food',
            description: 'Masa depan',
            occurredAt: nowIso(3_600_000),
          },
          400,
          'Tanggal transaksi tidak boleh di masa depan.',
        ],
        [
          {
            type: 'expense',
            amount: 5000,
            categoryId: 'salary',
            description: 'Kategori salah',
            occurredAt: nowIso(),
          },
          400,
          'Kategori tidak sesuai dengan tipe transaksi.',
        ],
        [
          {
            type: 'expense',
            amount: 5000,
            categoryId: 'tidak_ada',
            description: 'Kategori asing',
            occurredAt: nowIso(),
          },
          400,
          'Kategori tidak sesuai dengan tipe transaksi.',
        ],
        [
          {
            type: 'expense',
            amount: 5000,
            categoryId: 'food',
            description: 'Tanggal salah',
            occurredAt: 'bukan-tanggal',
          },
          400,
          'Tanggal transaksi tidak valid.',
        ],
        [
          {
            type: 'refund',
            amount: 5000,
            categoryId: 'food',
            description: 'Tipe salah',
            occurredAt: nowIso(),
          },
          400,
          'Tipe transaksi tidak valid.',
        ],
        [
          {
            type: 'expense',
            amount: 5000,
            categoryId: 'food',
            description: 'Akun asing',
            occurredAt: nowIso(),
            accountId: UNKNOWN_UUID,
          },
          404,
          'Akun tidak ditemukan.',
        ],
        [
          {
            type: 'expense',
            amount: 5000,
            categoryId: 'food',
            description: 'Akun pending',
            occurredAt: nowIso(),
            accountId: pendingId,
          },
          400,
          'Hanya akun terhubung yang dapat dipilih.',
        ],
      ];
      for (const [body, status, error] of invalidInputs) {
        const response = await agent
          .post('/api/transactions')
          .send(body)
          .expect(status);
        expect(response.body).toEqual({ error });
      }

      const list = await agent.get('/api/transactions').expect(200);
      expect(list.body.total).toBe(10);
      const manualSearch = await agent
        .get('/api/transactions?search=makan%20siang')
        .expect(200);
      expect(manualSearch.body.total).toBe(1);
      expect(manualSearch.body.transactions[0].description).toBe(
        'Makan siang',
      );
    });

    it('memfilter dan memaginasi daftar transaksi', async () => {
      const agent = makeAgent();
      await registerUser(agent);
      const bank = await connectAccount(agent, 'bca', 'BCA Filter');
      const wallet = await connectAccount(agent, 'gopay', 'GoPay Filter');

      const categories = await agent.get('/api/categories').expect(200);
      expect(categories.body.categories).toHaveLength(8);
      expect(categories.body.categories[0]).toMatchObject({
        id: 'food',
        label: 'Food & Beverage',
        type: 'expense',
      });
      expect(
        (
          categories.body.categories as Array<{ id: string; label: string }>
        ).find((category) => category.id === 'transfer'),
      ).toMatchObject({ label: 'Transfer internal' });

      const all = await agent
        .get('/api/transactions?limit=100')
        .expect(200);
      expect(all.body).toMatchObject({ total: 7, limit: 100, offset: 0 });
      const allTransactions = all.body.transactions as Array<{
        id: string;
        accountId: string | null;
        counterAccountId: string | null;
        type: string;
        categoryId: string;
        description: string;
        amount: number;
        source: string;
        occurredAt: string;
        providerTxnId: string | null;
        edited: boolean;
      }>;
      expect(allTransactions).toHaveLength(7);
      for (let index = 1; index < allTransactions.length; index += 1) {
        expect(
          Date.parse(allTransactions[index - 1].occurredAt),
        ).toBeGreaterThanOrEqual(Date.parse(allTransactions[index].occurredAt));
      }

      const expectTotal = async (query: string, total: number) => {
        const response = await agent
          .get(`/api/transactions?${query}`)
          .expect(200);
        expect(response.body.total).toBe(total);
        return response.body;
      };

      await expectTotal('type=expense', 5);
      await expectTotal('type=income', 2);
      await expectTotal('type=transfer', 0);
      await expectTotal(`accountId=${bank.id}`, 3);
      await expectTotal(`accountId=${wallet.id}`, 4);
      await expectTotal('accountId=none', 0);
      await expectTotal('categoryId=food', 2);
      await expectTotal('categoryId=salary', 0);
      await expectTotal('search=belanja', 2);
      await expectTotal('search=TAGIHAN', 1);
      await expectTotal('search=BCA%20Filter', 3);
      await expectTotal('search=manual', 0);
      await expectTotal('from=2000-01-01&to=2999-12-31', 7);
      await expectTotal('from=2999-01-01', 0);
      await expectTotal('to=2000-01-01', 0);
      await expectTotal('accountId=all&categoryId=all', 7);
      await expectTotal('type=expense&categoryId=food', 2);
      await expectTotal(`type=expense&accountId=${wallet.id}`, 3);
      await expectTotal('search=kopi', 1);

      const expectedMin = allTransactions.filter(
        (tx) => tx.amount >= 300_000,
      ).length;
      const minResult = await expectTotal('minAmount=300000', expectedMin);
      for (const tx of minResult.transactions as Array<{ amount: number }>) {
        expect(tx.amount).toBeGreaterThanOrEqual(300_000);
      }
      const expectedMax = allTransactions.filter(
        (tx) => tx.amount <= 100_000,
      ).length;
      expect(expectedMax).toBe(4);
      const maxResult = await expectTotal('maxAmount=100000', expectedMax);
      for (const tx of maxResult.transactions as Array<{ amount: number }>) {
        expect(tx.amount).toBeLessThanOrEqual(100_000);
      }

      const page1 = await agent
        .get('/api/transactions?limit=2&offset=0')
        .expect(200);
      expect(page1.body.transactions).toHaveLength(2);
      expect(page1.body.total).toBe(7);
      const page2 = await agent
        .get('/api/transactions?limit=2&offset=2')
        .expect(200);
      expect(page2.body.transactions).toHaveLength(2);
      const idsPage1 = (
        page1.body.transactions as Array<{ id: string }>
      ).map((tx) => tx.id);
      const idsPage2 = (
        page2.body.transactions as Array<{ id: string }>
      ).map((tx) => tx.id);
      expect(idsPage1.some((id) => idsPage2.includes(id))).toBe(false);
      const lastPage = await agent
        .get('/api/transactions?limit=2&offset=6')
        .expect(200);
      expect(lastPage.body.transactions).toHaveLength(1);
      const beyond = await agent
        .get('/api/transactions?limit=2&offset=10')
        .expect(200);
      expect(beyond.body.transactions).toEqual([]);
      expect(beyond.body.total).toBe(7);

      const invalidQueries: Array<[string, string]> = [
        ['type=refund', 'Tipe transaksi tidak valid.'],
        ['accountId=bukan-uuid', 'Akun tidak valid.'],
        ['categoryId=nope', 'Kategori tidak valid.'],
        ['from=25-12-2026', 'Tanggal filter tidak valid.'],
        ['from=2026-12-31&to=2026-01-01', 'Rentang tanggal tidak valid.'],
        ['minAmount=abc', 'Nominal filter tidak valid.'],
        ['maxAmount=-5', 'Nominal filter tidak valid.'],
        ['limit=0', 'Parameter limit tidak valid.'],
        ['limit=101', 'Parameter limit tidak valid.'],
        ['offset=-1', 'Parameter offset tidak valid.'],
        [
          `search=${'x'.repeat(121)}`,
          'Kata kunci pencarian maksimal 120 karakter.',
        ],
      ];
      for (const [query, error] of invalidQueries) {
        const response = await agent
          .get(`/api/transactions?${query}`)
          .expect(400);
        expect(response.body).toEqual({ error });
      }
    });

    it('transfer internal memindahkan saldo tanpa dihitung income/expense', async () => {
      const agent = makeAgent();
      await registerUser(agent);
      const bank = await connectAccount(agent, 'bca', 'BCA Transfer');
      const wallet = await connectAccount(agent, 'gopay', 'GoPay Transfer');

      const transfer = await agent
        .post('/api/transactions')
        .send({
          type: 'transfer',
          amount: 100_000,
          description: 'Pindah dana',
          occurredAt: nowIso(),
          accountId: bank.id,
          counterAccountId: wallet.id,
        })
        .expect(201);
      expect(transfer.body.transaction).toMatchObject({
        type: 'transfer',
        categoryId: 'transfer',
        accountId: bank.id,
        counterAccountId: wallet.id,
        amount: 100_000,
        source: 'manual',
      });

      const accounts = await getAccountsMap(agent);
      expect(accounts.get(bank.id)!.balance).toBe(bank.balance - 100_000);
      expect(accounts.get(wallet.id)!.balance).toBe(wallet.balance + 100_000);

      const transfers = await agent
        .get('/api/transactions?type=transfer')
        .expect(200);
      expect(transfers.body.total).toBe(1);
      expect(transfers.body.transactions[0].id).toBe(
        transfer.body.transaction.id,
      );
      expect(
        (await agent.get('/api/transactions?type=income').expect(200)).body
          .total,
      ).toBe(2);
      expect(
        (await agent.get('/api/transactions?type=expense').expect(200)).body
          .total,
      ).toBe(5);
      const walletQuery = await agent
        .get(`/api/transactions?accountId=${wallet.id}`)
        .expect(200);
      expect(walletQuery.body.total).toBe(5);

      const pending = await agent
        .post('/api/accounts')
        .send({ provider: 'ovo', displayName: 'OVO Pending' })
        .expect(201);
      const pendingId = pending.body.account.id as string;

      const agentB = makeAgent();
      await registerUser(agentB, { email: 'transfer-b@example.com' });
      const accountB = await connectAccount(agentB, 'bri', 'BRI Pengguna B');

      const transferBody = {
        type: 'transfer',
        amount: 25_000,
        description: 'Uji transfer',
        occurredAt: nowIso(),
        accountId: bank.id,
      };

      const missingCounter = await agent
        .post('/api/transactions')
        .send(transferBody)
        .expect(400);
      expect(missingCounter.body).toEqual({
        error: 'Transfer internal memerlukan akun sumber dan akun tujuan.',
      });

      const sameAccount = await agent
        .post('/api/transactions')
        .send({ ...transferBody, counterAccountId: bank.id })
        .expect(400);
      expect(sameAccount.body).toEqual({
        error: 'Akun sumber dan tujuan tidak boleh sama.',
      });

      const pendingCounter = await agent
        .post('/api/transactions')
        .send({ ...transferBody, counterAccountId: pendingId })
        .expect(400);
      expect(pendingCounter.body).toEqual({
        error: 'Hanya akun terhubung yang dapat dipakai untuk transfer.',
      });

      const foreignCounter = await agent
        .post('/api/transactions')
        .send({ ...transferBody, counterAccountId: accountB.id })
        .expect(404);
      expect(foreignCounter.body).toEqual({
        error: 'Akun tidak ditemukan.',
      });

      await agent
        .post(`/api/accounts/${bank.id}/disconnect`)
        .expect(200);
      const disconnectedSource = await agent
        .post('/api/transactions')
        .send({ ...transferBody, counterAccountId: wallet.id })
        .expect(400);
      expect(disconnectedSource.body).toEqual({
        error: 'Hanya akun terhubung yang dapat dipakai untuk transfer.',
      });
    });

    it('mengoreksi transaksi dengan jejak audit dan membaca detail', async () => {
      const agent = makeAgent();
      await registerUser(agent);
      const bank = await connectAccount(agent, 'bca', 'BCA Koreksi');

      const list = await agent
        .get(`/api/transactions?accountId=${bank.id}`)
        .expect(200);
      const target = (
        list.body.transactions as Array<{
          id: string;
          type: string;
          categoryId: string;
          description: string;
          edited: boolean;
          updatedAt: string;
        }>
      ).find(
        (tx) => tx.type === 'expense' && tx.categoryId === 'food',
      );
      expect(target).toBeDefined();
      expect(target!.edited).toBe(false);
      expect(target!.description).toBe('Belanja mingguan');

      const corrected = await agent
        .patch(`/api/transactions/${target!.id}`)
        .send({
          categoryId: 'shopping',
          description: '  Belanja mingguan (koreksi)  ',
        })
        .expect(200);
      expect(corrected.body.transaction).toMatchObject({
        id: target!.id,
        categoryId: 'shopping',
        description: 'Belanja mingguan (koreksi)',
        edited: true,
      });
      expect(
        Date.parse(corrected.body.transaction.updatedAt),
      ).toBeGreaterThanOrEqual(Date.parse(target!.updatedAt));

      const detail = await agent
        .get(`/api/transactions/${target!.id}`)
        .expect(200);
      expect(detail.body.transaction).toEqual(corrected.body.transaction);
      expect(detail.body.audits).toHaveLength(1);
      expect(detail.body.audits[0]).toMatchObject({
        transactionId: target!.id,
        changes: [
          { field: 'category', from: 'food', to: 'shopping' },
          {
            field: 'description',
            from: 'Belanja mingguan',
            to: 'Belanja mingguan (koreksi)',
          },
        ],
      });

      const auditsOnly = await agent
        .get(`/api/transactions/${target!.id}/audits`)
        .expect(200);
      expect(auditsOnly.body.audits).toEqual(detail.body.audits);

      const noChange = await agent
        .patch(`/api/transactions/${target!.id}`)
        .send({
          categoryId: 'shopping',
          description: 'Belanja mingguan (koreksi)',
        })
        .expect(200);
      expect(noChange.body.transaction).toEqual(corrected.body.transaction);
      expect(
        (await agent.get(`/api/transactions/${target!.id}/audits`).expect(200))
          .body.audits,
      ).toHaveLength(1);

      const wrongCategory = await agent
        .patch(`/api/transactions/${target!.id}`)
        .send({ categoryId: 'salary', description: 'Tidak cocok' })
        .expect(400);
      expect(wrongCategory.body).toEqual({
        error: 'Kategori tidak sesuai dengan tipe transaksi.',
      });

      const shortDescription = await agent
        .patch(`/api/transactions/${target!.id}`)
        .send({ categoryId: 'shopping', description: 'a' })
        .expect(400);
      expect(shortDescription.body).toEqual({
        error: 'Deskripsi transaksi minimal 2 karakter.',
      });

      const longDescription = await agent
        .patch(`/api/transactions/${target!.id}`)
        .send({ categoryId: 'shopping', description: 'x'.repeat(121) })
        .expect(400);
      expect(longDescription.body).toEqual({
        error: 'Deskripsi transaksi maksimal 120 karakter.',
      });

      const badId = await agent
        .patch('/api/transactions/bukan-uuid')
        .send({ categoryId: 'shopping', description: 'Valid' })
        .expect(400);
      expect(badId.body).toEqual({ error: 'Transaksi tidak valid.' });

      const missing = await agent
        .get(`/api/transactions/${UNKNOWN_UUID}`)
        .expect(404);
      expect(missing.body).toEqual({
        error: 'Transaksi tidak ditemukan.',
      });

      const missingPatch = await agent
        .patch(`/api/transactions/${UNKNOWN_UUID}`)
        .send({ categoryId: 'shopping', description: 'Valid' })
        .expect(404);
      expect(missingPatch.body).toEqual({
        error: 'Transaksi tidak ditemukan.',
      });
    });
  });
});
