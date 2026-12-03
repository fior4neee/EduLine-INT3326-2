import { EmailSender, renderEmail } from './email-sender';

describe('email', () => {
  const data = { firstName: 'An', resetUrl: 'https://eduline.example/reset-password?token=abc', expiresAt: '2026-12-03T10:30:00.000Z' };

  it('renders the password-reset email in Vietnamese with the link and expiry', () => {
    const mail = renderEmail('password-reset', data, 'an@example.com');
    expect(mail.to).toBe('an@example.com');
    expect(mail.subject).toBe('Đặt lại mật khẩu EduLine');
    expect(mail.text).toContain(data.resetUrl);
    expect(mail.text).toContain('17:30'); // 10:30 UTC in Vietnam
    expect(mail.html).toContain(`href="${data.resetUrl}"`);
  });

  it('escapes names in HTML and refuses odd links and templates', () => {
    const mail = renderEmail('password-reset', { ...data, firstName: '<script>x</script>' }, 'an@example.com');
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(() => renderEmail('password-reset', { ...data, resetUrl: 'javascript:alert(1)' }, 'a@b.co')).toThrow();
    expect(() => renderEmail('newsletter', data, 'a@b.co')).toThrow('Unknown email template');
  });

  it('is unconfigured without SMTP_HOST and refuses to send', async () => {
    const sender = EmailSender.fromEnv({});
    expect(sender.configured).toBe(false);
    await expect(sender.send(renderEmail('password-reset', data, 'a@b.co'), 'evt')).rejects.toThrow('SMTP');
    expect(EmailSender.fromEnv({ SMTP_HOST: 'localhost' }).configured).toBe(true);
  });
});
