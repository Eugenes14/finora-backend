import { HttpStatus, Injectable } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { AuditService } from '../../audit/audit.service';
import type {
  ActiveSession,
  AuditEvent,
  PublicUser,
} from '../../common/contracts';
import { apiError } from '../../common/errors';
import {
  iso,
  mapUserRow,
  type UserRow,
} from '../../common/mappers';
import { isUniqueViolation } from '../../common/validation';
import { DatabaseService } from '../../database/database.service';
import { MailService } from '../../mail/mail.service';
import {
  SESSION_DURATION_MS,
  hashToken,
} from './auth.constants';
import type {
  ChangePasswordInput,
  LoginInput,
  RegisterInput,
  UpdateProfileInput,
} from './auth.schemas';

type UserWithPasswordRow = UserRow & { password_hash: string };

type SessionListRow = {
  id: string;
  user_agent: string;
  created_at: Date | string;
  expires_at: Date | string;
  is_current: boolean;
};

type AuditRow = {
  id: string;
  action: string;
  details: Record<string, unknown>;
  created_at: Date | string;
};

function describeDevice(userAgent: string): string {
  const browser = /Edg\//i.test(userAgent)
    ? 'Microsoft Edge'
    : /Firefox\//i.test(userAgent)
      ? 'Firefox'
      : /Chrome\//i.test(userAgent)
        ? 'Chrome'
        : /Safari\//i.test(userAgent)
          ? 'Safari'
          : 'Browser lainnya';
  const platform = /Windows/i.test(userAgent)
    ? 'Windows'
    : /Macintosh|Mac OS/i.test(userAgent)
      ? 'macOS'
      : /Android/i.test(userAgent)
        ? 'Android'
        : /iPhone|iPad/i.test(userAgent)
          ? 'iOS'
          : /Linux/i.test(userAgent)
            ? 'Linux'
            : 'perangkat lain';
  return `${browser} di ${platform}`;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  private async createSession(
    client: PoolClient,
    userId: string,
    userAgent: string,
  ): Promise<{ id: string; token: string }> {
    const id = randomUUID();
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
    await client.query(
      `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, userId, hashToken(token), userAgent.slice(0, 512), expiresAt],
    );
    return { id, token };
  }

  async register(
    input: RegisterInput,
    userAgent: string,
  ): Promise<{
    user: PublicUser;
    token: string;
    emailVerificationToken: string;
  }> {
    const email = input.email.toLowerCase();
    const passwordHash = await bcrypt.hash(input.password, 12);
    try {
      const result = await this.db.transaction(async (client) => {
        const created = await client.query<UserRow>(
          `INSERT INTO users (id, display_name, email, password_hash)
           VALUES ($1, $2, $3, $4)
           RETURNING id, display_name, email, created_at`,
          [randomUUID(), input.displayName, email, passwordHash],
        );
        const user = created.rows[0];
        if (!user) throw new Error('Insert pengguna tidak mengembalikan profil.');
        await client.query(
          'INSERT INTO user_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
          [user.id],
        );
        const session = await this.createSession(client, user.id, userAgent);
        const emailVerificationToken =
          await this.createEmailVerificationToken(client, user.id);
        await this.audit.write(client, user.id, 'auth.registered');
        return {
          user: mapUserRow(user),
          token: session.token,
          emailVerificationToken,
        };
      });
      await this.mail.sendVerificationEmail(
        result.user.email,
        result.user.displayName,
        result.emailVerificationToken,
      );
      return result;
    } catch (error) {
      if (isUniqueViolation(error)) {
        await this.db.transaction(async (client) => {
          await this.audit.write(client, null, 'auth.registration.failed', {
            reason: 'email_already_registered',
          });
        });
        apiError(
          'Email sudah terdaftar. Silakan masuk.',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  async login(
    input: LoginInput,
    userAgent: string,
  ): Promise<{ user: PublicUser; token: string }> {
    const email = input.email.toLowerCase();
    const result = await this.db.query<UserWithPasswordRow>(
      `SELECT id, display_name, email, created_at, password_hash
       FROM users WHERE email = $1`,
      [email],
    );
    const row = result.rows[0];
    const valid = row
      ? await bcrypt.compare(input.password, row.password_hash)
      : false;
    if (!row || !valid) {
      await this.db.transaction(async (client) => {
        await this.audit.write(
          client,
          row?.id ?? null,
          'auth.login.failed',
          { reason: 'invalid_credentials' },
        );
      });
      apiError(
        'Email atau kata sandi belum sesuai.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const session = await this.db.transaction(async (client) => {
      await client.query(
        'INSERT INTO user_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
        [row.id],
      );
      const created = await this.createSession(client, row.id, userAgent);
      await this.audit.write(client, row.id, 'auth.login.succeeded', {
        session_id: created.id,
      });
      return created;
    });
    return { user: mapUserRow(row), token: session.token };
  }

  async logout(token: string | null): Promise<void> {
    if (!token) return;
    await this.db.transaction(async (client) => {
      const deleted = await client.query<{ user_id: string }>(
        'DELETE FROM sessions WHERE token_hash = $1 RETURNING user_id',
        [hashToken(token)],
      );
      const userId = deleted.rows[0]?.user_id;
      if (userId) await this.audit.write(client, userId, 'auth.logout');
    });
  }

  async updateProfile(
    userId: string,
    input: UpdateProfileInput,
  ): Promise<PublicUser> {
    return this.db.transaction(async (client) => {
      const result = await client.query<UserRow>(
        `UPDATE users SET display_name = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING id, display_name, email, created_at`,
        [input.displayName, userId],
      );
      const row = result.rows[0];
      if (!row) apiError('Profil tidak ditemukan.', HttpStatus.NOT_FOUND);
      await this.audit.write(client, userId, 'profile.updated');
      return mapUserRow(row);
    });
  }

  async changePassword(
    userId: string,
    currentTokenHash: string,
    input: ChangePasswordInput,
  ): Promise<void> {
    await this.db.transaction(async (client) => {
      const result = await client.query<{ password_hash: string }>(
        'SELECT password_hash FROM users WHERE id = $1 FOR UPDATE',
        [userId],
      );
      const row = result.rows[0];
      if (!row) apiError('Profil tidak ditemukan.', HttpStatus.NOT_FOUND);
      const matches = await bcrypt.compare(
        input.currentPassword,
        row.password_hash,
      );
      if (!matches) {
        apiError(
          'Kata sandi saat ini belum sesuai.',
          HttpStatus.UNAUTHORIZED,
        );
      }
      if (input.currentPassword === input.newPassword) {
        apiError('Kata sandi baru harus berbeda.', HttpStatus.BAD_REQUEST);
      }
      const newHash = await bcrypt.hash(input.newPassword, 12);
      await client.query(
        'UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2',
        [newHash, userId],
      );
      await client.query(
        'DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2',
        [userId, currentTokenHash],
      );
      await this.audit.write(client, userId, 'auth.password.changed');
    });
  }

  async listSessions(
    userId: string,
    currentTokenHash: string,
  ): Promise<ActiveSession[]> {
    const result = await this.db.query<SessionListRow>(
      `SELECT id, user_agent, created_at, expires_at, token_hash = $2 AS is_current
       FROM sessions
       WHERE user_id = $1 AND expires_at > NOW()
       ORDER BY is_current DESC, created_at DESC`,
      [userId, currentTokenHash],
    );
    return result.rows.map((row) => ({
      id: row.id,
      device: describeDevice(row.user_agent),
      createdAt: iso(row.created_at),
      expiresAt: iso(row.expires_at),
      isCurrent: row.is_current,
    }));
  }

  async revokeSession(
    userId: string,
    sessionId: string,
    currentTokenHash: string,
  ): Promise<{ currentRevoked: boolean }> {
    return this.db.transaction(async (client) => {
      const deleted = await client.query<{ token_hash: string }>(
        'DELETE FROM sessions WHERE id = $1 AND user_id = $2 RETURNING token_hash',
        [sessionId, userId],
      );
      const session = deleted.rows[0];
      if (!session) apiError('Sesi tidak ditemukan.', HttpStatus.NOT_FOUND);
      const currentRevoked = session.token_hash === currentTokenHash;
      await this.audit.write(client, userId, 'auth.session.revoked', {
        session_id: sessionId,
        current: currentRevoked,
      });
      return { currentRevoked };
    });
  }

  async listAuditEvents(userId: string): Promise<AuditEvent[]> {
    const result = await this.db.query<AuditRow>(
      `SELECT id, action, details, created_at
       FROM audit_logs
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 20`,
      [userId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      action: row.action,
      details: row.details,
      createdAt: iso(row.created_at),
    }));
  }

  async getSessionUser(token: string | undefined): Promise<PublicUser | null> {
    if (!token) return null;
    const result = await this.db.query<UserRow>(
      `SELECT u.id, u.display_name, u.email, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
      [hashToken(token)],
    );
    const row = result.rows[0];
    return row ? mapUserRow(row) : null;
  }

  private async createEmailVerificationToken(
    client: PoolClient,
    userId: string,
  ): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await client.query(
      'DELETE FROM email_verification_tokens WHERE user_id = $1 AND used_at IS NULL',
      [userId],
    );
    await client.query(
      `INSERT INTO email_verification_tokens
         (id, user_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [randomUUID(), userId, hashToken(token), expiresAt],
    );
    return token;
  }

  async verifyEmail(token: string): Promise<{ emailVerified: boolean }> {
    return this.db.transaction(async (client) => {
      const result = await client.query<{ user_id: string }>(
        `SELECT user_id FROM email_verification_tokens
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
         FOR UPDATE`,
        [hashToken(token)],
      );
      const row = result.rows[0];
      if (!row) {
        apiError(
          'Tautan verifikasi tidak valid atau sudah kedaluwarsa.',
          HttpStatus.BAD_REQUEST,
        );
      }
      await client.query(
        'UPDATE email_verification_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL',
        [row.user_id],
      );
      await client.query(
        `UPDATE users
         SET email_verified_at = COALESCE(email_verified_at, NOW()), updated_at = NOW()
         WHERE id = $1`,
        [row.user_id],
      );
      await this.audit.write(client, row.user_id, 'auth.email.verified');
      return { emailVerified: true };
    });
  }

  async resendVerification(
    userId: string,
  ): Promise<{ emailVerificationToken: string }> {
    const result = await this.db.transaction(async (client) => {
      const userResult = await client.query<{
        email: string;
        display_name: string;
        email_verified_at: Date | string | null;
      }>(
        'SELECT email, display_name, email_verified_at FROM users WHERE id = $1 FOR UPDATE',
        [userId],
      );
      const row = userResult.rows[0];
      if (!row) apiError('Profil tidak ditemukan.', HttpStatus.NOT_FOUND);
      if (row.email_verified_at) {
        apiError('Email sudah terverifikasi.', HttpStatus.BAD_REQUEST);
      }
      const emailVerificationToken =
        await this.createEmailVerificationToken(client, userId);
      return {
        email: row.email,
        displayName: row.display_name,
        emailVerificationToken,
      };
    });
    await this.mail.sendVerificationEmail(
      result.email,
      result.displayName,
      result.emailVerificationToken,
    );
    return { emailVerificationToken: result.emailVerificationToken };
  }

  async getEmailStatus(userId: string): Promise<{ emailVerified: boolean }> {
    const result = await this.db.query<{
      email_verified_at: Date | string | null;
    }>('SELECT email_verified_at FROM users WHERE id = $1', [userId]);
    const row = result.rows[0];
    if (!row) apiError('Profil tidak ditemukan.', HttpStatus.NOT_FOUND);
    return { emailVerified: row.email_verified_at !== null };
  }

  async requestPasswordReset(
    emailInput: string,
  ): Promise<{ resetToken: string | null }> {
    const email = emailInput.toLowerCase();
    const result = await this.db.query<{
      id: string;
      email: string;
      display_name: string;
    }>('SELECT id, email, display_name FROM users WHERE email = $1', [email]);
    const user = result.rows[0];
    if (!user) return { resetToken: null };
    const resetToken = await this.db.transaction(async (client) => {
      await client.query(
        'UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL',
        [user.id],
      );
      const token = randomBytes(32).toString('base64url');
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
      await client.query(
        `INSERT INTO password_reset_tokens
           (id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [randomUUID(), user.id, hashToken(token), expiresAt],
      );
      await this.audit.write(client, user.id, 'auth.password.reset.requested');
      return token;
    });
    await this.mail.sendPasswordResetEmail(
      user.email,
      user.display_name,
      resetToken,
    );
    return { resetToken };
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    const newHash = await bcrypt.hash(newPassword, 12);
    await this.db.transaction(async (client) => {
      const result = await client.query<{ user_id: string }>(
        `SELECT user_id FROM password_reset_tokens
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
         FOR UPDATE`,
        [hashToken(token)],
      );
      const row = result.rows[0];
      if (!row) {
        apiError(
          'Tautan pemulihan tidak valid atau sudah kedaluwarsa.',
          HttpStatus.BAD_REQUEST,
        );
      }
      await client.query(
        'UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2',
        [newHash, row.user_id],
      );
      await client.query(
        'UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL',
        [row.user_id],
      );
      await client.query('DELETE FROM sessions WHERE user_id = $1', [
        row.user_id,
      ]);
      await this.audit.write(client, row.user_id, 'auth.password.reset');
    });
  }
}
