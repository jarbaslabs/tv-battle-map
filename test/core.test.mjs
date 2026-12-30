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
