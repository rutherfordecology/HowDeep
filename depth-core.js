/* HowDeep's shared code: the depth layer, its shading and colours, the Layers box, the surveyed coast and LINZ's survey names. index.html (phones and computers) and
   web/index.html (computers) both load it, so a fix here reaches both.

   It expects the page to define, before it calls anything here: map (a Leaflet map with leaflet-rotate),
   bases (its base layers), depths (new DepthLayer(...)), and the elements #busy, #cursor and the Layers box's
   controls. The readers the depths come from are in depth-data.js, loaded before this. */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const store = {
  get(k, d) { try { return localStorage.getItem('howdeep.' + k) ?? d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('howdeep.' + k, v); } catch (e) {} }
};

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

let loading = 0;
let busyT;
const busy = (n) => { // the label waits 400 ms, so quick loads don't flash it
  loading += n;
  clearTimeout(busyT);
  if (loading <= 0) { $('busy').hidden = true; autoScale(); }
  else if ($('busy').hidden) busyT = setTimeout(() => { $('busy').hidden = loading <= 0; }, 400);
};
/* The tiles' depths are worked out by a few background workers (depth-worker.js), or here if they can't start. Finished ones are
   held in memory, the last TILES_MAX, as well as on the device. askTile calls onTile(t, part) with each version of the tile. */
const TILES_MAX = 160, tilesHeld = new Map(), asked = new Map();
let askId = 0, crew = null;
const heldKey = (co) => tileKey(co, !!look.offshore);
function hold(key, t) { tilesHeld.delete(key); tilesHeld.set(key, t); while (tilesHeld.size > TILES_MAX) tilesHeld.delete(tilesHeld.keys().next().value); }
function workers() {
  if (crew) return crew;
  try {
    const v = /[?&]v=([\d.]+)/.exec(document.querySelector('script[src*="depth-data.js"]').src), u = new URLSearchParams({ v: v ? v[1] : '', keep: keeping ? '1' : '0' });
    for (const s of document.querySelectorAll('script[src*="geotiff"], script[src*="proj4"]')) u.append('lib', s.src);
    crew = [...Array(Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 2)))].map(() => {
      const w = new Worker(HD_ROOT + 'depth-worker.js?' + u);
      w.onmessage = ({ data: { id, t, part, err } }) => { const a = asked.get(id); if (!a) return; if (!part) asked.delete(id); err ? a.no(new Error(err)) : a.on(t, part); };
      w.onerror = (e) => { // it couldn't start: everything from here on is worked out in the page
        console.warn('depth worker:', e.message); crew = [];
        for (const [id, a] of [...asked]) { asked.delete(id); a.here(); }
      };
      return w;
    });
  } catch (e) { crew = []; }
  return crew;
}
function askTile(co, onTile, onFail) { // gives back a function that drops the request
  const c = { x: co.x, y: co.y, z: co.z }, offshore = !!look.offshore, id = ++askId;
  let live = true;
  const here = () => tileGrid(c, offshore, t => live && onTile(t, true), () => live).then(t => { if (live && t) onTile(t, false); }, e => live && onFail(e));
  const ws = workers();
  if (!ws.length) { here(); return () => { live = false; }; }
  const w = ws[((c.x >> 1) + (c.y >> 1) * 3) % ws.length]; // neighbours go to the same one, which has their blocks of LiDAR
  asked.set(id, { on: onTile, no: onFail, here });
  w.postMessage({ id, co: c, offshore });
  return () => { live = false; if (asked.delete(id)) w.postMessage({ drop: id }); };
}
// Which of a tile's pixels are inside the clip: null if none, true if all, else a 1 or 0 for each
function clipCover(co, clip) {
  const { n, gx, gy, x0, x1, y0, y1 } = tileFrame(co);
  if (x1 < clip.box[0] || x0 > clip.box[2] || y1 < clip.box[1] || y0 > clip.box[3]) return null;
  const corner = gx.map((x, i) => clip.inside(x, gy[i]) ? 1 : 0), out = new Uint8Array(M * M);
  let some = false;
  const small = clip.box[2] - clip.box[0] < (x1 - x0) / 4 || clip.box[3] - clip.box[1] < (y1 - y0) / 4; // could sit between the points
  for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
    const q = (y >> 4) * n + (x >> 4), s = corner[q] + corner[q + 1] + corner[q + n] + corner[q + n + 1];
    let v = s === 4 ? 1 : 0;
    if (s > 0 && s < 4 || small) {
      const u = (x & 15) / 16, w = (y & 15) / 16;
      v = clip.inside((gx[q] * (1 - u) + gx[q + 1] * u) * (1 - w) + (gx[q + n] * (1 - u) + gx[q + n + 1] * u) * w,
        (gy[q] * (1 - u) + gy[q + 1] * u) * (1 - w) + (gy[q + n] * (1 - u) + gy[q + n + 1] * u) * w) ? 1 : 0;
    }
    if (v) some = true;
    out[y * M + x] = v;
  }
  return some ? out : null;
}
const DepthLayer = L.GridLayer.extend({
  onAdd(m) { L.GridLayer.prototype.onAdd.call(this, m); this.on('tileunload', ({ tile }) => { if (tile._drop) tile._drop(); }); },
  _update(center) { // once the map's been still a moment, so zooming and panning past places doesn't load them; at once if it's all in memory
    if (!this._started) { this._started = true; return L.GridLayer.prototype._update.call(this, center); }
    clearTimeout(this._still);
    if (this._allHeld()) return L.GridLayer.prototype._update.call(this, center);
    this._still = setTimeout(() => { if (this._map) L.GridLayer.prototype._update.call(this); }, 250);
  },
  _allHeld() {
    const z = this._tileZoom; if (z == null || !this._map) return false;
    const r = this._pxBoundsToTileRange(this._getTiledPixelBounds(this._map.getCenter()));
    for (let y = r.min.y; y <= r.max.y; y++) for (let x = r.min.x; x <= r.max.x; x++) if (!tilesHeld.has(heldKey({ x, y, z }))) return false;
    return true;
  },
  createTile(co, done) {
    const el = L.DomUtil.create('canvas', 'leaflet-tile');
    el.width = el.height = N;
    const key = heldKey(co), held = tilesHeld.get(key), clip = this.clip;
    let cover = null; // where the clip (a marine reserve) is on this tile, if there is one
    if (clip) { cover = clipCover(co, clip); if (!cover) { setTimeout(done, 0, null, el); return el; } }
    const put = (t) => { if (t.g) { el._g = cover === true || !cover ? t.g : t.g.map((h, i) => cover[i] ? h : NaN); el._off = t.off; el._mpp = t.mpp; this.paint(el); } };
    if (held) { hold(key, held); put(held); setTimeout(done, 0, null, el); return el; }
    busy(1);
    // The tile shows as soon as its rough version is drawn; the busy sign stays until its full detail is in
    let shown = false, busyOn = true;
    const first = (e) => { if (shown) return; shown = true; done(e || null, el); }, end = () => { if (busyOn) { busyOn = false; busy(-1); } };
    const drop = askTile(co, (t, part) => { if (!part) hold(key, t); put(t); first(); if (!part) end(); }, (e) => { console.warn(e); failed(); first(e); end(); });
    el._drop = () => { drop(); end(); };
    return el;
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
// The depth in a see-through bubble beside its mark: t is the text, or what depthOf gave
function spotBubble(mark, t, direction = 'auto') {
  if (typeof t !== 'string') t = !t.src ? 'No data' : (t.src === 'gebco' ? '≈ ' + Math.abs(Math.round(t.h)) : (t.est ? '≈ ' : '') + Math.abs(t.h).toFixed(1)) + ' m' + (t.h < 0 ? '' : ' above sea level');
  mark.unbindTooltip().bindTooltip(t, { permanent: true, direction, offset: [direction === 'left' ? -12 : 12, 0], opacity: 1, className: 'spot-tip' });
}
// Whether a click was on the spot already showing, which clears it
const onSpot = (e) => spot && map.latLngToContainerPoint(spot).distanceTo(e.containerPoint) < 22;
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
  const held = (await savedAreas()).reduce((a, r) => a + r.bytes, 0);
  pinTo = id; pinBytes = 0;
  try {
    let done = 0;
    const step = () => onStep && onStep(++done / (jobs.length + 3), pinBytes);
    await seaReader(W, S, E, N, true); step(); // offshore: the overview, the grids, and their blend into the LiDAR
    await seaReader(W, S, E, N, false); step();
    await seaEdge(x0, y0, x1, y1).catch(() => null); step();
    for (const [k, b] of jobs) {
      if (signal && signal.aborted) throw new Error('Stopped');
      if (held + pinBytes > AREAS_MB * 1e6) throw new Error('saved areas can take up to ' + AREAS_MB + ' MB altogether. Delete one, or save a smaller area.');
      await reader(k, ...b).catch(() => null); step();
    }
    const rec = { id, name, box, when: Date.now(), bytes: pinBytes, k0 };
    await idb('areas', 'readwrite', o => o.put(rec));
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    appOffline();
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
  await trim(); appOffline();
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
    dlg.innerHTML = '<div class="about"><h2>Offline</h2><p>Save an area to use HowDeep there with no connection, out on the water say. Depths and the LiDAR are kept on this device; the aerial photos and map aren’t, so offline the depths show on a plain background. Nothing is saved unless you choose it here.</p>' +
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
    $('offUse').innerHTML = '<label><input type="checkbox" id="offKeep"' + (keeping ? ' checked' : '') + '> Also keep places I look at (up to ' + KEEP_MB + ' MB), so they don’t download again</label>';
    $('offKeep').onchange = async (e) => { keeping = e.target.checked; store.set('keep', keeping ? '1' : '0'); for (const w of crew || []) w.postMessage({ keep: keeping }); if (!keeping) await clearKept(); };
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
// The app itself is only kept on the device (sw.js) while there's a saved area to open with no connection; otherwise it's taken off
async function appOffline() {
  if (!('serviceWorker' in navigator)) return;
  try {
    if ((await savedAreas()).length) { await navigator.serviceWorker.register(HD_ROOT + 'sw.js'); return; }
    for (const r of await navigator.serviceWorker.getRegistrations()) if (r.scope === HD_ROOT) await r.unregister();
    for (const k of await caches.keys()) if (k.startsWith('howdeep-app-')) await caches.delete(k);
  } catch (e) { console.warn('offline', e); }
}
addEventListener('load', () => { appOffline(); trim(); }); // clears what earlier versions kept without asking
