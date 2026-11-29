import React, { useEffect, useRef, useState } from 'react';
import { Columns3 } from 'lucide-react';
import { BTN } from '../ui/buttonStyles';
import type { DealFieldDefinition } from '../../types/customFields';
import { BUILTIN_COLUMNS, customColumnKey, type ColumnKey } from './companyColumns';

export interface ColumnChooserProps {
  visible: ColumnKey[];
  customDefs: DealFieldDefinition[];
  onChange: (next: ColumnKey[]) => void;
}

/** Popover with a checkbox per column (built-in + one per active custom field). Name is always shown. */
export const ColumnChooser: React.FC<ColumnChooserProps> = ({ visible, customDefs, onChange }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const toggle = (key: ColumnKey) => onChange(visible.includes(key) ? visible.filter(k => k !== key) : [...visible, key]);
  const items: Array<{ key: ColumnKey; label: string; locked?: boolean }> = [
    ...BUILTIN_COLUMNS.map(c => ({ key: c.key as ColumnKey, label: c.label, locked: c.key === 'name' })),
    ...customDefs.map(d => ({ key: customColumnKey(d.key) as ColumnKey, label: d.label })),
  ];

  return (
    <div ref={ref} className="relative">
      <button type="button" className={BTN} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <Columns3 className="h-4 w-4" aria-hidden />Columns
      </button>
      {open && (
        <div role="group" aria-label="Choose columns" className="absolute right-0 z-30 mt-1 max-h-80 w-60 overflow-y-auto rounded-lg border border-gray-200 bg-white p-2 shadow-lg dark:border-gray-700 dark:bg-gray-800">
          {items.map(it => (
            <label key={it.key} className="flex items-center gap-2 rounded px-2 py-1 text-sm text-gray-800 hover:bg-gray-50 dark:text-gray-100 dark:hover:bg-gray-700">
              <input
                type="checkbox" className="h-4 w-4 rounded border-gray-300 text-blue-600 dark:border-gray-600"
                checked={it.locked || visible.includes(it.key)} disabled={it.locked} onChange={() => toggle(it.key)}
              />
              <span className="truncate">{it.label}</span>
            </label>
          ))}
          {customDefs.length === 0 && <p className="px-2 py-1 text-xs text-gray-500 dark:text-gray-400">No custom company fields yet.</p>}
        </div>
      )}
    </div>
  );
};

export default ColumnChooser;
