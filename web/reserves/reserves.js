/* HowDeep's marine reserves: DOC's layer of them (DOC Marine Reserves, ArcGIS), for the picker and the pages.
   mrList() is every reserve, north to south, with its outline to about 30 m; mrOne(name) is one reserve's outline in detail.
   Outlines are lists of rings of [lon, lat], longitudes as DOC gives them (the Kermadecs are west of 180°). */
// Things known about some reserves: a fuller introduction, DOC's page, where to start the 3D, and flags in it
const MR_EXTRAS = {
  'te-tapuwae-o-rongokako': {
    facts: '2,452 ha of sea off Pouawa and Whangara, about 16 km north of Gisborne, set up in 1999 with the support of Ngāti Konohi, who hold mana whenua here.',
    doc: 'https://www.doc.govt.nz/te-tapuwae-o-rongokako', start: { lat: -38.60846, lon: 178.19527 }, where: 'where people snorkel, Pouawa',
    marks: [{ lat: -(38 + 36.412 / 60), lon: 178 + 11.474 / 60, label: 'Car park' }]
  }
};
const DOC_MR = 'https://services1.arcgis.com/3JjYDyG3oajxU6HO/arcgis/rest/services/DOC_Marine_Reserves/FeatureServer/0/query';
const MR_GROUPS = ['North Island', 'South Island', 'Offshore islands'];
const mrSlug = (n) => n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/marine reserve/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const mrShort = (n) => n.replace(/\s*Marine Reserve\s*$/, '');
// North Island, South Island (with Stewart Island and the Marlborough Sounds, Nelson and Golden Bay ones north of 41.5° S), or the far islands
const mrGroup = (name, lat) => /Kermadec|Bounty|Antipodes|Auckland Islands|Campbell/.test(name) ? MR_GROUPS[2]
  : (lat < -41.5 || /Westhaven|Tonga Island|Kahurangi|Long Island|Horoirangi/.test(name)) ? MR_GROUPS[1] : MR_GROUPS[0];
const mrRings = (g) => !g ? [] : g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : [];
const mrEast = (lon) => lon < 0 ? lon + 360 : lon;
async function mrQuery(q) {
  const r = await fetch(DOC_MR + '?' + q + '&outSR=4326&f=geojson');
  if (!r.ok) throw new Error('DOC’s map service returned ' + r.status);
  const j = await r.json(); if (j.error) throw new Error('DOC’s map service: ' + (j.error.message || 'error'));
  return j.features || [];
}
function mrEntry(f) {
  const name = f.properties.Name, rings = mrRings(f.geometry), pts = rings.flat();
  const la = pts.map(p => p[1]), lo = pts.map(p => mrEast(p[0]));
  const lat = (Math.min(...la) + Math.max(...la)) / 2, lon = (Math.min(...lo) + Math.max(...lo)) / 2;
  return { name, short: mrShort(name), slug: mrSlug(name), rings, lat, lon, group: mrGroup(name, lat) };
}
async function mrList() {
  const fs = await mrQuery('where=1%3D1&outFields=Name&returnGeometry=true&geometryPrecision=5&maxAllowableOffset=0.0003'); // about 30 m: close to DOC's line when zoomed in
  return fs.map(mrEntry).sort((a, b) => b.lat - a.lat);
}
async function mrOne(name) {
  const fs = await mrQuery('where=' + encodeURIComponent("Name='" + name.replace(/'/g, "''") + "'") + '&outFields=Name&returnGeometry=true&geometryPrecision=6&maxAllowableOffset=0.00002');
  if (!fs.length) throw new Error('DOC’s layer has no reserve called ' + name);
  return mrEntry(fs[0]);
}
// The picker: grouped, north to south in each group; choosing one opens its page
function mrPicker(sel, list, current, base) {
  sel.innerHTML = '<option value="">Choose a marine reserve…</option>' + MR_GROUPS.map(g =>
    '<optgroup label="' + g + '">' + list.filter(r => r.group === g).map(r => '<option value="' + r.slug + '"' + (r.slug === current ? ' selected' : '') + '>' + esc(r.short) + '</option>').join('') + '</optgroup>').join('');
  sel.onchange = () => { if (sel.value) location.href = (base || '') + '?r=' + sel.value; };
}

/* Every reserve on a map: yellow where LINZ's coastal LiDAR reaches it, white where it doesn't yet, with LiDAR itself in pink
   and a key. opts: { except: slug not to draw, pane, keyAt: 'bottomleft', onPick(r): instead of going to its page }.
   Returns { layer, lidar: Set of slugs, key }. Outlines can be clicked when zoomed out (closer in, a click is for the depth). */
const mrInRing = (x, y, r) => { let o = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) o = !o; } return o; };
let mrSurveyP = null;
const mrSurveys = () => mrSurveyP || (mrSurveyP = fetch(HD_ROOT + 'surveys.json').then(r => r.json()).then(j => j.rings.map(ring => {
  const ll = []; for (let i = 0, x = 0, y = 0; i < ring.length; i += 2) { x += ring[i]; y += ring[i + 1]; ll.push([x / 1000, y / 1000]); } return ll; })).catch(() => []));
async function mrDrawAll(map, list, opts = {}) {
  const survey = await mrSurveys(), layer = L.featureGroup(), lidar = new Set();
  if (opts.lidarLayer !== false) for (const ll of survey) L.polygon(ll.map(([x, y]) => [y, x]), { pane: opts.pane, color: '#ff3d7f', weight: 2, fillOpacity: .45, interactive: false }).addTo(layer);
  for (const r of list) {
    const lid = r.rings.flat().some(([x, y]) => survey.some(sr => mrInRing(mrEast(x), y, sr)));
    if (lid) lidar.add(r.slug);
    if (r.slug === opts.except) continue;
    const tip = r.name + (lid ? ' · coastal LiDAR' : ' · no coastal LiDAR yet'), go = (e) => { if (e) L.DomEvent.stop(e); opts.onPick ? opts.onPick(r) : (location.href = '?r=' + r.slug); };
    r.lidar = lid;
    r.poly = L.polygon(r.rings.map(g => g.map(([x, y]) => [y, mrEast(x)])), { pane: opts.pane, color: lid ? '#ffd23f' : '#fff', weight: 2, fillOpacity: .12, dashArray: '6 4' }).bindTooltip(tip, { sticky: true })
      .on('click', (e) => { if (map.getZoom() < 12) go(e); }).addTo(layer);
    L.circleMarker([r.lat, r.lon], { pane: opts.pane, radius: lid ? 6 : 5, color: '#111', weight: 1.5, fillColor: lid ? '#ffd23f' : '#fff', fillOpacity: 1 }).bindTooltip(tip).on('click', go).addTo(layer);
  }
  layer.addTo(map);
  const nL = list.filter(r => lidar.has(r.slug)).length, key = L.control({ position: opts.keyAt || 'bottomleft' });
  key.onAdd = () => { const d = L.DomUtil.create('div', 'mrkey'); d.innerHTML =
    '<div><i style="background:#ffd23f"></i>Reserve with coastal LiDAR (' + nL + '): the seabed a metre at a time in 3D</div>' +
    '<div><i style="background:#fff"></i>No coastal LiDAR yet (' + (list.length - nL) + '): only the coarse offshore grid</div>' +
    '<div><i class="sq" style="background:rgba(255,61,127,.6);border-color:#ff3d7f"></i>LINZ coastal LiDAR</div>'; return d; };
  key.addTo(map);
  return { layer, lidar, key };
}
const MR_NZ = [[-29, 165.5], [-53, 184]]; // the Kermadecs to Campbell Island

// The reserve a point is in (lon, lat), if any
function mrAt(list, lon, lat) { const e = mrEast(lon); return list.find(r => r.rings.some(g => mrInRing(e, lat, g.map(([x, y]) => [mrEast(x), y])))) || null; }
// The reserves an outline (rings of [lon, lat]) overlaps: by their corners inside each other, or crossing edges' midpoints
function mrTouching(list, rings) {
  const pts = rings.flat().map(([x, y]) => [mrEast(x), y]), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const inA = (x, y) => rings.some(g => mrInRing(x, y, g.map(([p, q]) => [mrEast(p), q])));
  return list.filter(r => {
    const rp = r.rings.flat().map(([x, y]) => [mrEast(x), y]);
    if (!rp.some(([x, y]) => x >= b[0] - .05 && x <= b[2] + .05 && y >= b[1] - .05 && y <= b[3] + .05)) return false;
    return pts.some(([x, y]) => r.rings.some(g => mrInRing(x, y, g.map(([p, q]) => [mrEast(p), q])))) || rp.some(([x, y]) => inA(x, y));
  });
}
