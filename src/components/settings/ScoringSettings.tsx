'use client';
import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { ScoreBadge } from '@/components/common/ScoreBadge';
import { NumberInput, SaveBar, SettingsBlock, useSettingsSection } from './ChipListEditor';
import { defaultSettings, type ScoringSettings as Scoring } from '@/server/settings-schema';

type WeightKey = keyof Scoring['weights'];
const WEIGHTS: { key: WeightKey; label: string; hint: string }[] = [
  { key: 'role', label: 'Role fit', hint: 'How close the title, level and scope are to your target roles.' },
  { key: 'company', label: 'Company fit', hint: 'Stage, sector, location and traction of the company.' },
  { key: 'signal', label: 'Signal strength', hint: 'Evidence the company is hiring or growing: open roles, hiring statements, funding.' },
  { key: 'timing', label: 'Timing', hint: 'How fresh the evidence is; older opportunities decay.' },
  { key: 'profile', label: 'Profile alignment', hint: 'How well your profile matches (see the Profile tab).' },
];
const BANDS: { score: number; band: string; range: string; label: string; note: string }[] = [
  { score: 95, band: 'exceptional', range: '90–100', label: 'Exceptional', note: 'Rare. Act on these first.' },
  { score: 85, band: 'high', range: '80–89', label: 'High priority', note: 'Strong match with clear evidence.' },
  { score: 75, band: 'worth_pursuing', range: '70–79', label: 'Worth pursuing', note: 'Good match; worth a message or application.' },
  { score: 65, band: 'monitor', range: '60–69', label: 'Monitor', note: 'Keep an eye on it; not yet compelling.' },
  { score: 40, band: 'low', range: 'below 60', label: 'Low priority', note: 'Weak match or thin evidence.' },
];

export function ScoringSettings({ settings, onSaved }: { settings: Scoring; onSaved: (v: Scoring) => void }) {
  const s = useSettingsSection<Scoring>('scoring', settings, onSaved);
  const d = s.draft;
  const total = WEIGHTS.reduce((a, w) => a + d.weights[w.key], 0);
  const eff = (k: WeightKey) => (total > 0 ? (d.weights[k] / total) * 100 : 0);
  const setW = (k: WeightKey, n: number) => s.patch({ weights: { ...d.weights, [k]: Math.min(100, Math.max(0, n)) } });
  const reset = async () => { const def = defaultSettings().scoring; s.setDraft(def); await s.save(def); };

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-line bg-surface-2 px-4 py-3 text-xs text-muted">
        <p><strong className="text-fg">The score is explainable.</strong> Every opportunity has a “Why this score” tab showing each component, what contributed and what held it back. The weights below set how much each component counts. There is no hidden model.</p>
      </div>

      <SettingsBlock title="Component weights" description="Enter any numbers: the backend normalises them so the effective weights always add up to 100.">
        <div className="space-y-3">
          {WEIGHTS.map((w) => (
            <div key={w.key} className="grid items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1.2fr)_6rem_minmax(0,1.6fr)]">
              <div><div className="text-[13px] font-medium">{w.label}</div><div className="text-[11px] text-faint">{w.hint}</div></div>
              <NumberInput label={`${w.label} weight`} min={0} max={100} value={d.weights[w.key]} onChange={(n) => setW(w.key, n)} error={s.err(`weights.${w.key}`)} />
              <div className="flex items-center gap-2" aria-label={`${w.label} effective weight`}>
                <input type="range" min={0} max={100} value={d.weights[w.key]} onChange={(e) => setW(w.key, Number(e.target.value))} aria-label={`${w.label} weight slider`} className="h-1.5 flex-1 accent-[var(--accent)]" />
              </div>
            </div>
          ))}
        </div>
        <div className="rounded-md border border-line p-3" aria-live="polite">
          <div className="mb-2 flex items-baseline justify-between"><h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Effective weights</h4><span className="text-[11px] text-muted tabular">entered total {total}</span></div>
          {total === 0 ? <p className="text-xs text-bad">All weights are zero, so no score can be computed. Give at least one component a weight.</p> : (
            <>
              <div className="flex h-2 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={WEIGHTS.map((w) => `${w.label} ${eff(w.key).toFixed(1)} percent`).join(', ')}>
                {WEIGHTS.map((w, i) => <div key={w.key} style={{ width: `${eff(w.key)}%`, opacity: 1 - i * 0.16 }} className="bg-accent" title={`${w.label} ${eff(w.key).toFixed(1)}%`} />)}
              </div>
              <ul className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-5">
                {WEIGHTS.map((w) => <li key={w.key} className="flex justify-between gap-2 sm:block"><span className="text-muted">{w.label}</span> <span className="font-semibold tabular">{eff(w.key).toFixed(1)}</span></li>)}
              </ul>
            </>
          )}
        </div>
      </SettingsBlock>

      <SettingsBlock title="Thresholds and windows">
        <div className="grid gap-3 sm:grid-cols-3">
          <NumberInput label="Stale after (days)" min={7} max={365} value={d.staleAfterDays} onChange={(n) => s.patch({ staleAfterDays: n })} error={s.err('staleAfterDays')} hint="Opportunities older than this are penalised. 7–365." />
          <NumberInput label="Proactive minimum score" min={0} max={100} value={d.proactiveMinScore} onChange={(n) => s.patch({ proactiveMinScore: n })} error={s.err('proactiveMinScore')} hint="A no-listing opportunity must reach this score to be shown." />
          <NumberInput label="Signal window (days)" min={14} max={365} value={d.signalWindowDays} onChange={(n) => s.patch({ signalWindowDays: n })} error={s.err('signalWindowDays')} hint="How far back signals count. 14–365." />
        </div>
      </SettingsBlock>

      <SettingsBlock title="Score bands" description="Scores are 0–100 and grouped into five bands. Colour is never the only cue: the band name is always shown.">
        <ul className="divide-y divide-line">
          {BANDS.map((b) => (
            <li key={b.band} className="flex items-center gap-3 py-2 text-xs">
              <ScoreBadge score={b.score} band={b.band} size="sm" className="w-12" />
              <span className="w-24 shrink-0 font-medium tabular">{b.range}</span><span className="w-28 shrink-0 font-medium">{b.label}</span><span className="text-muted">{b.note}</span>
            </li>
          ))}
        </ul>
        <p className="text-[11px] text-faint">Changed weights apply the next time opportunities are recalculated (scheduled, or after a company refresh).</p>
      </SettingsBlock>

      <SaveBar dirty={s.dirty} saving={s.saving} onSave={() => void s.save()} onDiscard={s.discard} issues={s.issues} error={s.error}
        extra={<Button onClick={() => void reset()} disabled={s.saving} title="Resets every value on this tab to the defaults and saves"><RotateCcw className="size-3.5" />Reset to defaults</Button>} />
    </div>
  );
}
