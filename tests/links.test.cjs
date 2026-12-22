const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const html = readFileSync(join(__dirname, '../site/index.html'), 'utf8');
const footer = html.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/)[1];

test('the site links to sirre.al, Spacefast and the project repository', () => {
  assert.match(html, /<a\b[^>]*href="https:\/\/sirre\.al\/"/);
  assert.match(footer, /<a\b[^>]*href="https:\/\/spacefast\.com\/"[^>]*aria-label="Made with Spacefast"/);
  const github = footer.match(/<a\b[^>]*href="https:\/\/github\.com\/sirreal\/space-encoding"[^>]*>([\s\S]*?)<\/a>/);
  assert.ok(github);
  assert.match(github[1], /<svg\b[^>]*aria-hidden="true"[^>]*>/);
  assert.equal(github[1].replace(/<[^>]+>/g, '').trim(), 'GitHub');
});

test('About the data keeps the credits available without hiding the project links', () => {
  const credits = footer.match(/<details>\s*<summary>About the data<\/summary>([\s\S]*?)<\/details>/);
  assert.ok(credits);
  assert.match(credits[1], /class="ucd-version"/);
  for (const url of [
    'https://www.unicode.org/ucd/',
    '/data/LICENSE-Unicode-3.0.txt',
    'https://html.spec.whatwg.org/multipage/named-characters.html',
    'https://creativecommons.org/licenses/by/4.0/',
  ]) {
    assert.ok(credits[1].includes(`href="${url}"`), url);
  }
  assert.doesNotMatch(credits[1], /class="project-links"/);
});
