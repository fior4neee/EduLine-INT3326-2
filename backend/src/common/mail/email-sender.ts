import { Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';

// Sends EMAIL_REQUESTED events over SMTP (ADR-005: the API request never waits
// for email; the outbox handler or the worker sends it). Any SMTP provider
// works: Gmail with an app password, SendGrid, Resend, Mailtrap, or Mailpit for
// local testing. Built from plain settings so the worker can use it without Nest.
export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean; // true = TLS from the start (port 465); false = STARTTLS (587) or none (local)
  user: string;
  password: string;
  from: string; // e.g. "EduLine <no-reply@example.com>"
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export class EmailSender {
  private readonly logger = new Logger('Email');
  private readonly transport: Transporter | null;

  constructor(private readonly settings: SmtpSettings) {
    this.transport = settings.host
      ? nodemailer.createTransport({
          host: settings.host,
          port: settings.port,
          secure: settings.secure,
          auth: settings.user ? { user: settings.user, pass: settings.password } : undefined,
          connectionTimeout: 10_000,
          socketTimeout: 10_000,
        })
      : null;
  }

  // From SMTP_* / MAIL_FROM environment variables (API and worker).
  static fromEnv(env: Record<string, string | undefined>): EmailSender {
    return new EmailSender({
      host: env.SMTP_HOST ?? '',
      port: Number(env.SMTP_PORT || 587),
      secure: env.SMTP_SECURE === 'true',
      user: env.SMTP_USER ?? '',
      password: env.SMTP_PASSWORD ?? '',
      from: env.MAIL_FROM || 'EduLine <no-reply@eduline.local>',
    });
  }

  get configured(): boolean {
    return this.transport !== null;
  }

  async send(message: EmailMessage, eventId: string): Promise<void> {
    if (!this.transport) throw new Error('SMTP is not configured (SMTP_HOST is empty).');
    await this.transport.sendMail({ from: this.settings.from, ...message });
    // The address and the content (a reset link) are never logged.
    this.logger.log(`Email sent for event ${eventId}`);
  }
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// The templates of EventPayloads['EMAIL_REQUESTED'].template.
export function renderEmail(template: string, data: Record<string, string>, to: string): EmailMessage {
  if (template !== 'password-reset') throw new Error(`Unknown email template: ${template}`);
  const name = data.firstName || 'bạn';
  const expires = new Date(data.expiresAt);
  const when = Number.isNaN(expires.getTime())
    ? ''
    : new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }).format(expires);
  const url = data.resetUrl;
  if (!/^https?:\/\//.test(url ?? '')) throw new Error('password-reset needs an http(s) resetUrl.');
  return {
    to,
    subject: 'Đặt lại mật khẩu EduLine',
    text:
      `Chào ${name},\n\nBạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu tài khoản EduLine.\n` +
      `Mở liên kết sau để đặt mật khẩu mới${when ? ` (hết hạn lúc ${when})` : ''}:\n${url}\n\n` +
      `Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu hiện tại vẫn giữ nguyên.\n\nEduLine`,
    html:
      `<p>Chào ${escapeHtml(name)},</p>` +
      `<p>Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu tài khoản EduLine.</p>` +
      `<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 18px;background:#2563eb;color:#fff;border-radius:8px;text-decoration:none">Đặt mật khẩu mới</a></p>` +
      (when ? `<p>Liên kết hết hạn lúc ${escapeHtml(when)}.</p>` : '') +
      `<p>Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu hiện tại vẫn giữ nguyên.</p><p>EduLine</p>`,
  };
}
