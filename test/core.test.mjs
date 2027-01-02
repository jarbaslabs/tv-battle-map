import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const B = require('../site/core.js');

test('fogSize keeps aspect ratio with 160 cells on the long side', () => {
  assert.deepEqual(B.fogSize(4000, 2000), { cols: 160, rows: 80 });
  assert.deepEqual(B.fogSize(1000, 2000), { cols: 80, rows: 160 });
  assert.deepEqual(B.fogSize(0, 0), { cols: 160, rows: 160 });
});

test('new fog is fully hidden, or open on request', () => {
  assert.equal(B.fogRevealedShare(B.createFog(10, 10)), 0);
  assert.equal(B.fogRevealedShare(B.createFog(10, 10, false)), 1);
});

test('brush reveals a circle and reports changes', () => {
  const f = B.createFog(20, 20);
  const n = B.fogBrush(f, 10, 10, 2, 0);
  assert.ok(n > 8 && n < 20, 'about pi*r^2 cells: ' + n);
  assert.equal(f.cells[10 * 20 + 10], 0);
  assert.equal(f.cells[0], 1);
  assert.equal(B.fogBrush(f, 10, 10, 2, 0), 0, 'second pass changes nothing');
  B.fogBrush(f, 10, 10, 3, 1);
  assert.equal(B.fogRevealedShare(f), 0);
});

test('brush at the edge does not throw or wrap', () => {
  const f = B.createFog(5, 5);
  B.fogBrush(f, -1, -1, 2.5, 0);
  assert.equal(f.cells[0], 0);
  assert.equal(f.cells[4], 1, 'no wrap to the right side');
  B.fogBrush(f, 99, 99, 3, 0);
});

test('rect reveals cells whose centre is inside, corners in any order', () => {
  const f = B.createFog(10, 10);
  assert.equal(B.fogRect(f, 4, 4, 2, 2, 0), 4);
  assert.equal(f.cells[2 * 10 + 2], 0);
  assert.equal(f.cells[3 * 10 + 3], 0);
  assert.equal(f.cells[4 * 10 + 4], 1);
  assert.equal(B.fogRect(f, -5, -5, 50, 50, 0), 96);
  assert.equal(B.fogRect(f, 3.1, 3.1, 3.2, 3.2, 1), 0, 'tiny rect with no centre inside');
});

test('fogHiddenAt maps pixels to cells', () => {
  const f = B.createFog(10, 10);
  B.fogRect(f, 0, 0, 5, 10, 0); // left half open
  assert.equal(B.fogHiddenAt(f, 100, 500, 1000, 1000), false);
  assert.equal(B.fogHiddenAt(f, 900, 500, 1000, 1000), true);
  assert.equal(B.fogHiddenAt(f, 1000, 1000, 1000, 1000), true, 'edge clamps');
  assert.equal(B.fogHiddenAt(null, 1, 1, 10, 10), false);
});

test('fog RLE round-trips and rejects bad sizes', () => {
  const f = B.createFog(17, 9);
  B.fogBrush(f, 5, 4, 3, 0);
  B.fogRect(f, 12, 0, 17, 2, 0);
  const enc = B.encodeFog(f);
  assert.match(enc.rle, /^([hr]\d+)+$/);
  assert.deepEqual(B.decodeFog(enc).cells, f.cells);
  assert.throws(() => B.decodeFog({ cols: 17, rows: 9, rle: 'h3' }), /wrong size/);
  assert.equal(B.encodeFog(B.createFog(4, 4)).rle, 'h16');
});

test('snapToGrid snaps to cell centres with offset', () => {
  assert.deepEqual(B.snapToGrid(12, 74, { size: 50, offsetX: 0, offsetY: 0 }), { x: 25, y: 75 });
  assert.deepEqual(B.snapToGrid(12, 12, { size: 50, offsetX: 20, offsetY: 20 }), { x: -5, y: -5 });
});

test('initiative sorts high first, ties by bonus then name', () => {
  const s = B.sortInitiative([
    { name: 'Goblin', init: 12, bonus: 2 }, { name: 'Ana', init: 18, bonus: 1 },
    { name: 'Bruno', init: 12, bonus: 3 }, { name: 'Ogre', init: 12, bonus: 2 }]);
  assert.deepEqual(s.map(c => c.name), ['Ana', 'Bruno', 'Goblin', 'Ogre']);
});

test('next turn wraps and counts rounds; prev goes back', () => {
  const tr = B.newTracker();
  B.addCombatant(tr, { name: 'A', init: 10 });
  B.addCombatant(tr, { name: 'B', init: 5 });
  B.nextTurn(tr);
  assert.equal(B.currentCombatant(tr).name, 'B');
  B.nextTurn(tr);
  assert.equal(tr.round, 2); assert.equal(tr.turn, 0);
  B.prevTurn(tr);
  assert.equal(tr.round, 1); assert.equal(B.currentCombatant(tr).name, 'B');
  B.prevTurn(tr); B.prevTurn(tr);
  assert.equal(tr.turn, 0); assert.equal(tr.round, 1, 'never below round 1');
  assert.equal(B.currentCombatant(B.nextTurn(B.newTracker())), null);
});

test('sortTracker keeps the same creature on turn', () => {
  const tr = B.newTracker();
  B.addCombatant(tr, { id: 'a', name: 'A', init: 3 });
  B.addCombatant(tr, { id: 'b', name: 'B', init: 20 });
  B.addCombatant(tr, { id: 'c', name: 'C', init: 10 });
  B.sortTracker(tr);
  assert.deepEqual(tr.list.map(c => c.id), ['b', 'c', 'a']);
  tr.turn = 2; // A
  B.addCombatant(tr, { id: 'd', name: 'D', init: 15 });
  B.sortTracker(tr);
  assert.equal(B.currentCombatant(tr).id, 'a');
});

test('removing a combatant keeps the turn on the right creature', () => {
  const tr = B.newTracker();
  ['a', 'b', 'c'].forEach(id => B.addCombatant(tr, { id, name: id, init: 1 }));
  tr.turn = 2;
  B.removeCombatant(tr, 'a');
  assert.equal(B.currentCombatant(tr).id, 'c');
  B.removeCombatant(tr, 'c');
  assert.equal(tr.turn, 0);
  B.removeCombatant(tr, 'zzz');
  B.removeCombatant(tr, 'b');
  assert.equal(tr.turn, 0); assert.equal(tr.list.length, 0);
});

test('scene serialize -> parse round-trip', () => {
  const s = B.defaultScene();
  s.map = { w: 2000, h: 1000, name: 'crypt.jpg' };
  const sz = B.fogSize(2000, 1000);
  s.fog = B.createFog(sz.cols, sz.rows);
  B.fogBrush(s.fog, 40, 40, 10, 0);
  s.tokens.push({ id: 't1', label: 'Rogue', color: '#2266aa', x: 500, y: 300, size: 1 });
  B.addCombatant(s.tracker, { id: 'r', name: 'Rogue', init: 17, bonus: 4 });
  s.tracker.round = 3;
  const json = JSON.stringify(B.serializeScene(s, 'data:image/png;base64,AAAA'));
  const back = B.parseScene(json);
  assert.equal(back.mapImage, 'data:image/png;base64,AAAA');
  assert.deepEqual(back.scene.fog.cells, s.fog.cells);
  assert.deepEqual(back.scene.tokens, s.tokens);
  assert.equal(back.scene.tracker.round, 3);
  assert.equal(back.scene.map.name, 'crypt.jpg');
});

test('parseScene rejects foreign files and cleans bad values', () => {
  assert.throws(() => B.parseScene('{"hello":1}'), /not a battle map/);
  assert.throws(() => B.parseScene({ app: 'jarbaslabs-battle-map', version: 99 }), /newer version/);
  const r = B.parseScene({ app: 'jarbaslabs-battle-map', version: 1, grid: { size: -3, color: 'red' },
    tokens: [{ color: 'javascript:x', size: 99, label: 'x'.repeat(100) }], mapImage: 'https://evil.example/x.png',
    tracker: { list: [{ name: 'A' }], turn: 9, round: 0 } });
  assert.equal(r.scene.grid.size, 4);
  assert.equal(r.scene.grid.color, '#000000');
  assert.equal(r.scene.tokens[0].color, '#c0392b');
  assert.equal(r.scene.tokens[0].size, 6);
  assert.equal(r.scene.tokens[0].label.length, 24);
  assert.equal(r.mapImage, null, 'only data:image URLs are accepted');
  assert.equal(r.scene.tracker.turn, 0);
  assert.equal(r.scene.tracker.round, 1);
});

test('visibleTokens hides tokens under fog on the TV', () => {
  const s = B.defaultScene();
  s.map = { w: 1000, h: 1000, name: '' };
  s.fog = B.createFog(10, 10);
  B.fogRect(s.fog, 0, 0, 5, 10, 0);
  s.tokens = [{ id: 'pc', x: 100, y: 100 }, { id: 'orc', x: 900, y: 100 }];
  assert.deepEqual(B.visibleTokens(s).map(t => t.id), ['pc']);
  s.tv.hideTokensInFog = false;
  assert.equal(B.visibleTokens(s).length, 2);
});

test('decodeFog rejects crafted huge fog sizes instead of hanging the tab', () => {
  for (const [cols, rows] of [[30000, 30000], [1e9, 1], [1, 1e9], [0, 5], ['x', 5], [-1, 5]]) {
    assert.throws(() => B.decodeFog({ cols, rows, rle: 'h1' }), /wrong size/);
    assert.throws(() => B.parseScene({ app: 'jarbaslabs-battle-map', version: 1, fog: { cols, rows, rle: 'h1' } }), /wrong size/);
  }
});

test('service worker only deletes its own caches (factota.dev origin is shared)', async () => {
  const { readFileSync } = await import('node:fs');
  const sw = readFileSync(new URL('../site/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /k\.indexOf\('jl-battle-map-'\) === 0 && k !== CACHE/);
});

test('crafted scene cannot make the grid draw loop run forever (huge map size or offset)', () => {
  const r = B.parseScene({ app: 'jarbaslabs-battle-map', version: 1,
    grid: { size: 11, offsetX: 1.2345e302, offsetY: -1e300 }, map: { w: 1e15, h: 1e15 },
    tokens: new Array(5000).fill({ x: 1 }), tracker: { list: new Array(5000).fill({ name: 'x' }) } });
  const g = r.scene.grid;
  assert.ok(Math.abs(g.offsetX) <= B.OFFSET_MAX && Math.abs(g.offsetY) <= B.OFFSET_MAX);
  assert.ok(r.scene.map.w <= 65536 && r.scene.map.h <= 65536);
  // Same loop as app.js draw(): must end in a bounded number of steps.
  let n = 0;
  for (let x = g.offsetX - Math.ceil(g.offsetX / g.size) * g.size; x <= r.scene.map.w; x += g.size) n++;
  assert.ok(n < 10000, 'grid lines: ' + n);
  assert.ok(r.scene.tokens.length <= 2000 && r.scene.tracker.list.length <= 500);
});

test('imageTooBig refuses decompression bombs and empty images', () => {
  assert.equal(B.IMAGE_MAX_SIDE, 16384);
  assert.equal(B.imageTooBig(4000, 3000), false);
  assert.equal(B.imageTooBig(30000, 30000), true);
  assert.equal(B.imageTooBig(16385, 10), true);
  assert.equal(B.imageTooBig(0, 100), true);
  assert.equal(B.imageTooBig(NaN, 100), true);
  // area cap: every side is allowed, but 1 GiB decoded is not
  assert.equal(B.IMAGE_MAX_PIXELS, 150e6);
  assert.equal(B.imageTooBig(16384, 16384), true);
  assert.equal(B.imageTooBig(16384, 9000), false);
  assert.equal(B.imageTooBig(12288, 12288), true);
  assert.equal(B.imageTooBig(10000, 10000), false);
});

test('parseScene keeps raster data images only (no SVG from strangers)', () => {
  const base = { app: 'jarbaslabs-battle-map', version: 1 };
  const img = (u) => B.parseScene({ ...base, mapImage: u }).mapImage;
  assert.equal(img('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
  assert.equal(img('data:image/jpeg;base64,AAAA'), 'data:image/jpeg;base64,AAAA');
  assert.equal(img('data:image/webp;base64,AAAA'), 'data:image/webp;base64,AAAA');
  assert.equal(img('data:image/svg+xml;base64,AAAA'), null);
  assert.equal(img('data:image/svg+xml,<svg/>'), null);
  assert.equal(img('data:image/pngx;base64,AAAA'), null);
});

test('parseScene raises a forged tiny grid so a huge map cannot draw tens of thousands of lines', () => {
  const r = B.parseScene({ app: 'jarbaslabs-battle-map', version: 1, map: { w: 65536, h: 100 }, grid: { size: 4 } });
  assert.ok(r.scene.map.w / r.scene.grid.size <= B.GRID_MAX_LINES);
  // Real maps (up to 16384 px) keep the smallest grid untouched.
  assert.equal(B.parseScene({ app: 'jarbaslabs-battle-map', version: 1, map: { w: 16384, h: 9155 }, grid: { size: 4 } }).scene.grid.size, 4);
  assert.equal(B.parseScene({ app: 'jarbaslabs-battle-map', version: 1, map: { w: 2000, h: 1000 }, grid: { size: 70 } }).scene.grid.size, 70);
});

test('parseScene gives every token and combatant a unique id (crafted file cannot make Remove hit the wrong one)', () => {
  const r = B.parseScene({ app: 'jarbaslabs-battle-map', version: 1,
    tokens: [{ id: 'a' }, { id: 'a' }, {}, { id: 'tk0' }],
    tracker: { list: [{ name: 'Goblin' }, { name: 'Orc' }, { name: 'Elf', id: 'a' }] } });
  const ids = r.scene.tokens.map(t => t.id).concat(r.scene.tracker.list.map(c => c.id));
  assert.equal(new Set(ids).size, ids.length, ids.join(','));
  assert.equal(r.scene.tokens[0].id, 'a');
  B.removeCombatant(r.scene.tracker, r.scene.tracker.list[0].id);
  assert.deepEqual(r.scene.tracker.list.map(c => c.name), ['Orc', 'Elf']);
});

test('fog cap and scene size cap', () => {
  assert.ok(B.FOG_MAX_SIDE >= 160 && B.FOG_MAX_SIDE <= 400);
  assert.throws(() => B.decodeFog({ cols: 1000, rows: 1000, rle: 'h1000000' }), /wrong size/);
  assert.equal(B.decodeFog({ cols: 160, rows: 90, rle: 'h14400' }).cells.length, 14400);
  assert.ok(B.SCENE_MAX_BYTES >= 100 * 1024 * 1024);
});

test('parseScene drops null and non-object tokens and combatants instead of failing', () => {
  const r = B.parseScene({ app: 'jarbaslabs-battle-map', version: 1,
    tokens: [null, 3, 'x', { id: 'a', label: 'Orc', x: 1, y: 2 }],
    tracker: { list: [null, { id: 'c', name: 'Elf', init: 12 }, true], turn: 5, round: 2 } });
  assert.equal(r.scene.tokens.length, 1);
  assert.equal(r.scene.tokens[0].label, 'Orc');
  assert.equal(r.scene.tracker.list.length, 1);
  assert.equal(r.scene.tracker.list[0].name, 'Elf');
  assert.equal(r.scene.tracker.turn, 0);
});

test('GM tab ownership: the latest claim wins, ties by id, bad claims ignored', () => {
  const o = B.newOwner();
  assert.equal(B.claimOwner(o, { id: 'a', at: 100 }), true);
  assert.equal(B.claimOwner(o, { id: 'b', at: 99 }), false, 'older claim loses');
  assert.equal(B.claimOwner(o, { id: 'b', at: 100 }), true, 'tie goes to the larger id');
  assert.equal(B.claimOwner(o, { id: 'a', at: 100 }), false);
  for (const bad of [null, {}, { id: '', at: 200 }, { id: 'x', at: NaN }, { id: 'x', at: Infinity }, { id: 5, at: 200 }, { id: 'x'.repeat(65), at: 200 }, { id: 'x', at: '300' }])
    assert.equal(B.claimOwner(o, bad), false, JSON.stringify(bad));
  assert.deepEqual(o, { id: 'b', at: 100 });
  assert.equal(B.fromOwner(o, { type: 'state', id: 'b' }), true);
  assert.equal(B.fromOwner(o, { type: 'state', id: 'a' }), false);
  assert.equal(B.fromOwner(o, { type: 'state' }), false, 'messages without id (older page) are refused');
  assert.equal(B.fromOwner(B.newOwner(), { type: 'state', id: 'b' }), false, 'no owner yet: nothing applies');
});

test('GM tab ownership: "Use this tab" beats the owner even if the clock did not move or went back', () => {
  const o = { id: 'new', at: 5000 };
  const at = B.nextClaimAt(o, 4000);
  assert.ok(at > o.at);
  assert.equal(B.claimOwner(o, { id: 'old', at }), true);
  assert.equal(B.nextClaimAt(B.newOwner(), 1234), 1234);
  const a = B.newTabId(), b = B.newTabId();
  assert.match(a, /^[0-9a-f]{16}$/); assert.notEqual(a, b);
});

test('two GM tabs and a TV on one channel: only the newest tab reaches the TV, and taking over works', () => {
  // Simulates the protocol in app.js: each tab keeps its own owner view.
  const tv = B.newOwner(), gmA = B.newOwner(), gmB = B.newOwner();
  const claimA = { type: 'gm', id: 'aaaa', at: 1000 };
  [tv, gmA].forEach(o => B.claimOwner(o, claimA));
  const claimB = { type: 'gm', id: 'bbbb', at: 2000 }; // B opened later
  B.claimOwner(gmB, claimB);
  assert.equal(B.claimOwner(gmA, claimB), true, 'A goes read-only');
  B.claimOwner(tv, claimB);
  assert.equal(B.fromOwner(tv, { type: 'state', id: 'aaaa' }), false, 'stale tab cannot reveal fog on the TV');
  assert.equal(B.fromOwner(tv, { type: 'state', id: 'bbbb' }), true);
  // A presses "Use this tab".
  const again = { type: 'gm', id: 'aaaa', at: B.nextClaimAt(gmA, 1500) };
  B.claimOwner(gmA, again);
  assert.equal(B.claimOwner(gmB, again), true, 'B goes read-only');
  B.claimOwner(tv, again);
  assert.equal(B.fromOwner(tv, { type: 'state', id: 'aaaa' }), true);
  assert.equal(B.fromOwner(tv, { type: 'image', id: 'bbbb' }), false);
});

test('TV before any claim still takes an id-less GM tab (previous version open during an update), then only the owner', () => {
  const tv = B.newOwner();
  assert.equal(B.tvAccepts(tv, { type: 'state' }), true, 'old GM tab reaches a new TV');
  assert.equal(B.tvAccepts(tv, { type: 'state', id: 'x' }), false, 'unclaimed id: wait for its claim');
  B.claimOwner(tv, { type: 'gm', id: 'b', at: 5 });
  assert.equal(B.tvAccepts(tv, { type: 'state' }), false, 'once a new GM claims, old tabs are ignored');
  assert.equal(B.tvAccepts(tv, { type: 'state', id: 'b' }), true);
  assert.equal(B.tvAccepts(tv, { type: 'state', id: 'a' }), false);
});

test('GM tab ownership: a forged claim far in the future cannot lock the TV', () => {
  const now = 1_800_000_000_000;
  const o = { id: 'gm', at: now };
  for (const at of [1e300, Number.MAX_VALUE, Number.MAX_SAFE_INTEGER + 2, now + 2 * 86400000])
    assert.equal(B.claimOwner(o, { id: 'zzzz', at }, now), false, String(at));
  assert.deepEqual(o, { id: 'gm', at: now });
  assert.equal(B.claimOwner(o, { id: 'b', at: now + 1000 }, now), true, 'a small clock skew still works');
  const at = B.nextClaimAt(o, now);
  assert.ok(at > o.at && B.claimOwner(o, { id: 'a', at }, now), '"Use this tab" still beats it');
});

test('sceneFitsImage: a saved scene matches the saved map only with the same size and file name', () => {
  const s = B.defaultScene(); s.map = { w: 2000, h: 1500, name: 'cave.png' };
  assert.equal(B.sceneFitsImage(s, 2000, 1500, 'cave.png'), true);
  assert.equal(B.sceneFitsImage(s, 2000, 1500, undefined), true); // imported blob: no file name
  assert.equal(B.sceneFitsImage(s, 2000, 1500, 'keep.png'), false); // same size, another map
  assert.equal(B.sceneFitsImage(s, 1024, 1024, 'cave.png'), false);
  assert.equal(B.sceneFitsImage(B.defaultScene(), 2000, 1500, 'cave.png'), false); // no saved scene
});
