'use client';
import { AlertTriangle, FlaskConical } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Toaster } from '@/components/ui/primitives';
import { useApi } from '@/lib/client/hooks';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

export function AppShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const sys = useApi<{ worker: { alive: boolean }; demo: boolean; ai: { configured: boolean; provider: string } }>('/system');
  const radar = useApi<{ counts: { review_queue: number } }>('/radar');
  const alive = sys.data?.worker.alive;
  return (
    <div className="min-h-screen md:grid md:grid-cols-[208px_1fr]">
      <aside className="sticky top-0 hidden h-screen border-r border-line bg-surface md:block"><Sidebar badges={{ '/discover': radar.data?.counts.review_queue }} /></aside>
      {open && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <div className="relative h-full w-60 bg-surface shadow-xl"><Sidebar badges={{ '/discover': radar.data?.counts.review_queue }} onNavigate={() => setOpen(false)} /></div>
        </div>
      )}
      <div className="min-w-0">
        <Topbar onMenu={() => setOpen(true)} workerAlive={alive} />
        {sys.data?.demo && (
          <div className="flex items-center gap-2 border-b border-warn/30 bg-warn-soft px-4 py-1.5 text-xs text-warn" role="status">
            <FlaskConical className="size-3.5" /> Demo data is loaded — fictional companies marked “(Demo)”. <Link href="/settings?tab=data" className="font-medium underline">Remove it in Settings</Link>
          </div>
        )}
        {alive === false && (
          <div className="flex items-center gap-2 border-b border-line bg-surface-2 px-4 py-1.5 text-xs text-muted" role="status">
            <AlertTriangle className="size-3.5 text-warn" /> The background scheduler is not running, so scheduled collection is <strong className="text-fg">not active</strong>. You can still run sources manually. <Link href="/settings?tab=automation" className="font-medium text-accent underline">Details</Link>
          </div>
        )}
        <main className="mx-auto max-w-[1400px] px-4 py-5 md:px-6">{children}</main>
      </div>
      <Toaster />
    </div>
  );
}
