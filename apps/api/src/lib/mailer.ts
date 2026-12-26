import type { FastifyBaseLogger } from 'fastify';

/** Outbound email seam. */
export interface Mailer {
  /** false when nothing can actually be delivered, so the website can say so instead of promising an email. */
  readonly enabled?: boolean;
  sendPasswordReset(to: string, token: string): Promise<void>;
}

/** Used when no email service is configured: logs only. In production the token is never logged. */
export function createLogMailer(log: FastifyBaseLogger, isProduction: boolean): Mailer {
  return {
    enabled: !isProduction,
    async sendPasswordReset(to, token) {
      if (isProduction) log.warn('Password reset requested but no mailer is configured');
      else log.info({ to, token }, 'DEV ONLY: password reset token (no mailer configured)');
    },
  };
}

/** Sends through Brevo's HTTPS API (no SMTP ports, no SDK). Errors carry the status only: never the address or the token. */
export function createBrevoMailer(
  cfg: { apiKey: string; from: string; fromName: string; webUrl: string; ttlMinutes: number },
  http: typeof fetch = fetch,
): Mailer {
  return {
    enabled: true,
    async sendPasswordReset(to, token) {
      const link = `${cfg.webUrl.replace(/\/+$/, '')}/reset-password?token=${encodeURIComponent(token)}`;
      const text = [
        'We received a request to reset the password for your 4Hub Trading Lab account.',
        `Choose a new password here (the link works once and expires in ${cfg.ttlMinutes} minutes):`,
        link,
        'If you did not ask for this, ignore this email. Your password has not changed.',
      ].join('\n\n');
      const res = await http('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', 'api-key': cfg.apiKey },
        body: JSON.stringify({
          sender: { email: cfg.from, name: cfg.fromName }, to: [{ email: to }],
          subject: 'Reset your 4Hub Trading Lab password', textContent: text,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Email service answered ${res.status}`);
    },
  };
}
