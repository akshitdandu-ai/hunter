'use client';
import { useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { Badge, Button, Modal, Textarea } from '@/components/ui/primitives';
import { api } from '@/lib/client/api';
import { toast } from '@/lib/client/hooks';
import { errText } from './CompanyCard';

interface Report { created: number; skippedDuplicates: number; errors: { row: number; message: number | string }[]; ids: string[] }
const MAX = 5_000_000;

export function CsvImportModal({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: () => void }) {
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const reset = () => { setCsv(''); setFileName(null); setReport(null); setError(null); if (fileRef.current) fileRef.current.value = ''; };
  const close = () => { reset(); onClose(); };

  const onFile = async (file?: File) => {
    if (!file) return;
    setError(null);
    if (file.size > MAX) { setError('That file is larger than 5 MB. Split it into smaller files.'); return; }
    try { setCsv(await file.text()); setFileName(file.name); setReport(null); } catch { setError('Could not read that file.'); }
  };

  const run = async () => {
    setError(null);
    if (!csv.trim()) { setError('Choose a CSV file or paste CSV text first.'); return; }
    setBusy(true);
    try {
      const r = await api<Report>('/companies/import', { method: 'POST', body: { csv } });
      setReport(r);
      if (r.created) { toast(`Imported ${r.created} compan${r.created === 1 ? 'y' : 'ies'}`, 'success'); onImported(); }
    } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={close} title="Import companies from CSV" width="max-w-2xl">
      <div className="space-y-3">
        <div className="rounded-md border border-line bg-surface-2/50 px-3 py-2 text-xs text-muted">
          <p>The first row must be a header. <strong className="text-fg">name</strong> is required. Accepted columns: <code className="text-fg">name</code>, <code className="text-fg">website</code>, <code className="text-fg">city</code>, <code className="text-fg">stage</code>, <code className="text-fg">industry</code>, <code className="text-fg">list</code>, <code className="text-fg">notes</code>, <code className="text-fg">careers_url</code>, <code className="text-fg">linkedin_url</code>. Other columns are ignored.</p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
            <li><code>industry</code> and <code>list</code> may hold several values separated by <code>;</code> or <code>|</code>. Industries must match an existing category name; otherwise the classifier suggests categories. Unknown lists are created.</li>
            <li><code>stage</code> accepts e.g. Seed, Series A, Series B, Series C, Bootstrapped.</li>
            <li>Companies that already exist (same website, name or a very similar name) are skipped, never overwritten.</li>
          </ul>
        </div>
        {error && <div role="alert" className="rounded-md border border-bad/30 bg-bad-soft px-3 py-2 text-xs text-bad">{error}</div>}
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileRef} id="csv-file" type="file" accept=".csv,text/csv,text/plain" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
          <label htmlFor="csv-file" className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-[13px] font-medium hover:bg-surface-2 focus-within:outline-2"><FileUp className="size-3.5" />Choose CSV file</label>
          <span className="text-xs text-muted">{fileName ?? 'or paste CSV text below'}</span>
        </div>
        <label className="block space-y-1"><span className="text-xs font-medium text-muted">CSV text</span>
          <Textarea rows={8} value={csv} onChange={(e) => { setCsv(e.target.value); setFileName(null); setReport(null); }} placeholder={'name,website,city,stage,industry,list\nAcme,acme.com,Bengaluru,Seed,SaaS,Dream list'} className="font-mono text-xs" spellCheck={false} />
        </label>
        {report && (
          <div className="space-y-2 rounded-md border border-line px-3 py-2.5" role="status" data-testid="import-report">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge tone={report.created ? 'good' : 'neutral'}>{report.created} created</Badge>
              <Badge>{report.skippedDuplicates} duplicate{report.skippedDuplicates === 1 ? '' : 's'} skipped</Badge>
              <Badge tone={report.errors.length ? 'bad' : 'neutral'}>{report.errors.length} error{report.errors.length === 1 ? '' : 's'}</Badge>
            </div>
            {report.errors.length > 0 && (
              <ul className="max-h-40 space-y-0.5 overflow-y-auto text-xs text-bad">
                {report.errors.map((e, i) => <li key={i}>{e.row > 0 ? `Row ${e.row}: ` : ''}{String(e.message)}</li>)}
              </ul>
            )}
            {report.created > 0 && <p className="text-[11px] text-faint">Fit scores are computed from the data you gave; nothing is looked up until you run “Enrich from website” on a company or the scheduled collection runs.</p>}
          </div>
        )}
        <div className="flex justify-end gap-2"><Button onClick={close}>{report ? 'Close' : 'Cancel'}</Button><Button variant="primary" loading={busy} onClick={run}>Import</Button></div>
      </div>
    </Modal>
  );
}
