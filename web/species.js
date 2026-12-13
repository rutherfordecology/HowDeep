/* HowDeep: what's been recorded in an area. iNaturalist's sightings, and GBIF's other records (eBird, museums, herbaria,
   surveys; GBIF's copies of iNaturalist's left out), as a gallery by group, a large card for the one you pick, and dots on the map.
   Kinds with no licensed photo of their own get one from their iNaturalist species page.

   const sp = speciesIn({ el, map, layer, rings, inside, core, pad, where })
     el:     the element to fill
     layer:  a Leaflet layer group for the dots
     rings:  the area's outline, [[[lon, lat], ...], ...]
     inside: (lat, lon) => true when a record counts (the area, and any strip round it)
     core:   (lat, lon) => true when it's in the area itself, for "N in the reserve" (optional)
     pad:    degrees round the outline to look in (for a strip round it); with pad, GBIF is searched by box, not outline
     where:  words for the note, e.g. 'in the reserve or within about 100 m of it' (default 'in this area')
     onChoose: (id or null) a kind was picked or let go (optional)
     fitPad: () => fitBounds padding, the part of the map a panel covers (optional)
   sp.stop() ends it (clears the dots); sp.nearest(containerPoint) is the dot within reach of a click, if any;
   sp.seaPoints() is NZTM [x, y] of its sea-life sightings on iNaturalist, for where to open the 3D.
   Needs Leaflet and depth-core.js ($, esc). */
(() => {
  const css = `
.hsp-chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 4px; }
.hsp-chips button { border: 1px solid var(--rule); background: var(--bg); color: var(--text); font: 500 12px var(--font); padding: 3px 8px; cursor: pointer; }
.hsp-chips button.on { background: var(--base); color: #fff; border-color: var(--base); }
.hsp-chips button i { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 5px; }
.hsp-gallery { margin-top: 8px; }
.hsp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 6px; margin: 6px 0 10px; }
.hsp-sec > summary { cursor: pointer; font: 600 13px var(--font); padding: 6px 2px; border-bottom: 1px solid var(--rule); list-style-position: inside; }
.hsp-sec > summary i { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin: 0 6px 0 4px; vertical-align: -1px; }
.hsp-sec > summary span { color: var(--grey); font-weight: 500; }
.hsp-sp { border: 1px solid var(--rule); background: var(--bg); color: var(--text); padding: 0; cursor: pointer; text-align: left; font: inherit; display: flex; flex-direction: column; }
.hsp-sp.on { outline: 2px solid var(--base); outline-offset: -2px; }
.hsp-sp .ph { display: block; aspect-ratio: 1; background: var(--wash) center / cover no-repeat; position: relative; }
.hsp-sp .ph span { position: absolute; inset: auto 4px 4px auto; background: rgba(0,0,0,.6); color: #fff; font-size: 11px; padding: 0 5px; }
.hsp-sp .ph .noph { position: static; display: grid; place-items: center; height: 100%; background: none; color: var(--grey); padding: 6px; text-align: center; }
.hsp-sp .nm { padding: 4px 5px 5px; font-size: 11.5px; line-height: 1.25; }
.hsp-sp .nm b { display: block; font-weight: 600; } .hsp-sp .nm em { color: var(--grey); }
.hsp-card { border: 1px solid var(--rule); margin-top: 8px; position: relative; }
.hsp-card img { display: block; width: 100%; max-height: 320px; object-fit: cover; cursor: zoom-in; background: var(--wash); }
.hsp-card .body { padding: 8px 10px 10px; font-size: 13px; line-height: 1.4; }
.hsp-card .body b { font-size: 15px; } .hsp-card .body em { color: var(--grey); }
.hsp-card .body small { display: block; color: var(--grey); margin-top: 4px; }
.hsp-card .links { margin-top: 8px; } .hsp-card .links a { display: inline-block; font-size: 13px; text-decoration: none; padding: 5px 10px; }
.hsp-card .x { z-index: 2; position: absolute; top: 6px; right: 6px; width: 26px; height: 26px; border: 0; border-radius: 50%; background: rgba(255,255,255,.9); cursor: pointer; font-size: 14px; padding: 0; }
.hsp-pop { width: 220px; font: 12.5px/1.4 var(--font); padding-top: 16px; }
.hsp-pop img { width: 100%; display: block; margin-bottom: 5px; cursor: zoom-in; }
.hsp-pop a { color: var(--base-2); }
#hspLb { border: 0; padding: 0; background: transparent; max-width: 96vw; max-height: 96vh; overflow: visible; }
#hspLb::backdrop { background: rgba(0,0,0,.85); }
#hspLb img { display: block; max-width: 96vw; max-height: calc(96vh - 52px); margin: 0 auto; cursor: zoom-out; background: #222; }
#hspLb p { margin: 6px 0 0; color: #eee; font: 12.5px/1.4 var(--font); text-align: center; } #hspLb p a { color: #9fd3ff; }`;
  const GROUPS = [
    ['Fish', ['Actinopterygii'], '#2b87b0'], ['Shellfish & snails', ['Mollusca'], '#b07cc6'], ['Other sea life', ['Animalia'], '#e07a3f'],
    ['Seaweeds', ['Chromista', 'Protozoa'], '#7a6230'], ['Plants', ['Plantae'], '#4e9a3a'], ['Birds', ['Aves'], '#d64550'], ['Mammals', ['Mammalia'], '#444'],
    ['Insects & spiders', ['Insecta', 'Arachnida'], '#c9a227'], ['Other', [], '#999']];
  const groupOf = (ic) => GROUPS.find(g => g[1].includes(ic)) || GROUPS[GROUPS.length - 1];
  const INAT_DATASET = '50c9509d-22c7-4a22-a47d-8c48425ef4a7', NEAR = 18;
  const GBIF_IC = (o) => o.class === 'Aves' ? 'Aves' : o.class === 'Mammalia' ? 'Mammalia' : o.class === 'Insecta' ? 'Insecta' : o.class === 'Arachnida' ? 'Arachnida' :
    ['Actinopterygii', 'Actinopteri', 'Teleostei'].includes(o.class) ? 'Actinopterygii' : o.phylum === 'Mollusca' ? 'Mollusca' :
    o.kingdom === 'Plantae' ? 'Plantae' : o.kingdom === 'Chromista' ? 'Chromista' : o.kingdom === 'Animalia' ? 'Animalia' : '';
  const photoUrl = (u, size) => u.replace('/square.', '/' + size + '.');
  const getJson = (u) => fetch(u, { headers: { Accept: 'application/json' } }).then(r => { if (!r.ok) throw new Error(new URL(u).host + ' returned ' + r.status); return r.json(); });
  let lb = null;
  function lightbox(src, big, alt, credit, href) {
    if (!lb) {
      const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
      document.body.insertAdjacentHTML('beforeend', '<dialog id="hspLb"><img alt=""><p></p></dialog>'); lb = $('hspLb');
      lb.onclick = (e) => { if (e.target.tagName !== 'A') lb.close(); };
    }
    const im = lb.querySelector('img'); im.src = src; im.src = big; im.alt = alt;
    lb.querySelector('p').innerHTML = '<b>' + esc(alt) + '</b> · ' + esc(credit) + (href ? ' · <a href="' + esc(href) + '" target="_blank" rel="noopener">On iNaturalist</a>' : '');
    lb.showModal();
  }
  let styled = false;
  // GBIF wants the outline anticlockwise, and not too many corners for a URL
  function wkt(ring) {
    let r = ring.slice(); if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
    let a = 0; for (let i = 0; i < r.length; i++) { const [x1, y1] = r[i], [x2, y2] = r[(i + 1) % r.length]; a += x1 * y2 - x2 * y1; }
    if (a < 0) r.reverse();
    if (r.length > 120) { const k = Math.ceil(r.length / 120); r = r.filter((p, i) => i % k === 0); }
    r.push(r[0]);
    return 'POLYGON((' + r.map(p => p[0].toFixed(5) + ' ' + p[1].toFixed(5)).join(',') + '))';
  }

  function speciesIn(o) {
    if (!styled) { styled = true; const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st); }
    let alive = true, species = [], group = null, chosen = null, grown = [], raf = 0, done = false;
    const el = o.el, map = o.map, layer = o.layer, q = (c) => el.querySelector(c);
    el.innerHTML = '<div class="sub">Recorded here <span class="hsp-n" style="text-transform:none;letter-spacing:0;font-weight:500"></span></div>' +
      '<div class="hsp-chips"></div><p class="note hsp-note">Getting iNaturalist’s sightings…</p><div class="hsp-strip"></div><div class="hsp-card" hidden></div><div class="hsp-gallery"></div>';
    const pts = o.rings.flat(), lons = pts.map(p => p[0]), lats = pts.map(p => p[1]), pad = o.pad || 0, where = o.where || 'in this area';
    const box = { w: Math.min(...lons) - pad, e: Math.max(...lons) + pad, s: Math.min(...lats) - pad, n: Math.max(...lats) + pad };
    const east = (lon) => lon < 0 ? lon + 360 : lon;
    // Each page tried up to four times (iNaturalist and GBIF are sometimes slow or busy)
    const tries = async (u, slow) => { for (let t = 0; ; t++) { try { return await getJson(u); } catch (e) { if (t === 3 || !alive) throw e; if (slow) slow(); await new Promise(ok => setTimeout(ok, 1500 * (t + 1))); } } };

    function chips() {
      const count = (g) => species.filter(s => groupOf(s.ic) === g).length;
      q('.hsp-chips').innerHTML = species.length ? '<button type="button" data-g="" class="' + (group === null ? 'on' : '') + '">All ' + species.length + '</button>' +
        GROUPS.filter(g => count(g)).map(g => '<button type="button" data-g="' + esc(g[0]) + '" class="' + (group === g[0] ? 'on' : '') + '"><i style="background:' + g[2] + '"></i>' + esc(g[0]) + ' ' + count(g) + '</button>').join('') : '';
      q('.hsp-chips').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; group = b.dataset.g || null; chosen = null; chips(); gallery(); q('.hsp-strip').scrollLeft = 0; picked(); marks(); };
    }
    /* The list: a section for each group, which folds up, with its kinds in taxonomic order (by their place in iNaturalist's
       tree, so families and genera sit together; GBIF-only kinds by GBIF's class, order and family until iNaturalist knows them) */
    const tile = (s) => '<button type="button" class="hsp-sp' + (chosen === s.id ? ' on' : '') + '" data-id="' + esc(s.id) + '" title="' + esc((s.common ? s.common + ' · ' : '') + s.name) + '">' +
        '<span class="ph"' + (s.photo ? ' style="background-image:url(\'' + esc(photoUrl(s.photo.url, 'small')) + '\')"' + (s.photo.ref ? ' title="Photo from its iNaturalist species page: not taken here"' : '') + '>' : '><span class="noph">' + (s.otherTried ? 'no photo found' : '') + '</span>') + '<span>' + s.obs.length + '</span></span>' +
        '<span class="nm"><b>' + esc(s.common || s.name) + '</b>' + (s.common ? '<em>' + esc(s.name) + '</em>' : '') + '</span></button>';
    const folded = new Set(), picked = () => { if (o.onChoose) o.onChoose(chosen); };
    const taxKey = (s) => s.anc || ('~' + (s.lineage || '') + '/' + s.name);
    function gallery() {
      const list = species.filter(s => !group || groupOf(s.ic)[0] === group);
      el.classList.toggle('has', species.length > 0);
      const flat = []; // the same kinds in one row, for a phone (shown by the page's styles)
      q('.hsp-gallery').innerHTML = GROUPS.map(g => {
        const mine = list.filter(s => groupOf(s.ic) === g).sort((a, b) => taxKey(a) < taxKey(b) ? -1 : taxKey(a) > taxKey(b) ? 1 : 0);
        if (!mine.length) return '';
        flat.push(...mine);
        return '<details class="hsp-sec" data-g="' + esc(g[0]) + '"' + (folded.has(g[0]) ? '' : ' open') + '><summary><i style="background:' + g[2] + '"></i>' + esc(g[0]) + ' <span>' + mine.length + '</span></summary>' +
          '<div class="hsp-grid">' + mine.map(tile).join('') + '</div></details>';
      }).join('');
      for (const d of q('.hsp-gallery').querySelectorAll('.hsp-sec')) d.ontoggle = () => { d.open ? folded.delete(d.dataset.g) : folded.add(d.dataset.g); };
      const strip = q('.hsp-strip'), at = strip.scrollLeft;
      strip.innerHTML = flat.map(tile).join(''); strip.scrollLeft = at;
      q('.hsp-gallery').onclick = strip.onclick = (e) => { const b = e.target.closest('.hsp-sp'); if (!b) return; chosen = chosen === b.dataset.id ? null : b.dataset.id; gallery(); picked(); marks(true); if (chosen) q('.hsp-card').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
      card();
    }
    function card() {
      const s = chosen && species.find(x => x.id === chosen), c = q('.hsp-card');
      if (!s) { c.hidden = true; c.innerHTML = ''; c.dataset.id = ''; return; }
      if (c.dataset.id === s.id && !c.hidden) return; // already showing it (more records coming in don't restart its photos)
      c.dataset.id = s.id;
      const taxon = s.inat || (/^\d+$/.test(s.id) ? s.id : null), nI = s.obs.filter(x => !x.gbif).length, nG = s.obs.length - nI;
      c.innerHTML = '<button type="button" class="x" aria-label="Close" title="Close">✕</button>' +
        '<div class="spv"></div>' +
        '<div class="body"><b>' + esc(s.common || s.name) + '</b>' + (s.common ? ' <em>' + esc(s.name) + '</em>' : '') +
        '<br>' + [nI ? nI + ' iNaturalist sighting' + (nI > 1 ? 's' : '') : '', nG ? nG + ' other record' + (nG > 1 ? 's' : '') + ' (GBIF)' : ''].filter(Boolean).join(', ') +
        (o.core ? (s.inCore ? '; ' + s.inCore + ' in the reserve' : '; all just outside the reserve') : ' here') + '.' +

        '<div class="links"><a class="btn" href="' + (taxon ? 'https://www.inaturalist.org/taxa/' + taxon : 'https://www.inaturalist.org/search?q=' + encodeURIComponent(s.name)) + '" target="_blank" rel="noopener">Find out more</a></div></div>';
      c.hidden = false;
      c.querySelector('.x').onclick = () => { chosen = null; gallery(); picked(); marks(); };
      spViewer(c.querySelector('.spv'), s);
      if (!s.photo) spPhotos(s).then(l => { if (alive && !s.photo && l.length && l[0].from !== 'GBIF') { s.photo = { url: l[0].thumb, by: l[0].by, ref: true }; gallery(); } }).catch(() => {}); // what the card finds, its tile shows too
    }
    function popup(s, x) {
      const ph = x.gbif ? (s.photo && s.photo.ref ? s.photo : null) : x.ph, taxon = s.inat || (/^\d+$/.test(s.id) ? s.id : null);
      const href = x.gbif ? (taxon ? 'https://www.inaturalist.org/taxa/' + taxon : '') : 'https://www.inaturalist.org/observations/' + x.id;
      return '<div class="hsp-pop">' + (ph ? '<img src="' + esc(photoUrl(ph.url, 'small')) + '" alt="' + esc(s.common || s.name) + '" title="Click for a bigger photo" data-big="' + esc(photoUrl(ph.url, 'large')) + '" data-by="' + esc(ph.by) + '" data-href="' + esc(href) + '">' : '') +
        '<b>' + esc(s.common || s.name) + '</b>' + (s.common ? ' <em>' + esc(s.name) + '</em>' : '') + '<br>' + esc(x.when) + (x.who ? ', ' + esc(x.who) : '') +
        (x.gbif ? (ph ? '<br><small>Photo from its iNaturalist species page, not of this record: ' + esc(ph.by) + '</small>' : '') + '<br><a href="https://www.gbif.org/occurrence/' + x.id + '" target="_blank" rel="noopener">On GBIF</a>'
          : (ph ? '<br><small>' + esc(ph.by) + '</small>' : '<br><small>This sighting’s photo isn’t licensed for reuse: see it on iNaturalist.</small>') + '<br><a href="' + href + '" target="_blank" rel="noopener">On iNaturalist</a>') + '</div>';
    }
    function marks(zoom) {
      layer.clearLayers(); grown = [];
      const list = species.filter(s => (!group || groupOf(s.ic)[0] === group) && (!chosen || s.id === chosen)), pts = [];
      for (const s of list) {
        const col = groupOf(s.ic)[2];
        for (const x of s.obs) {
          pts.push(x.ll);
          const r0 = x.gbif ? (chosen ? 6 : 4) : (chosen ? 7 : 5);
          L.circleMarker(x.ll, x.gbif ? { r0, radius: r0, color: col, weight: 2, fillColor: '#fff', fillOpacity: .9 } : { r0, radius: r0, color: '#fff', weight: 1.5, fillColor: col, fillOpacity: .95 })
            .bindPopup((m) => { if (o.fitPad) { const p = o.fitPad(), po = m.getPopup().options; po.autoPanPaddingTopLeft = [p.paddingTopLeft[0] - 14, p.paddingTopLeft[1]]; po.autoPanPaddingBottomRight = [10, p.paddingBottomRight[1]]; } return popup(s, x); }).addTo(layer);
        }
      }
      if (zoom && chosen && pts.length) map.fitBounds(L.latLngBounds(pts).pad(.3), { maxZoom: Math.max(map.getZoom(), 15), ...(o.fitPad ? o.fitPad() : {}) });
    }
    // Easier to click: dots near the pointer grow by half; a click that near opens the nearest
    const onMove = (e) => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => {
      for (const m of grown) m.setRadius(m.options.r0); grown = [];
      layer.eachLayer(m => { if (map.latLngToContainerPoint(m.getLatLng()).distanceTo(e.containerPoint) < NEAR) { m.setRadius(m.options.r0 * 1.5); grown.push(m); } });
    }); };
    const onPop = (e) => { const im = e.target.closest && e.target.closest('.hsp-pop img[data-big]'); if (im) lightbox(im.src, im.dataset.big, im.alt, im.dataset.by, im.dataset.href); };
    map.on('mousemove', onMove); map.getContainer().addEventListener('click', onPop);
    function nearest(pt) { let best = null, bd = NEAR; layer.eachLayer(m => { const d = map.latLngToContainerPoint(m.getLatLng()).distanceTo(pt); if (d < bd) { bd = d; best = m; } }); return best; }
    const sort = () => species.sort((a, b) => b.obs.length - a.obs.length || (a.common || a.name).localeCompare(b.common || b.name));
    const show = () => { if (!alive) return; chips(); gallery(); marks(); };
    const note = (t) => { if (alive) q('.hsp-note').textContent = t; };

    /* Recent records first, then older, a period at a time: the last 5 years, then 5 to 10 years ago, 10 to 20, and before
       that; in each, iNaturalist's sightings then GBIF's records, shown as they arrive. Once a period adds hardly any kinds not
       already seen (fewer than 3, or under 5% more), older ones are left until asked for. */
    const Y = new Date().getFullYear();
    const PERIODS = [[Y - 4, Y, 'the last 5 years'], [Y - 9, Y - 5, '5 to 10 years ago'], [Y - 19, Y - 10, '10 to 20 years ago'], [1700, Y - 20, 'more than 20 years ago']];
    const all = new Map(), byName = new Map(); let nI = 0, nG = 0, period = 0, loading = false;
    const gq = (pad || o.rings.length > 1 ? 'decimalLatitude=' + box.s + ',' + box.n + '&decimalLongitude=' + box.w + ',' + box.e : 'geometry=' + encodeURIComponent(wkt(o.rings[0]))) + '&hasCoordinate=true&hasGeospatialIssue=false';
    const bq = 'swlat=' + box.s + '&swlng=' + box.w + '&nelat=' + box.n + '&nelng=' + box.e;
    const count = (more) => { q('.hsp-n').textContent = '· ' + species.length + ' kinds, ' + (nI + nG) + ' records' + (more ? ' so far' : ''); };
    const refresh = (more) => { species = [...all.values()]; sort(); count(more); show(); };
    function addInat(x) {
      const t = x.taxon, g = x.geojson && x.geojson.coordinates;
      if (!t || !g || !o.inside(g[1], g[0])) return;
      const key = String(t.id);
      let s = all.get(key);
      if (!s) { s = byName.get(t.name); if (s && s.gbifOnly) { all.delete(s.id); s.id = key; s.gbifOnly = false; s.inat = t.id; all.set(key, s); } }
      if (!s) { s = { id: key, name: t.name, common: t.preferred_common_name || '', ic: t.iconic_taxon_name || '', obs: [], photo: null, inCore: 0 }; all.set(key, s); byName.set(t.name, s); }
      if (!s.anc && t.ancestor_ids) s.anc = t.ancestor_ids.map(n => String(n).padStart(8, '0')).join('/');
      const ph = (x.photos || []).find(p => p.license_code);
      if (o.core && o.core(g[1], g[0])) s.inCore++;
      s.obs.push({ id: x.id, ll: [g[1], east(g[0])], when: x.observed_on || '', who: (x.user && (x.user.name || x.user.login)) || '', ph: ph ? { url: ph.url, by: ph.attribution } : null });
      if ((!s.photo || s.photo.ref) && ph) s.photo = { url: ph.url, by: ph.attribution };
      const dp = t.default_photo; // no licensed photo from here: the species' own, which comes with the sighting
      if (!s.photo && dp && dp.license_code && dp.square_url) s.photo = { url: dp.square_url, by: dp.attribution, ref: true };
      nI++;
    }
    const fresh = []; // GBIF-only kinds, waiting for a name and photo from iNaturalist
    function addGbif(x) {
      if (x.datasetKey === INAT_DATASET || !x.species || x.decimalLatitude == null || x.coordinateUncertaintyInMeters > 2000) return;
      if (!o.inside(x.decimalLatitude, x.decimalLongitude)) return;
      let s = byName.get(x.species);
      if (s && !s.gbifKey) s.gbifKey = x.speciesKey;
      if (!s) { s = { id: 'g' + x.speciesKey, gbifKey: x.speciesKey, name: x.species, common: '', ic: GBIF_IC(x), obs: [], photo: null, gbifOnly: true, inCore: 0,
        lineage: [x.kingdom, x.phylum, x.class, x.order, x.family, x.genus].map(v => v || '').join('/') }; byName.set(x.species, s); all.set(s.id, s); fresh.push(s); }
      if (o.core && o.core(x.decimalLatitude, x.decimalLongitude)) s.inCore++;
      s.obs.push({ id: x.key, gbif: true, ll: [x.decimalLatitude, east(x.decimalLongitude)], when: (x.eventDate || '').slice(0, 10) || (x.year ? String(x.year) : ''), who: x.datasetName || '' });
      nG++;
    }
    async function loadPeriod([y0, y1, label]) {
      // iNaturalist, 200 at a time, newest first
      for (let page = 1, idBelow = 0; page <= 15 && alive; page++) {
        note('Getting records from ' + label + '… (iNaturalist)');
        const j = await tries('https://api.inaturalist.org/v1/observations?' + bq + '&photos=true&verifiable=true&per_page=200&order_by=id&order=desc&d1=' + y0 + '-01-01&d2=' + y1 + '-12-31' + (idBelow ? '&id_below=' + idBelow : ''),
          () => note('iNaturalist is slow to answer; still trying… (' + label + ')'));
        if (!alive) return;
        for (const x of j.results) addInat(x);
        refresh(true);
        if (j.results.length < 200) break; idBelow = j.results[j.results.length - 1].id;
      }
      // GBIF, 300 at a time
      for (let off = 0; off < 9000 && alive; off += 300) {
        const j = await tries('https://api.gbif.org/v1/occurrence/search?' + gq + '&year=' + y0 + ',' + y1 + '&limit=300&offset=' + off);
        if (!alive) return;
        note('Getting records from ' + label + '… (GBIF: ' + Math.min(off + 300, j.count || 0) + ' of ' + (j.count || 0) + ')');
        for (const x of j.results) addGbif(x);
        refresh(true);
        if (j.endOfRecords) break;
      }
    }
    // Names and photos for the GBIF-only kinds, from iNaturalist; and a photo for any kind still without one
    let enriching = false;
    const pause = (ms) => new Promise(ok => setTimeout(ok, ms)), taxonOf = (s) => s.inat || (/^\d+$/.test(s.id) ? s.id : null);
    const wants = (s) => !s.photo && !s.photoTried && taxonOf(s);
    async function enrich() {
      if (enriching) return; enriching = true;
      try {
        let last = Date.now();
        const one = async () => {
          for (let s; alive && (s = fresh.shift());) {
            try {
              const j = await getJson('https://api.inaturalist.org/v1/taxa?q=' + encodeURIComponent(s.name) + '&per_page=5');
              const t = (j.results || []).find(r => r.name === s.name) || (j.results || []).find(r => r.matched_term === s.name);
              const same = t && all.get(String(t.id));
              if (same && same !== s) { same.obs.push(...s.obs); same.inCore = (same.inCore || 0) + (s.inCore || 0); all.delete(s.id); byName.set(s.name, same); continue; }
              if (t) { s.common = t.preferred_common_name || ''; if (t.iconic_taxon_name) s.ic = t.iconic_taxon_name; s.inat = t.id; if (t.ancestor_ids) s.anc = t.ancestor_ids.map(n => String(n).padStart(8, '0')).join('/'); const ph = t.default_photo; if (ph && ph.license_code && ph.square_url) s.photo = { url: ph.square_url, by: ph.attribution, ref: true }; }
            } catch (e) { if ((s.tries = (s.tries || 0) + 1) < 4) { fresh.push(s); await pause(2000 * s.tries); } } // busy: again later
            if (Date.now() - last > 1500) { last = Date.now(); refresh(loading); }
          }
        };
        await Promise.all([one(), one(), one()]);
        // iNaturalist's other photos of each kind, 30 kinds at a time; tried again if it's busy
        for (let fails = 0, some; alive && (some = [...all.values()].filter(wants).slice(0, 30)).length;) {
          try {
            const j = await getJson('https://api.inaturalist.org/v1/taxa/' + some.map(taxonOf).join(','));
            const got = new Map((j.results || []).map(t => [String(t.id), t]));
            for (const s of some) {
              s.photoTried = true;
              const t = got.get(String(taxonOf(s))), tp = t && (t.taxon_photos || []).map(x => x.photo).find(x => x && x.license_code && x.square_url);
              if (tp && !s.photo) s.photo = { url: tp.square_url, by: tp.attribution, ref: true };
            }
            refresh(loading);
          } catch (e) { if (++fails > 4) break; await pause(2000 * fails); }
        }
        const none = [...all.values()].filter(s => !s.photo && !s.otherTried);
        await Promise.all([0, 1].map(async () => { for (let s; alive && (s = none.shift());) { s.otherTried = true; const p = window.spFirst && await spFirst(s).catch(() => null); if (p && !s.photo) s.photo = { url: p.thumb, by: p.by, ref: true }; } }));
        if (alive) refresh(loading);
      } finally { enriching = false; if (alive && (fresh.length || [...all.values()].some(s => !s.photo && !s.otherTried))) enrich(); } // kinds that came in meanwhile
    }
    async function run() {
      if (loading) return; loading = true;
      try {
        for (; period < PERIODS.length && alive; period++) {
          const before = all.size;
          await loadPeriod(PERIODS[period]);
          if (!alive) return;
          if (period === 0 && o.onSightings) o.onSightings();
          enrich();
          const added = all.size - before;
          if (period >= 1 && period < PERIODS.length - 1 && added < Math.max(3, before * .05)) { period++; break; }
        }
      } catch (e) { note('Couldn’t get all the records (' + e.message + '). Draw or pick it again to retry.'); loading = false; return; }
      loading = false;
      if (!alive) return;
      refresh(false);
      const older = period < PERIODS.length, from = older ? PERIODS[period - 1][0] : 0;
      const head = !species.length ? 'Nothing recorded ' + where + ' on iNaturalist or GBIF' + (older ? ' since ' + from : '') + ' yet.'
        : 'From iNaturalist' + (nG ? ', and GBIF (' + nG + ': eBird, museums, herbaria and surveys)' : '') + ', ' + where + (older ? ', since ' + from : '') + '. Click one for where it was seen.' + (nG ? ' Hollow dots are GBIF records.' : '');
      if (!alive) return;
      q('.hsp-note').innerHTML = esc(head) + (older ? ' <a href="#" class="hsp-older">Load older records</a> (few new kinds were turning up).' : '');
      const more = q('.hsp-older'); if (more) more.onclick = (e) => { e.preventDefault(); run(); };
      done = !older; if (o.onDone) o.onDone();
    }
    run();

    const MARINE = ['Fish', 'Shellfish & snails', 'Other sea life', 'Seaweeds'];
    return {
      nearest, chosen: () => chosen,
      seaPoints: () => species.filter(s => MARINE.includes(groupOf(s.ic)[0])).flatMap(s => s.obs.filter(x => !x.gbif).map(x => toNztm(x.ll[1] > 180 ? x.ll[1] - 360 : x.ll[1], x.ll[0]))),
      ready: () => done,
      stop() { alive = false; layer.clearLayers(); map.off('mousemove', onMove); map.getContainer().removeEventListener('click', onPop); }
    };
  }
  window.speciesIn = speciesIn;
})();
