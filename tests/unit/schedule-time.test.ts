import { describe, expect, it } from 'vitest';
import { nextDigestTime, zonedToUtc } from '@/server/services/scheduler';
import { parseLocation } from '@/server/ingestion/location';
import { defaultSettings } from '@/server/settings-schema';

const base = { digestTime: '08:00', timezone: 'Asia/Kolkata', frequency: 'daily' as const };

describe('digest scheduling', () => {
  it('08:00 IST is 02:30 UTC', () => {
    expect(zonedToUtc(2026, 11, 28, 8, 0, 'Asia/Kolkata').toISOString()).toBe('2026-11-28T02:30:00.000Z');
  });
  it('picks later today if the time has not passed, otherwise tomorrow', () => {
    expect(nextDigestTime(new Date('2026-11-28T01:00:00Z'), base).toISOString()).toBe('2026-11-28T02:30:00.000Z');
    expect(nextDigestTime(new Date('2026-11-28T03:00:00Z'), base).toISOString()).toBe('2026-11-29T02:30:00.000Z');
  });
  it('is strictly after the reference instant', () => {
    expect(nextDigestTime(new Date('2026-11-28T02:30:00Z'), base).toISOString()).toBe('2026-11-29T02:30:00.000Z');
  });
  it('weekdays skips the weekend (28 Nov 2026 is a Saturday)', () => {
    expect(nextDigestTime(new Date('2026-11-28T03:00:00Z'), { ...base, frequency: 'weekdays' }).toISOString()).toBe('2026-11-30T02:30:00.000Z');
  });
  it('weekly fires on Mondays', () => {
    expect(nextDigestTime(new Date('2026-11-30T03:00:00Z'), { ...base, frequency: 'weekly' }).toISOString()).toBe('2026-12-07T02:30:00.000Z');
  });
  it('handles DST zones: 08:00 New York is 13:00Z in winter and 12:00Z in summer', () => {
    expect(zonedToUtc(2026, 1, 15, 8, 0, 'America/New_York').toISOString()).toBe('2026-01-15T13:00:00.000Z');
    expect(zonedToUtc(2026, 7, 15, 8, 0, 'America/New_York').toISOString()).toBe('2026-07-15T12:00:00.000Z');
  });
});

describe('location parsing', () => {
  const t = defaultSettings().targeting;
  it('maps aliases to hubs and does not double-count the generic "India"', () => {
    const l = parseLocation('Bengaluru, India', false, t);
    expect(l.locations).toEqual(['Bangalore']);
    expect(l.bucket).toBe('Bangalore');
    expect(l.inTarget).toBe(true);
    expect(parseLocation('Gurugram', false, t).locations).toEqual(['Gurgaon']);
  });
  it('treats generic India as in-target with lowest priority', () => {
    const l = parseLocation('India', false, t);
    expect(l.inTarget).toBe(true);
    expect(l.priority).toBe(1);
  });
  it('rejects foreign-only locations but accepts multi-city lists that include India', () => {
    expect(parseLocation('London, United Kingdom', false, t).inTarget).toBe(false);
    expect(parseLocation('New York, NY', false, t).inTarget).toBe(false);
    expect(parseLocation('Bengaluru / London', false, t).inTarget).toBe(true);
  });
  it('remote: India-based company or India mentioned → remote India; foreign remote → not', () => {
    expect(parseLocation('Remote', true, t, 'India').remoteIndia).toBe(true);
    expect(parseLocation('Remote - India', true, t, null).remoteIndia).toBe(true);
    expect(parseLocation('Remote - US', true, t, 'United States').remoteIndia).toBe(false);
    expect(parseLocation('Remote (Europe)', true, t, 'India').inTarget).toBe(false);
  });
  it('missing location falls back to the HQ country', () => {
    expect(parseLocation(null, false, t, 'India').inTarget).toBe(true);
    expect(parseLocation(null, false, t, 'United States').inTarget).toBe(false);
  });
});

describe('location parsing — US regions seen on live boards', () => {
  const t = defaultSettings().targeting;
  it('"East Coast" and similar are not treated as India via the HQ fallback', () => {
    for (const l of ['East Coast', 'West Coast', 'Bay Area', 'NYC', 'Texas']) expect(parseLocation(l, false, t, 'India').inTarget, l).toBe(false);
  });
});
