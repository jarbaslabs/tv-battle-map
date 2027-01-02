// Pure logic for the TV battle map: fog grid, initiative order, scene save/load.
// No DOM here. Browser global `BattleCore`, CommonJS for node tests. Hand-written, deterministic.
(function (root) {
  'use strict';

  var SCENE_VERSION = 1;
  var FOG_LONG_SIDE = 160; // fog cells on the long side of the map
  var FOG_MAX_SIDE = 400; // hard cap when reading saved/imported fog (fogSize never makes more than FOG_LONG_SIDE)
  var SCENE_MAX_BYTES = 200 * 1024 * 1024; // bigger scene files are refused before reading them
  // Caps for saved/imported scenes, so a crafted file cannot make the draw loops run forever
  // (grid lines go from offset to map width in steps of grid.size).
  var MAP_MAX_SIDE = 65536, IMAGE_MAX_SIDE = 16384, IMAGE_MAX_PIXELS = 150e6, OFFSET_MAX = 100000, MAX_TOKENS = 2000, MAX_COMBATANTS = 500;
  var GRID_MAX_LINES = 4096; // per direction: a forged 65536 px map with a 4 px grid would draw 32k lines every frame

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : d; }

  // ---------- fog ----------
  // cells[i] = 1 hidden, 0 revealed. Index = row * cols + col.
  function fogSize(mapW, mapH) {
    mapW = Math.max(1, num(mapW, 1)); mapH = Math.max(1, num(mapH, 1));
    if (mapW >= mapH) return { cols: FOG_LONG_SIDE, rows: Math.max(1, Math.round(FOG_LONG_SIDE * mapH / mapW)) };
    return { cols: Math.max(1, Math.round(FOG_LONG_SIDE * mapW / mapH)), rows: FOG_LONG_SIDE };
  }

  function createFog(cols, rows, hidden) {
    cols = Math.max(1, Math.floor(cols)); rows = Math.max(1, Math.floor(rows));
    var cells = new Array(cols * rows);
    var v = hidden === false ? 0 : 1;
    for (var i = 0; i < cells.length; i++) cells[i] = v;
    return { cols: cols, rows: rows, cells: cells };
  }

  function fogFill(fog, value) {
    for (var i = 0; i < fog.cells.length; i++) fog.cells[i] = value ? 1 : 0;
    return fog;
  }

  // Circle brush. cx, cy, r in fog cell units (fractional ok). Returns number of cells changed.
  function fogBrush(fog, cx, cy, r, value) {
    var v = value ? 1 : 0, changed = 0;
    var c0 = clamp(Math.floor(cx - r), 0, fog.cols - 1), c1 = clamp(Math.ceil(cx + r), 0, fog.cols - 1);
    var r0 = clamp(Math.floor(cy - r), 0, fog.rows - 1), r1 = clamp(Math.ceil(cy + r), 0, fog.rows - 1);
    var rr = r * r;
    for (var row = r0; row <= r1; row++) {
      for (var col = c0; col <= c1; col++) {
        var dx = col + 0.5 - cx, dy = row + 0.5 - cy;
        if (dx * dx + dy * dy <= rr) {
          var i = row * fog.cols + col;
          if (fog.cells[i] !== v) { fog.cells[i] = v; changed++; }
        }
      }
    }
    return changed;
  }

  // Rectangle between two corners, in fog cell units, any order. Cells whose centre is inside.
  function fogRect(fog, x0, y0, x1, y1, value) {
    var v = value ? 1 : 0, changed = 0;
    var ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1);
    var c0 = clamp(Math.ceil(ax - 0.5), 0, fog.cols), c1 = clamp(Math.floor(bx - 0.5), -1, fog.cols - 1);
    var r0 = clamp(Math.ceil(ay - 0.5), 0, fog.rows), r1 = clamp(Math.floor(by - 0.5), -1, fog.rows - 1);
    for (var row = r0; row <= r1; row++) {
      for (var col = c0; col <= c1; col++) {
        var i = row * fog.cols + col;
        if (fog.cells[i] !== v) { fog.cells[i] = v; changed++; }
      }
    }
    return changed;
  }

  // Is the map pixel (x, y) under fog?
  function fogHiddenAt(fog, x, y, mapW, mapH) {
    if (!fog || !mapW || !mapH) return false;
    var col = clamp(Math.floor(x / mapW * fog.cols), 0, fog.cols - 1);
    var row = clamp(Math.floor(y / mapH * fog.rows), 0, fog.rows - 1);
    return fog.cells[row * fog.cols + col] === 1;
  }

  function mapToFog(fog, x, y, mapW, mapH) {
    return { x: x / mapW * fog.cols, y: y / mapH * fog.rows };
  }

  // Run-length encoding: "h12r30h5" (h = hidden, r = revealed).
  function encodeFog(fog) {
    var out = '', cur = fog.cells[0], run = 0;
    for (var i = 0; i < fog.cells.length; i++) {
      if (fog.cells[i] === cur) run++;
      else { out += (cur ? 'h' : 'r') + run; cur = fog.cells[i]; run = 1; }
    }
    if (run) out += (cur ? 'h' : 'r') + run;
    return { cols: fog.cols, rows: fog.rows, rle: out };
  }

  function decodeFog(enc) {
    if (!enc || typeof enc.rle !== 'string') throw new Error('Fog data missing');
    // A crafted file must not make the tab allocate billions of cells (fogSize never goes past FOG_LONG_SIDE).
    var c = num(enc.cols, 0), r = num(enc.rows, 0);
    if (!(c >= 1 && r >= 1 && c <= FOG_MAX_SIDE && r <= FOG_MAX_SIDE)) throw new Error('Fog data has the wrong size');
    var fog = createFog(enc.cols, enc.rows, true);
    var re = /([hr])(\d+)/g, m, i = 0;
    while ((m = re.exec(enc.rle))) {
      var v = m[1] === 'h' ? 1 : 0, n = parseInt(m[2], 10);
      for (var k = 0; k < n && i < fog.cells.length; k++) fog.cells[i++] = v;
    }
    if (i !== fog.cells.length) throw new Error('Fog data has the wrong size');
    return fog;
  }

  function fogRevealedShare(fog) {
    var open = 0;
    for (var i = 0; i < fog.cells.length; i++) if (!fog.cells[i]) open++;
    return open / fog.cells.length;
  }

  // ---------- grid ----------
  function snapToGrid(x, y, grid) {
    var s = Math.max(4, num(grid.size, 50)), ox = num(grid.offsetX, 0), oy = num(grid.offsetY, 0);
    return {
      x: ox + (Math.floor((x - ox) / s) + 0.5) * s,
      y: oy + (Math.floor((y - oy) / s) + 0.5) * s
    };
  }

  // ---------- initiative ----------
  // Combatant: { id, name, init, bonus }. Higher init first; ties: higher bonus, then name.
  function sortInitiative(list) {
    return list.slice().sort(function (a, b) {
      return (num(b.init, 0) - num(a.init, 0)) || (num(b.bonus, 0) - num(a.bonus, 0)) ||
        String(a.name).localeCompare(String(b.name));
    });
  }

  function newTracker() { return { list: [], turn: 0, round: 1 }; }

  function addCombatant(tr, c) {
    var id = c.id || ('c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
    tr.list.push({ id: id, name: String(c.name || 'Unnamed').slice(0, 40), init: num(c.init, 0), bonus: num(c.bonus, 0) });
    return id;
  }

  function removeCombatant(tr, id) {
    var idx = -1;
    for (var i = 0; i < tr.list.length; i++) if (tr.list[i].id === id) idx = i;
    if (idx < 0) return tr;
    tr.list.splice(idx, 1);
    if (idx < tr.turn) tr.turn--;
    if (tr.turn >= tr.list.length) tr.turn = 0;
    if (tr.turn < 0) tr.turn = 0;
    return tr;
  }

  // Sort and keep the same creature on turn.
  function sortTracker(tr) {
    var current = tr.list[tr.turn] && tr.list[tr.turn].id;
    tr.list = sortInitiative(tr.list);
    tr.turn = 0;
    for (var i = 0; i < tr.list.length; i++) if (tr.list[i].id === current) tr.turn = i;
    return tr;
  }

  function nextTurn(tr) {
    if (!tr.list.length) return tr;
    tr.turn++;
    if (tr.turn >= tr.list.length) { tr.turn = 0; tr.round++; }
    return tr;
  }

  function prevTurn(tr) {
    if (!tr.list.length) return tr;
    tr.turn--;
    if (tr.turn < 0) {
      if (tr.round > 1) { tr.round--; tr.turn = tr.list.length - 1; } else tr.turn = 0;
    }
    return tr;
  }

  function currentCombatant(tr) { return tr.list[tr.turn] || null; }

  // ---------- scene ----------
  function defaultScene() {
    return {
      grid: { size: 50, offsetX: 0, offsetY: 0, showGm: true, showTv: true, color: '#000000', opacity: 0.35 },
      map: { w: 0, h: 0, name: '' },
      fog: null,
      tokens: [],
      tracker: newTracker(),
      tv: { showInitiative: true, hideTokensInFog: true }
    };
  }

  function cleanToken(t) {
    return {
      id: String(t.id || ('t' + Math.random().toString(36).slice(2, 8))),
      label: String(t.label || '').slice(0, 24),
      color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : '#c0392b',
      x: num(t.x, 0), y: num(t.y, 0),
      size: clamp(num(t.size, 1), 0.5, 6)
    };
  }

  // Scene -> plain JSON object. mapDataUrl is optional (the image, for a portable file).
  function serializeScene(scene, mapDataUrl) {
    var out = {
      app: 'jarbaslabs-battle-map', version: SCENE_VERSION,
      grid: Object.assign({}, scene.grid),
      map: Object.assign({}, scene.map),
      fog: scene.fog ? encodeFog(scene.fog) : null,
      tokens: scene.tokens.map(cleanToken),
      tracker: { list: scene.tracker.list.map(function (c) { return Object.assign({}, c); }), turn: scene.tracker.turn, round: scene.tracker.round },
      tv: Object.assign({}, scene.tv)
    };
    if (mapDataUrl) out.mapImage = mapDataUrl;
    return out;
  }

  // JSON text or object -> { scene, mapImage }. Throws a readable Error on bad input.
  function parseScene(input) {
    var o = typeof input === 'string' ? JSON.parse(input) : input;
    if (!o || o.app !== 'jarbaslabs-battle-map') throw new Error('This is not a battle map scene file');
    if (num(o.version, 0) > SCENE_VERSION) throw new Error('This scene was saved by a newer version');
    var s = defaultScene();
    var g = o.grid || {};
    s.grid.size = clamp(num(g.size, 50), 4, 1000);
    s.grid.offsetX = clamp(num(g.offsetX, 0), -OFFSET_MAX, OFFSET_MAX); s.grid.offsetY = clamp(num(g.offsetY, 0), -OFFSET_MAX, OFFSET_MAX);
    s.grid.showGm = g.showGm !== false; s.grid.showTv = g.showTv !== false;
    s.grid.color = /^#[0-9a-f]{6}$/i.test(g.color) ? g.color : '#000000';
    s.grid.opacity = clamp(num(g.opacity, 0.35), 0, 1);
    var m = o.map || {};
    s.map = { w: clamp(num(m.w, 0), 0, MAP_MAX_SIDE), h: clamp(num(m.h, 0), 0, MAP_MAX_SIDE), name: String(m.name || '').slice(0, 120) };
    s.grid.size = Math.max(s.grid.size, Math.ceil(Math.max(s.map.w, s.map.h) / GRID_MAX_LINES));
    s.fog = o.fog ? decodeFog(o.fog) : null;
    // Ids must be unique: a file with missing or repeated ids would make Remove/drag/Delete hit the wrong one.
    var seen = Object.create(null), n = 0;
    function uniq(id, p) { id = String(id || ''); while (!id || seen[id]) id = p + (n++); seen[id] = 1; return id; }
    // Entries that are not objects (null, numbers) are dropped, not a crash with a raw error message.
    function isObj(x) { return x !== null && typeof x === 'object'; }
    s.tokens = Array.isArray(o.tokens) ? o.tokens.filter(isObj).slice(0, MAX_TOKENS).map(function (t) {
      var c = cleanToken(t); c.id = uniq(t && t.id, 'tk'); return c;
    }) : [];
    var tr = o.tracker || {};
    s.tracker.list = Array.isArray(tr.list) ? tr.list.filter(isObj).slice(0, MAX_COMBATANTS).map(function (c) {
      return { id: uniq(c.id, 'cb'), name: String(c.name || 'Unnamed').slice(0, 40), init: num(c.init, 0), bonus: num(c.bonus, 0) };
    }) : [];
    s.tracker.turn = clamp(Math.floor(num(tr.turn, 0)), 0, Math.max(0, s.tracker.list.length - 1));
    s.tracker.round = Math.max(1, Math.floor(num(tr.round, 1)));
    var tv = o.tv || {};
    s.tv = { showInitiative: tv.showInitiative !== false, hideTokensInFog: tv.hideTokensInFog !== false };
    // Raster images only: an SVG from someone else's file can hang the page on every reload.
    var okImg = typeof o.mapImage === 'string' && /^data:image\/(png|jpeg|webp|gif|avif|bmp)[;,]/i.test(o.mapImage);
    return { scene: s, mapImage: okImg ? o.mapImage : null };
  }

  // Tokens the TV may draw.
  function visibleTokens(scene) {
    if (!scene.tv.hideTokensInFog || !scene.fog) return scene.tokens.slice();
    return scene.tokens.filter(function (t) { return !fogHiddenAt(scene.fog, t.x, t.y, scene.map.w, scene.map.h); });
  }

  // Refuse decompression bombs (a tiny PNG declaring 30000 x 30000) before they are drawn or saved.
  // Side cap plus an area cap: 16384 x 16384 is 1 GiB decoded, enough to crash a tab.
  // Does the saved scene belong to this saved map image? (They live in two stores that can drift apart:
  // localStorage full or a reload before the save.) name is the File name when the blob is a File.
  function sceneFitsImage(scene, w, h, name) {
    if (!scene || !scene.map || scene.map.w !== w || scene.map.h !== h) return false;
    return !(name && scene.map.name && name !== scene.map.name);
  }
  function imageTooBig(w, h) {
    return !(w > 0 && h > 0 && w <= IMAGE_MAX_SIDE && h <= IMAGE_MAX_SIDE && w * h <= IMAGE_MAX_PIXELS);
  }

  // ---------- which GM tab owns the TV ----------
  // Each GM tab announces {type:'gm', id, at}. The most recent claim wins (later 'at', then larger id on a tie).
  // The TV only applies 'state'/'image' carrying the owner's id; other GM tabs go read-only.
  function newOwner() { return { id: null, at: 0 }; }
  // A claim dated more than a day ahead is refused: a forged or broken 'at' (1e300, MAX_VALUE) would otherwise hold
  // the TV for good, since at + 1 no longer grows past 2^53 and "Use this tab" could never beat it.
  var CLAIM_AHEAD_MAX = 86400000;
  function validClaim(m, now) {
    return !!m && typeof m.id === 'string' && m.id.length > 0 && m.id.length <= 64 &&
      typeof m.at === 'number' && isFinite(m.at) && m.at > 0 && m.at <= Number.MAX_SAFE_INTEGER &&
      (typeof now !== 'number' || m.at <= now + CLAIM_AHEAD_MAX);
  }
  function isNewerClaim(cur, m, now) {
    if (!validClaim(m, now)) return false;
    if (!cur || !cur.id) return true;
    return m.at > cur.at || (m.at === cur.at && m.id > cur.id);
  }
  function claimOwner(cur, m, now) {
    if (!isNewerClaim(cur, m, now)) return false;
    cur.id = m.id; cur.at = m.at; return true;
  }
  function fromOwner(cur, m) { return !!(cur && cur.id && m && m.id === cur.id); }
  // What the TV applies: the owner's messages; before any claim, only id-less ones (a GM tab still on the previous
  // version of the page, open before an update, must still reach a TV that loaded the new one).
  function tvAccepts(cur, m) { return cur && cur.id ? fromOwner(cur, m) : !!m && m.id === undefined; }
  // A time for a new claim that beats the current owner even if the clock did not move.
  function nextClaimAt(cur, now) { return Math.max(now, ((cur && cur.at) || 0) + 1); }
  function newTabId() {
    var a = new Uint8Array(8);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(a);
    else for (var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(a, function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
  }

  var api = {
    newOwner: newOwner, isNewerClaim: isNewerClaim, claimOwner: claimOwner, fromOwner: fromOwner, tvAccepts: tvAccepts, nextClaimAt: nextClaimAt, newTabId: newTabId,
    SCENE_VERSION: SCENE_VERSION, SCENE_MAX_BYTES: SCENE_MAX_BYTES, FOG_MAX_SIDE: FOG_MAX_SIDE, GRID_MAX_LINES: GRID_MAX_LINES, OFFSET_MAX: OFFSET_MAX, IMAGE_MAX_SIDE: IMAGE_MAX_SIDE, IMAGE_MAX_PIXELS: IMAGE_MAX_PIXELS, imageTooBig: imageTooBig, sceneFitsImage: sceneFitsImage, clamp: clamp,
    fogSize: fogSize, createFog: createFog, fogFill: fogFill, fogBrush: fogBrush, fogRect: fogRect,
    fogHiddenAt: fogHiddenAt, mapToFog: mapToFog, encodeFog: encodeFog, decodeFog: decodeFog, fogRevealedShare: fogRevealedShare,
    snapToGrid: snapToGrid,
    sortInitiative: sortInitiative, newTracker: newTracker, addCombatant: addCombatant, removeCombatant: removeCombatant,
    sortTracker: sortTracker, nextTurn: nextTurn, prevTurn: prevTurn, currentCombatant: currentCombatant,
    defaultScene: defaultScene, serializeScene: serializeScene, parseScene: parseScene, visibleTokens: visibleTokens
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BattleCore = api;
})(typeof window !== 'undefined' ? window : this);
