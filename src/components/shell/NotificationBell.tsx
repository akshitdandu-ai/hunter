'use client';
import clsx from 'clsx';
import { Bell } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/primitives';
import { api } from '@/lib/client/api';
import { relTime } from '@/lib/client/format';
import { useApi } from '@/lib/client/hooks';

interface Item { id: string; subject: string; body_text: string | null; payload: { opportunityId?: string; score?: number }; created_at: string; read_at: string | null }

/** In-app alert inbox. Polls once a minute; opening an alert marks it read and jumps to the opportunity on the Radar. */
export function NotificationBell() {
  const q = useApi<{ items: Item[]; unread: number }>('/notifications/inbox?limit=15');
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const router = useRouter();
  useEffect(() => { const t = setInterval(() => void q.reload(), 60_000); return () => clearInterval(t); }, [q]);
  useEffect(() => { const f = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); }; window.addEventListener('mousedown', f); return () => window.removeEventListener('mousedown', f); }, []);
  const unread = q.data?.unread ?? 0;
  const go = async (i: Item) => { setOpen(false); await api('/notifications/read', { method: 'POST', body: { ids: [i.id] } }).catch(() => null); void q.reload(); router.push(i.payload.opportunityId ? `/radar?open=${i.payload.opportunityId}` : '/radar'); };
  return (
    <div ref={box} className="relative">
      <Button variant="ghost" size="sm" aria-label={unread ? `Alerts, ${unread} unread` : 'Alerts'} aria-expanded={open} onClick={() => { setOpen((o) => !o); void q.reload(); }} className="relative">
        <Bell className="size-4" />{unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-4 text-accent-fg tabular">{unread > 9 ? '9+' : unread}</span>}
      </Button>
      {open && (
        <div role="dialog" aria-label="Alerts" className="absolute right-0 top-9 z-40 w-80 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-lg border border-line bg-surface shadow-xl">
          <div className="flex items-center justify-between border-b border-line px-3 py-2"><span className="text-xs font-semibold">Alerts</span>
            {unread > 0 && <button className="text-[11px] text-accent hover:underline" onClick={async () => { await api('/notifications/read', { method: 'POST', body: { all: true } }); void q.reload(); }}>Mark all read</button>}</div>
          <div className="max-h-96 overflow-y-auto">
            {!q.data?.items.length && <p className="p-4 text-xs text-muted">No alerts yet. You are alerted once when a tracked opportunity first reaches your alert score (Settings → Notifications).</p>}
            {q.data?.items.map((i) => (
              <button key={i.id} onClick={() => go(i)} className={clsx('block w-full border-b border-line px-3 py-2 text-left last:border-0 hover:bg-surface-2', !i.read_at && 'bg-accent-soft/50')}>
                <div className="flex items-start gap-2"><span className="text-[13px] font-medium leading-snug">{i.subject}</span><span className="ml-auto shrink-0 text-[10px] text-muted">{relTime(i.created_at)}</span></div>
                {i.body_text && <p className="mt-0.5 line-clamp-2 text-[11px] text-muted">{i.body_text}</p>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
