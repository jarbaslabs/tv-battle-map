# TV Battle Map with Fog of War

A free battle map for **in-person** tabletop RPGs (D&D 5e, Pathfinder, any system). Run it in your browser:
one window is the GM screen, the other goes on the TV at the table. No account, no install, works offline.

**Use it now: https://jarbaslabs.dev/battle-map/**

## What it does
- **GM screen**: load any map image, align a square grid (size, offset, colour, opacity), paint fog of war
  (reveal/hide brush and box, reveal all, hide all, undo), drop tokens (colour, label, size, snap to grid),
  track initiative (auto sort, next/back, round counter).
- **TV screen** (`?view=tv`, opened with "Open TV window"): players see only what you revealed. Fog is solid black,
  tokens under fog stay hidden, optional "Round N, now, next" banner. Press F for fullscreen.
- Save and open a scene as a JSON file (map image optional inside it).

## Privacy
Your map never leaves your computer: the image is kept in IndexedDB, the scene in localStorage, and the two windows
talk through BroadcastChannel (same browser, same computer; the TV is a second screen over HDMI or casting).
No uploads, no accounts, no cookies. The hosted copy at jarbaslabs.dev adds only the cookieless Cloudflare Web Analytics page counter.

## Run locally
    npx serve site        # or: python3 -m http.server -d site 8000
    npm test              # Node 20+, no dependencies

Serve over http(s), not `file://`, so IndexedDB keeps the map after a reload.

## Files
- `site/core.js`: pure logic (fog grid with RLE, grid snap, initiative order, scene save/load).
- `site/app.js`: UI, canvas drawing, IndexedDB, BroadcastChannel sync.
- `site/sw.js`: offline cache. `site/index.html`: the page.

Hand-made, deterministic tool. MIT licensed. By [Jarbas Labs](https://jarbaslabs.dev/).
