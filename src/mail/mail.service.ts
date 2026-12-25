import { Global, Injectable, Logger, Module } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';

export type SentMail = { to: string; subject: string; text: string };

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly smtpConfigured: boolean;
  private readonly from: string;
  private readonly appUrl: string;
  private readonly sent: SentMail[] = [];

  constructor() {
    const host = process.env.SMTP_HOST;
    this.smtpConfigured = Boolean(host);
    this.from = process.env.MAIL_FROM ?? 'Finora <no-reply@finora.local>';
    this.appUrl = (
      process.env.APP_URL ??
      process.env.FRONTEND_ORIGIN ??
      'http://localhost:3000'
    ).replace(/\/+$/, '');
    if (host) {
      const port = Number(process.env.SMTP_PORT ?? 587);
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure:
          process.env.SMTP_SECURE === 'true' || port === 465,
        auth: process.env.SMTP_USER
          ? {
              user: process.env.SMTP_USER,
              pass: process.env.SMTP_PASS ?? '',
            }
          : undefined,
      });
    } else {
      this.transporter = nodemailer.createTransport({ jsonTransport: true });
    }
  }

  get transportMode(): 'smtp' | 'json' {
    return this.smtpConfigured ? 'smtp' : 'json';
  }

  get sentMessages(): SentMail[] {
    return this.sent;
  }

  clearSentMessages(): void {
    this.sent.length = 0;
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    this.sent.push({ to, subject, text });
    try {
      const info = await this.transporter.sendMail({
        from: this.from,
        to,
        subject,
        text,
      });
      if (!this.smtpConfigured) {
        this.logger.debug(
          `Email (mode ${this.transportMode}, SMTP belum dikonfigurasi) ke ${to}: ${subject}`,
        );
      }
      return void info;
    } catch (error) {
      this.logger.warn(
        `Gagal mengirim email ke ${to}: ${error instanceof Error ? error.message : 'kesalahan tidak diketahui'}`,
      );
    }
  }

  async sendVerificationEmail(
    to: string,
    displayName: string,
    token: string,
  ): Promise<void> {
    const link = `${this.appUrl}/verifikasi-email?token=${encodeURIComponent(token)}`;
    await this.send(
      to,
      'Verifikasi email Finora',
      `Halo ${displayName},\n\nVerifikasi email akun Finora kamu melalui tautan berikut (berlaku 24 jam):\n${link}\n\nJika kamu tidak membuat akun Finora, abaikan email ini.`,
    );
  }

  async sendPasswordResetEmail(
    to: string,
    displayName: string,
    token: string,
  ): Promise<void> {
    const link = `${this.appUrl}/reset-password?token=${encodeURIComponent(token)}`;
    await this.send(
      to,
      'Reset kata sandi Finora',
      `Halo ${displayName},\n\nKami menerima permintaan reset kata sandi akun Finora kamu. Buka tautan berikut (berlaku 15 menit):\n${link}\n\nJika kamu tidak meminta reset, abaikan email ini.`,
    );
  }

  async sendNotificationEmail(
    to: string,
    displayName: string,
    notification: { title: string; body: string; href: string | null },
  ): Promise<void> {
    const link = notification.href
      ? `${this.appUrl}${notification.href}`
      : this.appUrl;
    await this.send(
      to,
      `[Finora] ${notification.title}`,
      `Halo ${displayName},\n\n${notification.title}\n${notification.body}\n\nBuka Finora: ${link}`,
    );
  }
}

@Global()
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
