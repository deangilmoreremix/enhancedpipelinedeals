import React, { useEffect, useMemo } from 'react';
import { useDealStore } from '../../store/dealStore';
import { useContactStore } from '../../store/contactStore';
import type { Deal } from '../../types';
import type { Contact } from '../../types/contact';

const SELECT_STYLE: React.CSSProperties = { width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e0', fontSize: 13, background: '#fff' };

interface PickerProps<T> {
  label: string;
  value: string;
  onChange: (id: string, record: T | undefined) => void;
  testId?: string;
}

/** Pick one of the user's deals (loaded from the deal store) instead of typing a UUID. */
export const DealPicker: React.FC<PickerProps<Deal>> = ({ label, value, onChange, testId }) => {
  const deals = useDealStore(s => s.deals);
  const fetchDeals = useDealStore(s => s.fetchDeals);
  useEffect(() => { if (Object.keys(useDealStore.getState().deals).length === 0) void fetchDeals(); }, [fetchDeals]);
  const list = useMemo(() => Object.values(deals).sort((a, b) => (a.title || a.company || '').localeCompare(b.title || b.company || '')), [deals]);
  return (
    <label style={{ display: 'block', fontSize: 12, fontWeight: 500 }}>
      {label}
      <select data-testid={testId} aria-label={label} value={value} onChange={e => onChange(e.target.value, deals[e.target.value])} style={{ ...SELECT_STYLE, marginTop: 4 }}>
        <option value="">Select a deal…</option>
        {list.map(d => <option key={d.id} value={d.id}>{d.title || d.company}{d.company && d.title ? ` — ${d.company}` : ''}</option>)}
      </select>
    </label>
  );
};

/** Pick one of the user's contacts (loaded from the contact store) instead of typing a UUID. */
export const ContactPicker: React.FC<PickerProps<Contact>> = ({ label, value, onChange, testId }) => {
  const contacts = useContactStore(s => s.contacts);
  const fetchContacts = useContactStore(s => s.fetchContacts);
  useEffect(() => { if (useContactStore.getState().contacts.length === 0) void fetchContacts(); }, [fetchContacts]);
  const sorted = useMemo(() => [...contacts].sort((a, b) => (a.name || '').localeCompare(b.name || '')), [contacts]);
  return (
    <label style={{ display: 'block', fontSize: 12, fontWeight: 500 }}>
      {label}
      <select data-testid={testId} aria-label={label} value={value} onChange={e => onChange(e.target.value, contacts.find(c => c.id === e.target.value))} style={{ ...SELECT_STYLE, marginTop: 4 }}>
        <option value="">Select a contact…</option>
        {sorted.map(c => <option key={c.id} value={c.id}>{c.name}{c.company ? ` — ${c.company}` : ''}</option>)}
      </select>
    </label>
  );
};
