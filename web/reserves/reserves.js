/* HowDeep's marine reserves: DOC's layer of them (DOC Marine Reserves, ArcGIS), for the picker and the pages.
   mrList() is every reserve, north to south, with its outline to about 30 m; mrOne(name) (DOC's name, docName) is one reserve's outline in detail.
   Outlines are lists of rings of [lon, lat], longitudes as DOC gives them (the Kermadecs are west of 180°). */
// Things known about some reserves: a fuller introduction, where to start the 3D, and flags in it
const MR_EXTRAS = {
  'te-tapuwae-o-rongokako': {
    facts: '2,452 ha of sea off Pouawa and Whangara, about 16 km north of Gisborne, set up in 1999 with the support of Ngāti Konohi, who hold mana whenua here.',
    start: { lat: -38.60846, lon: 178.19527 }, where: 'Pouawa',
    marks: [{ lat: -(38 + 36.412 / 60), lon: 178 + 11.474 / 60, label: 'Car park' }]
  }
};
// Each reserve's own page on DOC's site, after /parks-and-recreation/places-to-go/ (from DOC's sitemap, each opened to check, December 2026)
const MR_DOC = {
  'akaroa': 'canterbury/places/banks-peninsula-area/akaroa-marine-reserve/',
  'auckland-islands-motu-maha': 'southland/places/subantarctic-islands/auckland-islands/auckland-islands-motu-maha-marine-reserve/',
  'cape-rodney-okakari-point': 'auckland/places/cape-rodney-okakari-point-marine-reserve-goat-island/',
  'hakinikini': 'otago/places/te-au-roa-o-te-rakihouia/otago-marine-reserves/hakinikini-marine-reserve/',
  'hautai': 'west-coast/places/hautai-marine-reserve/',
  'hawea-clio-rocks': 'fiordland/places/fiordland-marine-reserves/fiordland-marine-reserves-a-z/hawea-clio-rocks/',
  'hikurangi': 'marlborough/places/hikurangi-marine-reserve/',
  'horoirangi': 'nelson-tasman/places/horoirangi-marine-reserve/',
  'kahukura-gold-arm': 'fiordland/places/fiordland-marine-reserves/fiordland-marine-reserves-a-z/kahukura-gold-arm/',
  'kahurangi': 'west-coast/places/kahurangi-marine-reserve/',
  'kapiti': 'wellington-kapiti/places/kapiti-marine-reserve/',
  'kermadec-islands': 'northland/places/kermadec-islands/',
  'kutu-parera-gaer-arm': 'fiordland/places/fiordland-marine-reserves/fiordland-marine-reserves-a-z/kutu-parera-gaer-arm/',
  'long-bay-okura': 'auckland/places/long-bay-okura-marine-reserve/',
  'long-island-kokomohua': 'marlborough/places/long-island-kokomohua-marine-reserve/',
  'moana-uta-wet-jacket-arm': 'fiordland/places/fiordland-marine-reserves/fiordland-marine-reserves-a-z/moana-uta-wet-jacket-arm/',
  'motu-manawa-pollen-island': 'auckland/places/motu-manawa-pollen-island-marine-reserve/',
  'moutere-hauriri-bounty-islands': 'southland/places/subantarctic-islands/bounty-islands/bounty-islands-moutere-hauriri-marine-reserve/',
  'moutere-ihupuku-campbell-island': 'southland/places/subantarctic-islands/campbell-island/campbell-island-moutere-ihupuku-marine-reserve/',
  'moutere-mahue-antipodes-island': 'southland/places/subantarctic-islands/antipodes-islands/antipodes-island-moutere-mahue-marine-reserve/',
  'okaihae': 'otago/places/te-au-roa-o-te-rakihouia/otago-marine-reserves/okaihae-marine-reserve/',
  'orau': 'otago/places/te-au-roa-o-te-rakihouia/otago-marine-reserves/orau-marine-reserve/',
  'papanui': 'otago/places/te-au-roa-o-te-rakihouia/otago-marine-reserves/papanui-marine-reserve/',
  'parininihi': 'taranaki/places/parininihi-marine-reserve/',
  'piopiotahi-milford-sound': 'fiordland/places/fiordland-marine-reserves/fiordland-marine-reserves-a-z/piopiotahi-milford-sound/',
  'pohatu': 'canterbury/places/banks-peninsula-area/pohatu-marine-reserve/',
  'poor-knights-islands': 'northland/places/poor-knights-islands-marine-reserve/',
  'punakaiki': 'west-coast/places/punakaiki-marine-reserve/',
  'taipari-roa-elizabeth-island': 'fiordland/places/fiordland-marine-reserves/fiordland-marine-reserves-a-z/taipari-roa-elizabeth-island/',
  'tapuae': 'taranaki/places/tapuae-marine-reserve/',
  'taputeranga': 'wellington-kapiti/places/taputeranga-marine-reserve/',
  'taumoana-five-finger-peninsula': 'fiordland/places/fiordland-marine-reserves/fiordland-marine-reserves-a-z/taumoana-five-fingers-peninsula/',
  'tauparikaka': 'west-coast/places/tauparikaka-marine-reserve/',
  'tawharanui': 'auckland/places/tawharanui-marine-reserve/',
  'te-angiangi': 'hawkes-bay/places/te-angiangi-marine-reserve/',
  'te-awaatu-channel-the-gut': 'fiordland/places/fiordland-marine-reserves/fiordland-marine-reserves-a-z/te-awaatu-channel-the-gut/',
  'te-hapua-sutherland-sound': 'fiordland/places/fiordland-marine-reserves/fiordland-marine-reserves-a-z/te-hapua-sutherland-sound/',
  'te-matuku': 'auckland/places/te-matuku-marine-reserve/',
  'te-paepae-o-aotea-volkner-rocks': 'bay-of-plenty/places/te-paepae-o-aotea-volkner-rocks-marine-reserve/',
  'te-tapuwae-o-hua-long-sound': 'fiordland/places/fiordland-marine-reserves/fiordland-marine-reserves-a-z/te-tapuwae-o-hua-long-sound/',
  'te-tapuwae-o-rongokako': 'east-coast/places/te-tapuwae-o-rongokako-marine-reserve/',
  'te-whanganui-o-hei-cathedral-cove': 'coromandel/places/hahei-area/te-whanganui-o-hei-cathedral-cove-marine-reserve/',
  'tonga-island': 'nelson-tasman/places/tonga-island-marine-reserve/',
  'tuhua-mayor-island': 'bay-of-plenty/places/tuhua-mayor-island-marine-reserve/',
  'ulva-island-te-wharawhara': 'southland/places/stewart-island-rakiura/ulva-island-te-wharawhara-marine-reserve/',
  'waiau-glacier-coast': 'west-coast/places/waiau-glacier-coast-marine-reserve/',
  'waitaki': 'otago/places/te-au-roa-o-te-rakihouia/otago-marine-reserves/waitaki-marine-reserve/',
  'westhaven-te-tai-tapu': 'nelson-tasman/places/westhaven-whanganui-inlet-area/',
  'whangarei-harbour': 'northland/places/whangarei-harbour-marine-reserve/',
};
const mrDoc = (slug) => 'https://www.doc.govt.nz' + (MR_DOC[slug] ? '/parks-and-recreation/places-to-go/' + MR_DOC[slug] : '/nature/habitats/marine/marine-reserves-a-z/'); // a new one: DOC's page about them all
const MR_ALSO = { 'cape-rodney-okakari-point': 'Goat Island' }; // the name people use, shown in brackets after DOC's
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
  const slug = mrSlug(name), also = MR_ALSO[slug] ? ' (' + MR_ALSO[slug] + ')' : '';
  return { name: name + also, docName: name, short: mrShort(name) + also, slug, rings, lat, lon, group: mrGroup(name, lat) };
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
   and a key. opts: { except: slug not to draw, pane, keyAt: 'bottomleft', onPick(r): instead of going to its page, keepOut(): DOMRects no name goes under }.
   Returns { layer, lidar: Set of slugs, key }. Outlines can be clicked when zoomed out (closer in, a click is for the depth). */
const mrInRing = (x, y, r) => { let o = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) o = !o; } return o; };
let mrSurveyP = null;
const mrSurveys = () => mrSurveyP || (mrSurveyP = fetch(HD_ROOT + 'surveys.json').then(r => r.json()).then(j => j.rings.map(ring => {
  const ll = []; for (let i = 0, x = 0, y = 0; i < ring.length; i += 2) { x += ring[i]; y += ring[i + 1]; ll.push([x / 1000, y / 1000]); } return ll; })).catch(() => []));
/* Reserves in parts far apart, each part named where it is: west to east. Others: their own name at their own point */
const MR_PARTS = { 'whangarei-harbour': ['Waikaraka', 'Motukaroro Passage'] };
function mrSpots(r) {
  const names = MR_PARTS[r.slug], mid = (g) => { const xs = g.map(p => mrEast(p[0])), ys = g.map(p => p[1]); return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]; };
  if (!names || r.rings.length < names.length) return [{ lat: r.lat, lon: r.lon, name: r.short }];
  const cs = r.rings.map(mid), lo = Math.min(...cs.map(c => c[0])), hi = Math.max(...cs.map(c => c[0])), groups = names.map(() => []);
  r.rings.forEach((g, i) => groups[Math.min(names.length - 1, Math.floor((cs[i][0] - lo) / ((hi - lo) || 1) * names.length))].push(g));
  return names.map((name, i) => { if (!groups[i].length) return null; const [lon, lat] = mid(groups[i].flat()); return { lat, lon, name, part: name, rings: groups[i] }; }).filter(Boolean); // part: its own name and rings, to dive in that one
}
async function mrDrawAll(map, list, opts = {}) {
  const survey = await mrSurveys(), layer = L.featureGroup(), lidar = new Set();
  if (opts.lidarLayer !== false) for (const ll of survey) L.polygon(ll.map(([x, y]) => [y, x]), { pane: opts.pane, color: '#ff3d7f', weight: 2, fillOpacity: .45, interactive: false }).addTo(layer);
  for (const r of list) {
    const lid = r.rings.flat().some(([x, y]) => survey.some(sr => mrInRing(mrEast(x), y, sr)));
    if (lid) lidar.add(r.slug);
    if (r.slug === opts.except) continue;
    const go = (e, s) => { if (e) L.DomEvent.stop(e); opts.onPick ? opts.onPick(r, s && s.part) : (location.href = '?r=' + r.slug); }; // s: the part whose name was clicked
    r.lidar = lid;
    r.poly = L.polygon(r.rings.map(g => g.map(([x, y]) => [y, mrEast(x)])), { pane: opts.pane, color: lid ? '#ffd23f' : '#fff', opacity: lid ? 1 : .5, weight: 2, fillOpacity: lid ? .12 : .05, dashArray: '6 4' })
      .on('click', (e) => { if (map.getZoom() < 12 || document.body.classList.contains('game')) go(e); }).addTo(layer); // in the game a click is always for the reserve
    // The ones you can dive have their names on; the rest are faded, named when you point at one
    for (const s of mrSpots(r)) L.circleMarker([s.lat, s.lon], { pane: opts.pane, radius: lid ? 7 : 4, color: lid ? '#111' : '#6b757c', weight: lid ? 1.5 : 1, fillColor: lid ? '#ffd23f' : '#d5dbde', fillOpacity: lid ? 1 : .75 }).on('click', (e) => go(e, s))
      .bindTooltip(esc(s.name) + (lid ? '' : ' · no dive yet'), { permanent: lid, direction: 'right', offset: [8, 0], className: 'mrlabel' + (lid ? '' : ' faded'), interactive: lid }).addTo(layer).getTooltip().on('click', (e) => go(e, s)); // the name is a way in too
  }
  layer.addTo(map);
  // Names that would land on each other: north to south, each to the right, else the left, else hidden till you zoom in or point at its dot
  const tips = []; layer.eachLayer(m => { const t = m.getTooltip && m.getTooltip(); if (t && t.options.permanent) tips.push([m, t]); });
  tips.sort((a, b) => b[0].getLatLng().lat - a[0].getLatLng().lat);
  const clear = () => {
    const boxes = opts.keepOut ? opts.keepOut() : [], hit = // keepOut: what's over the map, such as a panel: no names under it
      (r) => boxes.some(q => r.left < q.right + 4 && r.right + 4 > q.left && r.top < q.bottom + 2 && r.bottom + 2 > q.top);
    for (const [m, t] of tips) { const el = t.getElement(); if (!el) continue; el.style.display = ''; boxes.push(m._path ? m._path.getBoundingClientRect() : el.getBoundingClientRect()); } // the dots first: no name on another's dot
    for (const [, t] of tips) {
      const el = t.getElement(); if (!el) continue; let ok = false;
      if (t.full == null) { t.full = t.getContent(); const b = /\(([^)]+)\)\s*$/.exec(t.full); t.brief = b ? b[1] : null; } // 'Cape Rodney-Okakari Point (Goat Island)': 'Goat Island' if it's crowded
      if (t.getContent() !== t.full) t.setContent(t.full);
      for (const name of t.brief ? [t.full, t.brief] : [t.full]) { if (ok) break; if (t.getContent() !== name) t.setContent(name);
      for (const dir of ['right', 'left', 'top', 'bottom']) { t.options.direction = dir; t.options.offset = { right: [8, 0], left: [-8, 0], top: [0, -8], bottom: [0, 8] }[dir]; t.update(); const r = el.getBoundingClientRect(); if (!hit(r)) { boxes.push(r); ok = true; break; } } }
      el.style.display = ok ? '' : 'none';
    }
  };
  for (const [m, t] of tips) { m.on('mouseover', () => { const el = t.getElement(); if (el) el.style.display = ''; }); m.on('mouseout', () => setTimeout(clear, 50)); }
  map.on('zoomend moveend resize', clear); layer.on('remove', () => map.off('zoomend moveend resize', clear)); setTimeout(clear);
  const nL = list.filter(r => lidar.has(r.slug)).length, key = L.control({ position: opts.keyAt || 'bottomleft' });
  key.onAdd = () => { const d = L.DomUtil.create('div', 'mrkey'); d.innerHTML =
    '<div><i style="background:#ffd23f"></i>Reserve with coastal LiDAR (' + nL + ')<span class="long">: the seabed a metre at a time in 3D</span></div>' +
    '<div><i style="background:#fff"></i>No coastal LiDAR yet (' + (list.length - nL) + ')<span class="long">: only the coarse offshore grid</span></div>' +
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
