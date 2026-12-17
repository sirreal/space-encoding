# Encoding

Unicode and text encoding tools: inspect a string, find characters, encode and decode HTML character references, see how UTF-8, UTF-16 and UTF-32 lay out bits, decode bytes and escapes, compare strings.

Static site. `public/` is served as is; `npm run build` copies it to `dist/` and generates `dist/data/` from the Unicode Character Database (`@unicode/unicode-18.0.0`) and the WHATWG named character references (`character-entities`).

To move to a new Unicode version, change the `@unicode/unicode-*` dependency and the paths in `scripts/build.mjs`.

