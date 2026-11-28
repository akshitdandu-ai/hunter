'use client';
import clsx from 'clsx';
import { Archive, ArchiveRestore, ExternalLink, ListPlus, MapPin, Star, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, Card, Modal, type Tone } from '@/components/ui/primitives';
import { ScoreBadge } from '@/components/common/ScoreBadge';
import { api, ApiError } from '@/lib/client/api';
import { toast } from '@/lib/client/hooks';
import { STAGE_LABEL, hostOf, humanize, relTime } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';

// ───────────────────────── shared helpers (used by the company pages and DiscoveryCard) ─────────────────────────

export const TRACKING_LABEL: Record<string, string> = { pending_review: 'Awaiting review', watchlist: 'Watchlist', tracking: 'Tracking', priority: 'Priority', archived: 'Archived', rejected: 'Rejected' };
export const TRACKING_TONE: Record<string, Tone> = { pending_review: 'warn', watchlist: 'neutral', tracking: 'info', priority: 'accent', archived: 'neutral', rejected: 'bad' };
export const ROUND_LABEL: Record<string, string> = { pre_seed: 'Pre-seed', seed: 'Seed', series_a: 'Series A', series_b: 'Series B', series_c: 'Series C', series_d_plus: 'Series D+', bridge: 'Bridge', debt: 'Debt', grant: 'Grant', accelerator: 'Accelerator', strategic: 'Strategic', unknown: 'Round unknown' };

export function TrackingBadge({ status }: { status: string }) {
  return <Badge tone={TRACKING_TONE[status] ?? 'neutral'}>{TRACKING_LABEL[status] ?? humanize(status)}</Badge>;
}

/** Only ever link to http(s) URLs: scraped/discovered data must not be able to inject javascript: links. */
export const safeHref = (u?: string | null): string | null => { try { if (!u) return null; const p = new URL(u); return p.protocol === 'http:' || p.protocol === 'https:' ? p.toString() : null; } catch { return null; } };

export function ExtLink({ href, children, className }: { href?: string | null; children?: React.ReactNode; className?: string }) {
  const h = safeHref(href);
  if (!h) return null;
  return <a href={h} target="_blank" rel="noopener noreferrer" className={clsx('inline-flex items-center gap-1 text-accent hover:underline', className)}>{children ?? hostOf(h)}<ExternalLink className="size-3 shrink-0" aria-hidden /></a>;
}

export function errText(e: unknown): string {
  if (e instanceof ApiError && e.issues?.length) return `${e.message}: ${e.issues.map((i) => `${i.path || 'input'} ${i.message}`).join('; ')}`;
  return e instanceof Error ? e.message : 'Request failed';
}

/** Why a company got its fit score. Factors flagged `unknown` are shown as "no data (neutral)" so users can see what is NOT known. */
export function FitFactors({ breakdown }: { breakdown: Row | null | undefined }) {
  const factors: Row[] = breakdown?.factors ?? [];
  if (!factors.length) return <p className="text-xs text-muted">No score breakdown yet. Use “Refresh scores” to compute one.</p>;
  const unknown: string[] = breakdown?.unknown ?? factors.filter((f) => f.unknown).map((f) => f.label);
  return (
    <div className="space-y-2" data-testid="fit-factors">
      {breakdown?.summary && <p className="text-xs text-muted">{breakdown.summary}</p>}
      <ul className="divide-y divide-line rounded-md border border-line">
        {factors.map((f, i) => (
          <li key={i} className="flex items-start gap-3 px-3 py-1.5 text-xs">
            <span className="w-14 shrink-0 text-right tabular text-fg">{f.unknown ? '—' : `${f.points}`}<span className="text-faint">/{f.max}</span></span>
            <span className="min-w-0 flex-1"><span className="font-medium">{f.label}</span>{f.note && <span className="text-muted"> — {f.note}</span>}</span>
            {f.unknown && <Badge tone="warn" title="Nothing is known about this factor, so a neutral value was used instead of guessing.">no data (neutral)</Badge>}
          </li>
        ))}
      </ul>
      {unknown.length > 0 && <p className="text-[11px] text-faint">Unknown inputs scored neutrally: {unknown.join(', ')}. The score firms up as data arrives.</p>}
    </div>
  );
}

// ───────────────────────── row actions + list membership ─────────────────────────

export function ListsModal({ open, onClose, company, lists, onChanged }: { open: boolean; onClose: () => void; company: Row; lists: Row[]; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const member = new Set<string>((company.lists ?? []).map((l: Row) => l.id));
  const toggle = async (l: Row) => {
    setBusy(l.id);
    try { await api(`/lists/${l.id}/companies/${company.id}`, { method: member.has(l.id) ? 'DELETE' : 'PUT' }); toast(member.has(l.id) ? `Removed from ${l.name}` : `Added to ${l.name}`, 'success'); onChanged(); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(null); }
  };
  return (
    <Modal open={open} onClose={onClose} title={`Lists for ${company.name}`} width="max-w-sm">
      {lists.length === 0
        ? <p className="text-xs text-muted">You have no lists yet. Create one from the Companies page (“New list”), then add companies to it here.</p>
        : <ul className="space-y-1">{lists.map((l) => (
          <li key={l.id}><label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-surface-2">
            <input type="checkbox" className="size-3.5 accent-accent" checked={member.has(l.id)} disabled={busy === l.id} onChange={() => toggle(l)} />
            <span className="flex-1">{l.name}</span><span className="text-[11px] text-faint tabular">{l.size}</span>
          </label></li>))}</ul>}
      <div className="mt-3 flex justify-end"><Button size="sm" onClick={onClose}>Done</Button></div>
    </Modal>
  );
}

/** Prioritise / archive / remove / lists. Every destructive action asks first. */
export function CompanyActions({ company, lists, onChanged, size = 'sm' }: { company: Row; lists: Row[]; onChanged: () => void; size?: 'sm' | 'md' }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [listsOpen, setListsOpen] = useState(false);
  const prio = company.tracking_status === 'priority';
  const archived = company.tracking_status === 'archived';
  const setStatus = async (key: string, tracking_status: string, msg: string) => {
    setBusy(key);
    try { await api(`/companies/${company.id}`, { method: 'PATCH', body: { tracking_status } }); toast(msg, 'success'); onChanged(); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(null); }
  };
  const remove = async () => {
    if (!window.confirm(`Permanently delete ${company.name}? This also deletes its jobs, signals, contacts and opportunities. This cannot be undone.`)) return;
    setBusy('delete');
    try { await api(`/companies/${company.id}`, { method: 'DELETE' }); toast(`${company.name} deleted`, 'success'); onChanged(); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(null); }
  };
  return (
    <div className="flex items-center gap-1">
      <Button size={size} variant="ghost" aria-pressed={prio} aria-label={prio ? `Remove priority from ${company.name}` : `Prioritise ${company.name}`} title={prio ? 'Priority — click to set back to Tracking' : 'Mark as priority'} loading={busy === 'prio'} onClick={() => setStatus('prio', prio ? 'tracking' : 'priority', prio ? 'Set to Tracking' : 'Marked as priority')}><Star className={clsx('size-3.5', prio && 'fill-current text-accent')} /></Button>
      <Button size={size} variant="ghost" aria-label={`Add ${company.name} to a list`} title="Lists" onClick={() => setListsOpen(true)}><ListPlus className="size-3.5" /></Button>
      <Button size={size} variant="ghost" aria-label={archived ? `Restore ${company.name}` : `Archive ${company.name}`} title={archived ? 'Restore to Tracking' : 'Archive'} loading={busy === 'archive'} onClick={() => setStatus('archive', archived ? 'tracking' : 'archived', archived ? 'Restored to Tracking' : 'Archived')}>{archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}</Button>
      <Button size={size} variant="ghost" aria-label={`Delete ${company.name}`} title="Delete permanently" loading={busy === 'delete'} onClick={remove} className="hover:text-bad"><Trash2 className="size-3.5" /></Button>
      {listsOpen && <ListsModal open onClose={() => setListsOpen(false)} company={company} lists={lists} onChanged={onChanged} />}
    </div>
  );
}

// ───────────────────────── the card ─────────────────────────

export function CompanyCard({ company: c, lists, onChanged }: { company: Row; lists: Row[]; onChanged: () => void }) {
  const cats: Row[] = c.categories ?? [];
  const mine: Row[] = c.lists ?? [];
  return (
    <Card className="flex flex-col p-3.5" data-testid="company-card">
      <div className="flex items-start gap-3">
        <ScoreBadge score={c.fit_score} size="lg" />
        <div className="min-w-0 flex-1">
          <Link href={`/companies/${c.id}`} className="block truncate text-sm font-semibold hover:text-accent">{c.name}</Link>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
            <span>{STAGE_LABEL[c.stage] ?? c.stage}</span>
            {c.hq_city && <span className="inline-flex items-center gap-0.5"><MapPin className="size-3" aria-hidden />{c.hq_city}</span>}
            {c.website && <span>{hostOf(c.website)}</span>}
          </div>
        </div>
        <TrackingBadge status={c.tracking_status} />
      </div>
      {c.description && <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted">{c.description}</p>}
      {(cats.length > 0 || mine.length > 0) && (
        <div className="mt-2 flex flex-wrap gap-1">
          {cats.map((k) => <Badge key={k.id} tone="accent">{k.name}</Badge>)}
          {mine.map((l) => <Badge key={l.id}>{l.name}</Badge>)}
        </div>
      )}
      <div className="mt-3 flex items-center gap-3 border-t border-line pt-2 text-xs text-muted">
        <span><span className="font-medium tabular text-fg">{c.open_roles ?? 0}</span> open role{c.open_roles === 1 ? '' : 's'}</span>
        <span title={c.last_activity_at ?? ''}>Activity {relTime(c.last_activity_at)}</span>
        <div className="ml-auto"><CompanyActions company={c} lists={lists} onChanged={onChanged} /></div>
      </div>
    </Card>
  );
}
