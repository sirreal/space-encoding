import * as E from './encode.js';
import { UCD, GC, displayGlyph } from './ucd.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid);
  return el;
};
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const SPEC = 'https://html.spec.whatwg.org/multipage/parsing.html#parse-error-';

let ucd = null;
let ent = null;

// ---- Routing ----------------------------------------------------------------

const TABS = ['inspect', 'characters', 'html', 'utf', 'decode', 'compare'];
function readHash() {
  const raw = location.hash.slice(1);
  let [tab, query = ''] = raw.split('?');
  if (tab === 'utf8') tab = 'utf';
  return { tab: TABS.includes(tab) ? tab : 'inspect', params: new URLSearchParams(query) };
}
// While init() renders defaults, leave the hash alone so applyRoute() can read it.
let booting = true;
function writeHash(tab, params = {}) {
  if (booting || tab !== current) return;
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const q = p.toString();
  history.replaceState(null, '', '#' + tab + (q ? '?' + q : ''));
}
let current = null;
function showTab(tab, focus = false) {
  current = tab;
  for (const sec of $$('[data-panel]')) sec.hidden = sec.dataset.panel !== tab;
  for (const a of $$('[data-tab]')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  if (focus) $(`[data-panel="${tab}"] h2`).focus?.();
}

// ---- Shared bits --------------------------------------------------------------

function glyph(cp, cls = 'glyph') {
  const g = displayGlyph(ucd, cp);
  return h('span', { class: cls + (g.box ? ' box' : '') + (g.mark ? ' mark' : ''), 'aria-hidden': 'true', dir: 'ltr' }, g.text);
}

async function copy(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) { const t = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => (btn.textContent = t), 1200); }
  } catch {
    if (btn) { btn.textContent = 'Copy failed'; }
  }
}
function copyBtn(getText, label) {
  return h('button', { type: 'button', class: 'btn small', 'aria-label': label ? `Copy ${label}` : null,
    onclick: (e) => copy(typeof getText === 'function' ? getText() : getText, e.currentTarget) }, 'Copy');
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-copy]');
  if (b) copy($(b.dataset.copy).textContent, b);
});

const cpList = (cps, max = 64) =>
  cps.slice(0, max).map(E.uplus).join(' ') + (cps.length > max ? ` … (${cps.length})` : '');

// ---- Character detail dialog --------------------------------------------------

const dlg = $('#dlg');
let dlgCp = 0;
function openChar(cp) {
  dlgCp = cp;
  const body = $('#dlg-body');
  body.replaceChildren(renderDetail(cp));
  if (!dlg.open) dlg.showModal();
  if (current === 'characters') charsHash({ c: E.hex(cp) });
}
$('#dlg-prev').addEventListener('click', () => openChar(Math.max(0, dlgCp - 1)));
$('#dlg-next').addEventListener('click', () => openChar(Math.min(0x10FFFF, dlgCp + 1)));
dlg.addEventListener('close', () => { if (current === 'characters') charsHash(); });
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

function renderDetail(cp) {
  const s = E.fromCodePoints([cp]);
  const gc = ucd.gc(cp);
  const block = ucd.block(cp);
  const assigned = gc !== 'Unassigned' || ucd.flags(cp).includes('Noncharacter_Code_Point');
  const refs = E.htmlRefsFor(cp, ent);
  const rows = [];
  const row = (k, v, copyable) => rows.push(h('tr', {}, h('th', { scope: 'row' }, k),
    h('td', {}, typeof v === 'string' ? h('code', {}, v) : v), h('td', { class: 'c' }, copyable ? copyBtn(copyable === true ? v : copyable, k) : '')));
  const frag = document.createDocumentFragment();
  frag.append(
    h('div', { class: 'detail-head' },
      glyph(cp, 'bigglyph'),
      h('div', {},
        h('p', { class: 'cp' }, E.uplus(cp)),
        h('h2', { id: 'dlg-title' }, ucd.label(cp)),
        ucd.rawName(cp) ? null : h('p', { class: 'hint' }, 'No character name. Label: ', h('code', {}, ucd.name(cp))))),
  );
  const aliases = ucd.aliases(cp);
  if (aliases.length) {
    const types = { c: 'control', a: 'abbreviation', l: 'alternate', r: 'correction', f: 'figment' };
    frag.append(h('p', { class: 'aliases' }, 'Aliases: ', aliases.map(([t, a], i) => [i ? ', ' : '', h('span', {}, a), h('span', { class: 'muted' }, ` (${types[t]})`)])));
  }
  const props = h('table', { class: 'kv' }, h('tbody', {},
    h('tr', {}, h('th', { scope: 'row' }, 'Category'), h('td', {},
      h('button', { type: 'button', class: 'linkish', onclick: () => browse(() => selectCategory(GC[gc], true)) }, `${GC[gc]} · ${gc.replace(/_/g, ' ')}`))),
    h('tr', {}, h('th', { scope: 'row' }, 'Block'), h('td', {}, block
      ? h('button', { type: 'button', class: 'linkish', onclick: () => browse(() => selectBlock(block.start, true)) }, `${block.name} (${E.uplus(block.start)}–${E.uplus(block.end)})`)
      : 'No block')),
    assigned ? h('tr', {}, h('th', { scope: 'row' }, 'Script'), h('td', {}, ucd.script(cp))) : null,
    assigned ? h('tr', {}, h('th', { scope: 'row' }, 'Bidi class'), h('td', {}, (ucd.bidi(cp) || '').replace(/_/g, ' '))) : null,
    ucd.flags(cp).length ? h('tr', {}, h('th', { scope: 'row' }, 'Properties'), h('td', {}, ucd.flags(cp).map((f, i) => [i ? ', ' : '',
      h('button', { type: 'button', class: 'linkish', onclick: () => browse(() => selectCategory(f, true)) }, f.replace(/_/g, ' '))]))) : null,
  ));
  frag.append(props);

  row('Character', E.isSurrogate(cp) ? 'Lone surrogate: not encodable' : s, !E.isSurrogate(cp) && s);
  row('UTF-8', E.bytesToHex(E.utf8(cp)), true);
  row('UTF-16', E.utf16(cp).map((u) => E.hex(u)).join(' '), true);
  row('Decimal', String(cp), true);
  if (refs.named.length) row('HTML named', h('span', {}, refs.named.map((n, i) => [i ? ' ' : '', h('code', {}, n)])), refs.named[0]);
  row('HTML decimal', refs.dec, true);
  row('HTML hex', refs.hex, true);
  row('URL', E.percentEncode(s), true);
  row('JavaScript', E.jsEscape(s, { ascii: true }), true);
  row('JavaScript (ES6)', E.jsEscape(s, { ascii: true, braces: true }), true);
  row('PHP', E.phpUnicode(s, { ascii: true }), true);
  row('CSS', E.cssEscape(s, { ascii: true }), true);
  for (const form of ['NFD', 'NFKD']) {
    const n = s.normalize(form);
    if (n !== s) row(form, cpList(E.codePoints(n)), cpList(E.codePoints(n)));
  }
  const up = s.toUpperCase(), lo = s.toLowerCase();
  if (up !== s) row('Uppercase', h('span', {}, h('span', { class: 'glyph' }, up), ' ', h('code', {}, cpList(E.codePoints(up)))), up);
  if (lo !== s) row('Lowercase', h('span', {}, h('span', { class: 'glyph' }, lo), ' ', h('code', {}, cpList(E.codePoints(lo)))), lo);
  frag.append(h('table', { class: 'kv enc' }, h('tbody', {}, rows)));

  frag.append(h('p', { class: 'actions' },
    h('button', { type: 'button', class: 'btn', onclick: () => {
      const ta = $('#in-text');
      ta.value += s;
      dlg.close();
      location.hash = 'inspect';
      renderInspect();
    } }, 'Append to Inspect')));
  return frag;
}

// ---- Inspect ------------------------------------------------------------------

const REPS = [
  ['UTF-8 (hex)', (s) => E.bytesToHex(E.utf8Bytes(s))],
  ['UTF-8 (bits)', (s) => E.utf8Bytes(s).map((b) => b.toString(2).padStart(8, '0')).join(' ')],
  ['UTF-16 code units', (s) => E.codePoints(s).flatMap(E.utf16).map((u) => E.hex(u)).join(' ')],
  ['UTF-16LE bytes', (s) => E.codePoints(s).flatMap(E.utf16).flatMap((u) => [u & 255, u >> 8]).map((b) => E.hex(b, 2)).join(' ')],
  ['Code points', (s) => E.codePoints(s).map(E.uplus).join(' ')],
  ['Code points (decimal)', (s) => E.codePoints(s).join(' ')],
  ['HTML, named', (s, a) => E.encodeHtml(s, ent, { which: a ? 'all' : 'nonascii', form: 'named-hex' })],
  ['HTML, decimal', (s, a) => E.encodeHtml(s, ent, { which: a ? 'all' : 'nonascii', form: 'dec' })],
  ['HTML, hex', (s, a) => E.encodeHtml(s, ent, { which: a ? 'all' : 'nonascii', form: 'hex' })],
  ['URL percent-encoding', (s) => E.percentEncode(s)],
  ['Base64 of UTF-8', (s) => E.base64FromBytes(E.utf8Bytes(s))],
  ['JavaScript / JSON', (s, a) => E.jsEscape(s, { ascii: a })],
  ['JavaScript, \\u{…}', (s, a) => E.jsEscape(s, { ascii: a, braces: true })],
  ['PHP, \\x bytes', (s, a) => E.phpBytes(s, { ascii: a })],
  ['PHP, \\u{…}', (s, a) => E.phpUnicode(s, { ascii: a })],
  ['Python', (s, a) => E.pythonEscape(s, { ascii: a })],
  ['CSS', (s, a) => E.cssEscape(s, { ascii: a })],
  ['UTF-8 read as windows-1252', (s) => E.asWindows1252(E.utf8Bytes(s))],
  ['IDNA hostname', (s) => {
    if (!s || /[\s/?#@:%\\]/.test(s)) return null;
    try { const host = new URL('http://' + s).hostname; return host !== s ? host : null; } catch { return null; }
  }],
];

const SAFE_CONTROLS = new Set([9, 10, 13]);
function stringFlags(s, cps) {
  const out = [];
  const seen = (pred) => cps.filter(pred);
  const listOf = (arr) => [...new Set(arr)].slice(0, 6).map((cp) => `${E.uplus(cp)} ${ucd.label(cp)}`).join(', ') + (new Set(arr).size > 6 ? ', …' : '');
  const add = (arr, text, level = 'warn') => { if (arr.length) out.push({ level, text: `${text}: ${listOf(arr)}`, cps: [...new Set(arr)] }); };
  add(seen((cp) => E.isSurrogate(cp)), 'Lone surrogate (invalid in UTF-8)', 'err');
  add(seen((cp) => ucd.gc(cp) === 'Control' && !SAFE_CONTROLS.has(cp)), 'Control character');
  add(seen((cp) => ucd.flags(cp).includes('Bidi_Control')), 'Bidi control');
  add(seen((cp) => ucd.gc(cp) === 'Format' && !ucd.flags(cp).includes('Bidi_Control')), 'Invisible format character');
  add(seen((cp) => ucd.gc(cp) === 'Space_Separator' && cp !== 0x20), 'Space other than U+0020');
  add(seen((cp) => ucd.flags(cp).includes('Variation_Selector')), 'Variation selector', 'info');
  add(seen((cp) => ucd.flags(cp).includes('Noncharacter_Code_Point')), 'Noncharacter');
  add(seen((cp) => ucd.gc(cp) === 'Private_Use'), 'Private use');
  add(seen((cp) => ucd.gc(cp) === 'Unassigned' && !E.isNoncharacter(cp)), `Unassigned in Unicode ${ucd.version}`, 'err');
  add(seen((cp) => ucd.flags(cp).includes('Deprecated')), 'Deprecated');
  const scripts = [...new Set(cps.map((cp) => ucd.script(cp)).filter((x) => x !== 'Common' && x !== 'Inherited' && x !== 'Unknown'))];
  if (scripts.length > 1) out.push({ level: 'info', text: `Mixes scripts: ${scripts.join(', ')}` });
  if (!E.codePoints(s).some(E.isSurrogate)) {
    if (s.normalize('NFC') !== s) out.push({ level: 'info', text: 'Not in NFC' });
    else if (s.normalize('NFKC') !== s) out.push({ level: 'info', text: 'NFC, but not NFKC' });
  }
  return out;
}

function graphemes(s) {
  if (!('Segmenter' in Intl)) return null;
  return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].map((x) => x.segment);
}

const MAX_ROWS = 1500;
function renderInspect() {
  const s = $('#in-text').value;
  const ascii = $('#in-ascii').checked;
  writeHash('inspect', { s });
  const cps = E.codePoints(s);
  const g = graphemes(s);
  const bytes = E.utf8Bytes(s);
  const n = (k, one, many) => `${k.toLocaleString()} ${k === 1 ? one : many}`;
  $('#in-stats').textContent = s ? [
    n(cps.length, 'code point', 'code points'),
    n(s.length, 'UTF-16 code unit', 'UTF-16 code units'),
    n(bytes.length, 'UTF-8 byte', 'UTF-8 bytes'),
    g ? n(g.length, 'grapheme cluster', 'grapheme clusters') : null,
  ].filter(Boolean).join(' · ') : 'Type or paste text. Everything below updates as you go.';

  const flags = ucd ? stringFlags(s, cps) : [];
  $('#in-flags').replaceChildren(...flags.map((f) => h('li', { class: f.level }, f.text)));

  $('#in-reps').replaceChildren(...REPS.map(([label, fn]) => {
    const v = s ? fn(s, ascii) : '';
    if (v == null) return null;
    return h('div', { class: 'rep' }, h('dt', {}, label), h('dd', {}, h('code', {}, v), copyBtn(v, label)));
  }).filter(Boolean));

  // Characters table, one tbody per grapheme cluster.
  const table = $('#in-table');
  $$('tbody', table).forEach((t) => t.remove());
  if (ucd) {
    const clusters = g || [...s];
    let count = 0, alt = false;
    const bodies = [];
    for (const cl of clusters) {
      if (count >= MAX_ROWS) break;
      const tb = h('tbody', { class: alt ? 'alt' : null });
      alt = !alt;
      for (const cp of E.codePoints(cl)) {
        if (count++ >= MAX_ROWS) break;
        tb.append(h('tr', {},
          h('td', { class: 'g' }, glyph(cp)),
          h('td', {}, h('button', { type: 'button', class: 'cpbtn', onclick: () => openChar(cp) }, E.uplus(cp))),
          h('td', { class: 'name' }, ucd.label(cp)),
          h('td', { title: ucd.gc(cp).replace(/_/g, ' ') }, GC[ucd.gc(cp)]),
          h('td', { class: 'mono' }, E.bytesToHex(E.utf8(cp))),
          h('td', { class: 'mono' }, E.utf16(cp).map((u) => E.hex(u)).join(' ')),
          h('td', { class: 'mono' }, E.htmlRefsFor(cp, ent).named[0] || E.htmlRefsFor(cp, ent).hex),
        ));
      }
      bodies.push(tb);
    }
    table.append(...bodies);
    const more = $('#in-more');
    more.hidden = cps.length <= MAX_ROWS;
    more.textContent = `Showing the first ${MAX_ROWS.toLocaleString()} of ${cps.length.toLocaleString()} code points.`;
  }

  // Normalization
  const hasLone = cps.some(E.isSurrogate);
  $('#in-norm tbody').replaceChildren(...['NFC', 'NFD', 'NFKC', 'NFKD'].map((form) => {
    if (!s) return h('tr', {}, h('th', { scope: 'row' }, form), h('td', { colspan: 3 }, ''));
    const v = s.normalize(form);
    const vc = E.codePoints(v);
    return h('tr', {},
      h('th', { scope: 'row' }, form),
      h('td', { class: v === s ? 'same' : 'diff' }, v === s ? 'Same as input' : `Differs (${vc.length.toLocaleString()} code points)`),
      h('td', { class: 'mono' }, v === s ? '' : cpList(vc, 24)),
      h('td', {}, v === s ? '' : h('span', { class: 'actions' }, copyBtn(v, form),
        h('button', { type: 'button', class: 'btn small', onclick: () => { $('#in-text').value = v; renderInspect(); } }, 'Use'))));
  }));
  if (hasLone) $('#in-norm tbody').append(h('tr', {}, h('td', { colspan: 4, class: 'hint' }, 'Lone surrogates pass through normalize() unchanged.')));
}

// ---- Characters ---------------------------------------------------------------

let resultLimit = 200;
let blockParam = '';
let catParam = '';

// The Characters tab keeps its search, block and category in the hash.
function charsHash(extra = {}) {
  writeHash('characters', { q: $('#ch-q').value, b: blockParam, cat: catParam, ...extra });
}

// Go to the Characters tab from the detail dialog and show a block or category.
function browse(show) {
  dlg.close();
  if (current !== 'characters') {
    history.pushState(null, '', '#characters');
    showTab('characters');
  }
  show();
}

function queryHits(q) {
  // Exact hits that come before name matches.
  const hits = [];
  const t = q.trim();
  if (!t) return hits;
  const add = (cp, via) => { if (cp >= 0 && cp <= 0x10FFFF && !hits.some((x) => x.cp === cp)) hits.push({ cp, via }); };
  let m;
  if ((m = /^(?:U\+|u\+|0x|\\u\{?|\\x|&#x)([0-9A-Fa-f]{1,6})[};]?$/.exec(t))) add(parseInt(m[1], 16), null);
  else if (/^[0-9A-Fa-f]{4,6}$/.test(t)) add(parseInt(t, 16), null);
  if ((m = /^&#(\d{1,7});?$/.exec(t))) add(+m[1], null);
  let entity = false;
  if ((m = /^&?([A-Za-z][A-Za-z0-9]*);?$/.exec(t)) && ent.table.has(m[1] + ';')) {
    entity = true;
    for (const cp of E.codePoints(ent.table.get(m[1] + ';'))) add(cp, `&${m[1]};`);
  }
  if (!entity && (/[^\x00-\x7F]/.test(t) || [...t].length === 1 || ([...t].length === 2 && !/^[A-Za-z0-9]+$/.test(t)))) {
    for (const cp of E.codePoints(t)) add(cp, null);
  }
  return hits;
}

function resultItem(cp, via) {
  const b = ucd.block(cp);
  return h('li', {}, h('button', { type: 'button', class: 'result', onclick: () => openChar(cp) },
    glyph(cp),
    h('span', { class: 'cp' }, E.uplus(cp)),
    h('span', { class: 'name' }, ucd.label(cp), via ? h('span', { class: 'muted' }, ` · ${via}`) : null),
    h('span', { class: 'blk' }, b ? b.name : '')));
}

function renderSearch() {
  const q = $('#ch-q').value;
  charsHash();
  const list = $('#ch-results');
  const exact = queryHits(q);
  const words = q.trim();
  const nameable = /^[\x20-\x7E]+$/.test(words) && !/^&/.test(words);
  const r = nameable && words.length >= 2 ? ucd.search(words, resultLimit) : { results: [], total: 0, ranges: [] };
  const items = [];
  const seen = new Set();
  for (const x of exact) { seen.add(x.cp); items.push(resultItem(x.cp, x.via)); }
  for (const x of r.results) { if (seen.has(x.cp)) continue; seen.add(x.cp); items.push(resultItem(x.cp, x.via ? `alias ${x.via}` : null)); }
  list.replaceChildren(...items);
  for (const rg of r.ranges || []) {
    list.append(h('li', { class: 'range' }, `${rg.prefix}${E.hex(rg.start)} to ${rg.prefix}${E.hex(rg.end)}: ${(rg.end - rg.start + 1).toLocaleString()} characters named by code point. `,
      h('button', { type: 'button', class: 'linkish', onclick: () => selectBlock(ucd.block(rg.start).start, true) }, 'Browse')));
  }
  const total = r.total + exact.filter((x) => !r.results.some((y) => y.cp === x.cp)).length;
  $('#ch-count').textContent = !words ? '' : total ? `${total.toLocaleString()} match${total === 1 ? '' : 'es'}` : 'No characters match.';
  $('#ch-more-wrap').hidden = r.total <= resultLimit;
  const blocks = nameable ? ucd.blocksMatching(words) : [];
  const cats = nameable ? ucd.categoriesMatching(words) : [];
  $('#ch-blockhits').replaceChildren(
    ...(cats.length ? [h('span', { class: 'muted' }, 'Categories: '),
      ...cats.slice(0, 12).map((k) => h('button', { type: 'button', class: 'chip', onclick: () => selectCategory(k, true) }, ucd.categoryLabel(k)))] : []),
    ...(cats.length && blocks.length ? [h('span', { class: 'break' })] : []),
    ...(blocks.length ? [h('span', { class: 'muted' }, 'Blocks: '),
      ...blocks.slice(0, 12).map((b) => h('button', { type: 'button', class: 'chip', onclick: () => selectBlock(b.start, true) }, b.name))] : []));
}

let blockPage = 0;
const narrow = matchMedia('(max-width: 40rem)');
narrow.addEventListener('change', () => { if (ucd) renderBlock(); });
const PAGE = 512;
function selectBlock(start, scroll = false) {
  const sel = $('#ch-block');
  sel.value = String(start);
  blockPage = 0;
  renderBlock();
  if (scroll) $('#t-browse').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
function renderBlock() {
  const start = +$('#ch-block').value;
  const b = ucd.blocks.find((x) => x.start === start) || ucd.blocks[0];
  blockParam = E.hex(b.start);
  charsHash();
  const size = b.end - b.start + 1;
  const pages = Math.ceil(size / PAGE);
  blockPage = Math.min(blockPage, pages - 1);
  const from = b.start + blockPage * PAGE, to = Math.min(b.end, from + PAGE - 1);
  let assigned = 0;
  for (let cp = b.start; cp <= b.end; cp++) if (ucd.gc(cp) !== 'Unassigned') assigned++;
  $('#ch-blockinfo').textContent = `${E.uplus(b.start)}–${E.uplus(b.end)} · ${assigned.toLocaleString()} of ${size.toLocaleString()} code points assigned`;
  const grid = $('#ch-grid');
  const cols = narrow.matches ? 8 : 16;
  const rows = [h('div', { role: 'row', class: 'chart-row head' }, h('span', { role: 'columnheader', class: 'rowhead' }, ''),
    ...Array.from({ length: cols }, (_, i) => h('span', { role: 'columnheader' }, (cols === 8 ? '+' : '') + i.toString(16).toUpperCase())))];
  for (let base = from - (from % cols); base <= to; base += cols) {
    const cells = [h('span', { role: 'rowheader', class: 'rowhead' }, cols === 8 ? E.hex(base) : E.hex(base >> 4, 3) + 'x')];
    for (let i = 0; i < cols; i++) {
      const cp = base + i;
      if (cp < from || cp > to) { cells.push(h('span', { role: 'gridcell', class: 'cell out' })); continue; }
      const un = ucd.gc(cp) === 'Unassigned' && !E.isNoncharacter(cp);
      cells.push(h('span', { role: 'gridcell' }, h('button', { type: 'button', class: 'cell' + (un ? ' unassigned' : ''),
        'aria-label': `${E.uplus(cp)} ${ucd.label(cp)}`, onclick: () => openChar(cp) },
        un ? h('span', { class: 'glyph', 'aria-hidden': 'true' }, '') : glyph(cp), h('span', { class: 'cellcp', 'aria-hidden': 'true' }, E.hex(cp)))));
    }
    rows.push(h('div', { role: 'row', class: 'chart-row' }, cells));
  }
  grid.replaceChildren(...rows);
  const pager = $('#ch-pager');
  pager.replaceChildren();
  if (pages > 1) {
    pager.append(
      h('button', { type: 'button', class: 'btn small', disabled: blockPage === 0, onclick: () => { blockPage--; renderBlock(); } }, '‹ Previous'),
      h('span', {}, `${E.uplus(from)}–${E.uplus(to)} · page ${blockPage + 1} of ${pages}`),
      h('button', { type: 'button', class: 'btn small', disabled: blockPage === pages - 1, onclick: () => { blockPage++; renderBlock(); } }, 'Next ›'));
  }
}

let catPage = 0;
function selectCategory(key, scroll = false) {
  if (!ucd.categoryKind(key)) return;
  $('#ch-cat').value = key;
  catPage = 0;
  renderCategory();
  if (scroll) $('#t-cat').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
function renderCategory() {
  const key = $('#ch-cat').value;
  catParam = key;
  charsHash();
  const ranges = ucd.categoryRanges(key);
  const total = ranges.reduce((n, [s, e]) => n + e - s + 1, 0);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  catPage = Math.min(catPage, pages - 1);
  const n = (k, one, many) => `${k.toLocaleString()} ${k === 1 ? one : many}`;
  $('#ch-catinfo').textContent = `${n(total, 'code point', 'code points')} in ${n(ranges.length, 'range', 'ranges')}`;

  const list = $('#ch-catranges');
  const MAX_RANGES = 400;
  list.querySelector('summary').textContent = ranges.length > MAX_RANGES ? `Ranges (first ${MAX_RANGES.toLocaleString()})` : 'Ranges';
  list.querySelector('p').textContent = ranges.slice(0, MAX_RANGES)
    .map(([s, e]) => s === e ? E.uplus(s) : `${E.uplus(s)}–${E.uplus(e)}`).join(', ');

  // The code points on this page.
  const cps = [];
  let skip = catPage * PAGE;
  for (const [s, e] of ranges) {
    const size = e - s + 1;
    if (skip >= size) { skip -= size; continue; }
    for (let cp = s + skip; cp <= e && cps.length < PAGE; cp++) cps.push(cp);
    skip = 0;
    if (cps.length >= PAGE) break;
  }
  $('#ch-catgrid').replaceChildren(...cps.map((cp) => {
    const un = ucd.gc(cp) === 'Unassigned' && !E.isNoncharacter(cp);
    return h('li', {}, h('button', { type: 'button', class: 'cell' + (un ? ' unassigned' : ''),
      'aria-label': `${E.uplus(cp)} ${ucd.label(cp)}`, onclick: () => openChar(cp) },
      un ? h('span', { class: 'glyph', 'aria-hidden': 'true' }, '') : glyph(cp), h('span', { class: 'cellcp', 'aria-hidden': 'true' }, E.hex(cp))));
  }));
  const pager = $('#ch-catpager');
  pager.replaceChildren();
  if (pages > 1) {
    pager.append(
      h('button', { type: 'button', class: 'btn small', disabled: catPage === 0, onclick: () => { catPage--; renderCategory(); } }, '‹ Previous'),
      h('span', {}, `${E.uplus(cps[0])}–${E.uplus(cps[cps.length - 1])} · page ${(catPage + 1).toLocaleString()} of ${pages.toLocaleString()}`),
      h('button', { type: 'button', class: 'btn small', disabled: catPage === pages - 1, onclick: () => { catPage++; renderCategory(); } }, 'Next ›'));
  }
}

// ---- HTML ---------------------------------------------------------------------

function renderHtmlDecode() {
  const s = $('#h-dec-in').value;
  const inAttribute = $('input[name="h-ctx"]:checked').value === 'attr';
  const { text, segments } = E.decodeHtml(s, ent, { inAttribute });
  $('#h-dec-out').textContent = text;
  const marked = $('#h-dec-marked');
  marked.replaceChildren(...segments.map((seg) => seg.type === 'text' ? seg.src
    : h('mark', { class: !seg.decoded ? 'no' : seg.errors.length ? 'warn' : 'ok' }, seg.src)));
  const refs = segments.filter((x) => x.type === 'ref');
  $('#h-dec-table tbody').replaceChildren(...refs.map((seg) => {
    const notes = [
      ...seg.errors.map((e) => h('a', { href: SPEC + e, class: 'err', target: '_blank', rel: 'noopener' }, e)),
      seg.note ? h('span', {}, seg.note) : null,
      !seg.decoded && !seg.note && !seg.errors.length ? h('span', {}, 'left as text') : null,
    ].filter(Boolean);
    return h('tr', {},
      h('td', { class: 'mono' }, seg.src),
      h('td', {}, seg.decoded ? E.codePoints(seg.out).map((cp) => glyph(cp)) : h('span', { class: 'muted' }, 'not decoded')),
      h('td', { class: 'mono' }, seg.decoded ? E.codePoints(seg.out).map(E.uplus).join(' ') : ''),
      h('td', { class: 'notes' }, notes.map((n, i) => [i ? h('br') : null, n])));
  }));
  if (!refs.length) $('#h-dec-table tbody').append(h('tr', {}, h('td', { colspan: 4, class: 'hint' }, s ? 'No character references found.' : 'Paste HTML to see each reference.')));
}

function renderHtmlEncode() {
  const which = $('input[name="h-which"]:checked').value;
  const form = $('input[name="h-form"]:checked').value;
  $('#h-enc-out').textContent = E.encodeHtml($('#h-enc-in').value, ent, { which, form });
}

// ---- UTF explainer ------------------------------------------------------------

// Payload slices get a color by bit position, so the low bits look the same
// in every form: the last UTF-8 byte and the low surrogate are always u3.
const u8class = (len, i) => 'u' + (4 - len + i);
const bitRange = (x) => x.hi === x.lo ? `bit ${x.lo}` : `bits ${x.hi}–${x.lo}`;
const U_EDGES = [0x7F, 0x80, 0x7FF, 0x800, 0xD7FF, 0xE000, 0xFFFF, 0x10000, 0x10FFFF];
const U_MAX_CARDS = 24;

// One unit's bits: prefix, then payload. `waste` marks leading payload bits
// that an overlong form spends on zeros.
function unitBits(prefix, bits, cls, waste = 0) {
  return h('span', { class: 'u8b' },
    prefix ? h('span', { class: 'pre' }, prefix) : null,
    waste ? h('span', { class: 'waste' }, bits.slice(0, Math.min(waste, bits.length))) : null,
    waste < bits.length ? h('span', { class: cls }, bits.slice(Math.max(0, waste))) : null);
}

// A unit column: the payload bits it takes, aligned over the unit itself.
function unitCol(x, cls, hexText, role, cap = true) {
  return h('div', { class: 'u8col' },
    cap ? h('span', { class: 'u8b from', 'aria-hidden': 'true' },
      x.prefix ? h('span', { class: 'pre ghost' }, x.prefix) : null, h('span', { class: cls }, x.bits)) : null,
    cap ? h('span', { class: 'u8cap' }, '↓ ', bitRange(x)) : null,
    unitBits(x.prefix, x.bits, cls),
    h('span', { class: 'u8hex' }, hexText),
    h('span', { class: 'u8role' }, role));
}

// A number in binary, a hex digit over each nibble. `owner(pos)` gives each
// bit's class; bits with no owner are dim.
function nibbleRow(label, value, width, used, owner, note) {
  const bin = value.toString(2).padStart(width, '0');
  const hx = E.hex(value, width / 4);
  const nibs = [];
  for (let n = 0; n < width / 4; n++) {
    const bits = [];
    for (let k = 0; k < 4; k++) bits.push(h('span', { class: owner(width - 1 - (n * 4 + k)) || 'unused' }, bin[n * 4 + k]));
    nibs.push(h('span', { class: 'nib' }, h('span', { class: 'hexd' }, hx[n]), h('span', { class: 'nbits' }, bits)));
  }
  return h('div', { class: 'u8cp' },
    h('span', { class: 'u8k' }, label),
    h('span', { class: 'nibs', role: 'img', 'aria-label': `${label}: ${hx} in binary, ${bin.slice(width - used)}` }, nibs),
    note ? h('span', { class: 'hint u8note' }, note) : null);
}

const byteOrder = (units, size) => h('p', { class: 'u8bo' },
  h('span', {}, h('span', { class: 'muted' }, 'BE '), h('code', {}, E.bytesToHex(units.flatMap((u) => E.unitBytes(u, size, false))))),
  h('span', {}, h('span', { class: 'muted' }, 'LE '), h('code', {}, E.bytesToHex(units.flatMap((u) => E.unitBytes(u, size, true))))));

function utf8Block(cp, overlong, lone) {
  const len = E.utf8Length(cp);
  const lay = E.utf8Layout(cp, len);
  const total = lay.reduce((a, x) => a + x.bits.length, 0);
  const owner = [];
  lay.forEach((x, i) => { for (let k = x.hi; k >= x.lo; k--) owner[k] = u8class(len, i); });
  const rows = [];
  if (overlong && !lone) {
    for (let l = len + 1; l <= 4; l++) {
      const o = E.utf8Layout(cp, l);
      let left = o.reduce((a, x) => a + x.bits.length, 0) - total;
      rows.push(h('li', {},
        h('span', { class: 'olen' }, `${l} bytes`),
        h('span', { class: 'obytes' }, o.map((x, i) => {
          const w = Math.min(left, x.bits.length); left -= w;
          return [i ? ' ' : '', unitBits(x.prefix, x.bits, u8class(l, i), w)];
        })),
        h('code', {}, E.bytesToHex(o.map((x) => x.byte)))));
    }
  }
  return h('section', { class: 'ublock' },
    h('h4', {}, 'UTF-8', h('span', { class: 'muted' }, ` · ${len} byte${len === 1 ? '' : 's'}`)),
    lone ? h('p', { class: 'hint error' }, 'Not encodable: an encoder writes EF BF BD (U+FFFD). The pattern below is what a decoder must reject.') : null,
    nibbleRow('Code point', cp, Math.ceil(total / 4) * 4, total, (pos) => owner[pos],
      total % 4 ? `${total} payload bits. The dim bits are 0 for every code point in this form.` : null),
    h('div', { class: 'u8cols' }, lay.map((x, i) =>
      unitCol(x, u8class(len, i), E.hex(x.byte, 2), len === 1 ? 'ASCII' : i === 0 ? `lead, ${len} bytes` : 'continuation'))),
    rows.length ? h('div', { class: 'u8over' }, h('ul', { 'aria-label': 'Overlong forms' }, rows)) : null);
}

function utf16Block(cp, lone) {
  const lay = E.utf16Layout(cp);
  const units = lay.units.map((u) => u.unit);
  const cls = (i) => lay.pair ? (i ? 'u3' : 'u1') : 'u3';
  return h('section', { class: 'ublock' },
    h('h4', {}, 'UTF-16', h('span', { class: 'muted' }, ` · ${units.length} unit${units.length === 1 ? '' : 's'}, ${units.length * 2} bytes`)),
    lone ? h('p', { class: 'hint error' }, 'Unpaired surrogate: ill-formed UTF-16, though a JavaScript string can hold one.') : null,
    lay.pair
      ? nibbleRow('Minus 10000', lay.value, 20, 20, (pos) => pos >= 10 ? 'u1' : 'u3', `${E.hex(cp)} − 10000 = ${E.hex(lay.value, 5)}, a 20-bit number.`)
      : nibbleRow('Code point', cp, 16, 16, () => 'u3', null),
    h('div', { class: 'u8cols' }, lay.units.map((x, i) =>
      unitCol(x, cls(i), E.hex(x.unit), !lay.pair ? (lone ? 'lone surrogate' : 'the code point itself') : i ? 'low surrogate' : 'high surrogate', lay.pair))),
    byteOrder(units, 2));
}

function utf32Block(cp, lone) {
  const x = { prefix: '', bits: cp.toString(2).padStart(32, '0'), hi: 31, lo: 0 };
  return h('section', { class: 'ublock' },
    h('h4', {}, 'UTF-32', h('span', { class: 'muted' }, ' · 1 unit, 4 bytes')),
    lone ? h('p', { class: 'hint error' }, 'Surrogates are not allowed in UTF-32 either.') : null,
    h('div', { class: 'u8cols' }, h('div', { class: 'u8col' },
      h('span', { class: 'u8b bytes32' }, [0, 1, 2, 3].map((i) => {
        const lo = i * 8, hi = lo + 8, cut = Math.min(Math.max(11 - lo, 0), 8);
        return h('span', { class: 'byte' }, cut ? h('span', { class: 'unused' }, x.bits.slice(lo, lo + cut)) : null,
          cut < 8 ? h('span', { class: 'u3' }, x.bits.slice(lo + cut, hi)) : null);
      })),
      h('span', { class: 'u8hex' }, E.hex(cp, 8)),
      h('span', { class: 'u8role' }, 'the code point, top 11 bits always 0'))),
    byteOrder([cp], 4));
}

function utfCard(cp, overlong) {
  const lone = E.isSurrogate(cp);
  return h('article', { class: 'u8card' + (lone ? ' lone' : '') },
    h('header', {},
      glyph(cp),
      h('button', { type: 'button', class: 'cpbtn', onclick: () => openChar(cp) }, E.uplus(cp)),
      h('span', { class: 'name' }, ucd.label(cp))),
    utf8Block(cp, overlong, lone),
    utf16Block(cp, lone),
    utf32Block(cp, lone));
}

function renderUtf() {
  const s = $('#u8-text').value;
  writeHash('utf', { s });
  const cps = E.codePoints(s);
  const overlong = $('#u8-overlong').checked;
  $('#u8-overnote').hidden = !overlong;
  $('#u8-cards').replaceChildren(...cps.slice(0, U_MAX_CARDS).map((cp) => utfCard(cp, overlong)));
  if (!cps.length) $('#u8-cards').append(h('p', { class: 'hint' }, 'Type a character to see its bits.'));
  const more = $('#u8-more');
  more.hidden = cps.length <= U_MAX_CARDS;
  more.textContent = `Showing the first ${U_MAX_CARDS} of ${cps.length.toLocaleString()} code points.`;

  const lens = new Set(cps.map(E.utf8Length));
  for (const tr of $$('#u8-forms tbody tr')) tr.classList.toggle('on', lens.has(+tr.dataset.len));
  const kinds = new Set(cps.map((cp) => E.isSurrogate(cp) ? 'sur' : cp > 0xFFFF ? 'pair' : 'bmp'));
  for (const tr of $$('#u16-forms tbody tr')) tr.classList.toggle('on', kinds.has(tr.dataset.kind));
  for (const tr of $$('#u32-forms tbody tr')) tr.classList.toggle('on', cps.length > 0);
  const used = new Set(E.utf8Bytes(s));
  for (const b of $$('#u8-map .cell')) b.classList.toggle('used', used.has(+b.dataset.b));
}

function initUtf() {
  $('#u8-edges').replaceChildren(...U_EDGES.map((cp) =>
    h('button', { type: 'button', class: 'chip', onclick: () => { $('#u8-text').value = String.fromCodePoint(cp); renderUtf(); } }, E.uplus(cp))));

  const pat = (prefix, n, cls) => h('span', { class: 'u8b' }, prefix ? h('span', { class: 'pre' }, prefix) : null, h('span', { class: cls }, 'x'.repeat(n)));
  $('#u8-forms tbody').replaceChildren(...E.UTF8_FORMS.map((f) => {
    const lay = E.utf8Layout(f.min, f.len);
    return h('tr', { 'data-len': f.len },
      h('td', { class: 'mono' }, `${E.uplus(f.min)}–${E.uplus(f.max)}`),
      h('td', {}, String(f.payload.reduce((a, b) => a + b, 0))),
      ...[0, 1, 2, 3].map((i) => h('td', { class: 'mono' }, lay[i] ? pat(lay[i].prefix, lay[i].bits.length, u8class(f.len, i)) : '')));
  }));
  $('#u16-forms tbody').replaceChildren(
    h('tr', { 'data-kind': 'bmp' }, h('td', { class: 'mono' }, 'U+0000–U+D7FF, U+E000–U+FFFF'), h('td', {}, '1'), h('td', { class: 'mono' }, pat('', 16, 'u3')), h('td', {})),
    h('tr', { 'data-kind': 'sur' }, h('td', { class: 'mono' }, 'U+D800–U+DFFF'), h('td', {}, '—'), h('td', { colspan: 2 }, 'Reserved for surrogates. No characters.')),
    h('tr', { 'data-kind': 'pair' }, h('td', { class: 'mono' }, 'U+10000–U+10FFFF'), h('td', {}, '2'),
      h('td', { class: 'mono' }, pat('110110', 10, 'u1')), h('td', { class: 'mono' }, pat('110111', 10, 'u3'))));
  $('#u32-forms tbody').replaceChildren(h('tr', {}, h('td', { class: 'mono' }, 'U+0000–U+10FFFF'),
    h('td', { class: 'mono' }, h('span', { class: 'u8b' }, h('span', { class: 'pre' }, '0'.repeat(11)), h('span', { class: 'u3' }, 'x'.repeat(21))))));
  $('#u-bom tbody').replaceChildren(...[
    ['UTF-8', E.utf8(0xFEFF)], ['UTF-16BE', E.unitBytes(0xFEFF, 2, false)], ['UTF-16LE', E.unitBytes(0xFEFF, 2, true)],
    ['UTF-32BE', E.unitBytes(0xFEFF, 4, false)], ['UTF-32LE', E.unitBytes(0xFEFF, 4, true)],
  ].map(([k, b]) => h('tr', {}, h('td', {}, k), h('td', { class: 'mono' }, E.bytesToHex(b)))));

  const NAMES = { ascii: 'ASCII', cont: 'Continuation', lead2: 'Lead, 2 bytes', lead3: 'Lead, 3 bytes', lead4: 'Lead, 4 bytes', never: 'Never valid' };
  const roles = Array.from({ length: 256 }, (_, b) => E.utf8ByteRole(b));
  const count = {};
  for (const r of roles) count[r.role] = (count[r.role] || 0) + 1;
  $('#u8-legend').replaceChildren(...Object.entries(NAMES).map(([k, v]) => h('li', {}, h('span', { class: 'sw r-' + k }), `${v} (${count[k]})`)));
  const show = (b) => {
    $('#u8-byte').replaceChildren(h('strong', { class: 'mono' }, `${E.hex(b, 2)} = ${b.toString(2).padStart(8, '0')}`), ' ', roles[b].text);
    for (const c of $$('#u8-map .cell')) c.classList.toggle('sel', +c.dataset.b === b);
  };
  const rows = [h('div', { role: 'row', class: 'chart-row head' }, h('span', { role: 'columnheader', class: 'rowhead' }, ''),
    ...Array.from({ length: 16 }, (_, i) => h('span', { role: 'columnheader' }, i.toString(16).toUpperCase())))];
  for (let hi = 0; hi < 16; hi++) {
    rows.push(h('div', { role: 'row', class: 'chart-row' },
      h('span', { role: 'rowheader', class: 'rowhead' }, hi.toString(16).toUpperCase() + 'x'),
      Array.from({ length: 16 }, (_, lo) => {
        const b = hi * 16 + lo;
        return h('span', { role: 'gridcell' }, h('button', { type: 'button', class: 'cell r-' + roles[b].role, 'data-b': b,
          'aria-label': `${E.hex(b, 2)}: ${NAMES[roles[b].role]}`, onclick: () => show(b) }, E.hex(b, 2)));
      })));
  }
  $('#u8-map').replaceChildren(...rows);
  $('#u8-second tbody').replaceChildren(...[...E.UTF8_SECOND].map(([b, [lo, hi, why]]) => h('tr', {},
    h('td', { class: 'mono' }, E.hex(b, 2)), h('td', { class: 'mono' }, `${E.hex(lo, 2)}–${E.hex(hi, 2)}`), h('td', {}, why[0].toUpperCase() + why.slice(1) + '.'))));
  show(0xE2);

  $('#u8-text').addEventListener('input', debounce(renderUtf, 60));
  $('#u8-overlong').addEventListener('change', renderUtf);
}

// ---- Decode -------------------------------------------------------------------

const BYTE_FORMATS = new Set(['hex', 'decimal', 'base64', 'percent', 'bytes-escapes']);
const FORMAT_NAMES = Object.fromEntries($$('#d-format option').map((o) => [o.value, o.textContent]));
function renderDecode() {
  const s = $('#d-in').value;
  let format = $('#d-format').value;
  const note = $('#d-note');
  note.textContent = '';
  note.className = 'hint';
  if (format === 'auto') {
    format = E.detectFormat(s);
    if (s.trim() && format) note.textContent = `Detected: ${FORMAT_NAMES[format]}. Pick a format to override.`;
    else if (s.trim()) note.textContent = 'Could not tell the format. Pick one.';
  }
  $('#d-enc-wrap').hidden = !(format && BYTE_FORMATS.has(format));
  let text = '', units = null, bytes = null;
  try {
    if (!format) text = '';
    else if (BYTE_FORMATS.has(format) || format === 'mojibake') {
      bytes = format === 'hex' ? E.parseHexBytes(s)
        : format === 'decimal' ? E.parseDecimalBytes(s)
        : format === 'base64' ? E.bytesFromBase64(s)
        : format === 'percent' ? E.parsePercent(s)
        : format === 'bytes-escapes' ? E.parseByteEscapes(s)
        : E.mojibakeBytes(s);
      const enc = format === 'mojibake' ? 'utf-8' : $('#d-enc').value;
      if (enc === 'utf-8') {
        units = E.decodeUtf8(bytes);
        text = units.map((u) => String.fromCodePoint(u.cp)).join('');
      } else {
        text = new TextDecoder(enc).decode(new Uint8Array(bytes));
      }
    } else if (format === 'js') text = E.parseJsEscapes(s);
    else if (format === 'css') text = E.parseCssEscapes(s);
    else if (format === 'html') text = E.decodeHtml(s, ent).text;
    else if (format === 'codepoints') text = E.fromCodePoints(E.parseCodePoints(s));
  } catch (err) {
    note.textContent = err.message;
    note.className = 'hint error';
  }
  $('#d-out').textContent = text;
  const wrap = $('#d-bytes-wrap');
  wrap.hidden = !units || !units.length;
  if (units) {
    const errs = units.filter((u) => u.error).length;
    if (errs) note.textContent += (note.textContent ? ' ' : '') + `${errs} ill-formed sequence${errs === 1 ? '' : 's'} replaced with U+FFFD.`;
    $('#d-bytes tbody').replaceChildren(...units.slice(0, 2000).map((u) => h('tr', { class: u.error ? 'bad' : null },
      h('td', { class: 'mono' }, String(u.start)),
      h('td', { class: 'mono' }, E.bytesToHex(bytes.slice(u.start, u.end))),
      h('td', {}, glyph(u.cp), ' ', h('code', {}, E.uplus(u.cp))),
      h('td', {}, u.error || ucd.label(u.cp)))));
  }
  writeHash('decode', {});
}

// ---- Compare ------------------------------------------------------------------

function lcsDiff(a, b) {
  const n = a.length, m = b.length;
  if (n * m > 4e6) return null;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push(['=', a[i]]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push(['-', a[i++]]);
    else out.push(['+', b[j++]]);
  }
  while (i < n) out.push(['-', a[i++]]);
  while (j < m) out.push(['+', b[j++]]);
  return out;
}

function renderCompare() {
  const a = $('#c-a').value, b = $('#c-b').value;
  const checks = [
    ['Identical code points', (x) => x],
    ['Equal after NFC', (x) => x.normalize('NFC')],
    ['Equal after NFKC', (x) => x.normalize('NFKC')],
    ['Equal after NFKC and toLowerCase()', (x) => x.normalize('NFKC').toLowerCase()],
    ['Equal after NFC and removing default-ignorable code points', (x) => E.fromCodePoints(E.codePoints(x.normalize('NFC')).filter((cp) => !ucd.flags(cp).includes('Default_Ignorable_Code_Point')))],
  ];
  $('#c-summary').replaceChildren(...(a || b ? checks.map(([label, f]) => {
    const yes = f(a) === f(b);
    return h('li', { class: yes ? 'yes' : 'no' }, h('span', { class: 'verdict' }, yes ? 'Yes' : 'No'), ' ', label);
  }) : []));
  const ca = E.codePoints(a), cb = E.codePoints(b);
  const d = lcsDiff(ca, cb);
  const tb = $('#c-diff tbody');
  if (!d) { tb.replaceChildren(h('tr', {}, h('td', { colspan: 4, class: 'hint' }, 'Too long to diff here.'))); return; }
  // Collapse long runs of equal code points.
  const rows = [];
  for (let k = 0; k < d.length; k++) {
    const [op, cp] = d[k];
    if (op === '=') {
      let r = k; while (r < d.length && d[r][0] === '=') r++;
      if (r - k > 6) {
        const keep = (idx) => idx < k + 2 || idx >= r - 2;
        for (let x = k; x < r; x++) {
          if (keep(x)) rows.push(d[x]);
          else if (x === k + 2) rows.push(['…', r - k - 4]);
        }
        k = r - 1;
        continue;
      }
    }
    rows.push([op, cp]);
  }
  tb.replaceChildren(...rows.map(([op, cp]) => op === '…'
    ? h('tr', { class: 'skip-row' }, h('td', { colspan: 4 }, `${cp.toLocaleString()} matching code points`))
    : h('tr', { class: op === '-' ? 'del' : op === '+' ? 'ins' : null },
      h('td', { class: 'op' }, h('span', { 'aria-label': op === '-' ? 'only in A' : op === '+' ? 'only in B' : 'in both' }, op === '-' ? 'A' : op === '+' ? 'B' : '=')),
      h('td', { class: 'g' }, glyph(cp)),
      h('td', {}, h('button', { type: 'button', class: 'cpbtn', onclick: () => openChar(cp) }, E.uplus(cp))),
      h('td', { class: 'name' }, ucd.label(cp)))));
  if (!rows.length) tb.replaceChildren(h('tr', {}, h('td', { colspan: 4, class: 'hint' }, 'Enter two strings.')));
}

// ---- Wiring -------------------------------------------------------------------

function applyRoute() {
  const { tab, params } = readHash();
  showTab(tab);
  if (!ucd) return;
  if (tab === 'inspect' && params.has('s') && params.get('s') !== $('#in-text').value) { $('#in-text').value = params.get('s'); renderInspect(); }
  if (tab === 'utf' && params.has('s') && params.get('s') !== $('#u8-text').value) { $('#u8-text').value = params.get('s'); renderUtf(); }
  if (tab === 'characters') {
    if (params.has('q') && params.get('q') !== $('#ch-q').value) { $('#ch-q').value = params.get('q'); renderSearch(); }
    if (params.has('b')) { const b = ucd.block(parseInt(params.get('b'), 16)); if (b && +$('#ch-block').value !== b.start) selectBlock(b.start); }
    if (params.has('cat') && params.get('cat') !== $('#ch-cat').value) selectCategory(params.get('cat'));
    if (params.has('c')) openChar(parseInt(params.get('c'), 16));
  }
}

async function load() {
  const get = (u, kind) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return r[kind](); });
  const [ucdJson, names, entities] = await Promise.all([get('/data/ucd.json', 'json'), get('/data/names.txt', 'text'), get('/data/entities.json', 'json')]);
  ucd = new UCD(ucdJson, names);
  ent = E.buildEntityTables(entities);
  for (const el of $$('.ucd-version')) el.textContent = ucd.version;
}

function init() {
  const inText = $('#in-text');
  const reInspect = debounce(renderInspect, 60);
  inText.addEventListener('input', reInspect);
  $('#in-ascii').addEventListener('change', renderInspect);

  const reSearch = debounce(() => { resultLimit = 200; renderSearch(); }, 120);
  $('#ch-q').addEventListener('input', reSearch);
  $('#ch-form').addEventListener('submit', (e) => { e.preventDefault(); renderSearch(); });
  $('#ch-more').addEventListener('click', () => { resultLimit += 400; renderSearch(); });
  for (const b of $$('[data-q]')) b.addEventListener('click', () => { $('#ch-q').value = b.dataset.q; resultLimit = 200; renderSearch(); });
  const sel = $('#ch-block');
  sel.replaceChildren(...ucd.blocks.map((b) => h('option', { value: String(b.start) }, `${b.name} (${E.hex(b.start)}–${E.hex(b.end)})`)));
  sel.addEventListener('change', () => { blockPage = 0; renderBlock(); });
  const catSel = $('#ch-cat');
  const keys = ucd.categoryKeys();
  const group = (label, list) => h('optgroup', { label }, list.map((k) => h('option', { value: k }, ucd.categoryLabel(k))));
  catSel.replaceChildren(
    group('General_Category groups', keys.filter((k) => ucd.categoryKind(k) === 'group')),
    group('General_Category values', keys.filter((k) => ucd.categoryKind(k) === 'gc')),
    group('Binary properties', keys.filter((k) => ucd.categoryKind(k) === 'prop')));
  catSel.addEventListener('change', () => { catPage = 0; renderCategory(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || current !== 'characters' || dlg.open) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
    e.preventDefault();
    $('#ch-q').focus();
  });

  $('#h-dec-in').addEventListener('input', debounce(renderHtmlDecode, 60));
  for (const r of $$('input[name="h-ctx"]')) r.addEventListener('change', renderHtmlDecode);
  $('#h-enc-in').addEventListener('input', debounce(renderHtmlEncode, 60));
  for (const r of $$('input[name="h-which"], input[name="h-form"]')) r.addEventListener('change', renderHtmlEncode);

  $('#d-in').addEventListener('input', debounce(renderDecode, 80));
  $('#d-format').addEventListener('change', renderDecode);
  $('#d-enc').addEventListener('change', renderDecode);
  $('#d-inspect').addEventListener('click', () => { inText.value = $('#d-out').textContent; location.hash = 'inspect'; renderInspect(); });
  $('#d-again').addEventListener('click', () => { $('#d-in').value = $('#d-out').textContent; renderDecode(); });

  const reCompare = debounce(renderCompare, 80);
  $('#c-a').addEventListener('input', reCompare);
  $('#c-b').addEventListener('input', reCompare);

  initUtf();

  window.addEventListener('hashchange', applyRoute);

  // Starting content, so each tool shows what it does.
  const { tab, params } = readHash();
  if (tab !== 'inspect' || !params.has('s')) inText.value = 'Café \u{1F469}\u{1F3FD}‍\u{1F4BB} ≠ é';
  if (!$('#h-dec-in').value) $('#h-dec-in').value = 'Fish &amp chips &notit; &#128;5 &#x1F600; &bogus; <a href="?a=1&copy=2&lt=3">';
  if (!$('#h-enc-in').value) $('#h-enc-in').value = '<p class="note">Café — “quotes” ≂̸ \u{1F600}</p>';
  if (!$('#u8-text').value) $('#u8-text').value = 'Aé€😀';
  if (!$('#d-in').value) $('#d-in').value = 'Caf\\xC3\\xA9 \\xF0\\x9F\\x98 \\xED\\xA0\\x80 ok';
  if (!$('#c-a').value) { $('#c-a').value = 'Café'; $('#c-b').value = 'Café'; }
  renderInspect();
  renderHtmlDecode();
  renderHtmlEncode();
  renderUtf();
  renderDecode();
  renderCompare();
  selectBlock(0x2190);
  selectCategory('Zs');
  applyRoute();
  booting = false;
}

// The fragment identifies the current view and its input.
$('.skip').addEventListener('click', (event) => {
  event.preventDefault();
  $('#main').focus();
});

showTab(readHash().tab);
load().then(() => {
  $('#loading').remove();
  init();
}).catch((err) => {
  const p = $('#loading');
  p.textContent = `Could not load the Unicode data (${err.message}). Reload to try again.`;
  p.className = 'status error';
});
