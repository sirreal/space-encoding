const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

test('the site links to sirre.al, Spacefast and the project repository', () => {
  const html = readFileSync(join(__dirname, '../site/index.html'), 'utf8');
  const footer = html.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/)[1];
  assert.match(html, /<a\b[^>]*href="https:\/\/sirre\.al\/"/);
  assert.match(footer, /<a\b[^>]*href="https:\/\/spacefast\.com\/"[^>]*aria-label="Made with Spacefast"/);
  const github = footer.match(/<a\b[^>]*href="https:\/\/github\.com\/sirreal\/space-encoding"[^>]*>([\s\S]*?)<\/a>/);
  assert.ok(github);
  assert.match(github[1], /<svg\b[^>]*aria-hidden="true"[^>]*>/);
  assert.equal(github[1].replace(/<[^>]+>/g, '').trim(), 'GitHub');
});
