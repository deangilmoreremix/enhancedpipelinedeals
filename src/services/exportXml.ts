/**
 * Small XML serializer for exports: valid element names (sanitised from field keys / labels), escaped text and
 * attributes, no dependencies.
 */

/** A leaf element with attributes, e.g. a custom field `<tier label="Customer tier">Gold</tier>`. */
export class XmlField {
  constructor(public readonly value: unknown, public readonly attrs: Record<string, string> = {}) {}
}

export const xmlEscape = (value: unknown): string =>
  String(value ?? '')
    // characters that are illegal in XML 1.0 documents
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** A legal XML element name from an arbitrary key: invalid characters become '_', a leading digit/punctuation is prefixed. */
export function xmlName(key: string): string {
  let n = String(key ?? '').trim().replace(/[^A-Za-z0-9_.-]+/g, '_');
  if (!n || !/^[A-Za-z_]/.test(n)) n = `f_${n}`;
  if (/^xml/i.test(n)) n = `_${n}`; // names starting with "xml" are reserved
  return n || 'field';
}

/** Sanitised, unique element names for a list of keys (collisions get _2, _3 ...). */
export function uniqueXmlNames(keys: string[], reserved: Iterable<string> = []): string[] {
  const used = new Set(reserved);
  return keys.map(k => {
    const base = xmlName(k);
    let name = base;
    for (let i = 2; used.has(name); i++) name = `${base}_${i}`;
    used.add(name);
    return name;
  });
}

const singular = (n: string): string => (/ies$/.test(n) ? n.replace(/ies$/, 'y') : n.replace(/s$/, ''));

const attrString = (attrs: Record<string, string>): string =>
  Object.entries(attrs).map(([k, v]) => ` ${xmlName(k)}="${xmlEscape(v)}"`).join('');

/** Serialise nested plain objects / arrays / XmlField leaves; arrays repeat the singular of their name. */
export function toXml(obj: unknown, rootName = 'root'): string {
  const convert = (value: unknown, rawName: string, indent: string): string => {
    if (value === null || value === undefined) return '';
    const name = xmlName(rawName);
    if (value instanceof XmlField) {
      return `${indent}<${name}${attrString(value.attrs)}>${xmlEscape(value.value)}</${name}>\n`;
    }
    if (Array.isArray(value)) return value.map(item => convert(item, singular(rawName), indent)).join('');
    if (value instanceof Date) return `${indent}<${name}>${xmlEscape(value.toISOString())}</${name}>\n`;
    if (typeof value === 'object') {
      let xml = `${indent}<${name}>\n`;
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) xml += convert(v, k, indent + '  ');
      return `${xml}${indent}</${name}>\n`;
    }
    return `${indent}<${name}>${xmlEscape(value)}</${name}>\n`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n${convert(obj, rootName, '')}`;
}
