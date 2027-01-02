import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const site = new URL('../site/', import.meta.url);
const html = readFileSync(new URL('index.html', site), 'utf8');

test('keyword in title, H1 and canonical URL', () => {
  assert.match(html, /<title>TV Battle Map with Fog of War/);
  assert.match(html, /<h1>TV Battle Map with Fog of War<\/h1>/);
  assert.match(html, /rel="canonical" href="https:\/\/factota\.dev\/battle-map\/"/);
  assert.match(html, /battlemap for in-person D&amp;D/i);
});

test('analytics placeholder, schema.org, brand, no private names', () => {
  assert.match(html, /analytics: the hosted copy/);
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const types = ld['@graph'].map(n => n['@type']);
  assert.deepEqual(types, ['WebApplication', 'FAQPage']);
  assert.match(html, /Factota/);
  const all = ['index.html', 'app.js', 'core.js', 'sw.js', '404.html'].map(f => readFileSync(new URL(f, site), 'utf8')).join('\n');
  assert.doesNotMatch(all, /\/Users\/|[\w.-]+@[\w-]+\.[a-z]{2,}/i);
});

test('no external scripts, styles or CDNs', () => {
  for (const m of html.matchAll(/<(script|link)[^>]+(src|href)="([^"]+)"/g)) {
    if (m[1] === 'link' && /canonical/.test(m[0])) continue;
    assert.doesNotMatch(m[3], /^(https?:)?\/\//, 'external: ' + m[3]);
  }
});

test('every id used by app.js exists in the page', () => {
  const js = readFileSync(new URL('app.js', site), 'utf8');
  const ids = new Set([...js.matchAll(/\$\('([A-Za-z]+)'\)/g)].map(m => m[1]));
  for (const id of ids) assert.match(html, new RegExp('id="' + id + '"'), 'missing #' + id);
});

test('offline cache lists files that exist; sitemap has the URL', () => {
  const sw = readFileSync(new URL('sw.js', site), 'utf8');
  for (const f of sw.match(/var FILES = \[([^\]]+)\]/)[1].match(/'[^']+'/g).map(s => s.slice(1, -1))) {
    if (f === './') continue;
    assert.ok(existsSync(new URL(f, site)), 'missing ' + f);
  }
  assert.match(readFileSync(new URL('sitemap.xml', site), 'utf8'), /https:\/\/factota\.dev\/battle-map\//);
});

test('imported scene takes the map size from the decoded image, not from the file', () => {
  const app = readFileSync(new URL('app.js', site), 'utf8');
  assert.match(app, /r\.scene\.map\.w = img\.naturalWidth; r\.scene\.map\.h = img\.naturalHeight;/);
});

test('scene import refuses files over the size cap before reading them', () => {
  const app = readFileSync(new URL('app.js', site), 'utf8');
  const i = app.indexOf("$('importFile')");
  assert.ok(app.indexOf('file.size > B.SCENE_MAX_BYTES', i) > i && app.indexOf('file.size > B.SCENE_MAX_BYTES', i) < app.indexOf('file.text()', i));
});

test('GM tab warns when another GM tab is sending state to the TV', () => {
  const app = readFileSync(new URL('app.js', site), 'utf8');
  assert.match(app, /type === 'state'\) status\('This battle map is open in another tab/);
});

test('TV applies state and image only from the GM tab that owns it; read-only GM tabs stay silent', () => {
  const app = readFileSync(new URL('app.js', site), 'utf8');
  const tv = app.slice(app.indexOf('// ---------- TV ----------'), app.indexOf('// ---------- GM ----------'));
  assert.match(tv, /if \(m\.type === 'gm'\) \{ B\.claimOwner\(owner, m, Date\.now\(\)\); return; \}/);
  assert.match(tv, /\(m\.type === 'state' \|\| m\.type === 'image'\) && !B\.tvAccepts\(owner, m\)\) return;/);
  // Every state/image the GM sends carries its tab id.
  for (const m of app.matchAll(/postMessage\(\{ type: '(state|image)'[^}]*\}/g)) assert.match(m[0], /id: tabId/, m[0]);
  // Read-only: no saving, no sending, and the hello answer is skipped.
  assert.match(app, /if \(readOnly\) \{ renderTracker\(\); return; \}\n\s+clearTimeout\(saveTimer\);/);
  assert.match(app, /if \(!readOnly\) chan\.postMessage\(\{ type: 'state'/);
  const gm = app.slice(app.indexOf('chan.onmessage = function (e) {', app.indexOf('// ---------- GM ----------')));
  assert.ok(gm.indexOf('if (readOnly) {') < gm.indexOf("if (m.type === 'hello') sendAll();"));
  assert.match(html, /<div id="ownerBar"[^>]*hidden>/, 'the read-only notice is hidden with a single tab');
});

test('TV holds a black screen between a new map image and the scene sent after it (no new map under the old fog)', () => {
  const app = readFileSync(new URL('app.js', site), 'utf8');
  const tv = app.slice(app.indexOf('// ---------- TV ----------'), app.indexOf('// ---------- GM ----------'));
  assert.match(tv, /tvImageLoading\+\+; tvAwaitState = true;/);
  assert.match(tv, /scene = B\.parseScene\(m\.scene\)\.scene; tvAwaitState = false;/);
  assert.match(tv, /\.then\(function \(\) \{ tvImageLoading--; draw\(\); \}\)/);
  const draw = app.slice(app.indexOf('function draw() {'), app.indexOf('ctx.drawImage(mapImg'));
  assert.match(draw, /if \(TV && \(tvImageLoading \|\| tvAwaitState\)\) \{ drawInitiativeBanner\(dpr\); return; \}/);
  // Every image the GM posts is followed by a state: sendAll posts it right after; the others go through changed().
  assert.match(app, /if \(mapBlob\) chan\.postMessage\(\{ type: 'image', id: tabId, blob: mapBlob \}\);\n\s+chan\.postMessage\(\{ type: 'state'/);
});

test('a new map is stored only after its scene is saved, and boot hides everything if they do not match', () => {
  const app = readFileSync(new URL('app.js', site), 'utf8');
  const f = app.indexOf('function storeMap');
  assert.ok(f > 0 && app.indexOf('if (!saveNow()) return false;', f) < app.indexOf("idbPut('map', blob)", f));
  assert.doesNotMatch(app, /idbPut\('map', (file|b)\)/); // every map write goes through storeMap
  assert.match(app, /if \(!B\.sceneFitsImage\(scene, img\.naturalWidth, img\.naturalHeight, blob\.name\)\) \{[\s\S]{0,300}B\.createFog\(sz\.cols, sz\.rows, true\)/);
});
