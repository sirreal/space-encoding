// Unicode Character Database lookups over the compact data in /data.
import { hex, isNoncharacter, isSurrogate } from './encode.js';

export const GC = {
  Uppercase_Letter: 'Lu', Lowercase_Letter: 'Ll', Titlecase_Letter: 'Lt', Modifier_Letter: 'Lm', Other_Letter: 'Lo',
  Nonspacing_Mark: 'Mn', Spacing_Mark: 'Mc', Enclosing_Mark: 'Me',
  Decimal_Number: 'Nd', Letter_Number: 'Nl', Other_Number: 'No',
  Connector_Punctuation: 'Pc', Dash_Punctuation: 'Pd', Open_Punctuation: 'Ps', Close_Punctuation: 'Pe',
  Initial_Punctuation: 'Pi', Final_Punctuation: 'Pf', Other_Punctuation: 'Po',
  Math_Symbol: 'Sm', Currency_Symbol: 'Sc', Modifier_Symbol: 'Sk', Other_Symbol: 'So',
  Space_Separator: 'Zs', Line_Separator: 'Zl', Paragraph_Separator: 'Zp',
  Control: 'Cc', Format: 'Cf', Surrogate: 'Cs', Private_Use: 'Co', Unassigned: 'Cn',
};

const L = ['G', 'GG', 'N', 'D', 'DD', 'R', 'M', 'B', 'BB', 'S', 'SS', '', 'J', 'JJ', 'C', 'K', 'T', 'P', 'H'];
const V = ['A', 'AE', 'YA', 'YAE', 'EO', 'E', 'YEO', 'YE', 'O', 'WA', 'WAE', 'OE', 'YO', 'U', 'WEO', 'WE', 'WI', 'YU', 'EU', 'YI', 'I'];
const T = ['', 'G', 'GG', 'GS', 'N', 'NJ', 'NH', 'D', 'L', 'LG', 'LM', 'LB', 'LS', 'LT', 'LP', 'LH', 'M', 'B', 'BS', 'S', 'SS', 'NG', 'J', 'C', 'K', 'T', 'P', 'H'];

function hangulName(cp) {
  const s = cp - 0xAC00;
  return 'HANGUL SYLLABLE ' + L[Math.floor(s / 588)] + V[Math.floor((s % 588) / 28)] + T[s % 28];
}

// Binary search in a flat [start, end, value, start, end, value, ...] array.
function findRun(flat, cp, stride = 3) {
  let lo = 0, hi = flat.length / stride - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, s = flat[mid * stride], e = flat[mid * stride + 1];
    if (cp < s) hi = mid - 1; else if (cp > e) lo = mid + 1; else return mid;
  }
  return -1;
}

export class UCD {
  constructor(ucd, namesText) {
    this.version = ucd.version;
    this.data = ucd;
    this.names = new Map();
    this.list = []; // [cp, name] for search
    for (const line of namesText.split('\n')) {
      if (!line) continue;
      const k = line.indexOf(';');
      const cp = parseInt(line.slice(0, k), 16), name = line.slice(k + 1);
      this.names.set(cp, name);
      this.list.push([cp, name]);
    }
    // Aliases are searchable too.
    this.aliasList = [];
    for (const [h, list] of Object.entries(ucd.aliases)) for (const [, a] of list) this.aliasList.push([parseInt(h, 16), a]);
    this.blocks = ucd.blocks.map(([start, end, name]) => ({ start, end, name }));
    this.blockFlat = ucd.blocks.flatMap(([s, e], i) => [s, e, i]);
    this.props = Object.entries(ucd.props);
  }

  rawName(cp) {
    const n = this.names.get(cp);
    if (n) return n;
    if (cp >= 0xAC00 && cp <= 0xD7A3) return hangulName(cp);
    for (const [s, e, prefix, kind, base, pad] of this.data.algo) {
      if (cp >= s && cp <= e) return kind === 'hex' ? prefix + hex(cp) : prefix + String(base + cp - s).padStart(pad, '0');
    }
    return null;
  }

  gc(cp) {
    const r = findRun(this.data.gc.runs, cp);
    return r < 0 ? 'Unassigned' : this.data.gc.values[this.data.gc.runs[r * 3 + 2]];
  }

  // Name, or the code point label from Unicode §4.8 when there is none.
  name(cp) {
    const n = this.rawName(cp);
    if (n) return n;
    const gc = this.gc(cp);
    if (gc === 'Control') return `<control-${hex(cp)}>`;
    if (gc === 'Private_Use') return `<private-use-${hex(cp)}>`;
    if (isSurrogate(cp)) return `<surrogate-${hex(cp)}>`;
    if (isNoncharacter(cp)) return `<noncharacter-${hex(cp)}>`;
    if (gc === 'Unassigned') return `<reserved-${hex(cp)}>`;
    return `<${hex(cp)}>`;
  }

  // What to show where a name goes: controls get their alias.
  label(cp) {
    const n = this.rawName(cp);
    if (n) return n;
    const a = this.aliases(cp).find(([t]) => t === 'c');
    return a ? a[1] : this.name(cp);
  }

  aliases(cp) { return this.data.aliases[hex(cp)] || []; }
  abbreviation(cp) { const a = this.aliases(cp).find(([t]) => t === 'a'); return a ? a[1] : null; }

  block(cp) {
    const r = findRun(this.blockFlat, cp);
    return r < 0 ? null : this.blocks[r];
  }

  script(cp) {
    const r = findRun(this.data.scripts.runs, cp);
    return r < 0 ? 'Unknown' : this.data.scripts.values[this.data.scripts.runs[r * 3 + 2]];
  }

  bidi(cp) {
    const r = findRun(this.data.bidi.runs, cp);
    return r < 0 ? null : this.data.bidi.values[this.data.bidi.runs[r * 3 + 2]];
  }

  flags(cp) {
    const out = [];
    for (const [p, flat] of this.props) if (findRun(flat, cp, 2) >= 0) out.push(p);
    return out;
  }

  // Search names and aliases. Every word of the query must appear.
  search(query, limit = 400) {
    const words = query.toUpperCase().split(/[\s,]+/).filter(Boolean);
    if (!words.length) return { results: [], total: 0 };
    const scored = new Map();
    const score = (cp, name, alias) => {
      let s = 0;
      for (const w of words) {
        const i = name.indexOf(w);
        if (i < 0) return;
        const before = i === 0 || /[ -]/.test(name[i - 1]);
        const after = i + w.length === name.length || /[ -]/.test(name[i + w.length]);
        s += before && after ? 3 : before ? 2 : 1;
      }
      if (name === words.join(' ')) s += 100;
      s -= name.length / 100;
      if (alias) s -= 0.5;
      const prev = scored.get(cp);
      if (!prev || prev.s < s) scored.set(cp, { cp, s, via: alias ? name : null });
    };
    for (const [cp, name] of this.list) score(cp, name, false);
    for (const [cp, a] of this.aliasList) score(cp, a, true);
    // Algorithmic ranges: match the prefix, and an optional exact suffix.
    const algoHits = [];
    for (const [s, e, prefix, kind, base] of this.data.algo) {
      const rest = words.filter((w) => !prefix.includes(w));
      if (rest.length === 0) { algoHits.push({ start: s, end: e, prefix }); continue; }
      if (rest.length !== 1) continue;
      const w = rest[0].replace(/^-/, '');
      const cp = kind === 'hex' ? (/^[0-9A-F]{4,6}$/.test(w) ? parseInt(w, 16) : -1)
        : (/^\d+$/.test(w) ? s + parseInt(w, 10) - base : -1);
      if (cp >= s && cp <= e) score(cp, this.rawName(cp), false);
    }
    if (words.slice(0, -1).every((w) => 'HANGUL SYLLABLE'.includes(w)) && words.length > 1) {
      for (let cp = 0xAC00; cp <= 0xD7A3; cp++) score(cp, hangulName(cp), false);
    }
    const all = [...scored.values()].sort((a, b) => b.s - a.s || a.cp - b.cp);
    return { results: all.slice(0, limit), total: all.length, ranges: algoHits };
  }

  blocksMatching(query) {
    const q = query.toLowerCase().trim();
    if (q.length < 2) return [];
    return this.blocks.filter((b) => b.name.toLowerCase().includes(q));
  }
}

// Text that stands in for a character that has no visible glyph of its own.
export function displayGlyph(ucd, cp) {
  const gc = ucd.gc(cp);
  const ch = String.fromCodePoint(isSurrogate(cp) ? 0xFFFD : cp);
  const flags = ucd.flags(cp);
  if (gc === 'Nonspacing_Mark' || gc === 'Enclosing_Mark' || gc === 'Spacing_Mark') {
    if (!flags.includes('Variation_Selector')) return { text: '◌' + ch, mark: true };
  }
  const invisible = gc === 'Control' || gc === 'Format' || gc === 'Space_Separator' || gc === 'Line_Separator' ||
    gc === 'Paragraph_Separator' || gc === 'Surrogate' || gc === 'Unassigned' || gc === 'Private_Use' ||
    flags.includes('Default_Ignorable_Code_Point') || flags.includes('Noncharacter_Code_Point');
  if (!invisible) return { text: ch };
  let abbr = ucd.abbreviation(cp);
  if (!abbr) {
    if (gc === 'Surrogate') abbr = 'SUR';
    else if (gc === 'Unassigned') abbr = flags.includes('Noncharacter_Code_Point') ? 'NON' : '—';
    else if (gc === 'Private_Use') abbr = 'PUA';
    else {
      const n = ucd.rawName(cp) || '';
      const vs = /^VARIATION SELECTOR-(\d+)$/.exec(n);
      abbr = vs ? 'VS' + vs[1] : n.split(/[ -]/).filter((w) => w && w !== 'CHARACTER').map((w) => w[0]).join('').slice(0, 5) || '?';
    }
  }
  return { text: abbr, box: true };
}
