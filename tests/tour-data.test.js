/**
 * Integrity of the onboarding tour's hand-maintained data.
 *
 * These maps live in public/js/app.js and fail quietly: a marker aimed at a bullet that
 * doesn't exist still paints on the screenshot but never gets a number in the legend, a
 * group range that stops short silently labels a slide with the wrong section, and a
 * shot listed without its file leaves an empty frame. Nothing at runtime complains, so
 * check it here instead.
 *
 * Run with `npm test` (node --test, no dependencies).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { join } = require('node:path');

const ROOT = join(__dirname, '..');
const src = readFileSync(join(ROOT, 'public/js/app.js'), 'utf8');

/**
 * app.js is a browser script, not a module, so lift the literals out by balancing
 * brackets from the declaration and evaluating just that slice.
 */
function grabLiteral(name, open, close) {
  const decl = src.indexOf(`const ${name} = ${open}`);
  assert.ok(decl >= 0, `${name} not found in public/js/app.js`);
  const from = src.indexOf(open, decl);
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    if (src[i] === open) depth++;
    else if (src[i] === close && --depth === 0) return runInNewContext(`(${src.slice(from, i + 1)})`, {});
  }
  throw new Error(`unbalanced ${open}${close} while reading ${name}`);
}

function grabSet(name) {
  const m = src.match(new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\)`));
  assert.ok(m, `${name} not found in public/js/app.js`);
  return new Set(runInNewContext(`([${m[1]}])`, {}));
}

const OB_TOUR = grabLiteral('OB_TOUR', '[', ']');
const OB_HOTSPOTS = grabLiteral('OB_HOTSPOTS', '{', '}');
const OB_TOUR_GROUPS = grabLiteral('OB_TOUR_GROUPS', '[', ']');
const OB_TOUR_I18N = grabLiteral('OB_TOUR_I18N', '{', '}');
const OB_SHOTS = grabSet('OB_SHOTS');
const OB_SHOT_LANGS = grabSet('OB_SHOT_LANGS');

const byId = new Map(OB_TOUR.map((s) => [s.id, s]));

test('every slide has an id, title, bullets and a preview', () => {
  const ids = new Set();
  for (const s of OB_TOUR) {
    assert.ok(s.id, 'a slide is missing its id');
    assert.ok(!ids.has(s.id), `duplicate slide id "${s.id}"`);
    ids.add(s.id);
    assert.ok(s.title && s.desc, `${s.id}: missing title or desc`);
    assert.ok(Array.isArray(s.bullets) && s.bullets.length, `${s.id}: no bullets`);
    assert.ok(s.preview, `${s.id}: no preview`);
  }
});

test('tour groups tile every slide exactly once', () => {
  // obGroupOf() falls back to the first group when a slide is outside every range,
  // which would silently badge it "Getting started".
  const covered = [];
  for (const g of OB_TOUR_GROUPS) {
    assert.ok(g.from <= g.to, `${g.label}: from ${g.from} > to ${g.to}`);
    for (let i = g.from; i <= g.to; i++) {
      assert.ok(!covered.includes(i), `slide ${i} is claimed by more than one group`);
      covered.push(i);
    }
  }
  covered.sort((a, b) => a - b);
  // Build the expected array in THIS realm. OB_TOUR came out of runInNewContext, so
  // OB_TOUR.map(...) would carry the sandbox's Array.prototype and assert/strict's
  // deepEqual (aliased to deepStrictEqual) rejects it as cross-realm despite equal values.
  const expected = Array.from({ length: OB_TOUR.length }, (_, i) => i);
  assert.deepEqual(covered, expected,
    'group ranges do not cover exactly slides 0..' + (OB_TOUR.length - 1));
});

test('every slide claiming a shot ships that image in every shipped language', () => {
  for (const preview of OB_SHOTS) {
    assert.ok([...byId.values()].some((s) => s.preview === preview),
      `OB_SHOTS lists "${preview}" but no slide uses it`);
    for (const lang of OB_SHOT_LANGS) {
      const rel = `public/media/tour/${lang}/${preview}.webp`;
      assert.ok(existsSync(join(ROOT, rel)), `missing image: ${rel}`);
    }
  }
});

test('english shots always exist — they are the fallback for every other language', () => {
  assert.ok(OB_SHOT_LANGS.has('en'), 'OB_SHOT_LANGS must contain "en"');
  for (const preview of OB_SHOTS) {
    assert.ok(existsSync(join(ROOT, `public/media/tour/en/${preview}.webp`)),
      `missing English fallback for "${preview}"`);
  }
});

test('every hotspot points at a bullet that exists, once, inside the image', () => {
  for (const [id, spots] of Object.entries(OB_HOTSPOTS)) {
    const slide = byId.get(id);
    assert.ok(slide, `OB_HOTSPOTS has "${id}" but no slide with that id`);
    assert.ok(OB_SHOTS.has(slide.preview),
      `"${id}" has hotspots but its preview "${slide.preview}" ships no shot to pin them on`);
    const claimed = new Set();
    spots.forEach((h, k) => {
      assert.ok(Number.isInteger(h.b) && h.b >= 1 && h.b <= slide.bullets.length,
        `${id}: marker ${k + 1} points at bullet ${h.b}, but the slide has ${slide.bullets.length}`);
      assert.ok(!claimed.has(h.b),
        `${id}: two markers point at bullet ${h.b} — the legend can only number one`);
      claimed.add(h.b);
      assert.ok(h.x >= 0 && h.x <= 100 && h.y >= 0 && h.y <= 100,
        `${id}: marker ${k + 1} at ${h.x},${h.y} falls outside the image`);
    });
  }
});

test('localized slides keep the English bullet count', () => {
  // obItem() spreads the localized override over the English slide, so a shorter
  // bullets array there would leave a marker numbered past the end of the legend.
  for (const [lang, slides] of Object.entries(OB_TOUR_I18N)) {
    for (const [id, loc] of Object.entries(slides)) {
      if (!loc.bullets) continue;
      const slide = byId.get(id);
      assert.ok(slide, `OB_TOUR_I18N.${lang} has "${id}" but no slide with that id`);
      assert.equal(loc.bullets.length, slide.bullets.length,
        `${lang}/${id}: ${loc.bullets.length} bullets vs ${slide.bullets.length} in English — markers would mis-number`);
    }
  }
});

const tourSource = readFileSync(join(ROOT, 'public/js/workspace-tour.js'), 'utf8');
const tourSteps = runInNewContext(tourSource + '\nworkspaceTourSteps');
test('First sign-in walks through five tasks without navigating to inaccessible routes', () => {
  const slides = grabLiteral('OB_TOUR', '[', ']');
  const entries = slides.filter(s => s.route).map(s => [s.route,{}]);
  const ids = (allowed,full=false) => Array.from(tourSteps(slides,allowed,full),s=>s.id);
  assert.deepEqual(ids(entries),['dashboard','employees','hardware','handover','reports']);
  assert.deepEqual(ids(entries,true),Array.from(entries,([route])=>slides.find(s=>s.route===route).id));
  assert.deepEqual(ids([['#/assets'],['#/handover']]),['hardware','handover']);
  assert.deepEqual(ids([['#/licenses']]),['licenses']);
  assert.deepEqual(ids([]),[]);
});

test('Tour screenshots match every selectable language, including regional locales', () => {
  const i18n = readFileSync(join(ROOT,'public/js/i18n.js'),'utf8');
  const languages = Object.keys(runInNewContext('('+i18n.match(/const LANGS = (\{[^}]+\})/)[1]+')'));
  assert.deepEqual([...OB_SHOT_LANGS].sort(),languages.sort());
  const helper = src.slice(src.indexOf('function tourShotUrl'),src.indexOf('const OB_HOTSPOTS'));
  const url = runInNewContext(helper+'\ntourShotUrl',{OB_SHOT_LANGS});
  assert.match(url('dashboard','tr-TR'),/^\/media\/tour\/tr\/dashboard\.webp/);
  assert.match(url('dashboard','unknown'),/^\/media\/tour\/en\/dashboard\.webp/);
  for(const preview of OB_SHOTS){
    const variants = new Set();
    for(const lang of languages){
      const file = readFileSync(join(ROOT,'public',url(preview,lang).split('?')[0]));
      assert.equal(file.toString('ascii',8,12),'WEBP');
      variants.add(file.toString('base64'));
    }
    assert.equal(variants.size,languages.length,preview+' should have distinct localized images');
  }
});
