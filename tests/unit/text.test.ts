import { describe, expect, it } from 'vitest';
import { canonicalUrl, domainOf, jaccard, normalizeCompanyName, normalizeTitle, stripHtml, titleFingerprint, tokens } from '@/server/lib/text';

describe('text utils', () => {
  it('normalises company names', () => {
    expect(normalizeCompanyName('Dcluttr Technologies Pvt. Ltd.')).toBe('dcluttr');
    expect(normalizeCompanyName('GobbleCube')).toBe('gobblecube');
    expect(normalizeCompanyName('Acme Labs Inc.')).toBe('acme');
    expect(normalizeCompanyName('Zepto & Co')).toBe('zepto and');
  });
  it('extracts domains', () => {
    expect(domainOf('https://www.Example.com/careers?x=1')).toBe('example.com');
    expect(domainOf('example.io')).toBe('example.io');
    expect(domainOf('not a url')).toBeNull();
    expect(domainOf(null)).toBeNull();
  });
  it('canonicalises URLs by dropping tracking, fragments, www and trailing slashes', () => {
    const a = canonicalUrl('https://www.site.com/a/b/?utm_source=x&id=2#frag');
    const b = canonicalUrl('https://site.com/a/b?id=2&fbclid=zz');
    expect(a).toBe(b);
    expect(a).toBe('https://site.com/a/b?id=2');
  });
  it('title fingerprints ignore order, case and stopwords', () => {
    expect(titleFingerprint('Acme raises $5M in Series A')).toBe(titleFingerprint('Series A: Acme Raises $5M'));
    expect(jaccard(tokens('Acme raises Series A funding'), tokens('Acme raises Series A round'))).toBeGreaterThan(0.5);
  });
  it('normalises job titles', () => {
    expect(normalizeTitle('Head of Growth (Remote) - Bangalore')).toBe('head of growth bangalore');
  });
  it('strips html', () => {
    expect(stripHtml('<p>Hello&nbsp;<b>world</b></p><ul><li>one</li></ul><script>x()</script>')).toBe('Hello world\n• one');
  });
});

import { normalizeDbUrl, env } from '@/server/env';
describe('database URL resolution (Vercel–Supabase integration)', () => {
  it('strips the non-standard supa= pooler parameter and keeps the rest', () => {
    const u = normalizeDbUrl('postgres://u:p@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=require&supa=base-pooler.x');
    expect(u).not.toContain('supa=');
    expect(u).toContain('sslmode=require');
    expect(u).toContain(':6543/postgres');
    expect(normalizeDbUrl('')).toBe('');
    expect(normalizeDbUrl('not a url')).toBe('not a url');
  });
  it('prefers DATABASE_URL, then POSTGRES_URL, then POSTGRES_URL_NON_POOLING', () => {
    const save = { ...process.env };
    try {
      delete process.env.DATABASE_URL; delete process.env.POSTGRES_URL; delete process.env.POSTGRES_URL_NON_POOLING;
      expect(env.databaseUrl).toBe('');
      process.env.POSTGRES_URL_NON_POOLING = 'postgres://a@h/direct';
      expect(env.databaseUrl).toBe('postgres://a@h/direct');
      process.env.POSTGRES_URL = 'postgres://a@h/pooled?supa=x';
      expect(env.databaseUrl).toBe('postgres://a@h/pooled');
      process.env.DATABASE_URL = 'postgres://a@h/explicit';
      expect(env.databaseUrl).toBe('postgres://a@h/explicit');
    } finally { process.env = save; }
  });
});
