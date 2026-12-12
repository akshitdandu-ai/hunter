'use client';
import { LogOut, Menu, Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, Dot } from '@/components/ui/primitives';
import { api } from '@/lib/client/api';
import { GlobalSearch } from './GlobalSearch';
import { NotificationBell } from './NotificationBell';

export function Topbar({ onMenu, workerAlive }: { onMenu: () => void; workerAlive?: boolean }) {
  const [dark, setDark] = useState(false);
  useEffect(() => { setDark(document.documentElement.getAttribute('data-theme') === 'dark' || (!document.documentElement.getAttribute('data-theme') && matchMedia('(prefers-color-scheme: dark)').matches)); }, []);
  const toggle = () => {
    const next = dark ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('gtmr-theme', next); } catch { /* private mode */ }
    setDark(!dark);
  };
  const logout = async () => { await api('/auth/logout', { method: 'POST', body: {} }).catch(() => null); location.href = '/login'; };
  return (
    <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-line bg-bg/90 px-3 backdrop-blur">
      <Button variant="ghost" size="sm" className="md:hidden" onClick={onMenu} aria-label="Open menu"><Menu className="size-4" /></Button>
      <GlobalSearch />
      <div className="ml-auto flex items-center gap-1.5">
        {workerAlive !== undefined && (
          <span className="hidden items-center gap-1.5 rounded-md px-2 text-[11px] text-muted sm:inline-flex" title={workerAlive ? 'Scheduler is running' : 'No scheduler running — scheduled collection is not active'}>
            <Dot tone={workerAlive ? 'good' : 'warn'} />{workerAlive ? 'Scheduler running' : 'Scheduler offline'}
          </span>
        )}
        <NotificationBell />
        <Button variant="ghost" size="sm" onClick={toggle} aria-label="Toggle theme">{dark ? <Sun className="size-4" /> : <Moon className="size-4" />}</Button>
        <Button variant="ghost" size="sm" onClick={logout} aria-label="Sign out"><LogOut className="size-4" /></Button>
      </div>
    </header>
  );
}
