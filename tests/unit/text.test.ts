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
