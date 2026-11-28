'use client';
import clsx from 'clsx';
import { Activity, Briefcase, Building2, Compass, Radar, Send, Settings, Users } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export const NAV = [
  { href: '/radar', label: 'Radar', icon: Radar },
  { href: '/companies', label: 'Companies', icon: Building2 },
  { href: '/discover', label: 'Discover', icon: Compass },
  { href: '/activity', label: 'Activity', icon: Activity },
  { href: '/jobs', label: 'Jobs', icon: Briefcase },
  { href: '/people', label: 'People', icon: Users },
  { href: '/outreach', label: 'Outreach', icon: Send },
  { href: '/settings', label: 'Settings', icon: Settings },
] as const;

export function Sidebar({ badges = {}, onNavigate }: { badges?: Record<string, number | undefined>; onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex h-full flex-col gap-1 p-3">
      <Link href="/radar" onClick={onNavigate} className="mb-3 flex items-center gap-2 px-2 py-1.5">
        <span className="grid size-6 place-items-center rounded-md bg-accent text-accent-fg"><Radar className="size-4" /></span>
        <span className="text-sm font-semibold tracking-tight">GTM Radar</span>
      </Link>
      {NAV.map(({ href, label, icon: Icon }) => {
        const on = path === href || path.startsWith(`${href}/`);
        const n = badges[href];
        return (
          <Link key={href} href={href} onClick={onNavigate} aria-current={on ? 'page' : undefined}
            className={clsx('flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors', on ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-surface-2 hover:text-fg')}>
            <Icon className="size-4" />{label}
            {!!n && <span className="ml-auto rounded-full bg-accent px-1.5 text-[10px] font-semibold leading-4 text-accent-fg tabular">{n}</span>}
          </Link>
        );
      })}
      <div className="mt-auto px-2 py-2 text-[11px] leading-snug text-faint">Private. Single user.<br />Nothing is ever sent automatically.</div>
    </nav>
  );
}
