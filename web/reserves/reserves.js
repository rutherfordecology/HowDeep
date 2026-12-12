/* HowDeep's marine reserves: DOC's layer of them (DOC Marine Reserves, ArcGIS), for the picker and the pages.
   mrList() is every reserve, north to south, with a rough outline; mrOne(name) is one reserve's outline in detail.
   Outlines are lists of rings of [lon, lat], longitudes as DOC gives them (the Kermadecs are west of 180°). */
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
  const fs = await mrQuery('where=1%3D1&outFields=Name&returnGeometry=true&geometryPrecision=4&maxAllowableOffset=0.002');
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
