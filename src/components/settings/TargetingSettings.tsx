'use client';
import { Plus, Trash2 } from 'lucide-react';
import { Button, Field, Input, Select, Switch } from '@/components/ui/primitives';
import { ChipListEditor, NumberInput, SaveBar, SettingsBlock, ToggleChips, ToggleRow, useSettingsSection } from './ChipListEditor';
import { STAGE_LABEL } from '@/lib/client/format';
import { STAGES } from '@/server/domain';
import type { Targeting } from '@/server/settings-schema';

const stageOptions = STAGES.map((s) => ({ id: s, label: STAGE_LABEL[s] ?? s }));
const PRIORITY_LABEL: Record<number, string> = { 0: '0 · ignore', 1: '1 · low', 2: '2 · medium', 3: '3 · top' };

const TIERS: { key: 'tier1' | 'tier2' | 'tier3' | 'exclude'; label: string; hint: string }[] = [
  { key: 'tier1', label: 'Tier 1 — target roles', hint: 'Exactly the level and scope you want (for example “head of growth”). A match scores highest on role fit.' },
  { key: 'tier2', label: 'Tier 2 — strong adjacent roles', hint: 'Close to your goal but a different title (for example “chief of staff”). Scores well, below tier 1.' },
  { key: 'tier3', label: 'Tier 3 — acceptable roles', hint: 'Worth seeing, but a step away from the target. Scores lower and rarely reaches the high bands.' },
  { key: 'exclude', label: 'Excluded titles', hint: 'Junior or execution roles (for example “sdr”, “intern”). Matching roles are hidden or heavily deprioritised.' },
];

export function TargetingSettings({ settings, onSaved }: { settings: Targeting; onSaved: (v: Targeting) => void }) {
  const s = useSettingsSection<Targeting>('targeting', settings, onSaved);
  const d = s.draft;
  const setGeo = (i: number, p: Partial<Targeting['geographies'][number]>) => s.patch({ geographies: d.geographies.map((g, j) => (j === i ? { ...g, ...p } : g)) });
  return (
    <div className="space-y-4">
      <SettingsBlock title="Geographies" description="Where you would work. Roles and companies are matched against the name and aliases (lower-case city spellings). Higher priority scores higher. Add as many as you need.">
        {d.geographies.length === 0 && <p className="text-xs text-warn">No geographies set, so location will not influence scoring.</p>}
        <ul className="space-y-3">
          {d.geographies.map((g, i) => (
            <li key={i} className="rounded-md border border-line p-3">
              <div className="grid gap-3 sm:grid-cols-[1fr_9rem_auto] sm:items-end">
                <Field label="Name"><Input value={g.name} onChange={(e) => setGeo(i, { name: e.target.value })} /></Field>
                <Field label="Priority"><Select value={String(g.priority)} onChange={(e) => setGeo(i, { priority: Number(e.target.value) })}>{[0, 1, 2, 3].map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}</Select></Field>
                <Button size="sm" variant="ghost" aria-label={`Remove geography ${g.name || i + 1}`} onClick={() => s.patch({ geographies: d.geographies.filter((_, j) => j !== i) })}><Trash2 className="size-3.5" />Remove</Button>
              </div>
              <ChipListEditor className="mt-3" label={`Aliases for ${g.name || 'this geography'}`} value={g.aliases} onChange={(v) => setGeo(i, { aliases: v })} placeholder="Add alias, press Enter" />
            </li>
          ))}
        </ul>
        <Button size="sm" onClick={() => s.patch({ geographies: [...d.geographies, { name: '', aliases: [], priority: 2 }] })}><Plus className="size-3" />Add geography</Button>
        <ChipListEditor label="Countries" value={d.countries} onChange={(v) => s.patch({ countries: v })} hint="Country gate: roles and companies outside these countries are heavily deprioritised." />
        <ToggleRow title="Include remote roles open to India" description="Remote roles that accept candidates in India count as a location match."><Switch checked={d.includeRemoteIndia} onChange={(v) => s.patch({ includeRemoteIndia: v })} label="Include remote India" /></ToggleRow>
      </SettingsBlock>

      <SettingsBlock title="Company stage">
        <ToggleChips label="Stages to track" options={stageOptions} value={d.stages} onChange={(v) => s.patch({ stages: v })} hint="Companies at other stages are scored down." />
        <ToggleChips label="Preferred stages" options={stageOptions} value={d.preferredStages} onChange={(v) => s.patch({ preferredStages: v })} hint="Preferred stages get full stage credit; other tracked stages get partial credit." />
        <ToggleRow title="Include bootstrapped companies" description="Treat self-funded companies as eligible."><Switch checked={d.includeBootstrapped} onChange={(v) => s.patch({ includeBootstrapped: v })} label="Include bootstrapped" /></ToggleRow>
      </SettingsBlock>

      <SettingsBlock title="Roles" description="Role titles are matched in tiers. Matching is on lower-case phrases inside the title.">
        {TIERS.map((t) => <ChipListEditor key={t.key} label={t.label} hint={t.hint} value={d.roleTiers[t.key]} onChange={(v) => s.patch({ roleTiers: { ...d.roleTiers, [t.key]: v } })} />)}
      </SettingsBlock>

      <SettingsBlock title="Company credibility" description="Part of the Company fit score: companies backed by investors you trust score higher on Credibility. Funding alone is never enough.">
        <ChipListEditor label="Credible investors" value={d.credibleInvestors} onChange={(v) => s.patch({ credibleInvestors: v })} hint="Investor names (or fragments) that count toward a company's Credibility score. Matching is case-insensitive and by substring, so 'accel' matches 'Accel Partners'. This is your judgement call, not a ranking of investors." />
      </SettingsBlock>

      <SettingsBlock title="Discovery" description="Used by AI-assisted and search-based discovery to propose companies for your review. Nothing found this way is tracked until you approve it.">
        <ChipListEditor label="Discovery queries" value={d.discoveryQueries} onChange={(v) => s.patch({ discoveryQueries: v })} hint="Phrases describing companies you would like to find." />
        <NumberInput label="Auto-add to watchlist above fit score" min={0} max={100} value={d.autoWatchlistAbove} onChange={(n) => s.patch({ autoWatchlistAbove: n })} error={s.err('autoWatchlistAbove')}
          hint="Discovered companies with a fit score above this are added to the watchlist (never to active tracking). 0 means never add automatically; every company waits for your review." className="max-w-xs" />
      </SettingsBlock>

      <SaveBar dirty={s.dirty} saving={s.saving} onSave={() => void s.save()} onDiscard={s.discard} issues={s.issues} error={s.error} />
    </div>
  );
}
