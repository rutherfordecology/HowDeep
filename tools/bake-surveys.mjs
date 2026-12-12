/* Writes surveys.json: the outline of each LINZ coastal LiDAR survey, simplified for the zoomed-out map.

   Run with Node 18 or later, from anywhere: node tools/bake-surveys.mjs
   It reads LINZ's catalogue and each survey's capture-area.geojson (about 17 MB in all) from
   https://nz-coastal.s3.ap-southeast-2.amazonaws.com/ and keeps only what shows below zoom 9.
   Re-run it and push when LINZ adds a survey.

   Each outline is simplified to 1 pixel at zoom 8 (Douglas-Peucker in Web Mercator pixels), and
   pieces under 3 square pixels are dropped. Holes are left out. Points are kept to 0.001 degrees.
   A ring is a flat list of integers, thousandths of a degree: lon, lat of the first point, then
   the change from the point before for each next point. */
import { writeFileSync } from 'node:fs';

const BUCKET = 'https://nz-coastal.s3.ap-southeast-2.amazonaws.com/';
const Z = 8, TOL = 1, MIN_AREA = 3;

const px = ([lon, lat]) => {
  const s = 256 * 2 ** Z, r = lat * Math.PI / 180;
  return [(lon + 180) / 360 * s, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * s];
};
function simplify(p) { // Douglas-Peucker; p is a list of [x, y]; keeps the ends
  const keep = new Uint8Array(p.length), stack = [[0, p.length - 1]];
  keep[0] = keep[p.length - 1] = 1;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = p[a], [bx, by] = p[b], dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let far = -1, best = TOL * TOL;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = p[i];
      let t = len2 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const ex = ax + t * dx - x, ey = ay + t * dy - y, d2 = ex * ex + ey * ey;
      if (d2 > best) { best = d2; far = i; }
    }
    if (far > 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return keep;
}
const area = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; a += x1 * y2 - x2 * y1; } return Math.abs(a) / 2; };

export function bake(geoms) { // geoms: GeoJSON geometries, lon/lat
  const rings = [];
  for (const g of geoms) for (const poly of g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates]) {
    const ll = poly[0], p = ll.map(px), keep = simplify(p);
    const kp = p.filter((_, i) => keep[i]);
    if (kp.length < 4 || area(kp) < MIN_AREA) continue;
    const out = [];
    let lx = null, ly = null;
    ll.forEach((c, i) => {
      if (!keep[i]) return;
      const x = Math.round(c[0] * 1000), y = Math.round(c[1] * 1000);
      if (x === lx && y === ly) return;
      out.push(lx === null ? x : x - lx, ly === null ? y : y - ly); lx = x; ly = y;
    });
    if (out.length >= 8) rings.push(out);
  }
  return rings;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(u + ': ' + r.status); return r.json(); };
  const cat = await get(BUCKET + 'catalog.json');
  const ids = cat.links.filter(l => l.rel === 'child' && /\/dem_1m\/2193\/collection\.json$/.test(l.href) && !l.href.includes('new-zealand/new-zealand'))
    .map(l => l.href.replace('./', '').split('/dem_1m/')[0]).sort();
  const geoms = [];
  for (const id of ids) geoms.push((await get(BUCKET + id + '/dem_1m/2193/capture-area.geojson')).geometry);
  const json = JSON.stringify({ source: 'LINZ coastal LiDAR capture areas, CC BY 4.0', surveys: ids.length, made: new Date().toISOString().slice(0, 10), rings: bake(geoms) });
  writeFileSync(new URL('../surveys.json', import.meta.url), json);
  console.log(ids.length + ' surveys, ' + json.length + ' bytes');
}
