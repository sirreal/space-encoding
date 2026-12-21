const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

test('the site links to sirre.al, Spacefast and the project repository', () => {
  const html = readFileSync(join(__dirname, '../site/index.html'), 'utf8');
  const footer = html.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/)[1];
  assert.match(html, /<a\b[^>]*href="https:\/\/sirre\.al\/"/);
  assert.match(footer, /<a\b[^>]*href="https:\/\/spacefast\.com\/"[^>]*aria-label="Made with Spacefast"/);
  assert.match(footer, /<a\b[^>]*href="https:\/\/github\.com\/sirreal\/space-encoding">GitHub<\/a>/);
});
