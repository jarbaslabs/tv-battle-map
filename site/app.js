// TV battle map: GM view and TV view on the same page, synced with BroadcastChannel.
// The map image stays in this browser (IndexedDB). Nothing is uploaded.
(function () {
  'use strict';
  var B = window.BattleCore;
  var TV = new URLSearchParams(location.search).get('view') === 'tv';
  var STORE_KEY = 'jl-battle-map-scene';
  var chan = 'BroadcastChannel' in window ? new BroadcastChannel('jl-battle-map') : null;
  // Only one GM tab controls the TV: the one that announced itself last (see claimTv and BattleCore.claimOwner).
  var tabId = B.newTabId(), owner = B.newOwner(), readOnly = false;

  var scene = B.defaultScene();
  var mapImg = null;      // ImageBitmap or HTMLImageElement
  var mapBlob = null;
  var fogCanvas = document.createElement('canvas');
  var canvas = document.getElementById('board');
  var ctx = canvas.getContext('2d');
  var $ = function (id) { return document.getElementById(id); };

  document.documentElement.classList.toggle('tv', TV);

  // ---------- storage ----------
  function idb() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open('jl-battle-map', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('files'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function idbPut(key, val) {
    return idb().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').put(val, key);
        tx.oncomplete = res; tx.onerror = function () { rej(tx.error); };
      });
    });
  }
  function idbGet(key) {
    return idb().then(function (db) {
      return new Promise(function (res, rej) {
        var q = db.transaction('files').objectStore('files').get(key);
        q.onsuccess = function () { res(q.result); }; q.onerror = function () { rej(q.error); };
      });
    });
  }

  var saveTimer = 0, sendQueued = false;
  function saveNow() {
    clearTimeout(saveTimer);
    try { localStorage.setItem(STORE_KEY, JSON.stringify(B.serializeScene(scene))); return true; } catch (e) { status('Could not save in this browser: ' + e.message); return false; }
  }
  // A new map image is stored only after its scene (fog) is saved, so a reload never pairs it with the old fog.
  function storeMap(blob) {
    if (!saveNow()) return false;
    idbPut('map', blob).catch(function () { status('Map shown, but this browser would not keep it after a reload.'); });
    return true;
  }
  function changed(opts) {
    opts = opts || {};
    if (opts.fog) redrawFog();
    draw();
    if (TV) return;
    if (readOnly) { renderTracker(); return; }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 300);
    if (chan && !sendQueued) {
      sendQueued = true;
      requestAnimationFrame(function () { sendQueued = false; if (!readOnly) chan.postMessage({ type: 'state', id: tabId, scene: B.serializeScene(scene) }); });
    }
    renderTracker();
  }

  function loadImageBlob(blob) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(blob), img = new Image();
      img.onload = function () {
        if (B.imageTooBig(img.naturalWidth, img.naturalHeight)) {
          URL.revokeObjectURL(url);
          rej(new Error('This image is too large (' + img.naturalWidth + ' x ' + img.naturalHeight + ' px). Use one up to ' + B.IMAGE_MAX_SIDE + ' px on each side and ' + Math.round(B.IMAGE_MAX_PIXELS / 1e6) + ' megapixels.'));
          return;
        }
        // Decode before freeing the URL, so drawing never needs it again.
        var done = function () { URL.revokeObjectURL(url); res(img); };
        if (img.decode) img.decode().then(done, done); else done();
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('This file is not an image the browser can open')); };
      img.src = url;
    });
  }

  function setMapBlob(blob) {
    // Only a blob that passed the checks becomes the current map (sent to new TVs and exported).
    return loadImageBlob(blob).then(function (img) { mapBlob = blob; mapImg = img; return img; });
  }

  function status(msg) { var s = $('status'); if (s) s.textContent = msg; }

  // ---------- drawing ----------
  function view() {
    var cw = canvas.width, ch = canvas.height, w = scene.map.w || 1, h = scene.map.h || 1;
    var s = Math.min(cw / w, ch / h);
    return { s: s, x: (cw - w * s) / 2, y: (ch - h * s) / 2 };
  }

  function redrawFog() {
    var f = scene.fog;
    if (!f) return;
    fogCanvas.width = f.cols; fogCanvas.height = f.rows;
    var fc = fogCanvas.getContext('2d'), data = fc.createImageData(f.cols, f.rows), d = data.data;
    for (var i = 0; i < f.cells.length; i++) d[i * 4 + 3] = f.cells[i] ? 255 : 0;
    fc.putImageData(data, 0, 0);
  }

  var rectPreview = null, selected = null, cursor = null;
  var tvImageLoading = 0, tvAwaitState = false; // TV only: see draw()

  function draw() {
    var dpr = window.devicePixelRatio || 1, r = canvas.getBoundingClientRect();
    var W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    // TV between a new map image and its scene: draw nothing, so the new map never shows under the old fog.
    if (TV && (tvImageLoading || tvAwaitState)) { drawInitiativeBanner(dpr); return; }
    if (!mapImg || !scene.map.w) {
      ctx.fillStyle = '#bbb'; ctx.font = (18 * dpr) + 'px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(TV ? 'Waiting for the GM to load a map...' : 'Load a map image to start', W / 2, H / 2);
      drawInitiativeBanner(dpr);
      return;
    }
    var v = view();
    ctx.setTransform(v.s, 0, 0, v.s, v.x, v.y);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(mapImg, 0, 0, scene.map.w, scene.map.h);

    var g = scene.grid;
    if (TV ? g.showTv : g.showGm) {
      ctx.save();
      ctx.globalAlpha = g.opacity; ctx.strokeStyle = g.color; ctx.lineWidth = 1 / v.s * dpr;
      ctx.beginPath();
      var startX = g.offsetX - Math.ceil(g.offsetX / g.size) * g.size, startY = g.offsetY - Math.ceil(g.offsetY / g.size) * g.size;
      for (var x = startX; x <= scene.map.w; x += g.size) { ctx.moveTo(x, 0); ctx.lineTo(x, scene.map.h); }
      for (var y = startY; y <= scene.map.h; y += g.size) { ctx.moveTo(0, y); ctx.lineTo(scene.map.w, y); }
      ctx.stroke();
      ctx.restore();
    }

    var toks = TV ? B.visibleTokens(scene) : scene.tokens;
    toks.forEach(function (t) {
      var rad = t.size * g.size / 2;
      ctx.beginPath(); ctx.arc(t.x, t.y, rad * 0.9, 0, Math.PI * 2);
      ctx.fillStyle = t.color; ctx.fill();
      ctx.lineWidth = Math.max(2, rad * 0.08); ctx.strokeStyle = (!TV && selected === t.id) ? '#ffd400' : '#fff'; ctx.stroke();
      if (t.label) {
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = 'bold ' + Math.max(8, rad * 0.55) + 'px system-ui, sans-serif';
        ctx.fillText(t.label.slice(0, 3), t.x, t.y);
      }
    });

    if (scene.fog) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.globalAlpha = TV ? 1 : Number($('fogAlpha') ? $('fogAlpha').value : 0.5);
      ctx.drawImage(fogCanvas, 0, 0, scene.map.w, scene.map.h);
      ctx.restore();
    }

    if (!TV && rectPreview) {
      ctx.save(); ctx.setLineDash([8 / v.s, 6 / v.s]); ctx.lineWidth = 2 / v.s;
      ctx.strokeStyle = rectPreview.value ? '#ff5252' : '#4caf50';
      ctx.strokeRect(rectPreview.x0, rectPreview.y0, rectPreview.x1 - rectPreview.x0, rectPreview.y1 - rectPreview.y0);
      ctx.restore();
    }
    if (!TV && cursor && /brush/.test(tool())) {
      ctx.save(); ctx.lineWidth = 2 / v.s; ctx.strokeStyle = tool() === 'brush-hide' ? '#ff5252' : '#4caf50';
      ctx.beginPath(); ctx.arc(cursor.x, cursor.y, brushPx(), 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    drawInitiativeBanner(dpr);
  }

  function drawInitiativeBanner(dpr) {
    if (!TV) return;
    var el = $('tvInit'), c = B.currentCombatant(scene.tracker);
    if (!scene.tv.showInitiative || !c) { el.hidden = true; return; }
    el.hidden = false;
    var next = scene.tracker.list[(scene.tracker.turn + 1) % scene.tracker.list.length];
    el.textContent = 'Round ' + scene.tracker.round + ' · Now: ' + c.name + (next && next !== c ? ' · Next: ' + next.name : '');
  }

  window.addEventListener('resize', draw);

  // ---------- TV ----------
  if (TV) {
    document.title = 'TV view - Battle Map';
    if (chan) {
      chan.onmessage = function (e) {
        var m = e.data || {};
        if (m.type === 'gm') { B.claimOwner(owner, m, Date.now()); return; }
        // Only the GM tab that claimed the TV last may change it (a stale tab could undo hidden fog).
        if ((m.type === 'state' || m.type === 'image') && !B.tvAccepts(owner, m)) return;
        if (m.type === 'state') {
          try { scene = B.parseScene(m.scene).scene; tvAwaitState = false; redrawFog(); draw(); } catch (err) { /* ignore bad message */ }
        } else if (m.type === 'image' && m.blob) {
          // Hold the screen black until this image is decoded and the scene sent after it (its fog) has arrived.
          tvImageLoading++; tvAwaitState = true; draw();
          setMapBlob(m.blob).catch(function () { /* image refused (too large or unreadable) */ })
            .then(function () { tvImageLoading--; draw(); });
        }
      };
      chan.postMessage({ type: 'hello' });
    }
    boot().then(draw);
    $('fullscreen').addEventListener('click', function () {
      if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(function () {});
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'f' || e.key === 'F') $('fullscreen').click(); });
    return;
  }

  // ---------- GM ----------
  function claimTv(fresh) {
    var m = { type: 'gm', id: tabId, at: fresh ? B.nextClaimAt(owner, Date.now()) : owner.at };
    if (fresh) B.claimOwner(owner, m, Date.now());
    chan.postMessage(m);
  }
  function sendAll() {
    claimTv(false);
    if (mapBlob) chan.postMessage({ type: 'image', id: tabId, blob: mapBlob });
    chan.postMessage({ type: 'state', id: tabId, scene: B.serializeScene(scene) });
  }
  function setReadOnly(on) {
    readOnly = on;
    document.documentElement.classList.toggle('readonly', on);
    $('ownerBar').hidden = !on;
    if (!on) status('This tab controls the TV again.');
  }
  if (chan) {
    chan.onmessage = function (e) {
      var m = e.data || {};
      if (m.type === 'gm' && m.id !== tabId) {
        // A newer GM tab took the TV: go read-only. An older one announced late: remind it that this tab owns the TV.
        if (B.claimOwner(owner, m, Date.now())) setReadOnly(true);
        else if (!readOnly) claimTv(false);
        return;
      }
      if (readOnly) {
        // Mirror the owner so "Use this tab" starts from what the TV shows now.
        if (m.type === 'state' && B.fromOwner(owner, m)) {
          try { scene = B.parseScene(m.scene).scene; initControls(); redrawFog(); draw(); } catch (err) { /* ignore bad message */ }
        } else if (m.type === 'image' && m.blob && B.fromOwner(owner, m)) {
          setMapBlob(m.blob).then(draw).catch(function () {});
        }
        return;
      }
      // Another GM tab without an owner id (an older version of this page) is editing too.
      if (m.type === 'state') status('This battle map is open in another tab. Close the other tab so the TV shows only this one.');
      if (m.type === 'hello') sendAll();
    };
    $('takeOver').addEventListener('click', function () {
      claimTv(true); setReadOnly(false);
      if (mapBlob) chan.postMessage({ type: 'image', id: tabId, blob: mapBlob });
      changed({ fog: true });
    });
    claimTv(true);
  } else {
    status('This browser cannot sync a second window (no BroadcastChannel). Try Chrome, Edge, Firefox or Safari 15.4+.');
  }

  function tool() { var r = document.querySelector('input[name=tool]:checked'); return r ? r.value : 'move'; }
  function brushPx() { return Number($('brush').value) * scene.grid.size / 2; }

  function toMap(ev) {
    var r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, v = view();
    return { x: ((ev.clientX - r.left) * dpr - v.x) / v.s, y: ((ev.clientY - r.top) * dpr - v.y) / v.s };
  }

  var undo = [];
  function snapshot() { if (scene.fog) { undo.push(B.encodeFog(scene.fog)); if (undo.length > 30) undo.shift(); } }
  function doUndo() {
    var e = undo.pop();
    if (!e) { status('Nothing to undo.'); return; }
    scene.fog = B.decodeFog(e); changed({ fog: true }); status('Fog change undone.');
  }

  function brushAt(p) {
    var f = scene.fog; if (!f) return;
    var c = B.mapToFog(f, p.x, p.y, scene.map.w, scene.map.h);
    B.fogBrush(f, c.x, c.y, brushPx() / scene.map.w * f.cols, tool() === 'brush-hide' ? 1 : 0);
  }

  function hitToken(p) {
    for (var i = scene.tokens.length - 1; i >= 0; i--) {
      var t = scene.tokens[i], rad = t.size * scene.grid.size / 2;
      if ((p.x - t.x) * (p.x - t.x) + (p.y - t.y) * (p.y - t.y) <= rad * rad) return t;
    }
    return null;
  }

  var drag = null;
  canvas.addEventListener('pointerdown', function (ev) {
    if (!mapImg) return;
    canvas.setPointerCapture(ev.pointerId);
    var p = toMap(ev), t = tool();
    if (t === 'move') {
      var hit = hitToken(p);
      selected = hit ? hit.id : null;
      drag = hit ? { id: hit.id, dx: hit.x - p.x, dy: hit.y - p.y } : null;
      updateSelected(); draw();
    } else if (/brush/.test(t)) {
      snapshot(); drag = { brush: true, last: p }; brushAt(p); changed({ fog: true });
    } else {
      drag = { rect: true };
      rectPreview = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, value: t === 'rect-hide' ? 1 : 0 };
      draw();
    }
  });
  canvas.addEventListener('pointermove', function (ev) {
    if (!mapImg) return;
    var p = toMap(ev); cursor = p;
    if (!drag) { if (/brush/.test(tool())) draw(); return; }
    if (drag.id) {
      var tk = scene.tokens.find(function (x) { return x.id === drag.id; });
      if (tk) { tk.x = p.x + drag.dx; tk.y = p.y + drag.dy; changed(); }
    } else if (drag.brush) {
      var step = Math.max(1, brushPx() / 3), dx = p.x - drag.last.x, dy = p.y - drag.last.y;
      var n = Math.ceil(Math.sqrt(dx * dx + dy * dy) / step);
      for (var i = 1; i <= n; i++) brushAt({ x: drag.last.x + dx * i / n, y: drag.last.y + dy * i / n });
      drag.last = p; changed({ fog: true });
    } else if (drag.rect) {
      rectPreview.x1 = p.x; rectPreview.y1 = p.y; draw();
    }
  });
  function endDrag() {
    if (!drag) return;
    if (drag.id && $('snap').checked) {
      var tk = scene.tokens.find(function (x) { return x.id === drag.id; });
      if (tk) { var s = B.snapToGrid(tk.x, tk.y, scene.grid); tk.x = s.x; tk.y = s.y; changed(); }
    } else if (drag.rect && rectPreview && scene.fog) {
      snapshot();
      var f = scene.fog, a = B.mapToFog(f, rectPreview.x0, rectPreview.y0, scene.map.w, scene.map.h),
        b = B.mapToFog(f, rectPreview.x1, rectPreview.y1, scene.map.w, scene.map.h);
      B.fogRect(f, a.x, a.y, b.x, b.y, rectPreview.value);
      rectPreview = null; changed({ fog: true });
    }
    drag = null;
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', function () { cursor = null; draw(); });

  // map file
  $('mapFile').addEventListener('change', function () {
    if (readOnly) { status('This tab is read-only. Press "Use this tab" first.'); this.value = ''; return; }
    var file = this.files && this.files[0];
    if (!file) return;
    setMapBlob(file).then(function (img) {
      // Same map again (e.g. after opening a scene saved without the image): keep its fog and tokens.
      var same = scene.fog && scene.map.name === file.name && scene.map.w === img.naturalWidth && scene.map.h === img.naturalHeight;
      scene.map = { w: img.naturalWidth, h: img.naturalHeight, name: file.name };
      if (!same) {
        var sz = B.fogSize(img.naturalWidth, img.naturalHeight);
        scene.fog = B.createFog(sz.cols, sz.rows, $('startHidden').checked);
        scene.tokens = []; undo = [];
      }
      var kept = storeMap(file);
      if (chan) chan.postMessage({ type: 'image', id: tabId, blob: file });
      changed({ fog: true });
      status(kept ? 'Loaded ' + file.name + ' (' + img.naturalWidth + ' x ' + img.naturalHeight + ' px). It stays on this device.'
        : 'Map shown, but browser storage is full: after a reload the previous map comes back.');
    }).catch(function (e) { status(e.message); });
  });

  // grid controls
  function bindGrid(id, key, parse) {
    var el = $(id);
    el.value = scene.grid[key];
    el.addEventListener('input', function () { scene.grid[key] = parse(el.value); syncGridLabels(); changed(); });
  }
  function syncGridLabels() { $('gridSizeOut').textContent = scene.grid.size + ' px'; }
  function bindCheck(id, obj, key) {
    var el = $(id);
    el.checked = !!obj()[key];
    el.addEventListener('change', function () { obj()[key] = el.checked; changed(); });
  }

  $('fogAlpha').addEventListener('input', draw);
  $('brush').addEventListener('input', function () { $('brushOut').textContent = $('brush').value + ' squares'; draw(); });
  $('revealAll').addEventListener('click', function () { if (scene.fog) { snapshot(); B.fogFill(scene.fog, 0); changed({ fog: true }); } });
  $('hideAll').addEventListener('click', function () { if (scene.fog) { snapshot(); B.fogFill(scene.fog, 1); changed({ fog: true }); } });
  $('undo').addEventListener('click', doUndo);
  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); doUndo(); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected && document.activeElement === canvas) { e.preventDefault(); $('delToken').click(); }
  });

  // tokens
  $('tokenForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!scene.map.w) { status('Load a map first.'); return; }
    var c = B.snapToGrid(scene.map.w / 2, scene.map.h / 2, scene.grid);
    var t = { id: 't' + Date.now().toString(36), label: $('tokLabel').value.trim(), color: $('tokColor').value, x: c.x, y: c.y, size: Number($('tokSize').value) || 1 };
    scene.tokens.push(t); selected = t.id; updateSelected(); changed();
    status('Token added in the middle of the map. Choose Move and drag it.');
    $('tokLabel').value = '';
  });
  $('delToken').addEventListener('click', function () {
    if (!selected) return;
    scene.tokens = scene.tokens.filter(function (t) { return t.id !== selected; });
    selected = null; updateSelected(); changed();
  });
  function updateSelected() {
    var t = scene.tokens.find(function (x) { return x.id === selected; });
    $('selInfo').textContent = t ? 'Selected: ' + (t.label || 'token') : 'No token selected';
    $('delToken').disabled = !t;
  }

  // initiative
  $('initForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = $('cName').value.trim(); if (!name) return;
    B.addCombatant(scene.tracker, { name: name, init: $('cInit').value, bonus: $('cBonus').value });
    var notStarted = scene.tracker.round === 1 && scene.tracker.turn === 0;
    if ($('autoSort').checked) { B.sortTracker(scene.tracker); if (notStarted) scene.tracker.turn = 0; }
    $('cName').value = ''; $('cInit').value = ''; $('cBonus').value = '';
    $('cName').focus(); changed();
  });
  $('sortInit').addEventListener('click', function () { B.sortTracker(scene.tracker); changed(); });
  $('nextTurn').addEventListener('click', function () { B.nextTurn(scene.tracker); changed(); announce(); });
  $('prevTurn').addEventListener('click', function () { B.prevTurn(scene.tracker); changed(); announce(); });
  $('clearInit').addEventListener('click', function () {
    if (scene.tracker.list.length && !confirm('Clear the whole initiative list?')) return;
    scene.tracker = B.newTracker(); changed();
  });
  function announce() {
    var c = B.currentCombatant(scene.tracker);
    $('turnLive').textContent = c ? 'Round ' + scene.tracker.round + ', ' + c.name + "'s turn" : '';
  }
  function renderTracker() {
    var ol = $('initList'), tr = scene.tracker;
    ol.textContent = '';
    tr.list.forEach(function (c, i) {
      var li = document.createElement('li');
      if (i === tr.turn) { li.setAttribute('aria-current', 'true'); li.className = 'current'; }
      var span = document.createElement('span');
      span.textContent = c.init + '  ' + c.name;
      var del = document.createElement('button');
      del.type = 'button'; del.textContent = 'Remove'; del.className = 'small';
      del.setAttribute('aria-label', 'Remove ' + c.name);
      del.addEventListener('click', function () { B.removeCombatant(tr, c.id); changed(); });
      li.appendChild(span); li.appendChild(del); ol.appendChild(li);
    });
    $('roundOut').textContent = 'Round ' + tr.round;
  }

  // TV window
  $('openTv').addEventListener('click', function () {
    var w = window.open(location.pathname + '?view=tv', 'jl-battle-map-tv', 'popup,width=1280,height=720');
    if (!w) status('Your browser blocked the window. Use the TV link instead.');
    else status('TV window opened. Drag it to the TV screen and press F (or the Fullscreen button) there.');
  });
  $('tvLink').href = location.pathname + '?view=tv';

  // export / import
  function blobToDataUrl(blob) {
    return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.onerror = rej; r.readAsDataURL(blob); });
  }
  $('exportBtn').addEventListener('click', function () {
    var withImg = $('exportImg').checked && mapBlob;
    (withImg ? blobToDataUrl(mapBlob) : Promise.resolve(null)).then(function (url) {
      var json = JSON.stringify(B.serializeScene(scene, url));
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      a.download = (scene.map.name || 'scene').replace(/\.[^.]+$/, '') + '.battlemap.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
      status('Scene saved to your downloads.');
    });
  });
  $('importFile').addEventListener('change', function () {
    if (readOnly) { status('This tab is read-only. Press "Use this tab" first.'); this.value = ''; return; }
    var file = this.files && this.files[0]; if (!file) return;
    if (file.size > B.SCENE_MAX_BYTES) { status('Could not open that file: it is larger than ' + Math.round(B.SCENE_MAX_BYTES / 1048576) + ' MB.'); this.value = ''; return; }
    file.text().then(function (txt) {
      var r = B.parseScene(txt);
      var p = r.mapImage ? fetch(r.mapImage).then(function (x) { return x.blob(); }).then(function (b) {
        return setMapBlob(b).then(function (img) {
          // Trust the image, not the file: a forged map.w/h would stretch it and inflate the grid.
          r.scene.map.w = img.naturalWidth; r.scene.map.h = img.naturalHeight;
          if (chan) chan.postMessage({ type: 'image', id: tabId, blob: b }); return b; });
      }) : Promise.resolve(null);
      return p.then(function (b) {
        scene = r.scene; undo = []; selected = null;
        if (!scene.fog && scene.map.w) { var sz = B.fogSize(scene.map.w, scene.map.h); scene.fog = B.createFog(sz.cols, sz.rows, true); }
        var kept = b ? storeMap(b) : saveNow();
        initControls(); changed({ fog: true });
        status(!kept ? 'Scene shown, but browser storage is full: after a reload the previous scene comes back.'
          : 'Scene loaded' + (r.mapImage ? '.' : '. This file has no map image: load the same map file again.'));
      });
    }).catch(function (e) { status('Could not open that file: ' + e.message); });
    this.value = '';
  });

  var controlsBound = false;
  function initControls() {
    if (!controlsBound) {
      bindGrid('gridSize', 'size', function (v) { return B.clamp(Number(v) || 50, 4, 1000); });
      bindGrid('gridX', 'offsetX', function (v) { return B.clamp(Number(v) || 0, -B.OFFSET_MAX, B.OFFSET_MAX); });
      bindGrid('gridY', 'offsetY', function (v) { return B.clamp(Number(v) || 0, -B.OFFSET_MAX, B.OFFSET_MAX); });
      bindGrid('gridOpacity', 'opacity', function (v) { return B.clamp(Number(v), 0, 1); });
      bindGrid('gridColor', 'color', function (v) { return v; });
      bindCheck('gridGm', function () { return scene.grid; }, 'showGm');
      bindCheck('gridTv', function () { return scene.grid; }, 'showTv');
      bindCheck('tvInitOn', function () { return scene.tv; }, 'showInitiative');
      bindCheck('tvHideTok', function () { return scene.tv; }, 'hideTokensInFog');
      controlsBound = true;
    }
    ['gridSize', 'gridX', 'gridY', 'gridOpacity', 'gridColor'].forEach(function (id, i) {
      $(id).value = scene.grid[['size', 'offsetX', 'offsetY', 'opacity', 'color'][i]];
    });
    $('gridGm').checked = scene.grid.showGm; $('gridTv').checked = scene.grid.showTv;
    $('tvInitOn').checked = scene.tv.showInitiative; $('tvHideTok').checked = scene.tv.hideTokensInFog;
    syncGridLabels(); updateSelected(); renderTracker();
  }

  boot().then(function () { initControls(); redrawFog(); draw(); });

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});

  // ---------- boot (both views) ----------
  function boot() {
    try {
      var saved = localStorage.getItem(STORE_KEY);
      if (saved) scene = B.parseScene(saved).scene;
    } catch (e) { scene = B.defaultScene(); }
    redrawFog();
    // Never let a stuck IndexedDB block the controls: show the page after 1.5 s and draw the map when it arrives.
    // Crash guard: if the saved map took the tab down last time (the flag below was never cleared),
    // skip it once, without deleting it, so the page opens and another map can be loaded.
    var flagKey = 'jl-battle-map-booting-' + (TV ? 'tv' : 'gm'), crashed = false;
    try { crashed = localStorage.getItem(flagKey) === '1'; localStorage.removeItem(flagKey); } catch (e) {}
    var load = idbGet('map').then(function (blob) {
      if (!blob) return null;
      if (crashed) {
        status('The saved map froze this page last time, so it was not opened. Load another map.');
        return null;
      }
      try { localStorage.setItem(flagKey, '1'); } catch (e) {}
      return setMapBlob(blob).then(function (img) {
        // Fail closed: a saved scene that is not this image's (stores drifted apart) gets full fog, not the old reveals.
        if (!B.sceneFitsImage(scene, img.naturalWidth, img.naturalHeight, blob.name)) {
          var sz = B.fogSize(img.naturalWidth, img.naturalHeight);
          scene.map = { w: img.naturalWidth, h: img.naturalHeight, name: blob.name || scene.map.name || '' };
          scene.fog = B.createFog(sz.cols, sz.rows, true);
          status('The saved fog did not match the saved map, so the whole map starts hidden.');
        }
        return img;
      }, function (e) { idbPut('map', null).catch(function () {}); throw e; });
    })
      .then(function (img) { if (img) { redrawFog(); draw(); } return img; }).catch(function () { return null; })
      .then(function (img) {
        // Cleared only after the first draw, on the next frame, so a hang in decode or draw leaves it set.
        requestAnimationFrame(function () { setTimeout(function () { try { localStorage.removeItem(flagKey); } catch (e) {} }, 0); });
        return img;
      });
    return Promise.race([load, new Promise(function (res) { setTimeout(res, 1500); })]);
  }
})();
