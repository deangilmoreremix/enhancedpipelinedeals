import React, { useState } from 'react';
import { Loader2, Wand2, Globe } from 'lucide-react';
import type { Contact } from '../../types/contact';
import { aiErrorMessage } from '../../services/dealAssistantService';
import * as ai from '../../services/aiFeatures';

/**
 * Contact-level AI actions on the Responses API gateway: lead score (SQL/PQL/MQL), social channel discovery, public web
 * research with cited sources and a nurture automation plan. Read-only: results are shown, nothing is saved on the contact.
 */
export const ContactAIToolkit: React.FC<{ contact: Contact }> = ({ contact }) => {
  const [mode, setMode] = useState<'SQL' | 'PQL' | 'MQL'>('SQL');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lead, setLead] = useState<ai.LeadScore | null>(null);
  const [social, setSocial] = useState<ai.SocialDiscovery | null>(null);
  const [research, setResearch] = useState<{ data: ai.WebResearch | null; citations: Array<{ url: string; title: string | null }> } | null>(null);
  const [plan, setPlan] = useState<ai.AutomationPlan | null>(null);

  const ref: ai.RecordRef = { contactId: contact.id, record: { name: contact.name, title: contact.title, company: contact.company, email: contact.email, industry: contact.industry, status: contact.status, notes: contact.notes } };

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try { await fn(); } catch (e) { setError(aiErrorMessage(e)); } finally { setBusy(null); }
  };

  const Btn: React.FC<{ k: string; label: string; onClick: () => Promise<void> }> = ({ k, label, onClick }) => (
    <button type="button" disabled={busy !== null} onClick={() => void run(k, onClick)} className="inline-flex items-center gap-1 rounded-lg bg-purple-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-purple-700 disabled:opacity-50">
      {busy === k ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}{label}
    </button>
  );

  return (
    <section aria-label="Contact AI toolkit" className="space-y-4 rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <h4 className="flex items-center text-base font-semibold text-gray-900 dark:text-white"><Globe className="mr-2 h-4 w-4 text-purple-500" />AI toolkit</h4>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Qualification mode" value={mode} onChange={(e) => setMode(e.target.value as any)} className="rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-white"><option>SQL</option><option>PQL</option><option>MQL</option></select>
        <Btn k="lead" label="Score lead" onClick={async () => setLead(await ai.scoreLead(ref, mode))} />
        <Btn k="social" label="Find social channels" onClick={async () => setSocial(await ai.discoverSocialChannels(contact.company, undefined))} />
        <Btn k="research" label="Research (web)" onClick={async () => { const r = await ai.webResearch(`Research ${contact.name}${contact.company ? ` at ${contact.company}` : ''} for sales outreach.`, ref); setResearch({ data: r.data, citations: r.citations }); }} />
        <Btn k="plan" label="Nurture plan" onClick={async () => setPlan(await ai.contactAutomation(ref))} />
      </div>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {lead && (
        <div className="text-sm text-gray-800 dark:text-gray-200">
          <p><strong>{Math.round(lead.score)}/100</strong> · {lead.level}</p>
          <ul className="list-disc pl-5">{lead.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
          {lead.next_steps.length > 0 && <p className="mt-1 font-medium">Next steps</p>}
          <ul className="list-disc pl-5">{lead.next_steps.map((r, i) => <li key={i}>{r}</li>)}</ul>
        </div>
      )}
      {social && (
        <div className="text-sm text-gray-800 dark:text-gray-200">
          {Object.entries(social.discoveredChannels ?? {}).length === 0 ? <p>No channels found with enough confidence.</p> : (
            <ul className="space-y-1">{Object.entries(social.discoveredChannels ?? {}).map(([k, v]) => <li key={k}><strong className="capitalize">{k}</strong>: {v.url ? <a className="text-blue-600 underline" href={v.url} target="_blank" rel="noopener noreferrer">{v.handle || v.url}</a> : v.handle} {typeof v.confidence === 'number' ? <span className="text-xs text-gray-500">({Math.round(v.confidence)}% sure)</span> : null}</li>)}</ul>
          )}
          {social.brandedHashtags?.length ? <p className="mt-1 text-xs text-gray-500">{social.brandedHashtags.join(' ')}</p> : null}
        </div>
      )}
      {research && (
        <div className="space-y-2 text-sm text-gray-800 dark:text-gray-200">
          <ul className="list-disc pl-5">{research.data?.findings.map((f, i) => <li key={i}>{f}</li>)}</ul>
          {research.data?.recommendations.length ? <p className="font-medium">Recommendations</p> : null}
          <ul className="list-disc pl-5">{research.data?.recommendations.map((f, i) => <li key={i}>{f}</li>)}</ul>
          {research.citations.length > 0 && <p className="text-xs">Sources: {research.citations.map((c, i) => <a key={i} className="mr-2 text-blue-600 underline" href={c.url} target="_blank" rel="noopener noreferrer">{c.title || c.url}</a>)}</p>}
        </div>
      )}
      {plan && (
        <div className="text-sm text-gray-800 dark:text-gray-200">
          <p><strong>{plan.name}</strong> - {plan.description}</p>
          <ol className="list-decimal pl-5">{plan.steps.map((s, i) => <li key={i}><strong>{s.name}</strong> ({s.type}) - {s.details}{s.waitDays ? ` · wait ${s.waitDays}d` : ''}</li>)}</ol>
        </div>
      )}
    </section>
  );
};

export default ContactAIToolkit;
