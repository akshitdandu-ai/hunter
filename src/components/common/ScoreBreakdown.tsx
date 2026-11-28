'use client';
import { Badge } from '@/components/ui/primitives';

interface Factor { label: string; points: number; max?: number; note?: string }
interface Component { key: string; label: string; points: number; max: number; reason: string; factors: Factor[] }
interface Adj { key: string; label: string; points: number; reason: string }
export interface Breakdown { components: Component[]; adjustments: Adj[]; cap?: { value: number; reason: string } | null; confidence?: number }

/** Shows exactly why something got its score: five weighted components, each with its factors, then any negative adjustments or cap. */
export function ScoreBreakdown({ breakdown, score }: { breakdown: Breakdown; score: number }) {
  return (
    <div className="space-y-3" data-testid="score-breakdown">
      {breakdown.components.map((c) => (
        <details key={c.key} className="group rounded-md border border-line" open={false}>
          <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-2">
            <span className="w-32 shrink-0 text-[13px] font-medium">{c.label}</span>
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2"><span className="block h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (c.points / (c.max || 1)) * 100)}%` }} /></span>
            <span className="w-14 shrink-0 text-right text-xs tabular text-muted">{c.points}/{c.max}</span>
          </summary>
          <div className="space-y-1.5 border-t border-line px-3 py-2 text-xs">
            <p className="text-muted">{c.reason}</p>
            {c.factors.map((f, i) => (
              <div key={i} className="flex gap-2"><span className="w-12 shrink-0 text-right tabular text-fg">{f.points >= 0 ? '+' : ''}{f.points}{f.max !== undefined ? `/${f.max}` : ''}</span><span className="min-w-0"><span className="font-medium">{f.label}</span>{f.note && <span className="text-muted"> — {f.note}</span>}</span></div>
            ))}
          </div>
        </details>
      ))}
      {breakdown.adjustments.length > 0 && (
        <div className="rounded-md border border-bad/30 bg-bad-soft/40 px-3 py-2">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-bad">Negative adjustments</div>
          {breakdown.adjustments.map((a) => (
            <div key={a.key} className="flex gap-2 py-0.5 text-xs"><span className="w-12 shrink-0 text-right tabular text-bad">{a.points}</span><span><span className="font-medium">{a.label}</span><span className="text-muted"> — {a.reason}</span></span></div>
          ))}
        </div>
      )}
      {breakdown.cap && <div className="text-xs text-muted">Score capped at <strong className="text-fg">{breakdown.cap.value}</strong>: {breakdown.cap.reason}.</div>}
      <div className="flex items-center gap-2 text-xs text-muted">Final <Badge tone="accent">{score}/100</Badge>{breakdown.confidence !== undefined && <span>· model confidence {Math.round(breakdown.confidence * 100)}%</span>}<span>· scores are integers and bands are coarse on purpose; do not read precision into a 1-point difference.</span></div>
    </div>
  );
}
