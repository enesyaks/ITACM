/**
 * Ad blockers hide elements by id and class, and drop requests by path. The
 * device detail used to be built from `ad-…` names ("asset detail"), so with a
 * blocker on, every tab was empty and its buttons were gone. Nothing we name may
 * look like an advert, a banner or a tracker.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const BLOCKED = /^(ads?|adv|adverts?|advertisement|adsense|banners?|sponsor(ed)?|promos?|track(er|ing)?|analytics|doubleclick|googletag|gtag)\d*$/i;
const looksBlocked = (name) => name.split(/[-_]/).some((part) => BLOCKED.test(part));

const walk = (dir) => fs.readdirSync(dir, { recursive: true }).map(String)
  .filter((f) => !/(^|[\\/])(vendor|fonts)([\\/]|$)/.test(f));
const files = walk(path.join(root, 'public'));
const read = (f) => fs.readFileSync(path.join(root, 'public', f), 'utf8');

/** Ids and classes a file declares or selects, plus any other `ad-…` style name. */
function names(file) {
  const src = read(file);
  const found = [];
  if (file.endsWith('.css')) {
    const css = src.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/(?<!:)[.#]([a-z][\w-]*)/gi)) found.push(m[1]);
    return found;
  }
  for (const m of src.matchAll(/\b(?:class|id|for|className)\s*=\s*\\?(["'`])([\s\S]*?)\1/g)) {
    found.push(...m[2].split(/[^\w-]+/));
  }
  for (const m of src.matchAll(/["'`\s,(][.#]([a-z][\w-]*)/gi)) found.push(m[1]);
  // Built from parts or passed as a bare id: '#ad-tab-' + key, action: 'ad-repairs'.
  for (const m of src.matchAll(/["'`#.]((?:ads?|adv|banner|sponsor|promo|track)-[\w-]*)/gi)) found.push(m[1]);
  return found;
}

test('no id or class looks like an advert to a blocker', () => {
  const bad = files.filter((f) => /\.(js|css|html)$/.test(f) && !f.endsWith('i18n.js'))
    .flatMap((f) => [...new Set(names(f).filter(looksBlocked))].map((n) => `${f}: ${n}`));
  assert.deepEqual(bad, []);
});

test('no file or API path looks like an advert to a blocker', () => {
  const bad = files.filter((f) => f.split(/[\\/.]/).some(looksBlocked));
  const routes = path.join(root, 'src/routes');
  for (const f of fs.readdirSync(routes)) {
    const src = fs.readFileSync(path.join(routes, f), 'utf8');
    for (const m of src.matchAll(/router\.\w+\(\s*['"`]([^'"`]+)/g)) {
      if (m[1].split('/').some(looksBlocked)) bad.push(`${f}: ${m[1]}`);
    }
  }
  for (const m of fs.readFileSync(path.join(root, 'src/app.js'), 'utf8').matchAll(/['"`](\/api\/[^'"`]+)/g)) {
    if (m[1].split('/').some(looksBlocked)) bad.push(`app.js: ${m[1]}`);
  }
  assert.deepEqual(bad, []);
});
