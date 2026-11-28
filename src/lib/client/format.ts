export function relTime(d?: string | Date | null): string {
  if (!d) return '—';
  const t = new Date(d).getTime();
  if (Number.isNaN(t)) return '—';
  const s = Math.round((Date.now() - t) / 1000);
  const f = s < 0;
  const a = Math.abs(s);
  const u = a < 60 ? `${a}s` : a < 3600 ? `${Math.round(a / 60)}m` : a < 86400 ? `${Math.round(a / 3600)}h` : a < 86400 * 45 ? `${Math.round(a / 86400)}d` : `${Math.round(a / (86400 * 30))}mo`;
  return f ? `in ${u}` : `${u} ago`;
}
export const fmtDate = (d?: string | Date | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const fmtDateTime = (d?: string | Date | null) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const humanize = (s?: string | null) => (s ? s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '');
export const pct = (n?: number | null) => (n === null || n === undefined ? '—' : `${Math.round(n * 100)}%`);
export const hostOf = (u?: string | null) => { try { return u ? new URL(u).host.replace(/^www\./, '') : ''; } catch { return ''; } };
export const money = (usd?: number | string | null) => { const n = Number(usd); if (!n) return null; return n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${+(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}K`; };
export const STAGE_LABEL: Record<string, string> = { pre_seed: 'Pre-seed', seed: 'Seed', series_a: 'Series A', series_b: 'Series B', series_c_plus: 'Series C+', bootstrapped: 'Bootstrapped', public: 'Public', acquired: 'Acquired', unknown: 'Stage unknown' };
export const BAND_LABEL: Record<string, string> = { exceptional: 'Exceptional', high: 'High priority', worth_pursuing: 'Worth pursuing', monitor: 'Monitor', low: 'Low priority' };
export const EVIDENCE_LABEL: Record<string, string> = { confirmed_open_role: 'Confirmed open role', explicit_hiring_intent: 'Explicit hiring intent', strong_inferred: 'Strong inferred', speculative: 'Speculative' };
export const bandOf = (n: number) => (n >= 90 ? 'exceptional' : n >= 80 ? 'high' : n >= 70 ? 'worth_pursuing' : n >= 60 ? 'monitor' : 'low');
export const SIGNAL_LABEL: Record<string, string> = {
  open_gtm_role: 'Open GTM role', hiring_commercial_leadership: 'Hiring commercial leadership', hiring_growth_leadership: 'Hiring growth leadership', hiring_chief_of_staff: "Hiring Chief of Staff", building_sales_team: 'Building sales team',
  building_marketing_team: 'Building marketing team', multiple_commercial_roles: 'Multiple commercial roles', hiring_new_market: 'Hiring for new market', founder_hiring_intent: 'Founder hiring intent', founder_expansion_intent: 'Founder expansion intent',
  founder_gtm_challenge: 'Founder GTM challenge', funding_seed: 'Seed funding', funding_series_a: 'Series A', funding_series_b: 'Series B', funding_series_c_plus: 'Series C+', funding_strategic: 'Strategic investment', accelerator: 'Accelerator',
  product_launch: 'Product launch', new_vertical: 'New vertical', market_expansion: 'Market expansion', customer_win: 'Customer win', partnership: 'Partnership', growth_milestone: 'Growth milestone', acquisition: 'Acquisition',
  new_gtm_leader: 'New GTM leader', new_ceo: 'New CEO', leadership_change: 'Leadership change', layoffs: 'Layoffs', shutdown: 'Shutdown', restructuring: 'Restructuring', financial_difficulty: 'Financial difficulty',
  leadership_departure: 'Leadership departure', hiring_freeze: 'Hiring freeze', product_discontinued: 'Product discontinued', funding_setback: 'Funding setback',
};
export const signalLabel = (t?: string | null) => (t ? SIGNAL_LABEL[t] ?? humanize(t) : '');
