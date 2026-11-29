jest.mock('../lib/core/supabaseClient', () => ({ isSupabaseConfigured: false, supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));
jest.mock('../config/demoMode', () => ({ isDemoMode: () => true }));

const mockAutoTable = jest.fn();
const mockPdfCtor = jest.fn();
jest.mock('jspdf-autotable', () => ({ __esModule: true, default: (...a: unknown[]) => mockAutoTable(...a) }));
jest.mock('jspdf', () => ({
  __esModule: true,
  default: function JsPdf(this: any, opts: unknown) {
    mockPdfCtor(opts);
    this.setFontSize = jest.fn();
    this.text = jest.fn();
    this.output = jest.fn(() => 'data:application/pdf;base64,FAKE');
  },
}));

import type { Company, Deal } from '../types';
import type { DealFieldDefinition } from '../types/customFields';
import { exportService } from '../services/exportService';
import { toXml, xmlName, uniqueXmlNames, xmlEscape } from '../services/exportXml';

const def = (o: Partial<DealFieldDefinition> & Pick<DealFieldDefinition, 'key' | 'type'>, position = 0): DealFieldDefinition => ({
  id: `def-${o.key}`, label: o.key, options: [], position, groupName: null, isActive: true, entityType: 'deal', ...o,
});
const deal = (id: string, o: Partial<Deal> = {}): Deal => ({
  id, title: `Deal ${id}`, company: 'Acme', contact: 'Ada', value: 2000, stage: 'qualification', probability: 50, priority: 'low',
  createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-02T00:00:00Z'), ...o,
});
const defs = [
  def({ key: 'tier', label: 'Customer <tier> & "co"', type: 'text' }, 0),
  def({ key: '2nd region', label: 'Region', type: 'text' }, 1),
  def({ key: 'weighted', label: 'Weighted value', type: 'formula', config: { formula: '{value} * {probability} / 100' } }, 2),
  def({ key: 'old', label: 'Old', type: 'text', isActive: false }, 3),
];

const parse = (xml: string) => {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  return doc;
};

beforeEach(() => { mockAutoTable.mockClear(); mockPdfCtor.mockClear(); });

describe('xml helpers', () => {
  it('sanitises names and escapes text', () => {
    expect(xmlName('2nd region')).toBe('f_2nd_region');
    expect(xmlName('a/b c')).toBe('a_b_c');
    expect(xmlName('xmlThing')).toBe('_xmlThing');
    expect(xmlName('')).toBe('f_');
    expect(uniqueXmlNames(['a b', 'a_b', 'a b'])).toEqual(['a_b', 'a_b_2', 'a_b_3']);
    expect(xmlEscape(`<a href="x">&'</a>\u0001`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
    expect(toXml({ companies: [{ n: 1 }] }, 'root')).toContain('<company>');
  });
});

describe('deals XML with custom fields', () => {
  it('is well formed, one element per active definition, escaped, computed values', async () => {
    const xml = await exportService.exportDeals(
      [deal('1', { title: 'A & B <c>', customFields: { tier: 'He said "hi" & <left>', '2nd region': "O'Brien", old: 'hidden' } })],
      { format: 'xml', customFieldDefs: defs },
    );
    const doc = parse(xml);
    const cf = doc.getElementsByTagName('customFields')[0];
    expect(Array.from(cf.children).map(e => e.tagName)).toEqual(['tier', 'f_2nd_region', 'weighted']);
    expect(cf.children[0].textContent).toBe('He said "hi" & <left>');
    expect(cf.children[0].getAttribute('label')).toBe('Customer <tier> & "co"');
    expect(cf.children[1].textContent).toBe("O'Brien");
    expect(cf.children[2].textContent).toBe('1000');
    expect(doc.getElementsByTagName('title')[0].textContent).toBe('A & B <c>');
    expect(xml).not.toContain('hidden');
    expect(xml).toContain('He said &quot;hi&quot; &amp; &lt;left&gt;');
  });

  it('omits customFields without definitions', async () => {
    const doc = parse(await exportService.exportDeals([deal('1')], { format: 'xml', customFieldDefs: [] }));
    expect(doc.getElementsByTagName('customFields')).toHaveLength(0);
  });
});

describe('deals PDF with custom fields', () => {
  it('passes the custom headers and values to autoTable, landscape above 6 columns', async () => {
    const out = await exportService.exportDeals([deal('1', { customFields: { tier: 'Gold' } })], { format: 'pdf', customFieldDefs: defs });
    expect(out).toBe('data:application/pdf;base64,FAKE');
    expect(mockPdfCtor).toHaveBeenCalledWith({ orientation: 'landscape' });
    const opts = mockAutoTable.mock.calls[0][1];
    expect(opts.head[0]).toEqual(['Title', 'Company', 'Contact', 'Value', 'Stage', 'Probability', 'Customer <tier> & "co"', 'Region', 'Weighted value']);
    expect(opts.body[0].slice(-3)).toEqual(['Gold', '', '1000']);
    expect(opts.horizontalPageBreak).toBeUndefined();
  });

  it('stays portrait with no custom fields and paginates very wide tables column-wise', async () => {
    await exportService.exportDeals([deal('1')], { format: 'pdf', customFieldDefs: [] });
    expect(mockPdfCtor).toHaveBeenLastCalledWith({ orientation: 'portrait' });
    const many = Array.from({ length: 10 }, (_, i) => def({ key: `f${i}`, label: `F${i}`, type: 'text' }, i));
    await exportService.exportDeals([deal('1')], { format: 'pdf', customFieldDefs: many });
    const opts = mockAutoTable.mock.calls[1][1];
    expect(opts.horizontalPageBreak).toBe(true);
    expect(opts.head[0]).toHaveLength(16);
  });
});

describe('companies XML / PDF with custom + rollup fields', () => {
  const cdefs = [
    def({ key: 'tier', label: 'Tier', type: 'text', entityType: 'company' }, 0),
    def({ key: 'open', label: 'Open value', type: 'rollup', config: { metric: 'open_deal_value' }, entityType: 'company' }, 1),
  ];
  const company = { id: 'c1', name: 'Acme & Sons', customFields: { tier: '<A>' }, createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z') } as Company;
  const rollups = new Map([['c1', { companyId: 'c1', openDealCount: 1, openDealValue: 7500, wonDealValue: 0, contactCount: 0, lastActivity: null }]]);

  it('XML parses and has the custom elements', async () => {
    const doc = parse(await exportService.exportCompanies([company], { format: 'xml', customFieldDefs: cdefs, rollups }));
    expect(doc.getElementsByTagName('company')).toHaveLength(1);
    expect(doc.getElementsByTagName('name')[0].textContent).toBe('Acme & Sons');
    expect(doc.getElementsByTagName('tier')[0].textContent).toBe('<A>');
    expect(doc.getElementsByTagName('open')[0].textContent).toBe('7500');
  });

  it('PDF is built with the custom headers', async () => {
    await exportService.exportCompanies([company], { format: 'pdf', customFieldDefs: cdefs, rollups });
    const opts = mockAutoTable.mock.calls[0][1];
    expect(opts.head[0]).toEqual(['Name', 'Industry', 'Domain', 'Size', 'Phone', 'Tier', 'Open value']);
    expect(opts.body[0].slice(-2)).toEqual(['<A>', '7500']);
    expect(mockPdfCtor).toHaveBeenCalledWith({ orientation: 'landscape' });
  });
});
