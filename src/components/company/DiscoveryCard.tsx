'use client';
import { Check, Eye, MapPin, Sparkles, Star, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, Card } from '@/components/ui/primitives';
import { ScoreBadge } from '@/components/common/ScoreBadge';
import { STAGE_LABEL, fmtDate, hostOf, money, relTime } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';
import { ExtLink, FitFactors, ROUND_LABEL, safeHref } from './CompanyCard';

export type Decision = 'approve' | 'priority' | 'watchlist' | 'reject';

const REC: Record<string, { label: string; tone: 'accent' | 'info' | 'neutral' | 'bad' }> = {
  priority: { label: 'Recommended: Priority', tone: 'accent' }, tracking: { label: 'Recommended: Track', tone: 'info' },
  watchlist: { label: 'Recommended: Watchlist', tone: 'neutral' }, reject: { label: 'Recommended: Reject', tone: 'bad' },
};

/** One company waiting in the review queue. Nothing here is tracked until the user decides. */
export function DiscoveryCard({ company: c, onDecide, busy }: { company: Row; onDecide: (d: Decision) => void; busy?: boolean }) {
  const [open, setOpen] = useState(false);
  const ai = c.data_origin === 'ai_suggested';
  const funding: Row[] = c.funding ?? [];
  const industries: string[] = c.industries ?? [];
  const rec = c.recommended_tracking ? REC[c.recommended_tracking] : null;

  // Source links: explicit discovery sources first, then recent activities that mention the company. Only http(s) URLs are linked.
  const seen = new Set<string>();
  const links: { url: string; label: string }[] = [];
  const add = (url: string | null | undefined, label: string) => { const h = safeHref(url); if (h && !seen.has(h)) { seen.add(h); links.push({ url: h, label }); } };
  for (const s of (c.field_provenance?.discovery_sources ?? []) as Row[]) add(s.url, s.via ? `${String(s.via).replace(/_/g, ' ')} · ${hostOf(s.url)}` : hostOf(s.url));
  for (const s of (c.sources ?? []) as Row[]) add(s.url, s.title ? `${s.title.length > 70 ? `${s.title.slice(0, 70)}…` : s.title}` : hostOf(s.url));
  const hasRealSource = links.length > 0;

  return (
    <Card className="p-4" data-testid="discovery-card">
      <article aria-label={`Review ${c.name}`}>
        <div className="flex items-start gap-3">
          <div className="flex flex-col items-center gap-1">
            <ScoreBadge score={c.fit_score} size="lg" />
            <span className="text-[10px] uppercase tracking-wide text-faint">initial fit</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Link href={`/companies/${c.id}`} className="text-sm font-semibold hover:text-accent">{c.name}</Link>
              {ai && <Badge tone="warn" title="Suggested by an AI model from your targeting settings. It may be wrong or out of date; check the company yourself before approving."><Sparkles className="size-3" aria-hidden />AI-suggested — unverified</Badge>}
              {rec && <Badge tone={rec.tone} title="Derived from the initial fit score. It is a suggestion, not a decision.">{rec.label}</Badge>}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
              {c.website && <ExtLink href={c.website}>{hostOf(c.website) || c.website}</ExtLink>}
              {(c.hq_city || c.hq_country) && <span className="inline-flex items-center gap-1"><MapPin className="size-3" aria-hidden />{[c.hq_city, c.hq_country].filter(Boolean).join(', ')}</span>}
              <span>{STAGE_LABEL[c.stage] ?? c.stage}{c.stage !== 'unknown' && !c.field_provenance?.stage?.verified ? ' (unverified)' : ''}</span>
              <span title={c.created_at}>queued {relTime(c.created_at)}</span>
            </div>
            {industries.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{industries.map((i) => <Badge key={i} tone="accent">{i}</Badge>)}</div>}
          </div>
        </div>

        {c.description && <p className="mt-2.5 text-xs leading-relaxed text-muted">{c.description}{ai && <span className="text-faint"> (AI-written summary, unverified)</span>}</p>}

        <div className="mt-2.5 rounded-md bg-surface-2/60 px-3 py-2 text-[13px]">
          <span className="font-medium">Why it was discovered: </span>
          <span className="text-fg/90">{c.discovery_reason || 'No reason was recorded.'}</span>
          {c.discovered_via && <span className="text-xs text-muted"> · via {String(c.discovered_via).replace(/_/g, ' ')}</span>}
        </div>

        {funding.length > 0 && (
          <div className="mt-2.5">
            <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted">Funding</div>
            <ul className="space-y-1">
              {funding.map((f, i) => (
                <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                  <span className="font-medium">{ROUND_LABEL[f.round] ?? f.round}</span>
                  <span>{f.amount_text || money(f.amount_usd) || 'amount not reported'}</span>
                  {f.investors?.length > 0 && <span className="text-muted">· {f.investors.slice(0, 4).join(', ')}{f.investors.length > 4 ? ` +${f.investors.length - 4}` : ''}</span>}
                  {f.announced_on && <span className="text-muted">· {fmtDate(f.announced_on)}</span>}
                  {f.verified ? <Badge tone="good" title="A cited source states this">verified</Badge> : <Badge tone="warn" title="No source confirms this yet">unverified</Badge>}
                  {f.source_url && <ExtLink href={f.source_url} className="text-[11px]" />}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-2.5 text-xs">
          <span className="font-medium text-muted">Sources: </span>
          {hasRealSource
            ? <ul className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">{links.map((l) => <li key={l.url}><ExtLink href={l.url}>{l.label}</ExtLink></li>)}</ul>
            : <span className="text-muted">{ai ? 'none — an AI model proposed this company; there is no source document to check.' : 'no source link recorded.'}</span>}
        </div>

        <div className="mt-2.5">
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="text-xs text-accent hover:underline">{open ? 'Hide' : 'Show'} fit breakdown</button>
          {open && <div className="mt-1.5"><FitFactors breakdown={c.fit_breakdown} /></div>}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
          <Button size="sm" variant="primary" disabled={busy} onClick={() => onDecide('approve')}><Check className="size-3.5" />Approve (track)</Button>
          <Button size="sm" disabled={busy} onClick={() => onDecide('priority')}><Star className="size-3.5" />Priority</Button>
          <Button size="sm" disabled={busy} onClick={() => onDecide('watchlist')}><Eye className="size-3.5" />Watchlist</Button>
          <Button size="sm" variant="danger" className="ml-auto" disabled={busy} onClick={() => onDecide('reject')}><X className="size-3.5" />Reject</Button>
        </div>
      </article>
    </Card>
  );
}
