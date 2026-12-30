import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const site = new URL('../site/', import.meta.url);
const html = readFileSync(new URL('index.html', site), 'utf8');

test('keyword in title, H1 and canonical URL', () => {
  assert.match(html, /<title>TV Battle Map with Fog of War/);
  assert.match(html, /<h1>TV Battle Map with Fog of War<\/h1>/);
  assert.match(html, /rel="canonical" href="https:\/\/jarbaslabs\.dev\/battle-map\/"/);
  assert.match(html, /battlemap for in-person D&amp;D/i);
});

test('analytics slot, schema.org, brand, no private names', () => {
  assert.match(html, /analytics: the hosted copy/);
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const types = ld['@graph'].map(n => n['@type']);
  assert.deepEqual(types, ['WebApplication', 'FAQPage']);
  assert.match(html, /Jarbas Labs/);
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
  assert.match(readFileSync(new URL('sitemap.xml', site), 'utf8'), /https:\/\/jarbaslabs\.dev\/battle-map\//);
});
