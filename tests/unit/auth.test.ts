import { beforeEach, describe, expect, it } from 'vitest';
import { authConfig, checkPassword, cookieFromHeader, recordFailure, resetThrottle, sameOrigin, signSession, throttleState, verifySession } from '@/server/auth';

const SECRET = 'x'.repeat(40);
beforeEach(() => { process.env.SESSION_SECRET = SECRET; process.env.APP_PASSWORD = 'correct horse'; delete process.env.AUTH_DISABLED; resetThrottle(); });

describe('sessions', () => {
  it('round-trips a signed session', async () => { expect(await verifySession(await signSession())).toBe(true); });
  it('rejects tampered payloads and signatures', async () => {
    const t = await signSession(); const [p, s] = t.split('.');
    expect(await verifySession(`${p}x.${s}`)).toBe(false);
    // flip the FIRST signature character (changing trailing base64 bits can decode to identical bytes, which made this test flaky)
    expect(await verifySession(`${p}.${s[0] === 'A' ? 'B' : 'A'}${s.slice(1)}`)).toBe(false);
    expect(await verifySession(`${p}.${s.slice(0, -4)}`)).toBe(false);
    expect(await verifySession('garbage')).toBe(false);
    expect(await verifySession(undefined)).toBe(false);
  });
  it('rejects expired sessions and tokens signed with another secret', async () => {
    const old = await signSession(Date.now() - 20 * 86_400_000);
    expect(await verifySession(old)).toBe(false);
    const t = await signSession();
    process.env.SESSION_SECRET = 'y'.repeat(40);
    expect(await verifySession(t)).toBe(false);
  });
  it('refuses to verify anything when the secret is too short', async () => {
    const t = await signSession();
    process.env.SESSION_SECRET = 'short';
    expect(await verifySession(t)).toBe(false);
  });
});

describe('password + config', () => {
  it('checks the password in constant-time style and rejects empty when unset', async () => {
    expect(await checkPassword('correct horse')).toBe(true);
    expect(await checkPassword('correct hors')).toBe(false);
    expect(await checkPassword('')).toBe(false);
    process.env.APP_PASSWORD = '';
    expect(await checkPassword('')).toBe(false);
  });
  it('requires explicit configuration; AUTH_DISABLED never works in production', () => {
    expect(authConfig()).toEqual({ ok: true, disabled: false });
    process.env.APP_PASSWORD = '';
    expect(authConfig().ok).toBe(false);
    process.env.APP_PASSWORD = 'p'; process.env.SESSION_SECRET = 'short';
    expect(authConfig().ok).toBe(false);
    process.env.AUTH_DISABLED = 'true';
    expect(authConfig()).toEqual({ ok: true, disabled: true });
    const prev = process.env.NODE_ENV; (process.env as Record<string, string>).NODE_ENV = 'production';
    expect(authConfig().ok).toBe(false);
    (process.env as Record<string, string>).NODE_ENV = prev!;
  });
});

describe('login throttling and CSRF', () => {
  it('blocks an IP after repeated failures within the window', () => {
    for (let i = 0; i < 8; i++) recordFailure('1.2.3.4');
    expect(throttleState('1.2.3.4').blocked).toBe(true);
    expect(throttleState('5.6.7.8').blocked).toBe(false);
    expect(throttleState('1.2.3.4', Date.now() + 16 * 60_000).blocked).toBe(false);
  });
  it('parses cookies', () => { expect(cookieFromHeader('a=1; gtmr_session=abc.def; b=2')).toBe('abc.def'); expect(cookieFromHeader(null)).toBeUndefined(); });
  it('same-origin check blocks cross-origin mutations only', () => {
    const mk = (method: string, origin?: string) => new Request('http://app.test/api/x', { method, headers: { host: 'app.test', ...(origin ? { origin } : {}) } });
    expect(sameOrigin(mk('POST', 'http://app.test'))).toBe(true);
    expect(sameOrigin(mk('POST', 'https://evil.test'))).toBe(false);
    expect(sameOrigin(mk('GET', 'https://evil.test'))).toBe(true);
    expect(sameOrigin(mk('DELETE'))).toBe(true);
  });
});
