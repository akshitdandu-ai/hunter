'use client';
import clsx from 'clsx';
import { useState } from 'react';
import { PIPELINE_STAGE_LABEL, PIPELINE_STAGE_ORDER, PipelineCard } from './PipelineCard';
import type { Row } from '@/lib/client/types';

/** One column per stage, horizontally scrollable. Cards can be dragged between columns, or moved with the select on each card (keyboard accessible). */
export function PipelineBoard({ records, onOpen, onMove, movingId }: { records: Row[]; onOpen: (r: Row) => void; onMove: (r: Row, stage: string) => void; movingId?: string | null }) {
  const [over, setOver] = useState<string | null>(null);
  return (
    <div role="region" aria-label="Pipeline board, scrolls horizontally" tabIndex={0} className="-mx-4 overflow-x-auto px-4 pb-3 focus-visible:outline-2 focus-visible:outline-accent md:-mx-6 md:px-6">
      <div className="flex w-max gap-3">
        {PIPELINE_STAGE_ORDER.map((stage) => {
          const items = records.filter((r) => r.stage === stage);
          return (
            <section key={stage} aria-labelledby={`col-${stage}`}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(stage); }}
              onDragLeave={() => setOver((o) => (o === stage ? null : o))}
              onDrop={(e) => { e.preventDefault(); setOver(null); const rec = records.find((r) => r.id === e.dataTransfer.getData('text/plain')); if (rec && rec.stage !== stage) onMove(rec, stage); }}
              className={clsx('flex w-64 shrink-0 flex-col rounded-lg border bg-surface-2/60 p-2', over === stage ? 'border-accent' : 'border-line')}>
              <header className="mb-2 flex items-center justify-between px-1">
                <h3 id={`col-${stage}`} className="text-xs font-semibold tracking-wide">{PIPELINE_STAGE_LABEL[stage]}</h3>
                <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] font-medium text-muted tabular" aria-label={`${items.length} records`}>{items.length}</span>
              </header>
              <div className="min-h-16 flex-1 space-y-2">
                {items.map((r) => <PipelineCard key={r.id} record={r} onOpen={onOpen} onMove={onMove} moving={movingId === r.id} />)}
                {items.length === 0 && <p className="px-1 py-3 text-center text-[11px] text-faint">Nothing here</p>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
