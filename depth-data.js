/* HowDeep's readers: LINZ's LiDAR, the offshore grids, how they're blended, and what's kept on this device.
   No page in here: the pages load it, and so do the background workers (depth-worker.js) that work out the map's depths. */
const IN_WORKER = typeof document === 'undefined';
const HD_ROOT = new URL('.', IN_WORKER ? location.href : document.currentScript.src).href;

/* ---------- LINZ's national coastal grid: one COG per Topo50 sheet, NZTM, with overviews ---------- */
const BUCKET = 'https://nz-coastal.s3.ap-southeast-2.amazonaws.com/';
const GRID = BUCKET + 'new-zealand/new-zealand/dem_1m/2193/';
const LAND_GRID = 'https://nz-elevation.s3.ap-southeast-2.amazonaws.com/new-zealand/new-zealand/dem_1m/2193/'; // LINZ's national land LiDAR, laid out the same way
const SHEET_W = 24000, SHEET_H = 36000, BLOCK = 512, MAX_LEVEL = 6; // level k has 2^k m cells
const MIN_ZOOM = 11, SURVEY_LINE_TO = 12; // LiDAR read and coloured from zoom 11 (further out, the surveyed coast in pink); its pink outline up to zoom 12
proj4.defs('EPSG:2193', '+proj=tmerc +lat_0=0 +lon_0=173 +k=0.9996 +x_0=1600000 +y_0=10000000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs');
const conv = proj4('EPSG:4326', 'EPSG:2193');
const toNztm = (lon, lat) => conv.forward([lon, lat]), toLonLat = (x, y) => conv.inverse([x, y]);

// Topo50 sheet names: two letters down the country (no I or O), a number across. BG43's corner anchors them.
const LET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const ROW0 = LET.indexOf('B') * 24 + LET.indexOf('G');
const colAt = (x) => 43 + Math.floor((x - 2020000) / SHEET_W), rowAt = (y) => ROW0 + Math.floor((5730000 - y) / SHEET_H);
const sheetName = (row, col) => LET[Math.floor(row / 24)] + LET[row % 24] + String(col).padStart(2, '0');
const sheetLeft = (col) => 2020000 + (col - 43) * SHEET_W, sheetTop = (row) => 5730000 - (row - ROW0) * SHEET_H;

/* ---------- kept on this device (IndexedDB) ----------
   Nothing is, unless it's asked for: by saving an area in the Offline box, or by ticking its box to keep the places you look at
   (keeping), which holds up to KEEP_MB, the oldest dropped first. Otherwise downloads (LiDAR in 64 KB pieces, offshore grids, file
   lists) are only held in memory, the last MEM_MB, until the page is closed.
   An area saved for offline use pins what it needs (pins: the saved areas that hold it), and pinned data is never dropped. */
const KEEP_MB = 100, AREAS_MB = 500, MEM_MB = 24, PIECE = 65536; // AREAS_MB: for all the saved areas together
let keeping = false; try { keeping = IN_WORKER ? new URLSearchParams(location.search).get('keep') === '1' : localStorage.getItem('howdeep.keep') === '1'; } catch (e) {}
const mem = new Map(); let memN = 0;
function remember(key, rec) {
  const was = mem.get(key); if (was) { memN -= was.n; mem.delete(key); }
  mem.set(key, rec); memN += rec.n;
  for (const [k, r] of mem) { if (memN <= MEM_MB * 1e6) break; mem.delete(k); memN -= r.n; }
}
let dbp = null, pinTo = null, pinBytes = 0;
const db = () => dbp || (dbp = new Promise((ok, no) => {
  const q = indexedDB.open('howdeep', 1);
  q.onupgradeneeded = () => { const d = q.result; d.createObjectStore('blk').createIndex('t', 't'); d.createObjectStore('areas', { keyPath: 'id' }); };
  q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
}).catch(() => null));
const idb = async (store, mode, fn) => { const d = await db(); if (!d) return null;
  return new Promise((ok, no) => { const tx = d.transaction(store, mode), r = fn(tx.objectStore(store)); tx.oncomplete = () => ok(r && 'result' in r ? r.result : r); tx.onerror = () => no(tx.error); tx.onabort = () => no(tx.error); }).catch(() => null); };
async function kept(key) { // the record, pinned to the area being saved if there is one
  const m = !pinTo && mem.get(key); if (m) return m;
  const r = await idb('blk', 'readonly', o => o.get(key));
  if (!r) return null;
  const now = Date.now();
  if (pinTo && !(r.pins || []).includes(pinTo)) { r.pins = [...(r.pins || []), pinTo]; pinBytes += r.n; r.t = now; idb('blk', 'readwrite', o => o.put(r, key)); }
  else if (now - r.t > 864e5) { r.t = now; idb('blk', 'readwrite', o => o.put(r, key)); }
  return r;
}
let trimT = 0;
const trimSoon = () => { if (IN_WORKER) return; clearTimeout(trimT); trimT = setTimeout(trim, 20000); }; // only the page trims
// One at a time across the page and its workers, so they don't download the same thing twice
const alone = (name, job) => navigator.locks && !pinTo ? navigator.locks.request('howdeep:' + name, job) : job();
function keep_(key, b) {
  const n = b.byteLength || 0, rec = { b, n, t: Date.now(), f: Date.now(), pins: pinTo ? [pinTo] : [] };
  if (!pinTo && !keeping) { remember(key, rec); return Promise.resolve(); }
  if (pinTo) pinBytes += n;
  trimSoon();
  return idb('blk', 'readwrite', o => o.put(rec, key));
}
async function trim() { // drop the oldest data that isn't in a saved area, past KEEP_MB; all of it if places aren't being kept
  const d = await db(); if (!d || pinTo) return;
  const each = (mode, fn) => new Promise(ok => { const tx = d.transaction('blk', mode), c = tx.objectStore('blk').index('t').openCursor(); c.onsuccess = () => { const k = c.result; if (k) { fn(k); k.continue(); } }; tx.oncomplete = tx.onerror = tx.onabort = ok; });
  if (!keeping && !((await idb('areas', 'readonly', o => o.count())) || 0)) { await idb('blk', 'readwrite', o => o.clear()); return; }
  const loose = (k) => !(k.value.pins || []).length; let over = -(keeping ? KEEP_MB * 1e6 : 0);
  await each('readonly', k => { if (loose(k)) over += k.value.n; });
  if (over > 0 || !keeping) await each('readwrite', k => { if (loose(k) && (over > 0 || !keeping)) { over -= k.value.n; k.delete(); } });
}
// A download kept on the device: fresh, tries the network first (falling back to the kept copy); otherwise the kept copy first
async function keptFetch(url, { fresh = false, signal } = {}) {
  const key = 'url:' + url;
  const have = async () => { const r = await kept(key); return r && (!fresh || Date.now() - (r.f || 0) < 36e5) ? r.b : null; }; // fresh: checked again after an hour
  const b = await have(); if (b) return b;
  return alone(key, async () => {
    const b = await have(); if (b) return b;
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(new URL(url).host + ' returned ' + res.status);
      const b = await res.arrayBuffer(); await keep_(key, b); return b;
    } catch (e) { if (fresh) { const r = await kept(key); if (r) return r.b; } throw e; }
  });
}
// A geotiff.js client that reads a cloud-optimised GeoTIFF in 64 KB pieces, keeping each on the device
function keptClient(url) {
  return { url, async request({ headers, signal }) {
    const m = /bytes=(\d+)-(\d+)/.exec(headers.Range || headers.range || ''), s = +m[1];
    let e = +m[2], size = ((await kept('size:' + url)) || { b: {} }).b.size;
    if (size) e = Math.min(e, size - 1);
    const p0 = Math.floor(s / PIECE), p1 = Math.floor(e / PIECE), parts = await Promise.all([...Array(p1 - p0 + 1).keys()].map(i => kept(url + '#' + (p0 + i)).then(r => r && r.b)));
    for (let i = 0; i < parts.length; i++) { // download each run of missing pieces in one request
      if (parts[i]) continue;
      let j = i; while (j + 1 < parts.length && !parts[j + 1]) j++;
      await alone(url + '#' + (p0 + i), async () => {
        if (navigator.locks && !pinTo) { // another worker may have just got them
          const got = await Promise.all([...Array(j - i + 1).keys()].map(q => kept(url + '#' + (p0 + i + q)).then(r => r && r.b)));
          if (got.every(Boolean)) { got.forEach((b, q) => { parts[i + q] = b; }); return; }
        }
        const res = await fetch(url, { headers: { Range: 'bytes=' + (p0 + i) * PIECE + '-' + ((p0 + j + 1) * PIECE - 1) }, signal });
        if (res.status !== 206) throw new Error('LiDAR returned ' + res.status);
        const cr = /\/(\d+)/.exec(res.headers.get('content-range') || ''), saved = []; if (cr && !size) { size = +cr[1]; saved.push(keep_('size:' + url, { size })); }
        const b = await res.arrayBuffer();
        for (let q = i; q <= j; q++) { const piece = b.slice((q - i) * PIECE, (q - i + 1) * PIECE); parts[q] = piece; if (piece.byteLength) saved.push(keep_(url + '#' + (p0 + q), piece)); }
        await Promise.all(saved);
      });
      i = j;
    }
    if (size) e = Math.min(e, size - 1);
    const out = new Uint8Array(e - s + 1);
    parts.forEach((b, i) => { const at = (p0 + i) * PIECE, from = Math.max(s, at), to = Math.min(e + 1, at + b.byteLength); if (to > from) out.set(new Uint8Array(b, from - at, to - from), from - s); });
    return { ok: true, status: 206, getHeader: (h) => /content-range/i.test(h) ? 'bytes ' + s + '-' + e + '/' + (size || '*') : /content-type/i.test(h) ? 'image/tiff' : undefined, getData: async () => out.buffer };
  } };
}
const getJson = (u) => keptFetch(u, { fresh: true }).then(b => JSON.parse(new TextDecoder().decode(b)));
// A promise cache that forgets failures, so they're retried
const keep = (m, k, make) => {
  if (!m.has(k)) m.set(k, make().catch(e => { m.delete(k); throw e; }));
  return m.get(k);
};
// At most 8 reads at once, each tried three times: under load the odd download is dropped or cut short
let reading = 0;
const waiting = [];
async function steady(job) {
  if (reading >= 8) await new Promise(go => waiting.push(go)); else reading++;
  try {
    for (let i = 0; ; i++) {
      try { return await job(); } catch (e) { if (i === 2) throw e; await new Promise(ok => setTimeout(ok, 300 * (i + 1))); }
    }
  } finally { const next = waiting.shift(); next ? next() : reading--; }
}
const tiffs = new Map(), blocks = new Map(), BLOCKS_MAX = IN_WORKER ? 90 : 160; // a block is up to 1 MB
const sheets = (grid = GRID) => keep(tiffs, grid + 'list', () => getJson(grid + 'collection.json').then(c =>
  new Set(c.links.filter(l => l.rel === 'item').map(l => l.href.replace(/^.*\//, '').replace('.json', '')))));
const levelImage = (sheet, k, grid = GRID) => keep(tiffs, grid + sheet + '/' + k + (pinTo || ''), () => // while an area is being saved, fresh copies, so every piece is read (and pinned) on the device
  keep(tiffs, grid + sheet + (pinTo || ''), () => GeoTIFF.fromCustomClient(keptClient(grid + sheet + '.tiff'), { blockSize: PIECE, cacheSize: 32 })).then(f => f.getImage(k - (K0[grid] || 0))));
/* LINZ seafloor surveys (multibeam sonar), reprojected to NZTM, shifted from chart datum to NZVD2016 and cut into Topo50 sheets
   laid out as LINZ's own grids are, by tools/bake-survey.py; used where the coastal LiDAR has no reading. k0: the finest level. */
const SURVEYS = [
  { grid: HD_ROOT + 'surveys/gisborne-2022/', k0: 1, name: 'LINZ multibeam (sonar) survey, Tairāwhiti / Gisborne 2 m Depth Model, 2022',
    box: [2026944, 5691584, 2062784, 5720384] },
];
const K0 = Object.fromEntries(SURVEYS.map(s => [s.grid, s.k0]));
function block(sheet, k, bx, by, grid = GRID) {
  const key = grid + sheet + '/' + k + '/' + bx + '/' + by + (pinTo || ''), hit = blocks.get(key);
  if (hit) { blocks.delete(key); blocks.set(key, hit); return hit; }
  const p = keep(blocks, key, () => steady(async () => {
    const im = await levelImage(sheet, k, grid), W = im.getWidth(), H = im.getHeight();
    const x0 = bx * BLOCK, y0 = by * BLOCK, w = Math.min(BLOCK, W - x0), h = Math.min(BLOCK, H - y0);
    if (w <= 0 || h <= 0) return null;
    const [d] = await im.readRasters({ window: [x0, y0, x0 + w, y0 + h] });
    return { d, w, h };
  }));
  while (blocks.size > BLOCKS_MAX) blocks.delete(blocks.keys().next().value);
  return p;
}
/* Loads the blocks under an NZTM box at one level, and gives back functions that look heights up in them.
   grid: the coastal LiDAR (GRID) unless another LINZ grid laid out the same way is given, such as LAND_GRID. */
/* Holes in the LiDAR (no laser return: kelp, murk, surf) are filled in between the readings round them, as GDAL's fillnodata does:
   a gap cell looks out along 8 directions for the nearest reading within FILL_M metres; with readings in at least FILL_DIRS of them
   it's enclosed, and gets their inverse-distance average. Past the survey's edge fewer directions find one, so it isn't extended. */
const FILL_M = 50, FILL_DIRS = 6, FT = 256;
const DIRS8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
function fillTile(raw, ox, oy, R) { // raw(ix, iy): the reading in cell ix, iy (NaN if none); fills the FT x FT tile from ox, oy
  const W = FT + 2 * R, A = new Float32Array(W * W);
  let gaps = 0, have = 0;
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const v = raw(ox - R + x, oy - R + y); A[y * W + x] = v;
    if (v === v) have++; else if (x >= R && x < R + FT && y >= R && y < R + FT) gaps++;
  }
  const out = new Float32Array(FT * FT), est = new Uint8Array(FT * FT);
  for (let y = 0; y < FT; y++) for (let x = 0; x < FT; x++) out[y * FT + x] = A[(y + R) * W + x + R];
  if (!gaps || !have) return { out, est };
  const dist = new Float32Array(W * W), val = new Float32Array(W * W), cnt = new Uint8Array(W * W), sw = new Float32Array(W * W), swv = new Float32Array(W * W);
  for (const [dx, dy] of DIRS8) {
    const len = Math.hypot(dx, dy), max = R / len, ys = dy > 0 ? W - 1 : 0, ye = dy > 0 ? -1 : W, yi = dy > 0 ? -1 : 1, xs = dx > 0 ? W - 1 : 0, xe = dx > 0 ? -1 : W, xi = dx > 0 ? -1 : 1;
    for (let y = ys; y !== ye; y += yi) for (let x = xs; x !== xe; x += xi) { // the cell a step along has been done already
      const i = y * W + x, X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= W || Y >= W) { dist[i] = 0; continue; }
      const j = Y * W + X, v = A[j];
      if (v === v) { dist[i] = 1; val[i] = v; } else if (dist[j] && dist[j] < max) { dist[i] = dist[j] + 1; val[i] = val[j]; } else dist[i] = 0;
      if (dist[i] && !(A[i] === A[i])) { const d = dist[i] * len, w = 1 / (d * d); cnt[i]++; sw[i] += w; swv[i] += w * val[i]; }
    }
  }
  for (let y = 0; y < FT; y++) for (let x = 0; x < FT; x++) {
    const o = y * FT + x, i = (y + R) * W + x + R;
    if (!(out[o] === out[o]) && cnt[i] >= FILL_DIRS) { out[o] = swv[i] / sw[i]; est[o] = 1; }
  }
  return { out, est };
}
let missed = 0; // things that didn't load but were done without
const BOX_MAX = 2.5e6;
function fillBox(A, W, H, R) { // fillTile's filling, over a whole W x H box at once, in place; gives back which cells were filled
  const N = W * H; let gaps = 0;
  for (let i = 0; i < N; i++) if (A[i] !== A[i]) gaps++;
  if (!gaps || gaps === N) return null;
  const dist = new Float32Array(N), val = new Float32Array(N), cnt = new Uint8Array(N), sw = new Float32Array(N), swv = new Float32Array(N);
  for (const [dx, dy] of DIRS8) {
    const len = Math.hypot(dx, dy), max = R / len, step = dy * W + dx;
    const ys = dy > 0 ? H - 1 : 0, ye = dy > 0 ? -1 : H, yi = dy > 0 ? -1 : 1, xs = dx > 0 ? W - 1 : 0, xe = dx > 0 ? -1 : W, xi = dx > 0 ? -1 : 1;
    for (let y = ys; y !== ye; y += yi) {
      const edge = y + dy < 0 || y + dy >= H;
      for (let x = xs, i = y * W + xs; x !== xe; x += xi, i += xi) { // the cell a step along has been done already
        if (edge || x + dx < 0 || x + dx >= W) { dist[i] = 0; continue; }
        const j = i + step, v = A[j];
        let d = 0;
        if (v === v) { d = 1; val[i] = v; } else { const e = dist[j]; if (e && e < max) { d = e + 1; val[i] = val[j]; } }
        dist[i] = d;
        if (d && A[i] !== A[i]) { const m = d * len, w = 1 / (m * m); cnt[i]++; sw[i] += w; swv[i] += w * val[i]; }
      }
    }
  }
  const est = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (cnt[i] >= FILL_DIRS) { A[i] = swv[i] / sw[i]; est[i] = 1; }
  return est;
}
async function reader(k, xMin, yMin, xMax, yMax, grid = GRID) {
  if (grid !== GRID) return gridRead(k, xMin, yMin, xMax, yMax, grid);
  // The coastal LiDAR, and where it has no reading, any LINZ survey under the box
  const use = SURVEYS.filter(v => xMax > v.box[0] && xMin < v.box[2] && yMax > v.box[1] && yMin < v.box[3]);
  const [li, ...sv] = await Promise.all([gridRead(k, xMin, yMin, xMax, yMax, GRID), ...use.map(v => gridRead(k, xMin, yMin, xMax, yMax, v.grid).catch(() => { missed++; return { any: false }; }))]);
  const have = sv.map((r, i) => [r, use[i]]).filter(([r]) => r.any);
  if (!have.length) return li;
  const at = (x, y) => { let h = li.any ? li.at(x, y) : NaN; for (let i = 0; h !== h && i < have.length; i++) h = have[i][0].at(x, y); return h; };
  const from = (x, y) => { if (li.any) { const h = li.at(x, y); if (h === h) return [li, null]; } for (const [r, v] of have) { const g = r.at(x, y); if (g === g) return [r, v]; } return [null, null]; };
  return { any: true, at, est: (x, y) => { const f = from(x, y); return f[0] ? f[0].est(x, y) : false; }, survey: (x, y) => from(x, y)[1] };
}
async function gridRead(k, xMin, yMin, xMax, yMax, grid) {
  k = Math.max(k, K0[grid] || 0);
  const res = 2 ** k, R = Math.floor(FILL_M / res);
  if (R) { xMin -= R * res; yMin -= R * res; xMax += R * res; yMax += R * res; } // the readings round any hole in the box
  const have = await sheets(grid), got = new Map(), jobs = [];
  const id = (row, col, bx, by) => row * 1e7 + col * 1e4 + by * 100 + bx;
  const clampBlock = (v, size) => Math.max(0, Math.min(Math.floor((size / res - 1e-6) / BLOCK), Math.floor(v / res / BLOCK)));
  for (let row = rowAt(yMax); row <= rowAt(yMin); row++) for (let col = colAt(xMin); col <= colAt(xMax); col++) {
    const s = sheetName(row, col);
    if (!have.has(s)) continue;
    const L = sheetLeft(col), T = sheetTop(row);
    for (let by = clampBlock(T - yMax, SHEET_H); by <= clampBlock(T - yMin, SHEET_H); by++)
      for (let bx = clampBlock(xMin - L, SHEET_W); bx <= clampBlock(xMax - L, SHEET_W); bx++)
        jobs.push(block(s, k, bx, by, grid).then(v => { if (v) got.set(id(row, col, bx, by), v); }));
  }
  await Promise.all(jobs);
  let lk = -1, lb = null;
  const cell = (x, y) => {
    const col = colAt(x), row = rowAt(y);
    const px = Math.floor((x - sheetLeft(col)) / res), py = Math.floor((sheetTop(row) - y) / res), bx = px >> 9, by = py >> 9;
    const key = id(row, col, bx, by);
    if (key !== lk) { lk = key; lb = got.get(key); }
    if (!lb) return NaN;
    const ix = px - bx * BLOCK, iy = py - by * BLOCK;
    if (ix >= lb.w || iy >= lb.h) return NaN;
    const v = lb.d[iy * lb.w + ix];
    return v > -500 ? v : NaN; // no data is -9999
  };
  // A box of ordinary size: all its cells copied into one array and the holes filled in one go, then looked up directly
  const X0 = Math.floor(xMin / res) - 2, Y0 = Math.floor(yMin / res) - 2, W = Math.floor(xMax / res) + 3 - X0, H = Math.floor(yMax / res) + 3 - Y0;
  if (got.size && W * H <= BOX_MAX) {
    const A = new Float32Array(W * H).fill(NaN);
    for (const [key, b] of got) {
      const row = Math.floor(key / 1e7), col = Math.floor(key % 1e7 / 1e4), by = Math.floor(key % 1e4 / 100), bx = key % 100;
      const cx = bx * BLOCK - Math.floor(.5 - sheetLeft(col) / res), cy = Math.floor(sheetTop(row) / res - .5) - by * BLOCK; // the block's first column, and its top row
      const i0 = Math.max(0, X0 - cx), i1 = Math.min(b.w, X0 + W - cx);
      for (let j = Math.max(0, cy - (Y0 + H - 1)), jn = Math.min(b.h, cy - Y0 + 1); j < jn; j++)
        for (let i = i0, o = (cy - j - Y0) * W + cx + i0 - X0, q = j * b.w + i0; i < i1; i++, o++, q++) { const v = b.d[q]; if (v > -500) A[o] = v; }
    }
    const E = R ? fillBox(A, W, H, R) : null;
    const one = (ix, iy) => { ix -= X0; iy -= Y0; return ix >= 0 && iy >= 0 && ix < W && iy < H ? A[iy * W + ix] : NaN; };
    return { any: true,
      at: (x, y) => { // bilinear, or the cell itself beside a gap
        const fx = x / res - .5 - X0, fy = y / res - .5 - Y0, x0 = Math.floor(fx), y0 = Math.floor(fy);
        if (x0 < 0 || y0 < 0 || x0 >= W - 1 || y0 >= H - 1) return one(Math.floor(x / res), Math.floor(y / res));
        const u = fx - x0, v = fy - y0, q = y0 * W + x0;
        const h = (A[q] * (1 - u) + A[q + 1] * u) * (1 - v) + (A[q + W] * (1 - u) + A[q + W + 1] * u) * v;
        return h === h ? h : one(Math.floor(x / res), Math.floor(y / res));
      },
      est: (x, y) => { const ix = Math.floor(x / res) - X0, iy = Math.floor(y / res) - Y0; return !!E && ix >= 0 && iy >= 0 && ix < W && iy < H && E[iy * W + ix] === 1; } };
  }
  // A bigger one: cells by index (ix = floor(x / res)), with the holes filled, a tile at a time as they're asked for
  const tiles = new Map(), raw = (ix, iy) => cell((ix + .5) * res, (iy + .5) * res);
  let tk = null, tt = null;
  const tileOf = (ix, iy) => {
    const tx = Math.floor(ix / FT), ty = Math.floor(iy / FT), key = tx + ',' + ty;
    if (key !== tk) { tk = key; tt = tiles.get(key); if (!tt) { tt = R ? fillTile(raw, tx * FT, ty * FT, R) : null; tiles.set(key, tt); } tt && (tt.tx = tx * FT, tt.ty = ty * FT); }
    return tt;
  };
  const filled = (ix, iy) => { if (!R) return raw(ix, iy); const t = tileOf(ix, iy); return t.out[(iy - t.ty) * FT + ix - t.tx]; };
  const at = (x, y) => { // bilinear, or the cell itself beside a gap
    const fx = x / res - .5, fy = y / res - .5, x0 = Math.floor(fx), y0 = Math.floor(fy), u = fx - x0, v = fy - y0;
    const h = (filled(x0, y0) * (1 - u) + filled(x0 + 1, y0) * u) * (1 - v) + (filled(x0, y0 + 1) * (1 - u) + filled(x0 + 1, y0 + 1) * u) * v;
    return h === h ? h : filled(Math.floor(x / res), Math.floor(y / res));
  };
  const est = (x, y) => { if (!R) return false; const ix = Math.floor(x / res), iy = Math.floor(y / res), t = tileOf(ix, iy); return t.est[(iy - t.ty) * FT + ix - t.tx] === 1; };
  return { any: got.size > 0, at, est };
}

/* ---------- offshore: GEBCO 2026, 15 arc-second cells, packed into gebco/ by tools/bake-gebco.mjs ---------- */
const SEA = { W: 163, N: -32, cols: 11, rows: 9, size: 480 }; // each file 2 x 2 degrees
const seaFiles = new Map();
const east = (lon) => lon < 0 ? lon + 360 : lon;
const seaFile = (name, w, h) => keep(seaFiles, name + (pinTo || ''), async () => {
  const raw = await keptFetch(HD_ROOT + 'gebco/' + name + '.bin');
  const b = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()), n = w * h, d = new Int16Array(n);
  for (let y = 0, q = 0; y < h; y++) for (let x = 0, last = 0; x < w; x++, q++) d[q] = last = (last + b[q] + (b[n + q] << 8)) << 16 >> 16;
  return { d, t: b.subarray(2 * n) };
});
/* Offshore grids finer than GEBCO, read live from open image services in blocks, as needed, best first; GEBCO wherever none
   has a depth, or if a service doesn't answer (after 3 failures in a row it isn't asked again this visit).
   - NIWA's Bay of Plenty bathymetry (2018, 25 m; Lamarche et al.), from NIWA's image service: 0.25° blocks of 1 arc-second cells, in decimetres.
   - NIWA's New Zealand bathymetry (2016, 250 m; Mitchell et al.), from GNS Science's image service: 1° blocks of 7.5 arc-second cells. */
const SEA_GRIDS = [
  { type: 98, name: 'NIWA’s Bay of Plenty bathymetry, a depth every 25 m', deg: .25, per: 900, max: 16, mppMax: 100, box: [175.62, -38.11, 178.28, -36.77],
    url: 'https://gis.niwa.co.nz/raster/rest/services/Bay_of_Plenty_25m_DTM/ImageServer/exportImage', pix: 'S16', nod: -32768, scale: 10, // decimetres: a third of the bytes of floats
    extra: '&renderingRule=' + encodeURIComponent(JSON.stringify({ rasterFunction: 'Arithmetic', rasterFunctionArguments: { Raster: '$$', Raster2: 10, Operation: 3 }, outputPixelType: 'F32' })) },
  { type: 99, name: 'NIWA’s New Zealand bathymetry, a depth every 250 m', deg: 1, per: 480, max: 12, mppMax: Infinity, box: [160, -58, 190, -28],
    url: 'https://gis.gns.cri.nz/server/rest/services/basemaps/NIWA_BathymetricElevationModel_NZCS/ImageServer/exportImage', pix: 'S16', nod: -32768 },
].map(g => Object.assign(g, { blocks: new Map(), fails: 0, cpd: g.per / g.deg }));
function gridBlock(g, bx, by) { // block bx, by counted in blocks of g.deg degrees from 0° east (0 to 360) and 0° north
  const key = bx + ',' + by + (pinTo || ''), hit = g.blocks.get(key);
  if (hit) return hit;
  const p = keep(g.blocks, key, async () => {
    let w = bx * g.deg; if (w > 180) w -= 360;
    const s = by * g.deg, ac = new AbortController(), t = setTimeout(() => ac.abort(), 15000);
    try {
      const b = await keptFetch(g.url + '?bbox=' + w + ',' + s + ',' + (w + g.deg) + ',' + (s + g.deg) + '&bboxSR=4326&imageSR=4326&size=' + g.per + ',' + g.per +
        '&format=tiff&pixelType=' + g.pix + '&noData=' + g.nod + '&interpolation=RSP_BilinearInterpolation&compression=LZ77&f=image' + (g.extra || ''), { signal: ac.signal });
      const im = await (await GeoTIFF.fromArrayBuffer(b)).getImage(), [d] = await im.readRasters();
      g.fails = 0; return d;
    } catch (e) { g.fails++; throw e; } finally { clearTimeout(t); }
  });
  while (g.blocks.size > 60) g.blocks.delete(g.blocks.keys().next().value);
  return p;
}
async function gridReader(g, lonMin, latMin, lonMax, latMax) {
  const [e, s, w, n] = [Math.max(lonMin, g.box[0]), Math.max(latMin, g.box[1]), Math.min(lonMax, g.box[2]), Math.min(latMax, g.box[3])];
  if (e > w || s > n) return null;
  if (g.fails >= 3) return { miss: true };
  const x0 = Math.floor(e / g.deg), x1 = Math.floor(w / g.deg), y0 = Math.floor(s / g.deg), y1 = Math.floor(n / g.deg);
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > g.max) return null;
  const got = new Map(); let miss = false;
  await Promise.all([...Array(y1 - y0 + 1).keys()].flatMap(j => [...Array(x1 - x0 + 1).keys()].map(i => gridBlock(g, x0 + i, y0 + j).then(d => got.set((x0 + i) + ',' + (y0 + j), d), () => { miss = true; }))));
  if (!got.size) return miss ? { miss } : null;
  const P = g.per, cell = (cx, cy) => { // cell column cx, row cy counted from 0° and 0° (rows north from the equator, negative south)
    const bx = Math.floor(cx / P), by = Math.floor(cy / P), d = got.get(bx + ',' + by); if (!d) return NaN;
    const v = d[(P - 1 - (cy - by * P)) * P + (cx - bx * P)]; return v === g.nod || v !== v ? NaN : v / (g.scale || 1);
  };
  return { miss, at: (lon, lat) => { // bilinear; NaN where any corner has no value (the next grid then)
    const fx = lon * g.cpd - .5, fy = lat * g.cpd - .5, x = Math.floor(fx), y = Math.floor(fy), u = fx - x, v = fy - y;
    return (cell(x, y) * (1 - u) + cell(x + 1, y) * u) * (1 - v) + (cell(x, y + 1) * (1 - u) + cell(x + 1, y + 1) * u) * v;
  } };
}
/* mpp: metres a map pixel, if it's for the map: grids much finer than that aren't read. wait: milliseconds to wait for the finer
   grids; if they aren't in by then it gives what it has, with .late, a promise of the whole. .miss: some of a grid didn't load. */
async function seaReader(lonMin, latMin, lonMax, latMax, coarse, { mpp = 0, wait = 0 } = {}) {
  const jobs = SEA_GRIDS.map(g => coarse || mpp > g.mppMax ? Promise.resolve(null) : gridReader(g, lonMin, latMin, lonMax, latMax).catch(() => ({ miss: true })));
  const gb = await gebcoReader(lonMin, latMin, lonMax, latMax, coarse), all = Promise.all(jobs);
  if (wait) {
    const got = await Promise.race([all, new Promise(ok => setTimeout(ok, wait, null))]);
    if (!got) return Object.assign({}, gb, { late: all.then(f => seaFrom(gb, f)) });
  }
  return seaFrom(gb, await all);
}
function seaFrom(gb, fine) {
  const miss = fine.some(f => f && f.miss), use = SEA_GRIDS.map((g, i) => [g.type, fine[i] && fine[i].at]).filter(f => f[1]);
  if (!use.length) return Object.assign({}, gb, { miss });
  // GEBCO's coastline decides land: NIWA's grids put some low land below sea level (the Hutt Valley at -18 m), so where GEBCO has
  // land, their depths aren't used. Close inshore that's where the LiDAR takes over anyway.
  return { any: true, miss,
    at: (lon, lat) => { const h = gb.at(lon, lat); if (!(h < 0)) return h; for (let i = 0; i < use.length; i++) { const v = use[i][1](lon, lat); if (v === v) return v; } return h; },
    type: (lon, lat) => { if (gb.at(lon, lat) < 0) for (const [t, f] of use) { const v = f(lon, lat); if (v === v) return t; } return gb.type(lon, lat); } };
}
async function gebcoReader(lonMin, latMin, lonMax, latMax, coarse) {
  const per = coarse ? 60 : 240, size = coarse ? 1320 : SEA.size, tall = coarse ? 1080 : SEA.size, got = {}, jobs = [];
  const c0 = Math.max(0, Math.floor((lonMin - SEA.W) * per / size)), c1 = Math.min(coarse ? 0 : SEA.cols - 1, Math.floor((lonMax - SEA.W) * per / size));
  const r0 = Math.max(0, Math.floor((SEA.N - latMax) * per / tall)), r1 = Math.min(coarse ? 0 : SEA.rows - 1, Math.floor((SEA.N - latMin) * per / tall));
  for (let j = r0; j <= r1; j++) for (let i = c0; i <= c1; i++) jobs.push(seaFile(coarse ? 'overview' : j + '_' + i, size, tall).then(v => { got[j * 100 + i] = v; }));
  await Promise.all(jobs);
  const pick = (x, y, k) => {
    if (x < 0 || y < 0) return NaN;
    const i = Math.floor(x / size), f = got[Math.floor(y / tall) * 100 + i];
    return f ? f[k][(y % tall) * size + x % size] : NaN;
  };
  return {
    any: jobs.length > 0,
    at(lon, lat) {
      const fx = (lon - SEA.W) * per - .5, fy = (SEA.N - lat) * per - .5, x = Math.floor(fx), y = Math.floor(fy), u = fx - x, v = fy - y;
      const h = (pick(x, y, 'd') * (1 - u) + pick(x + 1, y, 'd') * u) * (1 - v) + (pick(x, y + 1, 'd') * (1 - u) + pick(x + 1, y + 1, 'd') * u) * v;
      return h === h ? h : pick(Math.floor(fx + .5), Math.floor(fy + .5), 'd');
    },
    type: (lon, lat) => pick(Math.floor((lon - SEA.W) * per), Math.floor((SEA.N - lat) * per), 't')
  };
}
const SEA_PAD = 1 / 120;
/* Where the LiDAR stops and the offshore grid takes over there can be a step: the grid's 400 m cells blend in shallows near shore,
   so they're often metres shallower (or deeper) than the LiDAR's last readings. Within BLEND_M of the LiDAR's edge the depth is
   a blend of the edge's depth and the grid's, all edge at the edge and all grid 500 m out, so it never goes past either.
   Worked out on 16 m cells, in 2 km blocks, as they're needed. */
const BLEND_M = 500, EB = 2048, EC = 16, EK = 4, edgeBlocks = new Map();
function edgeBlock(bx, by) {
  const key = bx + ',' + by, hit = edgeBlocks.get(key);
  if (hit) return hit;
  const p = keep(edgeBlocks, key, async () => {
    const x0 = bx * EB - BLEND_M, y0 = by * EB - BLEND_M, n = Math.ceil((EB + 2 * BLEND_M) / EC), N = n * n;
    const r = await reader(EK, x0, y0, x0 + n * EC, y0 + n * EC);
    if (!r.any) return null;
    const Lg = new Float32Array(N); let any = false;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const v = r.at(x0 + (i + .5) * EC, y0 + (j + .5) * EC); Lg[j * n + i] = v; if (v === v) any = true; }
    if (!any) return null;
    // The edge: LiDAR seabed beside a cell with none, and its depth
    const off = new Float32Array(N).fill(NaN), dist = new Float32Array(N).fill(Infinity), D2 = Math.SQRT2;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, v = Lg[k]; if (!(v < 0)) continue;
      if (!((i > 0 && !(Lg[k - 1] === Lg[k - 1])) || (i < n - 1 && !(Lg[k + 1] === Lg[k + 1])) || (j > 0 && !(Lg[k - n] === Lg[k - n])) || (j < n - 1 && !(Lg[k + n] === Lg[k + n])))) continue;
      off[k] = v; dist[k] = 0;
    }
    // Out from the edge: each cell takes its nearest edge cell's depth (two chamfer passes)
    const step = (k, m, c) => { if (dist[m] + c < dist[k]) { dist[k] = dist[m] + c; off[k] = off[m]; } };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = j * n + i; if (i > 0) step(k, k - 1, 1); if (j > 0) { step(k, k - n, 1); if (i > 0) step(k, k - n - 1, D2); if (i < n - 1) step(k, k - n + 1, D2); } }
    for (let j = n - 1; j >= 0; j--) for (let i = n - 1; i >= 0; i--) { const k = j * n + i; if (i < n - 1) step(k, k + 1, 1); if (j < n - 1) { step(k, k + n, 1); if (i < n - 1) step(k, k + n + 1, D2); if (i > 0) step(k, k + n - 1, D2); } }
    // Smoothed across, so neighbouring edge cells with different depths don't leave seams (about 80 m each way)
    const R = 5, sm = new Float32Array(N).fill(NaN), tmp = new Float32Array(N).fill(NaN);
    for (const [a, b, len, stride, dst, src] of [[n, n, n, 1, tmp, off], [n, n, n, n, sm, tmp]]) {
      for (let line = 0; line < a; line++) {
        const base = stride === 1 ? line * n : line;
        for (let t = 0; t < len; t++) { let sum = 0, c = 0; for (let u = Math.max(0, t - R); u <= Math.min(len - 1, t + R); u++) { const v = src[base + u * stride]; if (v === v) { sum += v; c++; } } dst[base + t * stride] = c ? sum / c : NaN; }
      }
    }
    // Only the block itself is looked up (and a cell or two round it), so that's all that's kept
    const c = Math.floor(BLEND_M / EC) - 2, m = n - 2 * c, o2 = new Float32Array(m * m), d2 = new Float32Array(m * m);
    for (let j = 0; j < m; j++) { const q = (j + c) * n + c; o2.set(sm.subarray(q, q + m), j * m); d2.set(dist.subarray(q, q + m), j * m); }
    return { x0: x0 + c * EC, y0: y0 + c * EC, n: m, off: o2, dist: d2 };
  });
  while (edgeBlocks.size > 400) edgeBlocks.delete(edgeBlocks.keys().next().value);
  return p;
}
// adj(x, y, g): the grid's depth g at NZTM x, y, blended with the LiDAR's edge depth near it; adj.w(x, y) is how much (0 to 1)
async function seaEdge(x0, y0, x1, y1) {
  const got = new Map(), jobs = [];
  for (let by = Math.floor(y0 / EB); by <= Math.floor(y1 / EB); by++) for (let bx = Math.floor(x0 / EB); bx <= Math.floor(x1 / EB); bx++)
    jobs.push(edgeBlock(bx, by).catch(() => { missed++; return null; }).then(b => { if (b) got.set(bx + ',' + by, b); }));
  await Promise.all(jobs);
  const look = (x, y) => { // between the 16 m cells, so the shading doesn't show them
    const b = got.get(Math.floor(x / EB) + ',' + Math.floor(y / EB)); if (!b) return null;
    const fx = (x - b.x0) / EC - .5, fy = (y - b.y0) / EC - .5, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
    let ws = 0, os = 0, ds = 0;
    for (const [di, dj, wt] of [[0, 0, (1 - u) * (1 - v)], [1, 0, u * (1 - v)], [0, 1, (1 - u) * v], [1, 1, u * v]]) {
      const a = i + di, c = j + dj; if (a < 0 || c < 0 || a >= b.n || c >= b.n || wt <= 0) continue;
      const k = c * b.n + a, o = b.off[k], d = Math.min(b.dist[k] * EC, BLEND_M); if (!(o === o)) continue;
      ws += wt; os += o * wt; ds += d * wt;
    }
    if (!ws) return null;
    const d = ds / ws; if (!(d < BLEND_M)) return null;
    const t = d / BLEND_M; return { o: os / ws, w: 1 - t * t * (3 - 2 * t) };
  };
  const adj = (x, y, g) => { if (!(g < 0)) return g; const e = look(x, y); return e ? Math.min(-.1, e.o * e.w + g * (1 - e.w)) : g; };
  adj.w = (x, y) => { const e = look(x, y); return e ? e.w : 0; };
  adj.any = got.size > 0;
  return adj;
}
// GEBCO's source types: 10 to 17 were measured, the rest worked out
const seaHow = (t) => t >= 98 ? SEA_GRIDS.find(g => g.type === t).name : t === 11 ? 'sonar survey (multibeam)' : t === 10 ? 'single-beam echo sounder' : t >= 10 && t <= 17 ? 'measured' : t === 40 ? 'estimated from satellite gravity, not measured' : t === 44 || t === 42 || t === 43 ? 'from chart soundings' : 'estimated between measurements';
/* One place's depth: the coastal LiDAR if it's there, else GEBCO. */
// LiDAR within about 50 m means a missing value is a hole in the survey (no laser return), not open sea past its edge.
async function nearLidar(x, y) {
  const r = await reader(0, x - 50, y - 50, x + 50, y + 50);
  if (!r.any) return false;
  for (const d of [5, 15, 30, 50]) for (let a = 0; a < 16; a++) {
    const v = r.at(x + d * Math.cos(a * Math.PI / 8), y + d * Math.sin(a * Math.PI / 8));
    if (v === v) return true;
  }
  return false;
}
// src is 'linz' or 'gebco' when there's a depth; otherwise why says 'gap' (a hole in the LiDAR), 'none' (GEBCO has land here) or 'outside'.
async function depthOf(ll) {
  const [x, y] = toNztm(ll.lng, ll.lat), r = await reader(0, x - 1, y - 1, x + 1, y + 1), h = r.at(x, y);
  if (h === h) return { h, x, y, src: 'linz', est: r.est(x, y), survey: r.survey ? r.survey(x, y) : null };
  if (await nearLidar(x, y)) return { h: NaN, x, y, src: '', why: 'gap' };
  const lon = east(ll.lng), [sea, adj] = await Promise.all([seaReader(lon - SEA_PAD, ll.lat - SEA_PAD, lon + SEA_PAD, ll.lat + SEA_PAD), seaEdge(x, y, x, y)]), g = sea.at(lon, ll.lat);
  if (g < 0) return { h: adj(x, y, g), x, y, src: 'gebco', type: sea.type(lon, ll.lat), blend: adj.w(x, y) > .05 };
  return { h: NaN, x, y, src: '', why: g === g ? 'none' : 'outside' }; // GEBCO's land heights aren't bathymetry
}

/* ---------- a map tile's depths ----------
   tileGrid works out one 256-pixel map tile: g, its heights (NaN where there's none), with a one-pixel margin for slopes and
   contours; off, 1 where a height is an offshore grid's; and mpp, metres a pixel. emit(tile) is called with a rougher version as
   soon as there is one, and the whole comes back (g null: nothing here). ok: nothing failed to load, so it's fit to keep. */
const N = 256, M = N + 2;
const TILE_V = 1; // raise it when the depths are worked out differently, so kept tiles are worked out again
const unproject = (x, y, z) => { const s = N * 2 ** z, n = Math.PI * (1 - 2 * y / s); return { lng: x / s * 360 - 180, lat: Math.atan(Math.sinh(n)) * 180 / Math.PI }; };
const TSTEP = 16, TN = Math.ceil(M / TSTEP) + 1;
function tileFrame(co) { // NZTM positions worked out every 16 pixels, to interpolate between
  const n = TN, gx = new Float64Array(n * n), gy = new Float64Array(n * n), gl = new Float64Array(n * n);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const ll = unproject(co.x * N + i * TSTEP - .5, co.y * N + j * TSTEP - .5, co.z), p = toNztm(ll.lng, ll.lat);
    gx[j * n + i] = p[0]; gy[j * n + i] = p[1]; gl[j * n + i] = ll.lat;
    x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
  }
  return { n, gx, gy, gl, x0, x1, y0, y1, mpp: (x1 - x0) / (TSTEP * (n - 1)) };
}
async function tileGrid(co, offshore, emit, alive = () => true) {
  const f = tileFrame(co), { x0, x1, y0, y1, mpp } = f, m0 = missed;
  const k = Math.max(0, Math.min(MAX_LEVEL, Math.floor(Math.log2(mpp) + .4))), kc = co.z >= MIN_ZOOM ? Math.min(MAX_LEVEL, k + 2) : k;
  const a = unproject(co.x * N, co.y * N, co.z), b = unproject(co.x * N + N, co.y * N + N, co.z), coarse = co.z < 8, p = SEA_PAD * (coarse ? 4 : 1);
  const lon0 = east(a.lng), perPx = (b.lng - a.lng) / N;
  const rd = (kk) => { const q = 2 ** kk; return co.z < MIN_ZOOM ? Promise.resolve({ any: false }) : reader(kk, x0 - q, y0 - q, x1 + q, y1 + q); };
  const seaP = offshore ? seaReader(lon0 - p, b.lat - p, lon0 + perPx * N + p, a.lat + p, coarse, { mpp, wait: 600 }) : Promise.resolve({ any: false });
  const edgeP = offshore && co.z >= 11 ? seaEdge(x0, y0, x1, y1) : Promise.resolve(null); // the grid blended into the LiDAR's edge, close in
  // Coarse first (4 times the cells' size, a sixteenth of the download), drawn at once; then the full detail over it
  const [rc, sea, adj] = await Promise.all([rd(kc), seaP, edgeP]);
  if (!alive()) return null;
  const done = (t, s) => Object.assign(t || { g: null }, { ok: !s.miss && missed === m0 });
  const more = kc !== k && rc.any, late = !!sea.late;
  const first = fillGrid(f, rc, sea, adj, lon0, perPx, null);
  if (!more && !late) return done(first, sea);
  if (first) emit(first);
  const [r, whole] = await Promise.all([more ? rd(k) : rc, sea.late || sea]);
  if (!alive()) return null;
  const out = fillGrid(f, r, whole, adj, lon0, perPx, late ? null : first);
  return done(out, whole);
}
function fillGrid({ n, gx, gy, gl, mpp }, r, sea, adj, lon0, perPx, was) { // was: an earlier pass with the same offshore depths, reused
  const g = new Float32Array(M * M), off = new Uint8Array(M * M), blend = adj && adj.any;
  let any = false;
  for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
    const u = (x & 15) / 16, v = (y & 15) / 16, q = (y >> 4) * n + (x >> 4), o = y * M + x;
    const X = (gx[q] * (1 - u) + gx[q + 1] * u) * (1 - v) + (gx[q + n] * (1 - u) + gx[q + n + 1] * u) * v;
    const Y = (gy[q] * (1 - u) + gy[q + 1] * u) * (1 - v) + (gy[q + n] * (1 - u) + gy[q + n + 1] * u) * v;
    let h = r.any ? r.at(X, Y) : NaN;
    if (h !== h && sea.any) {
      off[o] = 1;
      if (was && was.off[o]) h = was.g[o];
      else {
        const lat = (gl[q] * (1 - u) + gl[q + 1] * u) * (1 - v) + (gl[q + n] * (1 - u) + gl[q + n + 1] * u) * v;
        h = sea.at(lon0 + (x - .5) * perPx, lat);
        if (blend) h = adj(X, Y, h);
      }
    }
    g[o] = h;
    if (h < 0) any = true;
  }
  return any ? { g, off, mpp } : null;
}
/* Finished tiles are kept on the device too (16 bits a height, deflated), for TILE_DAYS, so a place looked at before comes straight back. */
const TILE_DAYS = 14, tileKey = (co, offshore) => 'tile' + TILE_V + ':' + co.z + '/' + co.x + '/' + co.y + (offshore ? '' : 'n');
const through = (b, s) => new Response(new Blob([b]).stream().pipeThrough(s)).arrayBuffer();
async function tileKept(key) { // undefined: not kept
  const r = await kept(key);
  if (!r || Date.now() - (r.f || 0) > TILE_DAYS * 864e5) return undefined;
  if (!r.n) return { g: null };
  const b = await through(r.b, new DecompressionStream('deflate-raw')), [mpp, lo, st] = new Float64Array(b, 0, 3), q = new Uint8Array(b, 24), T = M * M;
  const g = new Float32Array(T), off = new Uint8Array(b, 24 + 2 * T, T).slice();
  for (let y = 0, i = 0; y < M; y++) for (let x = 0, last = 0; x < M; x++, i++) { last = (last + q[i] + (q[T + i] << 8)) & 65535; g[i] = last === 65535 ? NaN : lo + last * st; }
  return { g, off, mpp };
}
async function tileKeep(key, t) {
  if (!t.g) return keep_(key, new ArrayBuffer(0));
  const T = M * M, b = new ArrayBuffer(24 + 3 * T), q = new Uint8Array(b, 24);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < T; i++) { const h = t.g[i]; if (h < lo) lo = h; if (h > hi) hi = h; }
  const st = Math.max(.002, (hi - lo) / 65000);
  new Float64Array(b, 0, 3).set([t.mpp, lo, st]);
  for (let y = 0, i = 0; y < M; y++) for (let x = 0, last = 0; x < M; x++, i++) { const h = t.g[i], v = h === h ? Math.round((h - lo) / st) : 65535, e = (v - last) & 65535; q[i] = e & 255; q[T + i] = e >> 8; last = v; }
  q.set(t.off, 2 * T);
  return keep_(key, await through(b, new CompressionStream('deflate-raw')));
}
