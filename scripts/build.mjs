// Copies public/ to dist/ and generates dist/data/ from the Unicode
// Character Database (via @unicode/unicode-18.0.0) and the WHATWG list of
// named character references (via character-entities).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = path.join(ROOT, 'node_modules/@unicode/unicode-18.0.0');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(DIST, 'data');
const load = async (p) => (await import(pathToFileURL(p).href)).default;

fs.rmSync(DIST, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'public'), DIST, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const MAX = 0x10FFFF;
const hex = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const version = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8')).name.match(/unicode-([\d.]+)/)[1];

const names = await load(path.join(PKG, 'Names/index.mjs'));
const gc = await load(path.join(PKG, 'General_Category/index.mjs'));
const bc = await load(path.join(PKG, 'Bidi_Class/index.mjs'));

// Runs of a map-valued property: flat [start, end, valueIndex, ...].
function runs(map, dflt) {
  const values = [], idx = new Map(), out = [];
  let cur = null, start = 0;
  for (let cp = 0; cp <= MAX + 1; cp++) {
    const v = cp > MAX ? '\0' : (map.get(cp) ?? dflt);
    if (v !== cur) {
      if (cur !== null && cur !== dflt) {
        if (!idx.has(cur)) { idx.set(cur, values.length); values.push(cur); }
        out.push(start, cp - 1, idx.get(cur));
      }
      cur = v; start = cp;
    }
  }
  return { values, runs: out };
}

// Names. Ranges named by code point or by a running number are stored as
// ranges; Hangul syllables are computed in the browser.
const algo = [], plain = [];
const cps = [...names.keys()].sort((a, b) => a - b);
for (let i = 0; i < cps.length; ) {
  const cp = cps[i], nm = names.get(cp);
  if (cp >= 0xAC00 && cp <= 0xD7A3) { i++; continue; }
  let m = nm.match(/^(.*-)([0-9A-F]{4,6})$/);
  if (m && parseInt(m[2], 16) === cp) {
    let j = i;
    while (j + 1 < cps.length && cps[j + 1] === cps[j] + 1 && names.get(cps[j + 1]) === m[1] + hex(cps[j + 1])) j++;
    algo.push([cp, cps[j], m[1], 'hex']); i = j + 1; continue;
  }
  m = nm.match(/^(.*-)(\d{3,})$/);
  if (m) {
    const base = parseInt(m[2], 10), pad = m[2].length;
    let j = i;
    while (j + 1 < cps.length && cps[j + 1] === cps[j] + 1 &&
      names.get(cps[j + 1]) === m[1] + String(base + (cps[j + 1] - cp)).padStart(pad, '0')) j++;
    if (j > i) { algo.push([cp, cps[j], m[1], 'dec', base, pad]); i = j + 1; continue; }
  }
  plain.push(hex(cp) + ';' + nm); i++;
}
fs.writeFileSync(path.join(OUT, 'names.txt'), plain.join('\n') + '\n');

const aliases = {};
for (const k of ['Control', 'Abbreviation', 'Alternate', 'Correction', 'Figment']) {
  const m = await load(path.join(PKG, 'Names', k, 'index.mjs'));
  for (const [cp, list] of Object.entries(m)) (aliases[hex(+cp)] ??= []).push(...list.map((a) => [k[0].toLowerCase(), a]));
}

const dirs = (prop) => fs.readdirSync(path.join(PKG, prop))
  .map((d) => [d, path.join(PKG, prop, d, 'ranges.mjs')]).filter(([, f]) => fs.existsSync(f));

// Blocks: the package's directory names drop hyphens ("Latin_1_Supplement").
// These are the official Blocks.txt spellings where underscores-to-spaces is wrong.
const HYPHENATED = {
  Arabic_Extended_A: 'Arabic Extended-A',
  Arabic_Extended_B: 'Arabic Extended-B',
  Arabic_Extended_C: 'Arabic Extended-C',
  Arabic_Presentation_Forms_A: 'Arabic Presentation Forms-A',
  Arabic_Presentation_Forms_B: 'Arabic Presentation Forms-B',
  CJK_Symbols_And_Punctuation: 'CJK Symbols and Punctuation',
  Combining_Diacritical_Marks_For_Symbols: 'Combining Diacritical Marks for Symbols',
  Cuneiform_Numbers_And_Punctuation: 'Cuneiform Numbers and Punctuation',
  Cypro_Minoan: 'Cypro-Minoan',
  Cyrillic_Extended_A: 'Cyrillic Extended-A',
  Cyrillic_Extended_B: 'Cyrillic Extended-B',
  Cyrillic_Extended_C: 'Cyrillic Extended-C',
  Cyrillic_Extended_D: 'Cyrillic Extended-D',
  Devanagari_Extended_A: 'Devanagari Extended-A',
  Egyptian_Hieroglyphs_Extended_A: 'Egyptian Hieroglyphs Extended-A',
  Enclosed_CJK_Letters_And_Months: 'Enclosed CJK Letters and Months',
  Ethiopic_Extended_A: 'Ethiopic Extended-A',
  Ethiopic_Extended_B: 'Ethiopic Extended-B',
  Greek_And_Coptic: 'Greek and Coptic',
  Halfwidth_And_Fullwidth_Forms: 'Halfwidth and Fullwidth Forms',
  Hangul_Jamo_Extended_A: 'Hangul Jamo Extended-A',
  Hangul_Jamo_Extended_B: 'Hangul Jamo Extended-B',
  Ideographic_Symbols_And_Punctuation: 'Ideographic Symbols and Punctuation',
  Kana_Extended_A: 'Kana Extended-A',
  Kana_Extended_B: 'Kana Extended-B',
  Latin_1_Supplement: 'Latin-1 Supplement',
  Latin_Extended_A: 'Latin Extended-A',
  Latin_Extended_B: 'Latin Extended-B',
  Latin_Extended_C: 'Latin Extended-C',
  Latin_Extended_D: 'Latin Extended-D',
  Latin_Extended_E: 'Latin Extended-E',
  Latin_Extended_F: 'Latin Extended-F',
  Latin_Extended_G: 'Latin Extended-G',
  Miscellaneous_Mathematical_Symbols_A: 'Miscellaneous Mathematical Symbols-A',
  Miscellaneous_Mathematical_Symbols_B: 'Miscellaneous Mathematical Symbols-B',
  Miscellaneous_Symbols_And_Arrows: 'Miscellaneous Symbols and Arrows',
  Miscellaneous_Symbols_And_Arrows_Extended: 'Miscellaneous Symbols and Arrows Extended',
  Miscellaneous_Symbols_And_Pictographs: 'Miscellaneous Symbols and Pictographs',
  Myanmar_Extended_A: 'Myanmar Extended-A',
  Myanmar_Extended_B: 'Myanmar Extended-B',
  Myanmar_Extended_C: 'Myanmar Extended-C',
  Phags_Pa: 'Phags-pa',
  Superscripts_And_Subscripts: 'Superscripts and Subscripts',
  Supplemental_Arrows_A: 'Supplemental Arrows-A',
  Supplemental_Arrows_B: 'Supplemental Arrows-B',
  Supplemental_Arrows_C: 'Supplemental Arrows-C',
  Supplemental_Symbols_And_Pictographs: 'Supplemental Symbols and Pictographs',
  Supplementary_Private_Use_Area_A: 'Supplementary Private Use Area-A',
  Supplementary_Private_Use_Area_B: 'Supplementary Private Use Area-B',
  Symbols_And_Pictographs_Extended_A: 'Symbols and Pictographs Extended-A',
  Symbols_For_Legacy_Computing: 'Symbols for Legacy Computing',
  Symbols_For_Legacy_Computing_Supplement: 'Symbols for Legacy Computing Supplement',
  Transport_And_Map_Symbols: 'Transport and Map Symbols',
  Tulu_Tigalari: 'Tulu-Tigalari',
  Unified_Canadian_Aboriginal_Syllabics_Extended_A: 'Unified Canadian Aboriginal Syllabics Extended-A',
};
const blocks = [];
for (const [d, f] of dirs('Block')) {
  if (d === 'No_Block') continue;
  const rs = await load(f);
  const start = Math.min(...rs.map((r) => r.begin)), end = Math.max(...rs.map((r) => r.end)) - 1;
  const name = HYPHENATED[d] || d.replace(/_/g, ' ');
  blocks.push([start, end, name]);
}
blocks.sort((a, b) => a[0] - b[0]);

const scripts = { values: [], runs: [] };
const sr = [];
for (const [d, f] of dirs('Script')) {
  const k = scripts.values.length;
  scripts.values.push(d.replace(/_/g, ' '));
  for (const r of await load(f)) sr.push([r.begin, r.end - 1, k]);
}
sr.sort((a, b) => a[0] - b[0]);
scripts.runs = sr.flat();

const props = {};
for (const p of ['White_Space', 'Default_Ignorable_Code_Point', 'Bidi_Control', 'Join_Control', 'Variation_Selector',
  'Emoji', 'Emoji_Presentation', 'Extended_Pictographic', 'Deprecated', 'Noncharacter_Code_Point', 'Regional_Indicator',
  'Dash', 'Quotation_Mark']) {
  props[p] = (await load(path.join(PKG, 'Binary_Property', p, 'ranges.mjs'))).flatMap((r) => [r.begin, r.end - 1]);
}

fs.writeFileSync(path.join(OUT, 'ucd.json'), JSON.stringify({
  version, gc: runs(gc, 'Unassigned'), bidi: runs(bc, null), scripts, blocks, algo, aliases, props,
}));

const { characterEntities } = await import(pathToFileURL(path.join(ROOT, 'node_modules/character-entities/index.js')).href);
const { characterEntitiesLegacy } = await import(pathToFileURL(path.join(ROOT, 'node_modules/character-entities-legacy/index.js')).href);
fs.writeFileSync(path.join(OUT, 'entities.json'), JSON.stringify({ names: characterEntities, legacy: characterEntitiesLegacy }));

// Sanity checks: fail the build rather than ship bad data.
const nEnt = Object.keys(characterEntities).length;
if (nEnt !== 2125 || characterEntitiesLegacy.length !== 106) throw new Error(`Unexpected entity counts: ${nEnt}, ${characterEntitiesLegacy.length}`);
if (plain.length < 30000 || blocks.length < 300) throw new Error('Unicode data looks incomplete.');
console.log(`Unicode ${version}: ${plain.length} names, ${algo.length} name ranges, ${blocks.length} blocks, ${scripts.values.length} scripts; ${nEnt} named references.`);
