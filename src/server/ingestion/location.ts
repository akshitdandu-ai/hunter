import type { Targeting } from '../settings-schema';

export interface LocationInfo {
  locations: string[];
  isRemote: boolean;
  inTarget: boolean;
  remoteIndia: boolean;
  priority: number;
  label: string;
  /** Stable coarse location used in the job dedupe key. */
  bucket: string;
}

const FOREIGN = /\b(east coast|west coast|bay area|silicon valley|midwest|texas|california|florida|new jersey|virginia|nyc|usa|u\.s\.|united states|us-remote|new york|san francisco|seattle|austin|boston|chicago|los angeles|canada|toronto|vancouver|london|united kingdom|uk\b|germany|berlin|france|paris|netherlands|amsterdam|spain|ireland|dublin|singapore|dubai|uae|abu dhabi|saudi|riyadh|australia|sydney|melbourne|philippines|manila|indonesia|jakarta|malaysia|vietnam|brazil|mexico|nigeria|kenya|egypt|emea|apac|latam|europe)\b/i;

export function parseLocation(raw: string | null | undefined, isRemote: boolean, targeting: Targeting, hqCountry?: string | null): LocationInfo {
  const text = (raw ?? '').toLowerCase();
  const hit = (a: string) => new RegExp(`\\b${a.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text);
  const all = targeting.geographies.map((g) => ({ g, aliases: [g.name, ...g.aliases].filter(hit) })).filter((m) => m.aliases.length);
  // "Bengaluru, India" must not also match the catch-all geography: a geography matched only through the bare word "india" is generic.
  const specific = all.filter((m) => !m.aliases.every((a) => a.toLowerCase() === 'india'));
  const matched = (specific.length ? specific : all).map((m) => m.g);
  const mentionsIndia = /\bindia\b|,\s*in\b/.test(text) || matched.length > 0;
  const foreign = FOREIGN.test(text);
  const hqIndia = !hqCountry || targeting.countries.some((c) => c.toLowerCase() === hqCountry.toLowerCase());
  const noInfo = text.trim() === '';
  let inTarget = matched.length > 0 || mentionsIndia || (noInfo && hqIndia) || (isRemote && !foreign && hqIndia);
  if (foreign && !mentionsIndia) inTarget = false;
  const remoteIndia = targeting.includeRemoteIndia && isRemote && (mentionsIndia || (!foreign && hqIndia));
  const priority = Math.max(0, ...matched.map((g) => g.priority));
  const bucket = isRemote && !matched.length ? 'remote' : matched.length ? matched.map((g) => g.name).sort().join('+') : (text.split(/[,/(|-]/)[0].trim() || 'na');
  return {
    locations: matched.length ? matched.map((g) => g.name) : (raw ? [raw.trim()] : []),
    isRemote, inTarget, remoteIndia, priority, bucket,
    label: raw?.trim() || (isRemote ? 'Remote' : 'Unspecified'),
  };
}
