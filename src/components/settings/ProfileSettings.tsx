'use client';
import { Field, Input, Switch, Textarea } from '@/components/ui/primitives';
import { ChipListEditor, LineListEditor, SaveBar, SettingsBlock, ToggleRow, useSettingsSection } from './ChipListEditor';
import type { Profile } from '@/server/settings-schema';

export function ProfileSettings({ settings, onSaved }: { settings: Profile; onSaved: (v: Profile) => void }) {
  const s = useSettingsSection<Profile>('profile', settings, onSaved);
  const d = s.draft;
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-line bg-surface-2 px-4 py-3 text-xs text-muted">
        <p><strong className="text-fg">Why this matters.</strong> Your profile drives the <em>Profile Alignment</em> part of every opportunity score (skills, industries and prior companies are matched against role and company text). It is also the <strong className="text-fg">only source of facts for outreach drafts</strong>: a draft never claims an achievement, employer or skill that is not written here. Keep it accurate and in your own words.</p>
      </div>

      <SettingsBlock title="About you">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" hint="Used to sign drafts."><Input value={d.name} onChange={(e) => s.patch({ name: e.target.value })} autoComplete="name" /></Field>
          <Field label="Headline" hint="One line describing what you do."><Input value={d.headline} onChange={(e) => s.patch({ headline: e.target.value })} /></Field>
        </div>
        <Field label="Summary" hint="A short paragraph. Drafts may paraphrase this, so avoid anything you would not say to a founder."><Textarea rows={5} value={d.summary} onChange={(e) => s.patch({ summary: e.target.value })} /></Field>
        <ToggleRow title="Founder-facing" description="You are comfortable working directly with founders and leadership. Used for scoring and to choose founder outreach.">
          <Switch checked={d.founderFacing} onChange={(v) => s.patch({ founderFacing: v })} label="Founder-facing" />
        </ToggleRow>
      </SettingsBlock>

      <SettingsBlock title="Experience" description="Concrete things you have done. Outreach can cite these, so write each as a plain factual statement.">
        <LineListEditor label="Experience" value={d.experience} onChange={(v) => s.patch({ experience: v })} addLabel="Add experience" placeholder="Built the outbound motion from zero to 40 customers" />
      </SettingsBlock>

      <SettingsBlock title="Matching keywords" description="Short phrases matched against job descriptions and company descriptions.">
        <ChipListEditor label="Skills" value={d.skills} onChange={(v) => s.patch({ skills: v })} hint="Lower-case phrases work best, for example “outbound” or “zero to one”." />
        <ChipListEditor label="Industries" value={d.industries} onChange={(v) => s.patch({ industries: v })} hint="Sectors you know well. Companies in these sectors score higher on alignment." />
        <ChipListEditor label="Prior companies" value={d.priorCompanies} onChange={(v) => s.patch({ priorCompanies: v })} hint="Employers drafts are allowed to mention." />
      </SettingsBlock>

      <SaveBar dirty={s.dirty} saving={s.saving} onSave={() => void s.save()} onDiscard={s.discard} issues={s.issues} error={s.error} />
    </div>
  );
}
