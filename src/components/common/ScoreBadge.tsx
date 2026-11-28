'use client';
import clsx from 'clsx';
import { BAND_LABEL, bandOf } from '@/lib/client/format';

/** The score, its band and (optionally) a breakdown popover. Colour is never the only signal: the band name is in the label/title. */
export function ScoreBadge({ score, band, size = 'md', showBand = false, className }: { score: number | null | undefined; band?: string | null; size?: 'sm' | 'md' | 'lg'; showBand?: boolean; className?: string }) {
  if (score === null || score === undefined) return <span className="text-xs text-faint" title="Not scored yet">—</span>;
  const b = band ?? bandOf(score);
  const color = `var(--band-${b === 'worth_pursuing' ? 'worth' : b})`;
  return (
    <span className={clsx('inline-flex items-center gap-1.5', className)} title={`${score}/100 — ${BAND_LABEL[b] ?? b}`}>
      <span className={clsx('inline-flex items-center justify-center rounded-md font-semibold tabular text-white', size === 'lg' ? 'h-9 min-w-9 px-2 text-base' : size === 'sm' ? 'h-5 min-w-6 px-1 text-[11px]' : 'h-6 min-w-7 px-1.5 text-[13px]')} style={{ background: color }}>{score}</span>
      {showBand && <span className="text-xs font-medium" style={{ color }}>{BAND_LABEL[b]}</span>}
    </span>
  );
}
