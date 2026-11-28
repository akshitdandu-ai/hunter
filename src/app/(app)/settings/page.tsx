'use client';
import { Tabs } from '@/components/ui/primitives';
import { ErrorState, LoadingState } from '@/components/common/states';
import { AutomationSettings } from '@/components/settings/AutomationSettings';
import { DataSettings } from '@/components/settings/DataSettings';
import { NotificationSettings } from '@/components/settings/NotificationSettings';
import { ProfileSettings } from '@/components/settings/ProfileSettings';
import { ScoringSettings } from '@/components/settings/ScoringSettings';
import { SourcesSettings } from '@/components/settings/SourcesSettings';
import { TargetingSettings } from '@/components/settings/TargetingSettings';
import { TaxonomySettings } from '@/components/settings/TaxonomySettings';
import { useApi, useUrlState } from '@/lib/client/hooks';
import type { AllSettings } from '@/server/settings-schema';

const TABS = [
  { id: 'profile', label: 'Profile' }, { id: 'targeting', label: 'Targeting' }, { id: 'scoring', label: 'Scoring' }, { id: 'sources', label: 'Sources' },
  { id: 'automation', label: 'Automation' }, { id: 'notifications', label: 'Notifications' }, { id: 'taxonomy', label: 'Categories & lists' }, { id: 'data', label: 'Data & AI' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export default function SettingsPage() {
  const url = useUrlState();
  const raw = url.get('tab');
  const tab: TabId = (TABS.find((t) => t.id === raw)?.id ?? 'profile') as TabId;
  const q = useApi<AllSettings>('/settings');
  const d = q.data;
  /** Keep the shared copy in step with what was just saved so switching tabs shows saved values. */
  const saved = <K extends keyof AllSettings>(key: K) => (v: AllSettings[K]) => { if (q.data) q.setData({ ...q.data, [key]: v }); };

  const needsSettings = tab !== 'sources' && tab !== 'taxonomy';
  return (
    <div className="space-y-5">
      <div><h1 className="text-lg font-semibold tracking-tight">Settings</h1><p className="text-xs text-muted">Your profile, targeting, scoring, data sources and automation. Changes apply to future scoring and collection.</p></div>
      <Tabs value={tab} onChange={(t) => url.set({ tab: t === 'profile' ? '' : t })} tabs={TABS.map((t) => ({ id: t.id, label: t.label }))} />
      <div className="max-w-5xl">
        {needsSettings && q.loading && !d && <LoadingState rows={5} />}
        {needsSettings && q.error && !d && <ErrorState error={q.error} onRetry={q.reload} />}
        {tab === 'profile' && d && <ProfileSettings settings={d.profile} onSaved={saved('profile')} />}
        {tab === 'targeting' && d && <TargetingSettings settings={d.targeting} onSaved={saved('targeting')} />}
        {tab === 'scoring' && d && <ScoringSettings settings={d.scoring} onSaved={saved('scoring')} />}
        {tab === 'sources' && <SourcesSettings />}
        {tab === 'automation' && d && <AutomationSettings settings={d.schedules} onSaved={saved('schedules')} />}
        {tab === 'notifications' && d && <NotificationSettings settings={d.notifications} onSaved={saved('notifications')} />}
        {tab === 'taxonomy' && <TaxonomySettings />}
        {tab === 'data' && d && <DataSettings settings={d.ai} onSaved={saved('ai')} />}
      </div>
    </div>
  );
}
