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
const SHEET_W = 24000, SHEET_H = 36000, BLOCK = 512, MAX_LEVEL = 6; // level k has 2^k m cells
const MIN_ZOOM = 9;
proj4.defs('EPSG:2193', '+proj=tmerc +lat_0=0 +lon_0=173 +k=0.9996 +x_0=1600000 +y_0=10000000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs');
const conv = proj4('EPSG:4326', 'EPSG:2193');
const toNztm = (lon, lat) => conv.forward([lon, lat]), toLonLat = (x, y) => conv.inverse([x, y]);

// Topo50 sheet names: two letters down the country (no I or O), a number across. BG43's corner anchors them.
const LET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const ROW0 = LET.indexOf('B') * 24 + LET.indexOf('G');
const colAt = (x) => 43 + Math.floor((x - 2020000) / SHEET_W), rowAt = (y) => ROW0 + Math.floor((5730000 - y) / SHEET_H);
const sheetName = (row, col) => LET[Math.floor(row / 24)] + LET[row % 24] + String(col).padStart(2, '0');
const sheetLeft = (col) => 2020000 + (col - 43) * SHEET_W, sheetTop = (row) => 5730000 - (row - ROW0) * SHEET_H;

const getJson = (u) => fetch(u).then(r => { if (!r.ok) throw new Error('LINZ returned ' + r.status); return r.json(); });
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
const sheets = () => keep(tiffs, 'list', () => getJson(GRID + 'collection.json').then(c =>
  new Set(c.links.filter(l => l.rel === 'item').map(l => l.href.replace(/^.*\//, '').replace('.json', '')))));
const levelImage = (sheet, k) => keep(tiffs, sheet + '/' + k, () =>
  keep(tiffs, sheet, () => GeoTIFF.fromUrl(GRID + sheet + '.tiff')).then(f => f.getImage(k)));
function block(sheet, k, bx, by) {
  const key = sheet + '/' + k + '/' + bx + '/' + by, hit = blocks.get(key);
  if (hit) { blocks.delete(key); blocks.set(key, hit); return hit; }
  const p = keep(blocks, key, () => steady(async () => {
    const im = await levelImage(sheet, k), W = im.getWidth(), H = im.getHeight();
    const x0 = bx * BLOCK, y0 = by * BLOCK, w = Math.min(BLOCK, W - x0), h = Math.min(BLOCK, H - y0);
    if (w <= 0 || h <= 0) return null;
    const [d] = await im.readRasters({ window: [x0, y0, x0 + w, y0 + h] });
    return { d, w, h };
  }));
  while (blocks.size > BLOCKS_MAX) blocks.delete(blocks.keys().next().value);
  return p;
}
/* Loads the blocks under an NZTM box at one level, and gives back functions that look heights up in them. */
async function reader(k, xMin, yMin, xMax, yMax) {
  const have = await sheets(), res = 2 ** k, got = new Map(), jobs = [];
  const id = (row, col, bx, by) => row * 1e7 + col * 1e4 + by * 100 + bx;
  const clampBlock = (v, size) => Math.max(0, Math.min(Math.floor((size / res - 1e-6) / BLOCK), Math.floor(v / res / BLOCK)));
  for (let row = rowAt(yMax); row <= rowAt(yMin); row++) for (let col = colAt(xMin); col <= colAt(xMax); col++) {
    const s = sheetName(row, col);
    if (!have.has(s)) continue;
    const L = sheetLeft(col), T = sheetTop(row);
    for (let by = clampBlock(T - yMax, SHEET_H); by <= clampBlock(T - yMin, SHEET_H); by++)
      for (let bx = clampBlock(xMin - L, SHEET_W); bx <= clampBlock(xMax - L, SHEET_W); bx++)
        jobs.push(block(s, k, bx, by).then(v => { if (v) got.set(id(row, col, bx, by), v); }));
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
  const at = (x, y) => { // bilinear, or the cell itself beside a gap
    const fx = x / res - .5, fy = y / res - .5, x0 = Math.floor(fx), y0 = Math.floor(fy), u = fx - x0, v = fy - y0;
    const X0 = (x0 + .5) * res, Y0 = (y0 + .5) * res;
    const h = (cell(X0, Y0) * (1 - u) + cell(X0 + res, Y0) * u) * (1 - v) + (cell(X0, Y0 + res) * (1 - u) + cell(X0 + res, Y0 + res) * u) * v;
    return h === h ? h : cell(x, y);
  };
  return { any: got.size > 0, at };
}

/* ---------- offshore: GEBCO 2026, 15 arc-second cells, packed into gebco/ by tools/bake-gebco.mjs ---------- */
const SEA = { W: 163, N: -32, cols: 11, rows: 9, size: 480 }; // each file 2 x 2 degrees
const seaFiles = new Map();
const east = (lon) => lon < 0 ? lon + 360 : lon;
const seaFile = (name, w, h) => keep(seaFiles, name, async () => {
  const res = await fetch(HD_ROOT + 'gebco/' + name + '.bin');
  if (!res.ok) throw new Error('offshore depths returned ' + res.status);
  const b = new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()), n = w * h, d = new Int16Array(n);
  for (let y = 0, q = 0; y < h; y++) for (let x = 0, last = 0; x < w; x++, q++) d[q] = last = (last + b[q] + (b[n + q] << 8)) << 16 >> 16;
  return { d, t: b.subarray(2 * n) };
});
async function seaReader(lonMin, latMin, lonMax, latMax, coarse) {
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
// GEBCO's source types: 10 to 17 were measured, the rest worked out
const seaHow = (t) => t === 11 ? 'sonar survey (multibeam)' : t === 10 ? 'single-beam echo sounder' : t >= 10 && t <= 17 ? 'measured' : t === 40 ? 'estimated from satellite gravity, not measured' : t === 44 || t === 42 || t === 43 ? 'from chart soundings' : 'estimated between measurements';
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
  const [x, y] = toNztm(ll.lng, ll.lat), h = (await reader(0, x - 1, y - 1, x + 1, y + 1)).at(x, y);
  if (h === h) return { h, x, y, src: 'linz' };
  if (await nearLidar(x, y)) return { h: NaN, x, y, src: '', why: 'gap' };
  const lon = east(ll.lng), sea = await seaReader(lon - SEA_PAD, ll.lat - SEA_PAD, lon + SEA_PAD, ll.lat + SEA_PAD), g = sea.at(lon, ll.lat);
  if (g < 0) return { h: g, x, y, src: 'gebco', type: sea.type(lon, ll.lat) };
  return { h: NaN, x, y, src: '', why: g === g ? 'none' : 'outside' }; // GEBCO's land heights aren't bathymetry
}

const num = (k, d) => { const v = parseFloat(store.get(k, d)); return Number.isFinite(v) ? v : d; };
const look = { base: store.get('base', 'aerial') === 'map' ? 'map' : 'aerial', opacity: num('opacity', 90), relief: num('relief', 4), scale: num('scale', 0), contours: num('contours', 0), offshore: num('offshore', 1) };

// The depth that gets the darkest blue: one of these, or worked out from what's on screen
const SCALES = [0, 2, 3, 5, 8, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000];
let autoDeep = 3000;
const deepest = () => SCALES[look.scale] || autoDeep;
const tidy = (d) => [1, 2, 5, 10, 20, 50, 100, 200].find(v => v >= d) || 500;
const contourStep = () => look.contours < 0 ? tidy(deepest() / 10) : look.contours && Math.max(look.contours, deepest() > 80 ? tidy(deepest() / 40) : 0); // never so close they fill the map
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
    this.load(co, el).then(() => done(null, el), e => { console.warn(e); failed(); done(e, el); }).finally(() => busy(-1));
    return el;
  },
  async load(co, el) {
    // NZTM positions worked out every 16 pixels and interpolated between
    const STEP = 16, n = Math.ceil(M / STEP) + 1, gx = new Float64Array(n * n), gy = new Float64Array(n * n), gl = new Float64Array(n * n);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const ll = map.unproject([co.x * N + i * STEP - .5, co.y * N + j * STEP - .5], co.z), p = toNztm(ll.lng, ll.lat);
      gx[j * n + i] = p[0]; gy[j * n + i] = p[1]; gl[j * n + i] = ll.lat;
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
    }
    const mpp = (x1 - x0) / (STEP * (n - 1));
    const k = Math.max(0, Math.min(MAX_LEVEL, Math.floor(Math.log2(mpp) + .4))), pad = 2 ** k;
    const a = map.unproject([co.x * N, co.y * N], co.z), b = map.unproject([co.x * N + N, co.y * N + N], co.z), coarse = co.z < 8, p = SEA_PAD * (coarse ? 4 : 1);
    const lon0 = east(a.lng), perPx = (b.lng - a.lng) / N;
    const [r, sea] = await Promise.all([
      co.z >= MIN_ZOOM ? reader(k, x0 - pad, y0 - pad, x1 + pad, y1 + pad) : { any: false },
      look.offshore ? seaReader(lon0 - p, b.lat - p, lon0 + perPx * N + p, a.lat + p, coarse) : { any: false }
    ]);
    if (!r.any && !sea.any) return;
    const g = new Float32Array(M * M), off = new Uint8Array(M * M); // off: 1 where the depth is GEBCO's
    let any = false;
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
      const u = (x & 15) / 16, v = (y & 15) / 16, q = (y >> 4) * n + (x >> 4);
      const X = (gx[q] * (1 - u) + gx[q + 1] * u) * (1 - v) + (gx[q + n] * (1 - u) + gx[q + n + 1] * u) * v;
      const Y = (gy[q] * (1 - u) + gy[q + 1] * u) * (1 - v) + (gy[q + n] * (1 - u) + gy[q + n + 1] * u) * v;
      let h = r.any ? r.at(X, Y) : NaN;
      if (h !== h && sea.any) {
        const lat = (gl[q] * (1 - u) + gl[q + 1] * u) * (1 - v) + (gl[q + n] * (1 - u) + gl[q + n + 1] * u) * v;
        h = sea.at(lon0 + (x - .5) * perPx, lat); off[y * M + x] = 1;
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
/* Auto colours: the darkest blue goes to about the deepest water on screen. */
function autoScale() {
  if (SCALES[look.scale]) return;
  const v = [], b = map.getPixelBounds(undefined, depths._tileZoom);
  for (const k in depths._tiles) {
    const t = depths._tiles[k], g = t.el._g;
    if (!g || t.coords.z !== depths._tileZoom) continue;
    for (let y = 4; y < N; y += 12) for (let x = 4; x < N; x += 12) {
      const h = g[(y + 1) * M + x + 1], X = t.coords.x * N + x, Y = t.coords.y * N + y;
      if (h < 0 && X > b.min.x && X < b.max.x && Y > b.min.y && Y < b.max.y) v.push(-h);
    }
  }
  if (v.length < 8) return;
  v.sort((a, b) => a - b);
  const want = v[Math.floor(v.length * .97)], next = SCALES.find(q => q >= want) || 5000;
  if (next !== autoDeep) { autoDeep = next; showLook(); depths.repaint(); }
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
const showSurveyed = () => map.getZoom() < MIN_ZOOM ? surveyed.addTo(map) : surveyed.remove();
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
const depthText = (p) => !(p.h === p.h) ? 'no data' : (p.src === 'gebco' ? 'about ' + Math.abs(Math.round(p.h)) : Math.abs(p.h).toFixed(1)) + ' m' + (p.h < 0 ? '' : ' above');
const wide = () => matchMedia('(min-width: 761px)').matches;
