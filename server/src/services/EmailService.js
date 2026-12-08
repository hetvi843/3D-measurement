// ASC 3D Takeoff — EmailService (SMTP delivery via nodemailer).
//
// The single place the app sends email from. Configuration comes entirely from the
// environment (see .env.example → "SMTP / email"):
//
//   SMTP_HOST        smtp server hostname            (required to actually send)
//   SMTP_PORT        587 (STARTTLS) | 465 (implicit TLS) | 25   (default 587)
//   SMTP_SECURE      "true" for implicit TLS (port 465), else STARTTLS/none (default false)
//   SMTP_USER        auth username                   (optional — omit for open relays)
//   SMTP_PASS        auth password
//   SMTP_TLS_REJECT_UNAUTHORIZED  "false" to allow self-signed certs (default true)
//   MAIL_FROM        From header (e.g. "ASC 3D Takeoff <no-reply@yourdomain.com>")
//
// Design goals for this module:
//   • NEVER silently swallow a failure. If SMTP is not configured, every send logs a loud,
//     actionable warning AND prints the message (so links are still usable in dev). If a
//     send fails, the full transport error is logged. Email is never "disabled" — it always
//     attempts to send when configured.
//   • NEVER crash the app because email failed. send() catches its own errors and returns a
//     result object; callers treat delivery as best-effort.
//   • nodemailer is imported lazily so a missing dependency degrades to console logging with
//     a clear message instead of a boot-time crash.

import { authConfig } from '../auth/auth.config.js';

const RULE = '───────────────────────────────────────────────────────────';

function readConfig() {
  const host = process.env.SMTP_HOST?.trim() || '';
  const port = Number(process.env.SMTP_PORT ?? 587);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const user = process.env.SMTP_USER?.trim() || '';
  const pass = process.env.SMTP_PASS ?? '';
  const from =
    process.env.MAIL_FROM?.trim() ||
    'ASC 3D Takeoff <no-reply@asc-takeoff.local>';
  const rejectUnauthorized = process.env.SMTP_TLS_REJECT_UNAUTHORIZED !== 'false';
  return { host, port, secure, user, pass, from, rejectUnauthorized };
}

export class EmailService {
  constructor(logger = console) {
    this.logger = logger;
    this.config = readConfig();
    this._transportPromise = null;
  }

  /** Whether an SMTP host is configured (i.e. we can actually deliver mail). */
  isConfigured() {
    return Boolean(this.config.host);
  }

  /**
   * Lazily build (and cache) the nodemailer transport. Returns null when SMTP is not
   * configured or nodemailer cannot be loaded — callers then fall back to console logging.
   */
  async _getTransport() {
    if (!this.isConfigured()) return null;
    if (this._transportPromise) return this._transportPromise;

    this._transportPromise = (async () => {
      let nodemailer;
      try {
        nodemailer = (await import('nodemailer')).default;
      } catch (err) {
        this.logger.error(
          '[email] nodemailer is not installed — cannot send email. Run `npm install` in ' +
            '/server and redeploy. Falling back to console logging.',
          err?.message || err
        );
        return null;
      }
      const { host, port, secure, user, pass, rejectUnauthorized } = this.config;
      return nodemailer.createTransport({
        host,
        port,
        secure,
        ...(user ? { auth: { user, pass } } : {}),
        tls: { rejectUnauthorized },
      });
    })();

    return this._transportPromise;
  }

  /**
   * Verify the SMTP connection/credentials. Safe to call at boot — it only logs and never
   * throws, so a bad mail config cannot stop the server from starting.
   */
  async verify() {
    if (!this.isConfigured()) {
      this.logger.warn(
        `[email] SMTP is NOT configured (SMTP_HOST is empty). Password-reset, invitation and ` +
          `notification emails will be LOGGED to the console instead of sent. Set SMTP_HOST, ` +
          `SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM to enable delivery.`
      );
      return false;
    }
    try {
      const transport = await this._getTransport();
      if (!transport) return false;
      await transport.verify();
      this.logger.log(
        `[email] SMTP ready — host=${this.config.host} port=${this.config.port} ` +
          `secure=${this.config.secure} from="${this.config.from}"`
      );
      return true;
    } catch (err) {
      this.logger.error(
        `[email] SMTP verification FAILED for host=${this.config.host}:${this.config.port} — ` +
          `check host/port/credentials/TLS. Emails will be attempted but may fail.`,
        err?.message || err
      );
      return false;
    }
  }

  /**
   * Send one email. Best-effort: returns { delivered, skipped?, error? } and never throws.
   * When SMTP is unconfigured (or nodemailer is missing) the message is logged to the console
   * so links remain usable and the failure is visible.
   * @param {{ to: string, subject: string, html?: string, text?: string }} msg
   */
  async send({ to, subject, html, text }) {
    const transport = await this._getTransport();

    if (!transport) {
      this._logToConsole({ to, subject, text: text || stripHtml(html) });
      return { delivered: false, skipped: true };
    }

    try {
      const info = await transport.sendMail({
        from: this.config.from,
        to,
        subject,
        html,
        text: text || stripHtml(html),
      });
      this.logger.log(`[email] sent "${subject}" → ${to} (messageId=${info.messageId})`);
      return { delivered: true, messageId: info.messageId };
    } catch (err) {
      // Loud, actionable — but non-fatal for the calling flow.
      this.logger.error(
        `[email] FAILED to send "${subject}" → ${to}: ${err?.message || err}`
      );
      this._logToConsole({ to, subject, text: text || stripHtml(html) });
      return { delivered: false, error: err?.message || String(err) };
    }
  }

  _logToConsole({ to, subject, text }) {
    this.logger.log(
      [
        '',
        `📧 ${RULE}`,
        '   EMAIL (not delivered — SMTP unavailable; logged for visibility)',
        `   To:      ${to}`,
        `   Subject: ${subject}`,
        '   ---',
        String(text || '')
          .split('\n')
          .map((l) => `   ${l}`)
          .join('\n'),
        `${RULE}`,
        '',
      ].join('\n')
    );
  }

  // -------------------------------------------------------------------------
  // Templated messages
  // -------------------------------------------------------------------------

  /** Password reset / "set your password" link (forgot-password, admin reset, invite). */
  sendPasswordReset({ email, resetUrl, expiresAt }) {
    const mins = authConfig.passwordReset.ttlMinutes;
    const subject = 'Reset your ASC 3D Takeoff password';
    const text =
      `We received a request to set a new password for your ASC 3D Takeoff account.\n\n` +
      `Open this link to choose a new password (valid for about ${mins} minutes):\n${resetUrl}\n\n` +
      `If you did not request this, you can safely ignore this email — your password will not change.`;
    return this.send({ to: email, subject, html: basicHtml(subject, text, resetUrl, 'Set your password'), text });
  }

  /** Notify a newly created user that their account exists and where to sign in. */
  sendAccountCreated({ email, firstName, loginUrl }) {
    const subject = 'Your ASC 3D Takeoff account is ready';
    const hi = firstName ? `Hi ${firstName},` : 'Hello,';
    const text =
      `${hi}\n\nAn ASC 3D Takeoff account has been created for you (${email}).\n\n` +
      `You can sign in here:\n${loginUrl}\n\n` +
      `Your administrator will share your temporary password (or you'll receive a separate ` +
      `link to set one). For security, please change your password after your first sign-in.`;
    return this.send({ to: email, subject, html: basicHtml(subject, text, loginUrl, 'Sign in'), text });
  }

  /** Invitation email carrying a set-password link. */
  sendInvitation({ email, firstName, inviteUrl, expiresAt }) {
    const mins = authConfig.passwordReset.ttlMinutes;
    const subject = "You've been invited to ASC 3D Takeoff";
    const hi = firstName ? `Hi ${firstName},` : 'Hello,';
    const text =
      `${hi}\n\nYou've been invited to ASC 3D Takeoff. Use the link below to set your ` +
      `password and activate your account (valid for about ${mins} minutes):\n${inviteUrl}\n\n` +
      `If you weren't expecting this invitation, you can ignore this email.`;
    return this.send({ to: email, subject, html: basicHtml(subject, text, inviteUrl, 'Set your password'), text });
  }
}

// --- tiny helpers ------------------------------------------------------------

function stripHtml(html) {
  if (!html) return '';
  return html.replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

/** Minimal, self-contained HTML email (inline styles; no external assets). */
function basicHtml(title, body, ctaUrl, ctaLabel) {
  const paragraphs = String(body)
    .split('\n\n')
    .map((p) => `<p style="margin:0 0 16px;line-height:1.5;color:#334155">${escapeHtml(p).replace(/\n/g, '<br/>')}</p>`)
    .join('');
  const cta =
    ctaUrl && ctaLabel
      ? `<p style="margin:24px 0"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600">${escapeHtml(ctaLabel)}</a></p>`
      : '';
  return `<!doctype html><html><body style="margin:0;background:#f8fafc;padding:24px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif">
    <div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:28px">
      <h1 style="margin:0 0 16px;font-size:18px;color:#0f172a">${escapeHtml(title)}</h1>
      ${paragraphs}
      ${cta}
      <p style="margin:24px 0 0;font-size:12px;color:#94a3b8">ASC 3D Takeoff — Building Assessment Platform</p>
    </div>
  </body></html>`;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const emailService = new EmailService();
export default emailService;
