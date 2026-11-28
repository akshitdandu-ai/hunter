import nodemailer from 'nodemailer';
import { env } from '../env';

export interface EmailMessage { to: string; subject: string; html: string; text: string }
export interface EmailResult { ok: boolean; provider: string; id?: string; error?: string; skipped?: boolean }
export interface EmailProvider { name: string; available(): boolean; send(m: EmailMessage): Promise<EmailResult> }

export const resendProvider: EmailProvider = {
  name: 'resend',
  available: () => !!env.resendKey,
  async send(m) {
    const base = process.env.RESEND_BASE_URL || 'https://api.resend.com';
    try {
      const res = await fetch(`${base}/emails`, {
        method: 'POST', headers: { authorization: `Bearer ${env.resendKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: env.emailFrom, to: [m.to], subject: m.subject, html: m.html, text: m.text }), signal: AbortSignal.timeout(20_000),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, provider: 'resend', error: `HTTP ${res.status}: ${(body as { message?: string }).message ?? JSON.stringify(body).slice(0, 200)}` };
      return { ok: true, provider: 'resend', id: (body as { id?: string }).id };
    } catch (e) { return { ok: false, provider: 'resend', error: e instanceof Error ? e.message : String(e) }; }
  },
};

export const smtpProvider: EmailProvider = {
  name: 'smtp',
  available: () => !!env.smtpUrl,
  async send(m) {
    try {
      const t = nodemailer.createTransport(env.smtpUrl);
      const info = await t.sendMail({ from: env.emailFrom, to: m.to, subject: m.subject, html: m.html, text: m.text });
      return { ok: true, provider: 'smtp', id: info.messageId };
    } catch (e) { return { ok: false, provider: 'smtp', error: e instanceof Error ? e.message : String(e) }; }
  },
};

export function pickEmailProvider(pref: 'auto' | 'resend' | 'smtp' | 'none'): EmailProvider | null {
  if (pref === 'none') return null;
  if (pref === 'resend') return resendProvider.available() ? resendProvider : null;
  if (pref === 'smtp') return smtpProvider.available() ? smtpProvider : null;
  if (resendProvider.available()) return resendProvider;
  if (smtpProvider.available()) return smtpProvider;
  return null;
}
