'use client';
import clsx from 'clsx';
import { AlertTriangle, Inbox } from 'lucide-react';
import { Button } from '@/components/ui/primitives';

export function LoadingState({ rows = 4, className, label = 'Loading' }: { rows?: number; className?: string; label?: string }) {
  return (
    <div className={clsx('space-y-2', className)} role="status" aria-label={label}>
      {Array.from({ length: rows }).map((_, i) => <div key={i} className="skeleton h-16 w-full" style={{ opacity: 1 - i * 0.15 }} />)}
    </div>
  );
}

export function ErrorState({ error, onRetry, className }: { error: string; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" className={clsx('flex items-start gap-3 rounded-lg border border-bad/30 bg-bad-soft p-4 text-bad', className)}>
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1"><div className="text-[13px] font-medium">Something went wrong</div><div className="mt-0.5 break-words text-xs opacity-90">{error}</div></div>
      {onRetry && <Button size="sm" onClick={onRetry}>Retry</Button>}
    </div>
  );
}

export function EmptyState({ title, body, action, icon, className }: { title: string; body?: React.ReactNode; action?: React.ReactNode; icon?: React.ReactNode; className?: string }) {
  return (
    <div className={clsx('flex flex-col items-center rounded-lg border border-dashed border-line-strong px-6 py-10 text-center', className)}>
      <div className="mb-2 text-faint">{icon ?? <Inbox className="size-6" />}</div>
      <div className="text-sm font-medium">{title}</div>
      {body && <div className="mt-1 max-w-md text-xs leading-relaxed text-muted">{body}</div>}
      {action && <div className="mt-3 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
