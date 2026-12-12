/* Packs GEBCO 2026 round New Zealand (163 E to 175 W, 50 S to 32 S) into gebco/*.bin for the app.

   Input: OPeNDAP .dods files from CEDA in the folder given as the first argument, for each of
   columns w = [82320:1:86399], e = [0:1:1199] and rows n = 9600, 11040, 12480 (1440 rows each):
     e_<col>_<n>.dods  .../gebco_2026/ice_surface_elevation/netcdf/GEBCO_2026.nc.dods?elevation.elevation[rows][cols]
     t_<col>_<n>.dods  .../gebco_2026/type_identifier_grid/netcdf/gebco_2026_tid.nc.dods?tid.tid[rows][cols]
   under https://dap.ceda.ac.uk/thredds/dodsC/bodc/gebco/global

   Each output file is raw-deflated: W x H heights (int16, each the change from its left neighbour,
   low bytes then high bytes), then W x H source codes (GEBCO's TID, one byte). Rows run north to south.
   r_c.bin: 480 x 480 cells of 15 arc-seconds. overview.bin: the whole area, averaged 4 x 4. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
const src = process.argv[2], out = new URL('../gebco/', import.meta.url);
mkdirSync(out, { recursive: true });
const W = 5280, H = 4320, T = 480, h = new Int16Array(W * H), tid = new Uint8Array(W * H);
for (const [col, x0, w] of [['w', 0, 4080], ['e', 4080, 1200]]) for (const [i, n] of [9600, 11040, 12480].entries()) {
  const body = (f) => { const b = readFileSync(src + '/' + f), p = b.indexOf('\nData:\n') + 7; const len = b.readUInt32BE(p); if (len !== 1440 * w) throw new Error(f + ': ' + len + ' cells'); return b.subarray(p + 8); };
  const e = body(`e_${col}_${n}.dods`), t = body(`t_${col}_${n}.dods`);
  for (let r = 0; r < 1440; r++) for (let x = 0; x < w; x++) { // the source's rows run south to north
    const to = (H - 1 - (i * 1440 + r)) * W + x0 + x, from = r * w + x;
    h[to] = e.readInt32BE(from * 4); tid[to] = t[from];
  }
}
function pack(name, hh, tt, w, rows) {
  const n = w * rows, b = Buffer.alloc(n * 3);
  for (let y = 0; y < rows; y++) for (let x = 0, last = 0; x < w; x++) { const q = y * w + x, d = (hh(x, y) - last) & 65535; last = hh(x, y); b[q] = d & 255; b[n + q] = d >> 8; b[2 * n + q] = tt(x, y); }
  const z = deflateRawSync(b, { level: 9 }); writeFileSync(new URL(name, out), z); return z.length;
}
let total = 0;
for (let r = 0; r < H / T; r++) for (let c = 0; c < W / T; c++) total += pack(`${r}_${c}.bin`, (x, y) => h[(r * T + y) * W + c * T + x], (x, y) => tid[(r * T + y) * W + c * T + x], T, T);
const ov = new Int16Array(1320 * 1080);
for (let y = 0; y < 1080; y++) for (let x = 0; x < 1320; x++) { let s = 0; for (let j = 0; j < 16; j++) s += h[(y * 4 + (j >> 2)) * W + x * 4 + (j & 3)]; ov[y * 1320 + x] = Math.round(s / 16); }
const o = pack('overview.bin', (x, y) => ov[y * 1320 + x], () => 0, 1320, 1080);
console.log('tiles', (total / 1e6).toFixed(1) + ' MB', 'overview', (o / 1e6).toFixed(2) + ' MB');
const at = (lat, lon) => { const q = Math.floor((-32 - lat) * 240) * W + Math.floor((lon - 163) * 240); return h[q] + ' m, type ' + tid[q]; };
console.log('Taranaki summit', at(-39.2965, 174.0634), '| Ruapehu', at(-39.2815, 175.568), '| Kaikoura Canyon', at(-42.5, 173.75), '| Hikurangi Trough', at(-41.7, 176), '| Chatham Rise', at(-43.5, 179), '| Pitt Island', at(-44.28, 183.78), '| Wellington Harbour', at(-41.27, 174.85));
const counts = {}; for (let i = 0; i < tid.length; i++) if (h[i] < 0) counts[tid[i]] = (counts[tid[i]] || 0) + 1;
const sea = Object.values(counts).reduce((a, b) => a + b); console.log('sea cells by source type', Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, (v / sea * 100).toFixed(1) + '%'])));
