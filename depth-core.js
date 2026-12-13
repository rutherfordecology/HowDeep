/* HowDeep's shared code: the LiDAR and GEBCO readers, a spot's depth, the depth shading and its colours,
   the Layers box, the surveyed coast and LINZ's survey names. index.html (phones and computers) and
   web/index.html (computers) both load it, so a fix here reaches both.

   It expects the page to define, before it calls anything here: map (a Leaflet map with leaflet-rotate),
   bases (its base layers), depths (new DepthLayer(...)), and the elements #busy, #cursor and the Layers box's
   controls. Paths to gebco/ and surveys.json are taken from where this file is. */
const HD_ROOT = new URL('.', document.currentScript.src).href;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const store = {
  get(k, d) { try { return localStorage.getItem('howdeep.' + k) ?? d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('howdeep.' + k, v); } catch (e) {} }
};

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
   Everything HowDeep downloads (LiDAR in 64 KB pieces, offshore grids, file lists) is kept here, so looking at a place again
   doesn't download it again. What isn't in a saved area is dropped oldest first once it passes KEEP_MB.
   An area saved for offline use pins what it needs (pins: the saved areas that hold it), and pinned data is never dropped. */
const KEEP_MB = 300, PIECE = 65536;
let dbp = null, pinTo = null, pinBytes = 0;
const db = () => dbp || (dbp = new Promise((ok, no) => {
  const q = indexedDB.open('howdeep', 1);
  q.onupgradeneeded = () => { const d = q.result; d.createObjectStore('blk').createIndex('t', 't'); d.createObjectStore('areas', { keyPath: 'id' }); };
  q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
}).catch(() => null));
const idb = async (store, mode, fn) => { const d = await db(); if (!d) return null;
  return new Promise((ok, no) => { const tx = d.transaction(store, mode), r = fn(tx.objectStore(store)); tx.oncomplete = () => ok(r && 'result' in r ? r.result : r); tx.onerror = () => no(tx.error); tx.onabort = () => no(tx.error); }).catch(() => null); };
async function kept(key) { // the record, pinned to the area being saved if there is one
  const r = await idb('blk', 'readonly', o => o.get(key));
  if (!r) return null;
  const now = Date.now();
  if (pinTo && !(r.pins || []).includes(pinTo)) { r.pins = [...(r.pins || []), pinTo]; pinBytes += r.n; r.t = now; idb('blk', 'readwrite', o => o.put(r, key)); }
  else if (now - r.t > 864e5) { r.t = now; idb('blk', 'readwrite', o => o.put(r, key)); }
  return r;
}
let trimT = 0;
function keep_(key, b) {
  const n = b.byteLength || 0, rec = { b, n, t: Date.now(), pins: pinTo ? [pinTo] : [] };
  if (pinTo) pinBytes += n;
  clearTimeout(trimT); trimT = setTimeout(trim, 20000);
  return idb('blk', 'readwrite', o => o.put(rec, key));
}
async function trim() { // drop the oldest unpinned data past KEEP_MB
  if (!navigator.storage || !navigator.storage.estimate) return;
  const [{ usage }, areas] = await Promise.all([navigator.storage.estimate(), idb('areas', 'readonly', o => o.getAll())]);
  let over = usage - (areas || []).reduce((a, r) => a + r.bytes, 0) - KEEP_MB * 1e6;
  if (over <= 0) return;
  const d = await db(); if (!d) return;
  const tx = d.transaction('blk', 'readwrite'), c = tx.objectStore('blk').index('t').openCursor();
  c.onsuccess = () => { const k = c.result; if (!k || over <= 0) return; if (!(k.value.pins || []).length) { over -= k.value.n; k.delete(); } k.continue(); };
}
// A download kept on the device: fresh, tries the network first (falling back to the kept copy); otherwise the kept copy first
async function keptFetch(url, { fresh = false, signal } = {}) {
  const key = 'url:' + url;
  if (!fresh) { const r = await kept(key); if (r) return r.b; }
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(new URL(url).host + ' returned ' + res.status);
    const b = await res.arrayBuffer(); keep_(key, b); return b;
  } catch (e) { if (fresh) { const r = await kept(key); if (r) return r.b; } throw e; }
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
      const res = await fetch(url, { headers: { Range: 'bytes=' + (p0 + i) * PIECE + '-' + ((p0 + j + 1) * PIECE - 1) }, signal });
      if (res.status !== 206) throw new Error('LiDAR returned ' + res.status);
      const cr = /\/(\d+)/.exec(res.headers.get('content-range') || ''); if (cr && !size) { size = +cr[1]; keep_('size:' + url, { size }); }
      const b = await res.arrayBuffer();
      for (let q = i; q <= j; q++) { const piece = b.slice((q - i) * PIECE, (q - i + 1) * PIECE); parts[q] = piece; if (piece.byteLength) keep_(url + '#' + (p0 + q), piece); }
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
const tiffs = new Map(), blocks = new Map(), BLOCKS_MAX = 260; // a block is up to 1 MB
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
async function reader(k, xMin, yMin, xMax, yMax, grid = GRID) {
  if (grid !== GRID) return gridRead(k, xMin, yMin, xMax, yMax, grid);
  // The coastal LiDAR, and where it has no reading, any LINZ survey under the box
  const use = SURVEYS.filter(v => xMax > v.box[0] && xMin < v.box[2] && yMax > v.box[1] && yMin < v.box[3]);
  const [li, ...sv] = await Promise.all([gridRead(k, xMin, yMin, xMax, yMax, GRID), ...use.map(v => gridRead(k, xMin, yMin, xMax, yMax, v.grid).catch(() => ({ any: false })))]);
  const have = sv.map((r, i) => [r, use[i]]).filter(([r]) => r.any);
  if (!have.length) return li;
  const from = (x, y) => { const h = li.any ? li.at(x, y) : NaN; if (h === h) return [h, li, null]; for (const [r, v] of have) { const g = r.at(x, y); if (g === g) return [g, r, v]; } return [NaN, null, null]; };
  return { any: true, at: (x, y) => from(x, y)[0], est: (x, y) => { const f = from(x, y); return f[1] ? f[1].est(x, y) : false; }, survey: (x, y) => from(x, y)[2] };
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
  // Cells by index (ix = floor(x / res)), with the holes filled, a tile at a time as they're asked for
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
  { type: 98, name: 'NIWA’s Bay of Plenty bathymetry, a depth every 25 m', deg: .25, per: 900, max: 16, box: [175.62, -38.11, 178.28, -36.77],
    url: 'https://gis.niwa.co.nz/raster/rest/services/Bay_of_Plenty_25m_DTM/ImageServer/exportImage', pix: 'S16', nod: -32768, scale: 10, // decimetres: a third of the bytes of floats
    extra: '&renderingRule=' + encodeURIComponent(JSON.stringify({ rasterFunction: 'Arithmetic', rasterFunctionArguments: { Raster: '$$', Raster2: 10, Operation: 3 }, outputPixelType: 'F32' })) },
  { type: 99, name: 'NIWA’s New Zealand bathymetry, a depth every 250 m', deg: 1, per: 480, max: 12, box: [160, -58, 190, -28],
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
  if (g.fails >= 3 || e > w || s > n) return null;
  const x0 = Math.floor(e / g.deg), x1 = Math.floor(w / g.deg), y0 = Math.floor(s / g.deg), y1 = Math.floor(n / g.deg);
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > g.max) return null;
  const got = new Map();
  await Promise.all([...Array(y1 - y0 + 1).keys()].flatMap(j => [...Array(x1 - x0 + 1).keys()].map(i => gridBlock(g, x0 + i, y0 + j).then(d => got.set((x0 + i) + ',' + (y0 + j), d), () => {}))));
  if (!got.size) return null;
  const P = g.per, cell = (cx, cy) => { // cell column cx, row cy counted from 0° and 0° (rows north from the equator, negative south)
    const bx = Math.floor(cx / P), by = Math.floor(cy / P), d = got.get(bx + ',' + by); if (!d) return NaN;
    const v = d[(P - 1 - (cy - by * P)) * P + (cx - bx * P)]; return v === g.nod || v !== v ? NaN : v / (g.scale || 1);
  };
  return (lon, lat) => { // bilinear; NaN where any corner has no value (the next grid then)
    const fx = lon * g.cpd - .5, fy = lat * g.cpd - .5, x = Math.floor(fx), y = Math.floor(fy), u = fx - x, v = fy - y;
    return (cell(x, y) * (1 - u) + cell(x + 1, y) * u) * (1 - v) + (cell(x, y + 1) * (1 - u) + cell(x + 1, y + 1) * u) * v;
  };
}
async function seaReader(lonMin, latMin, lonMax, latMax, coarse) {
  const [gb, ...fine] = await Promise.all([gebcoReader(lonMin, latMin, lonMax, latMax, coarse),
    ...SEA_GRIDS.map(g => coarse ? null : gridReader(g, lonMin, latMin, lonMax, latMax).catch(() => null))]);
  const use = SEA_GRIDS.map((g, i) => [g.type, fine[i]]).filter(f => f[1]);
  if (!use.length) return gb;
  // GEBCO's coastline decides land: NIWA's grids put some low land below sea level (the Hutt Valley at -18 m), so where GEBCO has
  // land, their depths aren't used. Close inshore that's where the LiDAR takes over anyway.
  const pick = (lon, lat) => { if (!(gb.at(lon, lat) < 0)) return null; for (const [t, f] of use) { const v = f(lon, lat); if (v === v) return [v, t]; } return null; };
  return { any: true, at: (lon, lat) => { const p = pick(lon, lat); return p ? p[0] : gb.at(lon, lat); }, type: (lon, lat) => { const p = pick(lon, lat); return p ? p[1] : gb.type(lon, lat); } };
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
    return { x0, y0, n, off: sm, dist };
  });
  while (edgeBlocks.size > 80) edgeBlocks.delete(edgeBlocks.keys().next().value);
  return p;
}
// adj(x, y, g): the grid's depth g at NZTM x, y, blended with the LiDAR's edge depth near it; adj.w(x, y) is how much (0 to 1)
async function seaEdge(x0, y0, x1, y1) {
  const got = new Map(), jobs = [];
  for (let by = Math.floor(y0 / EB); by <= Math.floor(y1 / EB); by++) for (let bx = Math.floor(x0 / EB); bx <= Math.floor(x1 / EB); bx++)
    jobs.push(edgeBlock(bx, by).catch(() => null).then(b => { if (b) got.set(bx + ',' + by, b); }));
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

const num = (k, d) => { const v = parseFloat(store.get(k, d)); return Number.isFinite(v) ? v : d; };
const look = { base: store.get('base', 'aerial') === 'map' ? 'map' : 'aerial', opacity: num('opacity', 90), relief: num('relief', 4), scale: num('scale', 0), contours: num('contours', 0), offshore: num('offshore', 1) };

// The depth that gets the darkest blue: one of these, or worked out from what's on screen
const SCALES = [0, 2, 3, 5, 8, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000];
let autoDeep = 3000, rough = 10; // rough: metres the seabed changes per pixel where it's busiest on screen, for what contours fit
const deepest = () => SCALES[look.scale] || autoDeep;
const tidy = (d) => [1, 2, 5, 10, 20, 50, 100, 200].find(v => v >= d) || 500;
const CROWD = .13; // at most about this share of pixels on contour lines, where they're closest
const finest = () => tidy(rough / CROWD); // contours closer than this would fill the map
const contourStep = () => look.contours && Math.max(look.contours < 0 ? tidy(deepest() / 10) : look.contours, finest());
const GAMMA = () => deepest() >= 200 ? .5 : 1; // over deep water, more of the colours go to the shelf
// Sand through turquoise to navy
const STOPS = [[0, 247, 240, 196], [.12, 178, 222, 190], [.3, 96, 188, 190], [.5, 48, 140, 181], [.72, 32, 87, 150], [1, 14, 28, 84]];
const RAMP = new Uint8Array(257 * 3);
for (let i = 0; i <= 256; i++) {
  const t = i / 256, j = Math.max(1, STOPS.findIndex(s => s[0] >= t)), a = STOPS[j - 1], b = STOPS[j], f = (t - a[0]) / (b[0] - a[0]);
  for (let c = 0; c < 3; c++) RAMP[i * 3 + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * f;
}

const N = 256, M = N + 2; // each map tile's grid has a one-pixel margin, for slopes and contours
let loading = 0;
let busyT;
const busy = (n) => { // the label waits 400 ms, so quick loads don't flash it
  loading += n;
  clearTimeout(busyT);
  if (loading <= 0) $('busy').hidden = true;
  else if ($('busy').hidden) busyT = setTimeout(() => { $('busy').hidden = loading <= 0; }, 400);
};
const DepthLayer = L.GridLayer.extend({
  _update(center) { // load only once the map has been still for 0.8 s, so zooming and panning past places doesn't download them
    if (!this._started) { this._started = true; return L.GridLayer.prototype._update.call(this, center); }
    clearTimeout(this._still);
    this._still = setTimeout(() => { if (this._map) L.GridLayer.prototype._update.call(this); }, 800);
  },
  createTile(co, done) {
    const el = L.DomUtil.create('canvas', 'leaflet-tile');
    el.width = el.height = N;
    busy(1);
    // The tile shows as soon as its coarse version is drawn; the busy sign stays until its full detail is in
    let shown = false; const first = (e) => { if (shown) return; shown = true; done(e || null, el); };
    this.load(co, el, first).then(() => first(), e => { console.warn(e); failed(); first(e); }).finally(() => busy(-1));
    return el;
  },
  async load(co, el, first) {
    // NZTM positions worked out every 16 pixels and interpolated between
    const STEP = 16, n = Math.ceil(M / STEP) + 1, gx = new Float64Array(n * n), gy = new Float64Array(n * n), gl = new Float64Array(n * n);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const ll = map.unproject([co.x * N + i * STEP - .5, co.y * N + j * STEP - .5], co.z), p = toNztm(ll.lng, ll.lat);
      gx[j * n + i] = p[0]; gy[j * n + i] = p[1]; gl[j * n + i] = ll.lat;
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
    }
    // Clipped to an area (a marine reserve): a tile clear of it reads nothing; inside it, only its pixels are coloured
    const clip = this.clip;
    if (clip && (x1 < clip.box[0] || x0 > clip.box[2] || y1 < clip.box[1] || y0 > clip.box[3])) return;
    let inGrid = null;
    if (clip) { inGrid = new Uint8Array(n * n); for (let i = 0; i < n * n; i++) inGrid[i] = clip.inside(gx[i], gy[i]) ? 1 : 0; if (!inGrid.some(v => v)) { let any = false; for (let i = 0; i < n * n && !any; i++) any = clip.inside(gx[i], gy[i]); if (!any && !(clip.box[0] >= x0 && clip.box[2] <= x1 && clip.box[1] >= y0 && clip.box[3] <= y1)) return; } }
    const mpp = (x1 - x0) / (STEP * (n - 1));
    const k = Math.max(0, Math.min(MAX_LEVEL, Math.floor(Math.log2(mpp) + .4))), pad = 2 ** k;
    const a = map.unproject([co.x * N, co.y * N], co.z), b = map.unproject([co.x * N + N, co.y * N + N], co.z), coarse = co.z < 8, p = SEA_PAD * (coarse ? 4 : 1);
    const lon0 = east(a.lng), perPx = (b.lng - a.lng) / N;
    // The LiDAR at level kk (only the part in the clip, if there is one)
    const rd = (kk) => { const q = 2 ** kk; return co.z < MIN_ZOOM ? Promise.resolve({ any: false }) : clip ? reader(kk, Math.max(x0, clip.box[0]) - q, Math.max(y0, clip.box[1]) - q, Math.min(x1, clip.box[2]) + q, Math.min(y1, clip.box[3]) + q) : reader(kk, x0 - q, y0 - q, x1 + q, y1 + q); };
    // Coarse first (4 times the cells' size, a sixteenth of the download), drawn at once; then the full detail over it
    const kc = co.z >= MIN_ZOOM ? Math.min(MAX_LEVEL, k + 2) : k;
    const [rc, sea, adj] = await Promise.all([rd(kc),
      look.offshore ? seaReader(lon0 - p, b.lat - p, lon0 + perPx * N + p, a.lat + p, coarse) : { any: false },
      look.offshore && co.z >= 11 ? seaEdge(x0, y0, x1, y1) : null // the grid blended into the LiDAR's edge, close in
    ]);
    if (!rc.any && !sea.any) return;
    this.draw(el, rc, sea, adj, { n, gx, gy, gl, inGrid, clip, lon0, perPx, mpp });
    first();
    if (kc === k || !rc.any || !el.parentNode) return; // no LiDAR here (nothing finer), or the tile's gone
    const r = await rd(k);
    if (el.parentNode) this.draw(el, r, sea, adj, { n, gx, gy, gl, inGrid, clip, lon0, perPx, mpp });
  },
  draw(el, r, sea, adj, { n, gx, gy, gl, inGrid, clip, lon0, perPx, mpp }) {
    const g = new Float32Array(M * M), off = new Uint8Array(M * M); // off: 1 where the depth is GEBCO's
    let any = false;
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
      const u = (x & 15) / 16, v = (y & 15) / 16, q = (y >> 4) * n + (x >> 4);
      const X = (gx[q] * (1 - u) + gx[q + 1] * u) * (1 - v) + (gx[q + n] * (1 - u) + gx[q + n + 1] * u) * v;
      const Y = (gy[q] * (1 - u) + gy[q + 1] * u) * (1 - v) + (gy[q + n] * (1 - u) + gy[q + n + 1] * u) * v;
      if (inGrid) { const a = inGrid[q], b2 = inGrid[q + 1], c = inGrid[q + n], d = inGrid[q + n + 1]; if (!(a && b2 && c && d) && ((a || b2 || c || d) ? !clip.inside(X, Y) : true)) { g[y * M + x] = NaN; continue; } }
      let h = r.any ? r.at(X, Y) : NaN;
      if (h !== h && sea.any) {
        const lat = (gl[q] * (1 - u) + gl[q + 1] * u) * (1 - v) + (gl[q + n] * (1 - u) + gl[q + n + 1] * u) * v;
        h = sea.at(lon0 + (x - .5) * perPx, lat); off[y * M + x] = 1;
        if (adj && adj.any) h = adj(X, Y, h);
      }
      g[y * M + x] = h;
      if (h < 0) any = true;
    }
    if (!any) return;
    el._g = g; el._off = off; el._mpp = mpp;
    this.paint(el);
  },
  paint(el) {
    const g = el._g;
    if (!g) return;
    const ctx = el.getContext('2d'), im = ctx.createImageData(N, N), o = im.data, a = el._off, deep = deepest(), root = GAMMA() < 1, step = contourStep();
    const ex = look.relief / (2 * el._mpp) * Math.max(1, Math.sqrt(el._mpp / 30)); // gentler slopes need more when zoomed out
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const q = (y + 1) * M + x + 1, h = g[q];
      if (!(h < 0)) continue; // land, or no data
      const like = (i) => a[i] === a[q] ? g[i] : NaN; // no shading or contours along the join of the two sources
      const e = like(q + 1), w = like(q - 1), s = like(q + M), n = like(q - M);
      let f = 1;
      if (ex) { // lit from the north-west, 45° up
        const dx = ((e === e ? e : h) - (w === w ? w : h)) * ex, dy = ((s === s ? s : h) - (n === n ? n : h)) * ex;
        f = Math.max(.35, Math.min(1.5, (1 + (dx + dy) * .7071) / Math.sqrt(1 + dx * dx + dy * dy)));
      }
      if (step) {
        const c = Math.floor(h / step);
        if ((e === e && Math.floor(e / step) !== c) || (s === s && Math.floor(s / step) !== c)) f *= .45;
      }
      const p = (y * N + x) * 4, d = Math.min(1, -h / deep), t = ((root ? Math.sqrt(d) : d) * 256 | 0) * 3;
      o[p] = RAMP[t] * f; o[p + 1] = RAMP[t + 1] * f; o[p + 2] = RAMP[t + 2] * f; o[p + 3] = 255;
    }
    ctx.putImageData(im, 0, 0);
  },
  repaint() { for (const k in this._tiles) this.paint(this._tiles[k].el); },
  depthAt(ll) { // from the tiles on screen, for the mouse
    const z = this._tileZoom;
    if (z == null) return { h: NaN };
    const p = map.project(ll, z), t = this._tiles[Math.floor(p.x / N) + ':' + Math.floor(p.y / N) + ':' + z];
    if (!t || !t.el._g) return { h: NaN };
    const q = (Math.floor(p.y % N) + 1) * M + Math.floor(p.x % N) + 1;
    return { h: t.el._g[q], off: t.el._off[q] };
  }
});
/* Auto colours: the darkest blue goes to about the deepest water on screen. And which contours fit. */
function autoScale() {
  const v = [], slopes = [], b = map.getPixelBounds(undefined, depths._tileZoom);
  for (const k in depths._tiles) {
    const t = depths._tiles[k], g = t.el._g;
    if (!g || t.coords.z !== depths._tileZoom) continue;
    for (let y = 4; y < N; y += 12) for (let x = 4; x < N; x += 12) {
      const h = g[(y + 1) * M + x + 1], X = t.coords.x * N + x, Y = t.coords.y * N + y;
      if (h < 0 && X > b.min.x && X < b.max.x && Y > b.min.y && Y < b.max.y) v.push(-h);
    }
    // How much the depth changes from pixel to pixel, averaged over 32-pixel squares: that over the spacing is how crowded the lines are
    const a = t.el._off;
    for (let y = 0; y < N; y += 32) for (let x = 0; x < N; x += 32) {
      const X = t.coords.x * N + x + 16, Y = t.coords.y * N + y + 16;
      if (X < b.min.x || X > b.max.x || Y < b.min.y || Y > b.max.y) continue;
      let sum = 0, n = 0;
      for (let j = 1; j < 32; j += 3) for (let i = 1; i < 32; i += 3) {
        const q = (y + j + 1) * M + x + i + 1, h = g[q], e = g[q + 1], s = g[q + M];
        if (h < 0 && e === e && s === s && a[q] === a[q + 1] && a[q] === a[q + M]) { sum += Math.abs(e - h) + Math.abs(s - h); n++; }
      }
      if (n > 30) slopes.push(sum / n);
    }
  }
  if (v.length < 8) return;
  v.sort((a, b) => a - b);
  const was = deepest() + '/' + contourStep(), fine = finest(), upTo = (d) => SCALES.find(q => q && q >= d) || 5000;
  autoDeep = upTo(v[Math.floor(v.length * .97)]);
  if (slopes.length) { slopes.sort((a, b) => a - b); rough = slopes[Math.floor(slopes.length * .85)]; }
  const now = deepest() + '/' + contourStep();
  if (now !== was || finest() !== fine) showLook();
  if (now !== was) depths.repaint();
}
let failTimer = 0;
function failed() {
  $('cursor').hidden = false; $('cursor').textContent = 'Some depths didn’t load. Zoom or move to retry.';
  clearTimeout(failTimer);
  failTimer = setTimeout(() => { $('cursor').hidden = true; failTimer = 0; }, 5000);
}

/* ---------- layers box ---------- */
function showLook() {
  for (const k in bases) look.base === k ? bases[k].addTo(map) : map.removeLayer(bases[k]);
  map.getPane('depths').style.opacity = look.opacity / 100;
  for (const [seg, v] of [['baseSeg', look.base], ['offSeg', String(look.offshore)]]) for (const b of $(seg).children) {
    b.classList.toggle('on', b.dataset.v === v); b.setAttribute('aria-pressed', b.dataset.v === v);
  }
  for (const k of ['opacity', 'relief', 'scale', 'contours']) $(k).value = look[k];
  $('opacityOut').textContent = look.opacity + '%'; $('reliefOut').textContent = look.relief ? '×' + look.relief : 'Off'; $('scaleOut').textContent = look.scale ? deepest() + ' m' : 'Auto';
  for (const o of $('contours').options) if (+o.value > 0) { // too close for this view: greyed out until you zoom in
    o.disabled = +o.value < finest(); o.textContent = o.value + ' m' + (o.disabled && +o.value !== look.contours ? ' · zoom in' : '');
  }
  $('contours').classList.toggle('toofine', look.contours > 0 && look.contours < finest());
  $('contOut').textContent = contourStep() !== look.contours ? contourStep() + ' m' : '';
  $('ticks').innerHTML = [0, .25, .5, .75, 1].map(t => '<span>' + +(deepest() * t ** (1 / GAMMA())).toFixed(deepest() < 50 ? 1 : 0) + (t === 1 ? ' m+' : '') + '</span>').join('');
  for (const k in look) store.set(k, look[k]);
}
function layersBox() { // the page calls this once its map, bases and depths exist
$('ramp').style.background = 'linear-gradient(90deg,' + STOPS.map(s => 'rgb(' + s.slice(1) + ') ' + s[0] * 100 + '%').join() + ')';
$('baseSeg').onclick = (e) => { if (e.target.dataset.v) { look.base = e.target.dataset.v; showLook(); } };
$('offSeg').onclick = (e) => { if (e.target.dataset.v) { look.offshore = +e.target.dataset.v; showLook(); depths.redraw(); } };
$('contours').onchange = (e) => { look.contours = +e.target.value; showLook(); depths.repaint(); };
let raf = 0;
for (const k of ['opacity', 'relief', 'scale']) $(k).oninput = (e) => {
  look[k] = +e.target.value; if (k === 'scale') autoScale(); showLook();
  if (k !== 'opacity') { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => depths.repaint()); }
};
showLook();
}
/* ---------- surveyed coast, shown instead of LiDAR when zoomed out (surveys.json, made by tools/bake-surveys.mjs) ---------- */
let surveyed = null;
function showSurveyCoast() {
map.createPane('surveys', map._rotatePane || undefined).style.zIndex = 350;
surveyed = L.layerGroup();
// Solid pink zoomed out; from zoom 9, where the LiDAR's own colours start, just the outline, so they show through; gone from zoom 13.
const showSurveyed = () => {
  const z = map.getZoom();
  if (z > SURVEY_LINE_TO) { surveyed.remove(); return; }
  surveyed.eachLayer(l => l.setStyle(z < MIN_ZOOM ? { weight: 3, fillOpacity: .45 } : { weight: 2, fillOpacity: 0 }));
  surveyed.addTo(map);
};
fetch(HD_ROOT + 'surveys.json').then(r => r.ok ? r.json() : Promise.reject(new Error(r.status))).then(j => {
  for (const ring of j.rings) { // thousandths of a degree: the first point, then changes
    const ll = [];
    for (let i = 0, x = 0, y = 0; i < ring.length; i += 2) { x += ring[i]; y += ring[i + 1]; ll.push([y / 1000, x / 1000]); }
    L.polygon(ll, { pane: 'surveys', color: '#ff3d7f', weight: 3, fillOpacity: .45, interactive: false }).addTo(surveyed);
  }
  showSurveyed();
}).catch(e => console.warn('surveyed areas', e));
map.on('zoomend', showSurveyed);
}
/* ---------- surveyed places (LINZ's own list, kept a week) ---------- */
async function loadPlaces() {
  try { const c = JSON.parse(store.get('places', 'null')); if (c && Date.now() - c.at < 7 * 864e5) return c.list; } catch (e) {}
  const cat = await getJson(BUCKET + 'catalog.json');
  const hrefs = cat.links.filter(l => l.rel === 'child' && /\/dem_1m\/2193\/collection\.json$/.test(l.href) && !l.href.includes('new-zealand/new-zealand')).map(l => l.href.replace('./', ''));
  const month = (s) => new Date(s).toLocaleDateString('en-NZ', { month: 'short', year: 'numeric', timeZone: 'Pacific/Auckland' });
  const got = await Promise.allSettled(hrefs.map(async h => {
    const c = await getJson(BUCKET + h), [from, to] = c.extent.temporal.interval[0].map(month);
    return {
      id: h.split('/dem_1m/')[0], region: h.split('/')[0], b: c.extent.spatial.bbox[0],
      name: c.title.replace(/ Coastal (Mapping Trial )?LiDAR.*$/, '').replace(/^.* - /, '') + (/Trial/.test(c.title) ? ' (2024 trial)' : ''),
      when: from === to ? from : from + ' to ' + to
    };
  }));
  const list = got.filter(g => g.status === 'fulfilled').map(g => g.value);
  if (list.length === hrefs.length) store.set('places', JSON.stringify({ at: Date.now(), list }));
  return list;
}
let placesP = null;
const placesReady = () => placesP ||= loadPlaces().catch(e => { placesP = null; throw e; });
const dep = (h) => h < 0 ? (-h).toFixed(1) + ' m' : h.toFixed(1) + ' m above';
async function surveyAt(x, y) { // the sheet's record lists the survey behind each of its 1:10k tiles
  const row = rowAt(y), col = colAt(x), s = sheetName(row, col), two = (v) => String(v).padStart(2, '0');
  const code = s + '_10000_' + two(Math.floor((sheetTop(row) - y) / 7200) + 1) + two(Math.floor((x - sheetLeft(col)) / 4800) + 1);
  const [j, list] = await Promise.all([keep(tiffs, s + '.json', () => getJson(GRID + s + '.json')), placesReady()]);
  const ids = j.links.filter(l => l.rel === 'derived_from' && l.href.includes(code)).map(l => l.href.replace(/^s3:\/\/nz-coastal\//, '').split('/dem_1m/')[0]);
  return list.filter(p => ids.includes(p.id));
}
const ddm = (v, pos, neg) => { const a = Math.abs(v); let d = Math.floor(a), m = ((a - d) * 60).toFixed(3); if (m === '60.000') { d++; m = '0.000'; } return d + '° ' + m + '′ ' + (v < 0 ? neg : pos); };
const west = (lon) => lon > 180 ? lon - 360 : lon;
const depthText = (p) => !(p.h === p.h) ? 'no data' : (p.src === 'gebco' ? 'about ' + Math.abs(Math.round(p.h)) : (p.est ? 'about ' : '') + Math.abs(p.h).toFixed(1)) + ' m' + (p.h < 0 ? '' : ' above');
const EST_NOTE = 'Filled in: the survey got no reading here (murky water, kelp or breaking waves can stop the laser), so this is worked out from the readings round it, within 50 m.';
const wide = () => matchMedia('(min-width: 761px)').matches;

/* ---------- sharing the view: the phone's share sheet where there is one, else the link is copied ---------- */
async function shareLink(btn, title) {
  const url = location.href, was = btn.textContent;
  const say = (t) => { btn.textContent = t; setTimeout(() => { btn.textContent = was; }, 1500); };
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); say('Link copied'); }
  catch (e) { prompt('Copy this link:', url); }
}

/* ---------- profile along a line: reading it, drawing the chart, the CSV ----------
   The page provides: profile (let, the current profile or null), profLayer, hoverMark, LINE, setHash(),
   placeProfile(), and the elements #profile, #pDeep, #pWhat, #chart, #pRead, #pCsv. */
const PROF_N = 800, PROF_MAX = 300000;
async function readProfile(lls) {
  const me = profile = { lls };
  setHash();
  profLayer.clearLayers(); hoverMark.remove();
  L.polyline(lls, { color: '#111', weight: 6, opacity: .6, interactive: false }).addTo(profLayer);
  L.polyline(lls, { ...LINE, interactive: false }).addTo(profLayer);
  [['A', lls[0]], ['B', lls[lls.length - 1]]].forEach(([t, ll]) => L.marker(ll, { interactive: false, icon: L.divIcon({ className: 'ab', html: t, iconSize: [20, 20] }) }).addTo(profLayer));
  $('profile').hidden = false; placeProfile(); $('pDeep').textContent = ''; $('pWhat').textContent = 'Reading the profile…';
  $('chart').innerHTML = ''; $('chart').onpointermove = null; $('pRead').textContent = ''; $('pCsv').disabled = true;
  const pts = lls.map(l => toNztm(l.lng, l.lat)), cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const len = cum[cum.length - 1];
  if (len < 2) { $('pWhat').textContent = 'That line is too short.'; return; }
  if (len > PROF_MAX) { $('pWhat').textContent = 'That line is ' + (len / 1000).toFixed(0) + ' km. Profiles go up to 300 km.'; return; }
  busy(1);
  try {
    const n = Math.max(2, Math.min(PROF_N, Math.ceil(len) + 1)), gap = len / (n - 1), k = Math.max(0, Math.min(MAX_LEVEL, Math.floor(Math.log2(gap)))), cell = 2 ** k;
    const s = [], jobs = [];
    for (let i = 0, seg = 1; i < n; i++) {
      const d = Math.min(len, i * gap);
      while (seg < cum.length - 1 && d > cum[seg]) seg++;
      const f = (d - cum[seg - 1]) / ((cum[seg] - cum[seg - 1]) || 1), a = pts[seg - 1], b = pts[seg];
      s.push({ d, x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f });
    }
    // Read in short runs, so a long diagonal line doesn't pull in everything in the box round it
    for (let i = 0; i < n; i += 20) {
      const run = s.slice(i, i + 20), xs = run.map(p => p.x), ys = run.map(p => p.y);
      jobs.push(reader(k, Math.min(...xs) - cell, Math.min(...ys) - cell, Math.max(...xs) + cell, Math.max(...ys) + cell).then(async r => {
        for (const p of run) { const q = toLonLat(p.x, p.y); p.lon = east(q[0]); p.lat = q[1]; p.h = r.at(p.x, p.y); if (p.h === p.h && r.est(p.x, p.y)) p.est = 1; }
        const gaps = run.filter(p => p.h !== p.h);
        if (!gaps.length) return;
        const lo = gaps.map(p => p.lon), la = gaps.map(p => p.lat), gx = gaps.map(p => p.x), gy = gaps.map(p => p.y);
        const [sea, adj] = await Promise.all([seaReader(Math.min(...lo) - SEA_PAD, Math.min(...la) - SEA_PAD, Math.max(...lo) + SEA_PAD, Math.max(...la) + SEA_PAD), seaEdge(Math.min(...gx), Math.min(...gy), Math.max(...gx), Math.max(...gy))]);
        for (const p of gaps) { p.h = adj(p.x, p.y, sea.at(p.lon, p.lat)); p.off = p.h === p.h; }
      }));
    }
    await Promise.all(jobs);
    if (profile !== me) return;
    Object.assign(me, { s, len, cell });
    showProfile();
  } catch (e) {
    if (profile === me) $('pWhat').textContent = 'Couldn’t read the profile (' + e.message + '). Draw it again to retry.';
  } finally { busy(-1); }
}
const fmtD = (d) => d >= 1000 ? (d / 1000).toFixed(2) + ' km' : Math.round(d) + ' m';
function showProfile() {
  const { s, len, cell } = profile, ok = s.filter(p => p.h === p.h);
  if (!ok.length) { $('pWhat').textContent = 'No depths along that line: it hasn’t been surveyed, or the water was too deep or murky.'; return; }
  const low = ok.reduce((a, b) => b.h < a.h ? b : a), miss = 1 - ok.length / s.length, off = ok.filter(p => p.off).length / s.length;
  $('pDeep').textContent = (low.off ? '≈ ' : '') + (low.off ? Math.round(-low.h) + ' m' : dep(low.h));
  $('pWhat').textContent = (low.h < 0 ? 'deepest, ' : 'lowest, ') + fmtD(low.d) + ' from A. Line ' + fmtD(len) + '. ' + (off > .995 ? 'All from the offshore grid.' : off > .005 ? Math.max(1, Math.round(off * 100)) + '% from the offshore grid (dashed).' : 'All from LiDAR.') + (miss > .005 ? ' ' + Math.max(1, Math.round(miss * 100)) + '% has no data.' : '');
  $('pCsv').disabled = false;
  const W = $('chart').clientWidth || 356, H = $('chart').clientHeight || 190, l = 34, b = 18, t = 8, r = 12;
  // Land is cut off at half the greatest depth, so a cliff doesn't flatten the seabed
  const top = Math.min(Math.max(1, ...ok.map(p => p.h)), Math.max(3, -low.h * .5)), bot = Math.min(low.h, -1) * 1.05;
  const X = (d) => l + d / len * (W - l - r), Y = (h) => t + (top - Math.min(h, top)) / (top - bot) * (H - t - b);
  const nice = (v) => { const e = 10 ** Math.floor(Math.log10(v)); return [1, 2, 5, 10].map(m => m * e).find(m => m >= v * .999); };
  const sy = nice((top - bot) / 5), sx = nice(len / 4);
  let g = '<rect x="' + l + '" y="' + Y(0) + '" width="' + (W - l - r) + '" height="' + (H - b - Y(0)) + '" fill="#5fb0cf" fill-opacity=".28"/>';
  for (let i = Math.ceil(bot / sy); i * sy <= top; i++) {
    const v = +(i * sy).toFixed(4);
    g += '<line x1="' + l + '" x2="' + (W - r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="currentColor" stroke-opacity="' + (v ? .12 : .6) + '"/><text x="' + (l - 4) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + (v > 0 ? '+' + v : Math.abs(v)) + '</text>';
  }
  const km = len >= 1000;
  for (let d = 0; d <= len * 1.001; d += sx) g += '<text x="' + X(d) + '" y="' + (H - 4) + '" text-anchor="middle">' + (km ? +(d / 1000).toFixed(2) : +d.toFixed(1)) + (d ? '' : km ? ' km' : ' m') + '</text>';
  let run = [];
  const flush = () => {
    if (run.length > 1) {
      const p = run.map(q => X(q.d).toFixed(1) + ' ' + Y(q.h).toFixed(1)).join('L');
      const dash = run[0].off ? ' stroke-dasharray="5 3"' : '';
      g += '<path d="M' + p + 'L' + X(run[run.length - 1].d) + ' ' + (H - b) + 'L' + X(run[0].d) + ' ' + (H - b) + 'Z" fill="#b8a377" fill-opacity=".55"/><path d="M' + p + '" fill="none" stroke="#7a6230" stroke-width="1.6"' + dash + '/>';
    }
    run = [];
  };
  for (const p of s) {
    if (p.h !== p.h) { flush(); continue; }
    const was = run[run.length - 1];
    if (was && !!was.off !== !!p.off) { run.push(p); flush(); } // joined up, so the line doesn't break
    run.push(p);
  }
  flush();
  $('chart').setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  $('chart').innerHTML = g + '<line id="cx" y1="' + t + '" y2="' + (H - b) + '" stroke="currentColor" visibility="hidden"/>';
  $('chart').onpointermove = (e) => {
    const bx = $('chart').getBoundingClientRect(), f = ((e.clientX - bx.left) / bx.width * W - l) / (W - l - r);
    const p = s[Math.max(0, Math.min(s.length - 1, Math.round(f * (s.length - 1))))];
    $('cx').setAttribute('x1', X(p.d)); $('cx').setAttribute('x2', X(p.d)); $('cx').setAttribute('visibility', 'visible');
    $('pRead').textContent = fmtD(p.d) + ' from A: ' + (p.h !== p.h ? 'no data' : p.off ? '≈ ' + Math.round(Math.abs(p.h)) + ' m' + (p.h < 0 ? '' : ' above') : dep(p.h));
    hoverMark.setLatLng([p.lat, p.lon]).addTo(map);
  };
  $('chart').onpointerleave = () => { $('cx').setAttribute('visibility', 'hidden'); $('pRead').textContent = ''; hoverMark.remove(); };
}
const profileCsv = () => 'distance_m,depth_m,height_m,easting_nztm,northing_nztm,latitude,longitude,depth_source\r\n' + profile.s.map(p => {
  const ok = p.h === p.h;
  return [p.d.toFixed(1), ok ? (-p.h).toFixed(2) : '', ok ? p.h.toFixed(2) : '', p.x.toFixed(1), p.y.toFixed(1), p.lat.toFixed(7), west(p.lon).toFixed(7), !ok ? '' : p.off ? 'GEBCO 2026' : p.est ? 'LINZ LiDAR, filled in' : 'LINZ LiDAR'].join();
}).join('\r\n') + '\r\n';

/* ---------- files ---------- */
function saveFile(name, type, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
}
const cell = (v) => { v = String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };

/* ---------- saving an area for offline use ---------- */
const savedAreas = async () => ((await idb('areas', 'readonly', o => o.getAll())) || []).sort((a, b) => b.when - a.when);
const mb = (n) => n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(n / 1e6)) + ' MB';
// The finest LiDAR kept for an area of this size: 1 m up to 15 km², then 2, 4 and 8 m; past 1000 km², too big.
// About 7 MB a km² at 1 m where it's all LiDAR (Pouawa, 2026), a quarter of that at each coarser level, plus the offshore grids.
const saveLevel = (km2) => km2 <= 15 ? 0 : km2 <= 60 ? 1 : km2 <= 250 ? 2 : km2 <= 1000 ? 3 : -1;
const saveLabel = (what, b, km2 = boxKm2(b)) => { const k = saveLevel(km2);
  return what + ' (' + (km2 < 10 ? km2.toFixed(1) : Math.round(km2)) + ' km², ' + (k < 0 ? 'too big: zoom in' : 'up to ' + mb(7e6 * km2 / 4 ** k * 1.33 + 2e6)) + ')'; };
async function saveArea({ name, box, km2, inside, verts, onStep, signal }) {
  const [x0, y0, x1, y1] = box, k0 = saveLevel(km2 || (x1 - x0) * (y1 - y0) / 1e6);
  if (k0 < 0) throw new Error('That’s too big to save: zoom in or draw a smaller area.');
  const id = 'a' + Date.now(), jobs = [];
  for (let k = k0; k <= MAX_LEVEL; k++) { // the LiDAR (and any LINZ survey) at every level the map uses, in 4 x 4 block pieces
    const C = 4 * BLOCK * 2 ** k;
    for (let x = Math.floor(x0 / C) * C; x < x1; x += C) for (let y = Math.floor(y0 / C) * C; y < y1; y += C) {
      const b = [Math.max(x, x0), Math.max(y, y0), Math.min(x + C, x1), Math.min(y + C, y1)];
      if (inside && !touches(inside, b) && !(verts || []).some(([x, y]) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3])) continue;
      jobs.push([k, b]);
    }
  }
  const ll = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => toLonLat(x, y)), lon = ll.map(p => east(p[0])), lat = ll.map(p => p[1]);
  const [W, E, S, N] = [Math.min(...lon) - SEA_PAD, Math.max(...lon) + SEA_PAD, Math.min(...lat) - SEA_PAD, Math.max(...lat) + SEA_PAD];
  pinTo = id; pinBytes = 0;
  try {
    let done = 0;
    const step = () => onStep && onStep(++done / (jobs.length + 3), pinBytes);
    await seaReader(W, S, E, N, true); step(); // offshore: the overview, the grids, and their blend into the LiDAR
    await seaReader(W, S, E, N, false); step();
    await seaEdge(x0, y0, x1, y1).catch(() => null); step();
    for (const [k, b] of jobs) {
      if (signal && signal.aborted) throw new Error('Stopped');
      await reader(k, ...b).catch(() => null); step();
    }
    const rec = { id, name, box, when: Date.now(), bytes: pinBytes, k0 };
    await idb('areas', 'readwrite', o => o.put(rec));
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    return rec;
  } catch (e) { pinTo = null; await forgetArea(id); throw e; } finally { pinTo = null; }
}
function touches(inside, [x0, y0, x1, y1]) { // any of a 5 x 5 spread of points in the box inside the area
  for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) if (inside(x0 + (x1 - x0) * i / 4, y0 + (y1 - y0) * j / 4)) return true;
  return false;
}
async function forgetArea(id) { // unpin what the area held (kept, and dropped in time like anything else, unless another area holds it)
  const d = await db(); if (!d) return;
  await new Promise(ok => {
    const tx = d.transaction(['blk', 'areas'], 'readwrite'), c = tx.objectStore('blk').openCursor();
    c.onsuccess = () => { const k = c.result; if (!k) return; const p = k.value.pins || []; if (p.includes(id)) { k.value.pins = p.filter(v => v !== id); k.update(k.value); } k.continue(); };
    tx.objectStore('areas').delete(id); tx.oncomplete = tx.onerror = ok;
  });
  trim();
}
async function clearKept() { // everything not in a saved area
  const d = await db(); if (!d) return;
  await new Promise(ok => {
    const tx = d.transaction('blk', 'readwrite'), c = tx.objectStore('blk').openCursor();
    c.onsuccess = () => { const k = c.result; if (!k) return; if (!(k.value.pins || []).length) k.delete(); k.continue(); };
    tx.oncomplete = tx.onerror = ok;
  });
}
/* A short explanation over a button, for a mouse or the keyboard; a tap just opens what the button opens. */
function hoverTip(el, text) {
  const tip = document.createElement('div');
  tip.className = 'tip'; tip.id = el.id + 'Tip'; tip.setAttribute('role', 'tooltip'); tip.textContent = text; tip.hidden = true;
  document.body.append(tip); el.setAttribute('aria-describedby', tip.id);
  const hide = () => { tip.hidden = true; };
  const show = () => {
    tip.hidden = false;
    const b = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, b.left + b.width / 2 - w / 2)) + 'px';
    tip.style.top = (b.bottom + 6 + h > innerHeight ? b.top - h - 6 : b.bottom + 6) + 'px';
  };
  el.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') show(); });
  el.addEventListener('focus', () => { if (el.matches(':focus-visible')) show(); });
  for (const t of ['pointerleave', 'blur', 'click']) el.addEventListener(t, hide);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
}
const OFFLINE_TIP = 'Save an area’s depths to this device, and HowDeep will work there without a signal. Aerial photos and the map are not saved.';
/* The Offline box. target(): what can be saved, [{ label, name, box, inside }]; go(box): show a saved area. */
function openOffline({ target, go }) {
  let dlg = $('offline');
  if (!dlg) {
    dlg = document.createElement('dialog'); dlg.id = 'offline';
    dlg.innerHTML = '<div class="about"><h2>Offline</h2><p>Save an area to use HowDeep there with no connection, out on the water say. Depths and the LiDAR are kept on this device; the aerial photos and map aren’t, so offline the depths show on a plain background.</p>' +
      '<div class="btns" id="offSave"></div><div id="offRun" hidden><progress id="offBar" max="1" value="0"></progress><p class="hint" id="offTxt"></p><div class="btns"><button class="btn ghost" type="button" id="offStop">Stop</button></div></div>' +
      '<h3>Saved on this device</h3><div id="offList"></div><p class="hint" id="offUse"></p></div><div class="about-foot"><button class="btn" type="button" id="offClose">Close</button></div>';
    document.body.append(dlg);
    $('offClose').onclick = () => dlg.close();
  }
  let ac = null;
  const list = async () => {
    const areas = await savedAreas();
    $('offList').innerHTML = areas.length ? areas.map(a => '<div class="off-row"><span><b>' + esc(a.name) + '</b><br><small>' + new Date(a.when).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' + mb(a.bytes) + ' · LiDAR to ' + 2 ** a.k0 + ' m</small></span><button class="btn ghost" type="button" data-go="' + a.id + '">Show</button><button class="btn ghost" type="button" data-del="' + a.id + '">Delete</button></div>').join('') : '<p class="hint">Nothing saved yet.</p>';
    $('offList').querySelectorAll('[data-go]').forEach(b => b.onclick = () => { const a = areas.find(v => v.id === b.dataset.go); dlg.close(); go(a.box); });
    $('offList').querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { b.disabled = true; await forgetArea(b.dataset.del); list(); });
    const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
    $('offUse').innerHTML = est ? 'HowDeep is using ' + mb(est.usage) + ' on this device: the saved areas, plus up to ' + KEEP_MB + ' MB kept from places you’ve looked at, so they don’t download again. <a href="#" id="offClear">Clear what’s kept</a>' : '';
    const c = $('offClear'); if (c) c.onclick = async (e) => { e.preventDefault(); await clearKept(); list(); };
  };
  $('offSave').innerHTML = target().map((t, i) => '<button class="btn" type="button" data-i="' + i + '">' + esc(t.label) + '</button>').join('');
  $('offSave').querySelectorAll('button').forEach(b => b.onclick = async () => {
    const t = target()[+b.dataset.i];
    ac = new AbortController(); $('offSave').hidden = true; $('offRun').hidden = false; $('offStop').hidden = false; $('offBar').value = 0; $('offTxt').textContent = 'Saving ' + t.name + '…';
    $('offStop').onclick = () => ac.abort();
    try {
      const r = await saveArea({ ...t, signal: ac.signal, onStep: (f, n) => { $('offBar').value = f; $('offTxt').textContent = 'Saving ' + t.name + '… ' + Math.round(f * 100) + '%, ' + mb(n); } });
      $('offTxt').textContent = 'Saved ' + r.name + ' (' + mb(r.bytes) + ').';
    } catch (e) { $('offTxt').textContent = e.message === 'Stopped' ? 'Stopped; nothing kept for that area.' : 'Couldn’t save: ' + e.message; }
    $('offSave').hidden = false; $('offStop').hidden = true; list();
  });
  list();
  dlg.showModal();
}
// The current map view, in NZTM
const viewBox = () => { const b = map.getBounds(), p = [b.getSouthWest(), b.getNorthEast(), b.getNorthWest(), b.getSouthEast()].map(q => toNztm(q.lng, q.lat)), xs = p.map(q => q[0]), ys = p.map(q => q[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
const boxKm2 = (b) => (b[2] - b[0]) * (b[3] - b[1]) / 1e6;
const fitBox = (b) => { const p = [toLonLat(b[0], b[1]), toLonLat(b[2], b[3])]; map.fitBounds([[p[0][1], p[0][0]], [p[1][1], p[1][0]]]); };
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register(HD_ROOT + 'sw.js').catch(() => {}));
