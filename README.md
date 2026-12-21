# Encoding

Unicode and text encoding tools: inspect a string, find characters, encode and decode HTML character references, see how UTF-8, UTF-16 and UTF-32 lay out bits, decode bytes and escapes, compare strings.

Spacefast publishes `site/` directly using `sf.jsonc`. No build or install step is needed.

Run `python3 -m http.server --directory site` and open <http://localhost:8000/>. Run `node --test` from the repository root to check the project links.

## Data

`site/data/` is committed:

- `entities.json`: the WHATWG list of named character references, unmodified from <https://html.spec.whatwg.org/entities.json>. The HTML Standard says the list will not change. Keys without `;` are the legacy references the tokenizer accepts without a semicolon; `site/js/encode.js` derives that set from the file.
- `ucd.json` and `names.txt`: generated from the Unicode Character Database by `tools/ucd/`.

To move to a new Unicode version, change the `@unicode/unicode-*` dependency in `tools/ucd/package.json` and the path in `tools/ucd/generate.mjs`, then:

```sh
cd tools/ucd && npm install && npm run generate
```

Review the diff of `site/data/` before committing. `names.txt` has one line per character.

## Licenses

- Unicode data: [Unicode License v3](site/data/LICENSE-Unicode-3.0.txt), served with the data.
- `entities.json`: © WHATWG (Apple, Google, Mozilla, Microsoft), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Credited in the site footer.
