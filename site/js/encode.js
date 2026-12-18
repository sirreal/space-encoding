// Pure encoding helpers. No DOM access, so they run in Node tests too.

export const hex = (n, w = 4) => n.toString(16).toUpperCase().padStart(w, '0');
export const uplus = (cp) => 'U+' + hex(cp);
export const isSurrogate = (cp) => cp >= 0xD800 && cp <= 0xDFFF;
export const isNoncharacter = (cp) =>
  (cp >= 0xFDD0 && cp <= 0xFDEF) || (cp & 0xFFFE) === 0xFFFE;

// Code points of a JS string. Lone surrogates come back as their own value.
export function codePoints(s) {
  const out = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xDC00 && d <= 0xDFFF) {
        out.push(((c - 0xD800) << 10) + (d - 0xDC00) + 0x10000);
        i++;
        continue;
      }
    }
    out.push(c);
  }
  return out;
}

export const fromCodePoints = (cps) =>
  cps.map((cp) => (isSurrogate(cp) ? String.fromCharCode(cp) : String.fromCodePoint(cp))).join('');

// UTF-8 bytes for one code point. A lone surrogate is not encodable; it
// becomes EF BF BD, as TextEncoder does.
export function utf8(cp) {
  if (isSurrogate(cp)) return [0xEF, 0xBF, 0xBD];
  if (cp < 0x80) return [cp];
  if (cp < 0x800) return [0xC0 | (cp >> 6), 0x80 | (cp & 63)];
  if (cp < 0x10000) return [0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)];
  return [0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)];
}

// Payload bits per byte for each UTF-8 length, high byte first.
export const UTF8_FORMS = [
  { len: 1, min: 0, max: 0x7F, payload: [7] },
  { len: 2, min: 0x80, max: 0x7FF, payload: [5, 6] },
  { len: 3, min: 0x800, max: 0xFFFF, payload: [4, 6, 6] },
  { len: 4, min: 0x10000, max: 0x10FFFF, payload: [3, 6, 6, 6] },
];
export const utf8Length = (cp) => UTF8_FORMS.find((f) => cp <= f.max).len;

// How UTF-8 lays out a code point in `len` bytes. Each byte has its fixed
// prefix bits and the payload bits it takes from the code point, with that
// slice's bit positions. A `len` above the shortest gives an overlong form.
export function utf8Layout(cp, len = utf8Length(cp)) {
  const sizes = UTF8_FORMS[len - 1].payload;
  let shift = sizes.reduce((a, b) => a + b, 0);
  return sizes.map((n, i) => {
    shift -= n;
    const prefix = len === 1 ? '0' : i === 0 ? '1'.repeat(len) + '0' : '10';
    const bits = ((cp >> shift) & ((1 << n) - 1)).toString(2).padStart(n, '0');
    return { prefix, bits, hi: shift + n - 1, lo: shift, byte: parseInt(prefix + bits, 2) };
  });
}

// Lead bytes whose next byte is narrower than 80–BF, per Unicode Table 3-7.
export const UTF8_SECOND = new Map([
  [0xE0, [0xA0, 0xBF, 'lower values give overlong forms of U+0000–U+07FF']],
  [0xED, [0x80, 0x9F, 'higher values encode surrogates U+D800–U+DFFF']],
  [0xF0, [0x90, 0xBF, 'lower values give overlong forms of U+0000–U+FFFF']],
  [0xF4, [0x80, 0x8F, 'higher values go above U+10FFFF']],
]);

// What a byte value can be in well-formed UTF-8.
export function utf8ByteRole(b) {
  if (b <= 0x7F) return { role: 'ascii', text: 'ASCII. A whole character; never part of a longer sequence.' };
  if (b <= 0xBF) return { role: 'cont', text: `Continuation byte. Carries six payload bits: ${(b & 63).toString(2).padStart(6, '0')}.` };
  if (b <= 0xC1) return { role: 'never', text: `Never valid. As a lead byte it could only start an overlong two-byte form of U+${hex(((b & 0x1F) << 6))}–U+${hex(((b & 0x1F) << 6) + 63)}.` };
  if (b >= 0xF5) return { role: 'never', text: b <= 0xF7 ? 'Never valid. It would start a four-byte form above U+10FFFF.'
    : b <= 0xFD ? `Never valid. RFC 2279 used it to start a ${b <= 0xFB ? 'five-byte form, for U+200000–U+3FFFFFF' : 'six-byte form, for U+4000000–U+7FFFFFFF'}. RFC 3629 (2003) cut UTF-8 off at U+10FFFF.`
    : 'Never valid, in any version of UTF-8.' };
  const len = b <= 0xDF ? 2 : b <= 0xEF ? 3 : 4;
  const form = UTF8_FORMS[len - 1];
  const bits = form.payload.slice(1).reduce((a, n) => a + n, 0);
  let lo = (b & ((1 << form.payload[0]) - 1)) << bits;
  let hi = lo + (1 << bits) - 1;
  lo = Math.max(lo, form.min); hi = Math.min(hi, form.max);
  if (b === 0xED) hi = 0xD7FF;
  const [nlo, nhi, why] = UTF8_SECOND.get(b) || [0x80, 0xBF, null];
  return { role: 'lead' + len, len, lo, hi, next: [nlo, nhi], why,
    text: `Lead byte of a ${['', '', 'two', 'three', 'four'][len]}-byte sequence for U+${hex(lo)}–U+${hex(hi)}. Next byte: ${hex(nlo, 2)}–${hex(nhi, 2)}${why ? `; ${why}` : ''}.` };
}

// How UTF-16 lays out a code point. Above U+FFFF, the code point minus
// 0x10000 (20 bits) splits into two 10-bit halves behind fixed prefixes.
export function utf16Layout(cp) {
  const bin = (n, w) => n.toString(2).padStart(w, '0');
  if (cp < 0x10000) return { pair: false, value: cp, units: [{ prefix: '', bits: bin(cp, 16), hi: 15, lo: 0, unit: cp }] };
  const v = cp - 0x10000;
  return { pair: true, value: v, units: [
    { prefix: '110110', bits: bin(v >> 10, 10), hi: 19, lo: 10, unit: 0xD800 + (v >> 10) },
    { prefix: '110111', bits: bin(v & 0x3FF, 10), hi: 9, lo: 0, unit: 0xDC00 + (v & 0x3FF) },
  ] };
}

// A code unit's bytes, big- or little-endian.
export const unitBytes = (u, size, le) => {
  const out = [];
  for (let i = size - 1; i >= 0; i--) out.push((u >>> (i * 8)) & 255);
  return le ? out.reverse() : out;
};

export function utf16(cp) {
  if (cp < 0x10000) return [cp];
  const v = cp - 0x10000;
  return [0xD800 + (v >> 10), 0xDC00 + (v & 0x3FF)];
}

export const utf8Bytes = (s) => codePoints(s).flatMap(utf8);

// WHATWG UTF-8 decoder, annotated. Each unit records the byte span it came
// from, the code point (U+FFFD for errors) and, for errors, why.
export function decodeUtf8(bytes) {
  const units = [];
  let need = 0, seen = 0, cp = 0, lower = 0x80, upper = 0xBF, start = 0;
  const fail = (end, why) => {
    units.push({ start, end, cp: 0xFFFD, error: why });
    need = seen = cp = 0; lower = 0x80; upper = 0xBF;
  };
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (need === 0) {
      start = i;
      if (b <= 0x7F) units.push({ start: i, end: i + 1, cp: b });
      else if (b >= 0xC2 && b <= 0xDF) { need = 1; cp = b & 0x1F; }
      else if (b >= 0xE0 && b <= 0xEF) {
        if (b === 0xE0) lower = 0xA0;
        if (b === 0xED) upper = 0x9F;
        need = 2; cp = b & 0xF;
      } else if (b >= 0xF0 && b <= 0xF4) {
        if (b === 0xF0) lower = 0x90;
        if (b === 0xF4) upper = 0x8F;
        need = 3; cp = b & 0x7;
      } else {
        fail(i + 1, b >= 0x80 && b <= 0xBF ? 'unexpected continuation byte'
          : b === 0xC0 || b === 0xC1 ? 'lead byte of an overlong form'
          : 'byte never valid in UTF-8');
      }
      continue;
    }
    if (b < lower || b > upper) {
      let why = 'sequence cut short';
      if (b >= 0x80 && b <= 0xBF && seen === 0) {
        const lead = bytes[start];
        why = lead === 0xE0 || lead === 0xF0 ? 'overlong form'
          : lead === 0xED ? 'encodes a surrogate'
          : lead === 0xF4 ? 'above U+10FFFF' : why;
      }
      fail(i, why);
      i--; // reprocess this byte
      continue;
    }
    lower = 0x80; upper = 0xBF;
    cp = (cp << 6) | (b & 0x3F);
    if (++seen === need) {
      units.push({ start, end: i + 1, cp });
      need = seen = cp = 0;
    }
  }
  if (need) fail(bytes.length, 'sequence cut short at end of input');
  return units;
}

// Every byte value as windows-1252 decodes it (WHATWG mapping), and back.
// Built lazily from TextDecoder so it matches the browser exactly.
let w1252, w1252Rev;
export function windows1252() {
  if (!w1252) {
    const td = new TextDecoder('windows-1252');
    w1252 = [];
    w1252Rev = new Map();
    for (let b = 0; b < 256; b++) {
      const c = td.decode(new Uint8Array([b]));
      w1252.push(c);
      w1252Rev.set(c, b);
    }
  }
  return { table: w1252, reverse: w1252Rev };
}

export const bytesToHex = (bytes, sep = ' ') => bytes.map((b) => hex(b, 2)).join(sep);

export function base64FromBytes(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function bytesFromBase64(s) {
  let t = s.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(t)) throw new Error('Not valid base64.');
  while (t.length % 4) t += '=';
  const bin = atob(t);
  return [...bin].map((c) => c.charCodeAt(0));
}

const UNRESERVED = /[A-Za-z0-9\-._~]/;
export const percentEncode = (s) =>
  codePoints(s).map((cp) => {
    const c = String.fromCodePoint(isSurrogate(cp) ? 0xFFFD : cp);
    return cp < 0x80 && UNRESERVED.test(c) ? c : utf8(cp).map((b) => '%' + hex(b, 2)).join('');
  }).join('');

// ---- Language escapes -------------------------------------------------------

const printable = (cp) => cp >= 0x20 && cp < 0x7F;

export function jsEscape(s, { braces = false, ascii = false } = {}) {
  const map = { 0x08: '\\b', 0x09: '\\t', 0x0A: '\\n', 0x0B: '\\v', 0x0C: '\\f', 0x0D: '\\r', 0x22: '\\"', 0x5C: '\\\\' };
  return '"' + codePoints(s).map((cp) => {
    if (map[cp]) return map[cp];
    if (printable(cp) && !ascii) return String.fromCharCode(cp);
    if (braces) return '\\u{' + hex(cp, 1) + '}';
    return utf16(cp).map((u) => '\\u' + hex(u)).join('');
  }).join('') + '"';
}

export function phpBytes(s, { ascii = false } = {}) {
  const map = { 0x09: '\\t', 0x0A: '\\n', 0x0B: '\\v', 0x0C: '\\f', 0x0D: '\\r', 0x1B: '\\e', 0x22: '\\"', 0x24: '\\$', 0x5C: '\\\\' };
  return '"' + codePoints(s).map((cp) => {
    if (map[cp]) return map[cp];
    if (printable(cp) && !ascii) return String.fromCharCode(cp);
    return utf8(cp).map((b) => '\\x' + hex(b, 2)).join('');
  }).join('') + '"';
}

export function phpUnicode(s, { ascii = false } = {}) {
  const map = { 0x09: '\\t', 0x0A: '\\n', 0x0B: '\\v', 0x0C: '\\f', 0x0D: '\\r', 0x1B: '\\e', 0x22: '\\"', 0x24: '\\$', 0x5C: '\\\\' };
  return '"' + codePoints(s).map((cp) => {
    if (map[cp]) return map[cp];
    if (printable(cp) && !ascii) return String.fromCharCode(cp);
    if (isSurrogate(cp)) return '\\u{FFFD}';
    return '\\u{' + hex(cp, 1) + '}';
  }).join('') + '"';
}

export function cssEscape(s, { ascii = false } = {}) {
  const cps = codePoints(s);
  let out = '';
  cps.forEach((cp, i) => {
    const c = String.fromCodePoint(isSurrogate(cp) ? 0xFFFD : cp);
    if (printable(cp) && !ascii && c !== '\\' && c !== '"' && c !== "'") { out += c; return; }
    out += '\\' + hex(isSurrogate(cp) ? 0xFFFD : cp, 1);
    const next = cps[i + 1];
    // A trailing space ends the escape; needed when the next character is a
    // hex digit or whitespace, and harmless otherwise only at the end.
    if (next !== undefined && (/[0-9A-Fa-f \t\n]/.test(String.fromCodePoint(next)))) out += ' ';
  });
  return '"' + out + '"';
}

export function pythonEscape(s, { ascii = false } = {}) {
  const map = { 0x09: '\\t', 0x0A: '\\n', 0x0D: '\\r', 0x22: '\\"', 0x5C: '\\\\' };
  return '"' + codePoints(s).map((cp) => {
    if (map[cp]) return map[cp];
    if (printable(cp) && !ascii) return String.fromCharCode(cp);
    if (cp < 0x100) return '\\x' + hex(cp, 2).toLowerCase();
    if (cp < 0x10000) return '\\u' + hex(cp).toLowerCase();
    return '\\U' + hex(cp, 8).toLowerCase();
  }).join('') + '"';
}

// ---- HTML character references ---------------------------------------------

// Numeric references to these code points are replaced (HTML tokenizer,
// numeric character reference end state).
export const C1_REPLACEMENTS = new Map([
  [0x80, 0x20AC], [0x82, 0x201A], [0x83, 0x0192], [0x84, 0x201E], [0x85, 0x2026],
  [0x86, 0x2020], [0x87, 0x2021], [0x88, 0x02C6], [0x89, 0x2030], [0x8A, 0x0160],
  [0x8B, 0x2039], [0x8C, 0x0152], [0x8E, 0x017D], [0x91, 0x2018], [0x92, 0x2019],
  [0x93, 0x201C], [0x94, 0x201D], [0x95, 0x2022], [0x96, 0x2013], [0x97, 0x2014],
  [0x98, 0x02DC], [0x99, 0x2122], [0x9A, 0x0161], [0x9B, 0x203A], [0x9C, 0x0153],
  [0x9E, 0x017E], [0x9F, 0x0178],
]);

// json: the WHATWG list as published at https://html.spec.whatwg.org/entities.json,
// { "&name;": { codepoints, characters }, ... }. Keys without ';' are the
// legacy references the tokenizer also accepts without the semicolon.
export function buildEntityTables(json) {
  const table = new Map(); // identifier (with or without ';') -> value
  const names = new Map(); // name without ';' -> value
  const legacy = new Set();
  let maxLen = 0;
  for (const [key, { characters }] of Object.entries(json)) {
    const id = key.slice(1);
    table.set(id, characters);
    maxLen = Math.max(maxLen, id.length);
    if (id.endsWith(';')) names.set(id.slice(0, -1), characters);
    else legacy.add(id);
  }

  // value -> all names, preferred first
  const byValue = new Map();
  for (const [name, value] of names) {
    if (!byValue.has(value)) byValue.set(value, []);
    byValue.get(value).push(name);
  }
  const lowerFirst = (n) => (/^[a-z]/.test(n) ? 0 : 1);
  for (const list of byValue.values()) {
    list.sort((a, b) =>
      (legacy.has(b) - legacy.has(a)) || (a.length - b.length) ||
      (lowerFirst(a) - lowerFirst(b)) || (a < b ? -1 : a > b ? 1 : 0));
  }
  return { table, maxLen, byValue, legacy };
}

const isAlnum = (c) => /^[A-Za-z0-9]$/.test(c);
const isWS = (cp) => cp === 9 || cp === 10 || cp === 12 || cp === 13 || cp === 32;
const isControl = (cp) => cp <= 0x1F || (cp >= 0x7F && cp <= 0x9F);

// Decode character references the way the HTML tokenizer does in the data
// state (inAttribute=false; also RCDATA) or in an attribute value.
// Returns { text, segments } where each segment is a plain run of text or a
// reference with its source span, result, kind and parse errors.
export function decodeHtml(input, tables, { inAttribute = false } = {}) {
  const segs = [];
  let text = '';
  let plainStart = 0;
  const flushPlain = (end) => {
    if (end > plainStart) segs.push({ type: 'text', start: plainStart, end, src: input.slice(plainStart, end) });
  };
  let i = 0;
  while (i < input.length) {
    if (input[i] !== '&') { i++; continue; }
    const amp = i;
    const next = input[i + 1];
    let seg = null;
    if (next === '#') {
      let j = i + 2;
      const isHex = input[j] === 'x' || input[j] === 'X';
      if (isHex) j++;
      const digitRe = isHex ? /[0-9A-Fa-f]/ : /[0-9]/;
      const digitsStart = j;
      while (j < input.length && digitRe.test(input[j])) j++;
      if (j === digitsStart) {
        seg = { type: 'ref', kind: isHex ? 'hex' : 'decimal', start: amp, end: j, decoded: false,
          out: input.slice(amp, j), errors: ['absence-of-digits-in-numeric-character-reference'] };
      } else {
        const digits = input.slice(digitsStart, j);
        let value = 0;
        for (const d of digits) {
          value = value * (isHex ? 16 : 10) + parseInt(d, 16);
          if (value > 0x10FFFF) value = 0x110000; // stays out of range
        }
        const errors = [];
        if (input[j] === ';') j++; else errors.push('missing-semicolon-after-character-reference');
        let cp = value, note = '';
        if (value === 0) { errors.push('null-character-reference'); cp = 0xFFFD; }
        else if (value > 0x10FFFF) { errors.push('character-reference-outside-unicode-range'); cp = 0xFFFD; }
        else if (isSurrogate(value)) { errors.push('surrogate-character-reference'); cp = 0xFFFD; }
        else if (isNoncharacter(value)) errors.push('noncharacter-character-reference');
        else if (value === 0x0D || (isControl(value) && !isWS(value))) {
          errors.push('control-character-reference');
          if (C1_REPLACEMENTS.has(value)) { cp = C1_REPLACEMENTS.get(value); note = 'windows-1252 replacement'; }
        }
        seg = { type: 'ref', kind: isHex ? 'hex' : 'decimal', start: amp, end: j, decoded: true,
          value, out: String.fromCodePoint(cp), errors, note };
      }
    } else if (next !== undefined && isAlnum(next)) {
      let match = null;
      const max = Math.min(tables.maxLen, input.length - amp - 1);
      for (let len = max; len > 0; len--) {
        const id = input.substr(amp + 1, len);
        if (tables.table.has(id)) { match = id; break; }
      }
      if (match) {
        const end = amp + 1 + match.length;
        const semi = match.endsWith(';');
        const after = input[end];
        if (inAttribute && !semi && after !== undefined && (after === '=' || isAlnum(after))) {
          seg = { type: 'ref', kind: 'named', start: amp, end, decoded: false, out: input.slice(amp, end),
            errors: [], note: `not decoded: attribute value, no ';' and followed by “${after}”` };
        } else {
          seg = { type: 'ref', kind: 'named', start: amp, end, decoded: true, name: match,
            out: tables.table.get(match), errors: semi ? [] : ['missing-semicolon-after-character-reference'] };
        }
      } else {
        // Ambiguous ampersand: the alphanumerics pass through as text.
        let j = amp + 1;
        while (j < input.length && isAlnum(input[j])) j++;
        if (input[j] === ';') {
          seg = { type: 'ref', kind: 'named', start: amp, end: j + 1, decoded: false,
            out: input.slice(amp, j + 1), errors: ['unknown-named-character-reference'] };
        }
      }
    }
    if (!seg) { i++; continue; }
    flushPlain(amp);
    segs.push(seg);
    i = seg.end;
    plainStart = i;
  }
  flushPlain(input.length);
  for (const s of segs) text += s.type === 'text' ? s.src : s.out;
  for (const s of segs) if (s.type === 'ref') s.src = input.slice(s.start, s.end);
  return { text, segments: segs };
}

export const SYNTAX = new Set([0x26, 0x3C, 0x3E, 0x22, 0x27]);

// which: 'syntax' | 'nonascii' (syntax + non-ASCII) | 'nonalnum' | 'all'
// form: 'named-dec' | 'named-hex' | 'dec' | 'hex'
export function encodeHtml(input, tables, { which = 'nonascii', form = 'named-hex' } = {}) {
  const cps = codePoints(input);
  let out = '';
  const want = (cp) => which === 'all' ? true
    : which === 'nonalnum' ? !/^[A-Za-z0-9]$/.test(String.fromCodePoint(cp))
    : which === 'nonascii' ? SYNTAX.has(cp) || cp > 0x7F
    : SYNTAX.has(cp);
  const numeric = (cp) => {
    const v = isSurrogate(cp) ? 0xFFFD : cp;
    return form === 'dec' || form === 'named-dec' ? `&#${v};` : `&#x${hex(v, 1)};`;
  };
  for (let i = 0; i < cps.length; i++) {
    const cp = cps[i];
    if (!want(cp)) { out += String.fromCodePoint(cp); continue; }
    if (form.startsWith('named')) {
      if (i + 1 < cps.length) {
        const pair = tables.byValue.get(String.fromCodePoint(cp, cps[i + 1]));
        if (pair) { out += `&${pair[0]};`; i++; continue; }
      }
      const names = isSurrogate(cp) ? null : tables.byValue.get(String.fromCodePoint(cp));
      if (names) { out += `&${names[0]};`; continue; }
    }
    out += numeric(cp);
  }
  return out;
}

export function htmlRefsFor(cp, tables) {
  const v = isSurrogate(cp) ? 0xFFFD : cp;
  const names = tables ? (tables.byValue.get(String.fromCodePoint(v)) || []) : [];
  return { named: names.map((n) => `&${n};`), dec: `&#${v};`, hex: `&#x${hex(v, 1)};` };
}

// ---- Parsing encoded input --------------------------------------------------

export function parseHexBytes(s) {
  const t = s.replace(/0x|\\x|%|[\s,;:\-]/gi, '');
  if (!/^[0-9A-Fa-f]*$/.test(t)) throw new Error('Expected hex digits.');
  if (t.length % 2) throw new Error('Odd number of hex digits.');
  const out = [];
  for (let i = 0; i < t.length; i += 2) out.push(parseInt(t.slice(i, i + 2), 16));
  return out;
}

export function parseDecimalBytes(s) {
  const toks = s.split(/[\s,;]+/).filter(Boolean);
  return toks.map((t) => {
    if (!/^\d+$/.test(t) || +t > 255) throw new Error(`“${t}” is not a byte value 0–255.`);
    return +t;
  });
}

// Literal characters become their UTF-8 bytes; %XX becomes one byte.
export function parsePercent(s) {
  const out = [];
  for (let i = 0; i < s.length; ) {
    if (s[i] === '%' && /^[0-9A-Fa-f]{2}$/.test(s.substr(i + 1, 2))) {
      out.push(parseInt(s.substr(i + 1, 2), 16));
      i += 3;
    } else {
      const cp = s.codePointAt(i);
      out.push(...utf8(cp));
      i += cp > 0xFFFF ? 2 : 1;
    }
  }
  return out;
}

// PHP/C double-quoted string body. Yields bytes. \u{...} becomes UTF-8.
export function parseByteEscapes(s) {
  let t = s.trim();
  if (/^".*"$/s.test(t)) t = t.slice(1, -1);
  const simple = { n: 10, t: 9, r: 13, v: 11, f: 12, e: 27, '0': 0, '\\': 92, '"': 34, "'": 39, $: 36, a: 7, b: 8 };
  const out = [];
  for (let i = 0; i < t.length; ) {
    if (t[i] !== '\\') { const cp = t.codePointAt(i); out.push(...utf8(cp)); i += cp > 0xFFFF ? 2 : 1; continue; }
    const n = t[i + 1];
    let m;
    if ((m = /^x([0-9A-Fa-f]{1,2})/.exec(t.slice(i + 1)))) { out.push(parseInt(m[1], 16)); i += 1 + m[0].length; }
    else if ((m = /^u\{([0-9A-Fa-f]+)\}/.exec(t.slice(i + 1)))) { out.push(...utf8(parseInt(m[1], 16))); i += 1 + m[0].length; }
    else if ((m = /^[0-7]{1,3}/.exec(t.slice(i + 1)))) { out.push(parseInt(m[0], 8) & 0xFF); i += 1 + m[0].length; }
    else if (n in simple) { out.push(simple[n]); i += 2; }
    else { out.push(92); i += 1; }
  }
  return out;
}

// JS / JSON escapes. Yields a string; \xHH is a code point here, as in JS.
export function parseJsEscapes(s) {
  let t = s.trim();
  if (/^(["'`]).*\1$/s.test(t)) t = t.slice(1, -1);
  const simple = { n: '\n', t: '\t', r: '\r', v: '\v', f: '\f', b: '\b', '0': '\0', '\\': '\\', '"': '"', "'": "'", '/': '/' };
  let out = '';
  for (let i = 0; i < t.length; ) {
    if (t[i] !== '\\') { out += t[i++]; continue; }
    const rest = t.slice(i + 1);
    let m;
    if ((m = /^u\{([0-9A-Fa-f]+)\}/.exec(rest))) {
      const v = parseInt(m[1], 16);
      if (v > 0x10FFFF) throw new Error(`\\u{${m[1]}} is above U+10FFFF.`);
      out += fromCodePoints([v]); i += 1 + m[0].length;
    } else if ((m = /^u([0-9A-Fa-f]{4})/.exec(rest))) { out += String.fromCharCode(parseInt(m[1], 16)); i += 6; }
    else if ((m = /^x([0-9A-Fa-f]{2})/.exec(rest))) { out += String.fromCharCode(parseInt(m[1], 16)); i += 4; }
    else if (rest[0] in simple) { out += simple[rest[0]]; i += 2; }
    else { out += rest[0] ?? '\\'; i += 2; }
  }
  return out;
}

export function parseCssEscapes(s) {
  let t = s.trim();
  if (/^(["']).*\1$/s.test(t)) t = t.slice(1, -1);
  return t.replace(/\\([0-9A-Fa-f]{1,6})[ \t\n]?|\\(.)/gs, (_, h, c) => {
    if (c !== undefined) return c;
    const v = parseInt(h, 16);
    return String.fromCodePoint(v === 0 || v > 0x10FFFF || isSurrogate(v) ? 0xFFFD : v);
  });
}

export function parseCodePoints(s) {
  const toks = s.split(/[\s,;]+/).filter(Boolean);
  return toks.map((t) => {
    const m = /^(?:U\+|u\+|0x|\\u\{?|\\x)?([0-9A-Fa-f]{1,6})\}?$/.exec(t);
    if (!m) throw new Error(`“${t}” is not a code point.`);
    const v = parseInt(m[1], 16);
    if (v > 0x10FFFF) throw new Error(`${t} is above U+10FFFF.`);
    return v;
  });
}

// Text whose UTF-8 bytes were decoded as windows-1252. Returns the bytes,
// or throws if some character has no windows-1252 byte.
export function mojibakeBytes(s) {
  const { reverse } = windows1252();
  const out = [];
  for (const ch of s) {
    const b = reverse.get(ch);
    if (b === undefined) throw new Error(`“${ch}” (${uplus(ch.codePointAt(0))}) has no windows-1252 byte, so this text was not produced that way.`);
    out.push(b);
  }
  return out;
}

export const asWindows1252 = (bytes) => {
  const { table } = windows1252();
  return bytes.map((b) => table[b]).join('');
};

export function detectFormat(s) {
  const t = s.trim();
  if (!t) return null;
  if (/^((U\+|u\+)[0-9A-Fa-f]{1,6}[\s,;]*)+$/.test(t)) return 'codepoints';
  if (/\\u\{?[0-9A-Fa-f]/.test(t) && !/\\x/.test(t)) return 'js';
  if (/\\x[0-9A-Fa-f]/.test(t)) return 'bytes-escapes';
  if (/%[0-9A-Fa-f]{2}/.test(t)) return 'percent';
  if (/&#?[A-Za-z0-9]+;/.test(t)) return 'html';
  if (/\\[0-9A-Fa-f]{1,6}/.test(t)) return 'css';
  if (/^((0x)?[0-9A-Fa-f]{2}[\s,:]*)+$/.test(t) && t.replace(/0x|[\s,:]/g, '').length % 2 === 0) return 'hex';
  if (/^(\d{1,3}[\s,;]+)+\d{1,3}$/.test(t)) return 'decimal';
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(t) && t.length % 4 !== 1 && t.length >= 4) return 'base64';
  if (/[Â-Ãâð][\u0080-¿ŒœŠšŸŽžƒˆ˜–-›€™]/.test(t)) return 'mojibake';
  return null;
}
