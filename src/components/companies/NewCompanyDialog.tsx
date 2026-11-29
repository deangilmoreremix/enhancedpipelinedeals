import React, { useEffect, useId, useState } from 'react';
import { Modal } from '../ui/Modal';
import { BTN, BTN_PRIMARY, CONTROL } from '../ui/buttonStyles';
import { findDuplicateCompanies, type DuplicateHit } from '../../services/companyMergeService';

export interface NewCompanyDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** Creates the company; reject to keep the dialog open with the message. */
  onCreate: (name: string, domain: string) => Promise<void>;
}

/** Name (+ optional domain). A possible duplicate is warned about first; "Create anyway" proceeds (never blocks). */
export const NewCompanyDialog: React.FC<NewCompanyDialogProps> = ({ isOpen, onClose, onCreate }) => {
  const nameId = useId();
  const domainId = useId();
  const [name, setName] = useState('');
  const [domain, setDomain] = useState('');
  const [hits, setHits] = useState<DuplicateHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (isOpen) { setName(''); setDomain(''); setHits(null); setError(null); setBusy(false); } }, [isOpen]);

  const create = async () => {
    setBusy(true); setError(null);
    try { await onCreate(name.trim(), domain.trim()); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not create the company'); }
    finally { setBusy(false); }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    if (hits === null) {
      setBusy(true); setError(null);
      let found: DuplicateHit[] = [];
      try { found = await findDuplicateCompanies(name.trim(), domain.trim() || null); } catch { found = []; }
      setBusy(false);
      if (found.length > 0) { setHits(found); return; }
    }
    await create();
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="New company">
      <form onSubmit={e => void submit(e)} className="space-y-4">
        <div>
          <label htmlFor={nameId} className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-200">Company name</label>
          <input id={nameId} value={name} onChange={e => { setName(e.target.value); setHits(null); }} required autoFocus className={`${CONTROL} w-full`} />
        </div>
        <div>
          <label htmlFor={domainId} className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-200">Website domain (optional)</label>
          <input id={domainId} value={domain} onChange={e => { setDomain(e.target.value); setHits(null); }} placeholder="example.com" className={`${CONTROL} w-full`} />
        </div>
        {hits && hits.length > 0 && (
          <div role="alert" data-testid="duplicate-warning" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200">
            Possible duplicate: {hits.map(h => `${h.name} (same ${h.reason})`).join(', ')}.
          </div>
        )}
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={BTN} onClick={onClose}>Cancel</button>
          <button type="submit" className={BTN_PRIMARY} disabled={busy || !name.trim()}>
            {busy ? 'Working...' : hits && hits.length > 0 ? 'Create anyway' : 'Create company'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default NewCompanyDialog;
