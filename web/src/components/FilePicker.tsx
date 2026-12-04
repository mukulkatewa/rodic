import { useId, useState } from 'react';
import { Paperclip, X } from 'lucide-react';
import { fileSize } from '../lib/format';

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.docx,.xlsx';
const OK_EXT = /\.(pdf|png|jpe?g|docx|xlsx)$/i;
const MAX = 10 * 1024 * 1024;

export function FilePicker({ files, onChange, error, label = 'Attachments (optional)' }: { files: File[]; onChange: (f: File[]) => void; error?: string; label?: string }) {
  const id = useId();
  const [local, setLocal] = useState<string | null>(null);
  const add = (list: FileList | null) => {
    if (!list) return;
    const next = [...files];
    for (const f of Array.from(list)) {
      if (!OK_EXT.test(f.name)) { setLocal(`${f.name}: only PDF, PNG, JPG, DOCX and XLSX are allowed`); continue; }
      if (f.size > MAX) { setLocal(`${f.name} is larger than 10 MB`); continue; }
      if (next.length >= 5) { setLocal('At most 5 files'); break; }
      next.push(f);
      setLocal(null);
    }
    onChange(next);
  };
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium">{label}</p>
      <label htmlFor={id} className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-line bg-paper/50 px-4 py-3 text-muted hover:border-survey hover:text-asphalt">
        <Paperclip className="size-4" />
        Add files: PDF, images, Word or Excel, up to 10 MB each
      </label>
      <input id={id} type="file" multiple accept={ACCEPT} className="sr-only" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      {files.length > 0 && (
        <ul className="mt-2 space-y-1">
          {files.map((f, i) => (
            <li key={i} className="flex items-center justify-between rounded-md bg-paper px-3 py-1.5 text-sm">
              <span className="truncate">{f.name} <span className="text-muted">({fileSize(f.size)})</span></span>
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))} className="rounded p-0.5 hover:bg-asphalt/10"><X className="size-4" /></button>
            </li>
          ))}
        </ul>
      )}
      {(local || error) && <p className="mt-1 text-sm text-hazard" role="alert">{local ?? error}</p>}
    </div>
  );
}
