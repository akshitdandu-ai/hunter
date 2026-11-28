'use client';
import Link from 'next/link';
import { Badge } from '@/components/ui/primitives';
import { ScoreBadge } from '@/components/common/ScoreBadge';
import { STAGE_LABEL, relTime } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';
import { CompanyActions, TrackingBadge } from './CompanyCard';

const TH = 'whitespace-nowrap px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-muted';

/** Dense table view. Scrolls horizontally inside its own container on narrow screens. */
export function CompanyTable({ companies, lists, onChanged }: { companies: Row[]; lists: Row[]; onChanged: () => void }) {
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full min-w-[920px] border-collapse text-[13px]">
        <caption className="sr-only">Companies</caption>
        <thead className="border-b border-line bg-surface-2/60">
          <tr>
            <th scope="col" className={TH}>Company</th><th scope="col" className={TH}>Stage</th><th scope="col" className={TH}>HQ</th><th scope="col" className={TH}>Categories</th>
            <th scope="col" className={TH}>Fit</th><th scope="col" className={`${TH} text-right`}>Open roles</th><th scope="col" className={TH}>Last activity</th><th scope="col" className={TH}>Status</th><th scope="col" className={TH}><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {companies.map((c) => {
            const cats: Row[] = c.categories ?? [];
            return (
              <tr key={c.id} className="hover:bg-surface-2/50" data-testid="company-row">
                <td className="max-w-56 px-3 py-2"><Link href={`/companies/${c.id}`} className="block truncate font-medium hover:text-accent">{c.name}</Link>{c.domain && <div className="truncate text-[11px] text-faint">{c.domain}</div>}</td>
                <td className="whitespace-nowrap px-3 py-2 text-muted">{STAGE_LABEL[c.stage] ?? c.stage}</td>
                <td className="whitespace-nowrap px-3 py-2 text-muted">{c.hq_city ?? '—'}</td>
                <td className="px-3 py-2"><div className="flex max-w-56 flex-wrap gap-1">{cats.length ? <>{cats.slice(0, 2).map((k) => <Badge key={k.id} tone="accent">{k.name}</Badge>)}{cats.length > 2 && <Badge title={cats.slice(2).map((k) => k.name).join(', ')}>+{cats.length - 2}</Badge>}</> : <span className="text-faint">—</span>}</div></td>
                <td className="px-3 py-2"><ScoreBadge score={c.fit_score} size="sm" /></td>
                <td className="px-3 py-2 text-right tabular">{c.open_roles ?? 0}</td>
                <td className="whitespace-nowrap px-3 py-2 text-muted" title={c.last_activity_at ?? ''}>{relTime(c.last_activity_at)}</td>
                <td className="px-3 py-2"><TrackingBadge status={c.tracking_status} /></td>
                <td className="px-3 py-2"><CompanyActions company={c} lists={lists} onChanged={onChanged} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
