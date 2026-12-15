/* HowDeep: the sea life recorded round a spot, for finding while swimming in the 3D view (view3d.js).
   const life = seaLife()
     life.near(lat, lon)  look up what's been recorded round here, unless that's done already; more as you swim on
     life.list            the markers, [{ id, E, N (NZTM), kind, group, up, depth, when, who, by, href, ph }], one for a kind every 40 m or so
     life.kinds           Map of name => { id, name, common, inat, gbifKey, group, n (records), obs }, as photos.js wants them
     life.state           'loading', 'ok' or 'error'
   seaGroup.inat(taxon), seaGroup.gbif(record)  which group it's in, or '' when it isn't sea life
   From iNaturalist (sightings with photos) and GBIF (surveys, museums, herbaria; not its copies of iNaturalist's, nor eBird).
   Sea life only: nudibranchs, fish, shellfish, other animals, seaweeds and seagrass, whales, dolphins and seals, and birds of the sea and shore. Only records placed to within
   150 m, and not those iNaturalist hides the true place of.
   Needs depth-data.js (toNztm). */
(() => {
  // Bright, to show up underwater
  const GROUPS = { nudi: ['Nudibranchs', '#ffd400', 'nudi', 'nudibranchs'], fish: ['Fish', '#ffa62b', 'fish', 'fish'], shell: ['Shellfish & snails', '#d9a3ff', 'shell', 'shellfish and snails'], other: ['Other sea life', '#ff6f69', 'other', 'other sea life'], weed: ['Seaweeds', '#a5e65a', 'weed', 'seaweeds'], mammal: ['Sea mammals', '#ffffff', 'mammal', 'sea mammals'], bird: ['Birds, at the surface', '#5b9bff', 'bird', 'birds'] }; // name, colour, icon (DiveFX.ICONS), and the name in a sentence
  const R = 800, AGAIN = 450, APART = 40, ACC = 150;
  const INAT = '50c9509d-22c7-4a22-a47d-8c48425ef4a7', EBIRD = '4fa7b334-ce0d-4e88-aaae-2e0c138d049e';
  const PHYLA = [44, 52, 54, 50, 43, 105, 42, 53, 110, 106, 98, 36].map(k => '&phylumKey=' + k).join('');
  const json = async (u) => { for (let t = 0; ; t++) { try { const r = await fetch(u, { headers: { Accept: 'application/json' } }); if (!r.ok) throw new Error(new URL(u).host + ' returned ' + r.status); return await r.json(); } catch (e) { if (t === 2) throw e; await new Promise(ok => setTimeout(ok, 1500 * (t + 1))); } } };
  /* What's sea life, for the dive and for an area's list (species.js): life below the high tide mark, and birds of the sea and shore. '' isn't.
     By iNaturalist's tree. Out: land snails, centipedes, earthworms and leeches, slaters, velvet worms, land flatworms, springtails, sandhoppers;
     the snails, mussels, crayfish, sponges and fish of fresh water; water moulds, and the green algae that grow on trees */
  const LAND = [47485, 144128, 63089, 84718, 51836, 84642, 49470, 63288, 63142, 489617, 85989, 61772, 85990, 85836, 86074, 85966, 171254, 49609, 59116, 52595, 68609,
    86036, 475828, 1128399, 85614, 58655, 54960, 961550];
  const SHORE = [55358]; // sea slaters, which are in with the land ones
  // Birds of the sea and shore: petrels, penguins, shags and gannets, gulls and waders, ducks, herons, grebes, tropicbirds
  const WATER = [67565, 67564, 71268, 67561, 6888, 67566, 67563, 67567], WATERS = /^(Procellariiformes|Sphenisciformes|Suliformes|Charadriiformes|Anseriformes|Pelecaniformes|Podicipediformes|Phaethontiformes)$/;
  function inatGroup(t) {
    const a = t.ancestor_ids || [], has = (...ids) => ids.some(i => a.includes(i)), ic = t.iconic_taxon_name;
    if (has(...LAND) && !has(...SHORE) || t.id === 494273) return ''; // that last is just 'terrestrial amphipods'
    if (has(372234, 492346)) return 'other'; // sea turtles and sea snakes
    if (ic === 'Actinopterygii' || has(196614)) return 'fish'; // and sharks and rays
    if (ic === 'Mollusca') return has(47113) ? 'nudi' : 'shell'; // sea slugs of the order Nudibranchia
    if (ic === 'Aves') return has(...WATER) ? 'bird' : '';
    if (ic === 'Mammalia') return has(152871, 41736, 41687) ? 'mammal' : '';
    if (ic === 'Chromista') return 'weed';
    if (ic === 'Plantae') return has(57774, 50863, 52615) ? 'weed' : '';
    return ic === 'Animalia' && a.length > 2 ? 'other' : '';
  }
  const NOT = /^(Talitridae|Arcitalitridae|Armadillidiidae|Armadillidae|Porcellionidae|Oniscidae|Philosciidae|Styloniscidae|Trichoniscidae|Scyphacidae|Actaeciidae|Platyarthridae|Parastacidae|Atyidae|Tateidae|Hydrobiidae|Physidae|Lymnaeidae|Planorbidae|Hyriidae|Sphaeriidae|Pupinidae|Hydrocenidae|Cyprinidae|Poeciliidae|Ictaluridae|Percidae|Spongillidae|Geoplanidae|Trentepohliaceae)$/;
  const OTHER = /^(Porifera|Cnidaria|Ctenophora|Echinodermata|Bryozoa|Brachiopoda|Phoronida|Hemichordata|Nemertea|Platyhelminthes|Sipuncula|Chaetognatha|Entoprocta)$/;
  function gbifGroup(x) {
    const p = x.phylum, c = x.class, f = x.family;
    if (NOT.test(f) || x.basisOfRecord === 'FOSSIL_SPECIMEN') return '';
    if (c === 'Aves') return WATERS.test(x.order) ? 'bird' : '';
    if (p === 'Chordata') return !c || c === 'Elasmobranchii' || c === 'Holocephali' || /^(Actinopter|Teleost|Myxini|Petromyzont)/.test(c) ? 'fish' :
      /^(Ascidiacea|Thaliacea|Appendicularia|Leptocardii)$/.test(c) || /^(Cheloniidae|Dermochelyidae|Elapidae)$/.test(f) ? 'other' : // in New Zealand, that last is sea snakes
      c === 'Mammalia' && (x.order === 'Cetacea' || /^(Otariidae|Phocidae|Delphinidae|Balaenopteridae|Ziphiidae|Phocoenidae|Physeteridae|Balaenidae)$/.test(f)) ? 'mammal' : '';
    if (p === 'Mollusca') return x.order === 'Stylommatophora' ? '' : x.order === 'Nudibranchia' ? 'nudi' : 'shell';
    if (p === 'Arthropoda') return /^(Malacostraca|Maxillopoda|Thecostraca|Pycnogonida)$/.test(c) ? 'other' : '';
    if (p === 'Annelida') return c === 'Clitellata' ? '' : 'other';
    if (f === 'Zosteraceae' || /^(Rhodophyta|Ochrophyta|Chlorophyta)$/.test(p)) return 'weed';
    return OTHER.test(p) && !/^(Cestoda|Trematoda|Monogenea)$/.test(c) ? 'other' : ''; // not worms that live in other animals
  }
  function seaLife() {
    const done = [], seen = new Set(), piles = new Map(), kinds = new Map(), list = [];
    const life = { near, list, kinds, state: 'ok', groups: GROUPS };
    function add(k, r) {
      if (seen.has(r.id)) return; seen.add(r.id);
      let s = kinds.get(k.name);
      if (!s) kinds.set(k.name, s = { ...k, n: 0, obs: [], at: [] });
      if (k.inat && !s.inat) { s.inat = s.id = k.inat; s.common = k.common; s.group = k.group; }
      if (k.common && !s.common) s.common = k.common;
      if (k.gbifKey && !s.gbifKey) s.gbifKey = k.gbifKey;
      s.n++; if (r.ph && s.obs.length < 12) s.obs.push({ id: r.inat, ph: r.ph });
      const [E, N] = toNztm(r.lon, r.lat);
      if (s.at.some(([a, b]) => Math.hypot(a - E, b - N) < APART)) return;
      s.at.push([E, N]);
      // Records at one spot (a survey's, say) are fanned out, so each can be got at
      const p = Math.round(E / 3) + '/' + Math.round(N / 3), i = piles.get(p) || 0, far = 4 * Math.sqrt(i), turn = i * 2.4; piles.set(p, i + 1);
      list.push({ ...r, pk: p, E: E + far * Math.cos(turn), N: N + far * Math.sin(turn), kind: s, group: s.group, up: s.group === 'fish' || s.group === 'mammal' ? 1 + (list.length * .618 % 1) * 1.6 : .45 });
    }
    async function inat(lat, lon, what, pages) {
      for (let page = 0, below = 0; page < pages; page++) {
        const j = await json('https://api.inaturalist.org/v1/observations?lat=' + lat.toFixed(5) + '&lng=' + lon.toFixed(5) + '&radius=' + R / 1000 + '&photos=true&verifiable=true&acc_below=' + (ACC + 1) +
          '&iconic_taxa=' + what + '&per_page=200&order_by=id&order=desc' + (below ? '&id_below=' + below : ''));
        for (const x of j.results) {
          const t = x.taxon, g = x.geojson && x.geojson.coordinates, group = t && inatGroup(t);
          if (!group || !g || x.obscured || !(x.public_positional_accuracy <= ACC) || x.public_positional_accuracy == null) continue;
          const ph = (x.photos || []).find(p => p.license_code);
          const sub = /^(subspecies|variety|form)$/.test(t.rank) && t.min_species_taxon_id, id = sub || t.id; // counted as its species
          add({ id, inat: id, name: sub ? t.name.split(' ').slice(0, 2).join(' ') : t.name, common: !sub && t.preferred_common_name || '', group },
            { id: 'i' + x.id, inat: x.id, lon: g[0], lat: g[1], when: x.observed_on || '', who: (x.user && (x.user.name || x.user.login)) || '', by: 'iNaturalist', href: 'https://www.inaturalist.org/observations/' + x.id, ph: ph ? { url: ph.url, by: ph.attribution } : null });
        }
        if (j.results.length < 200) return; below = j.results[j.results.length - 1].id;
      }
    }
    async function gbif(lat, lon) {
      const q = 'https://api.gbif.org/v1/occurrence/search?geoDistance=' + lat.toFixed(5) + ',' + lon.toFixed(5) + ',' + R + 'm&hasCoordinate=true&hasGeospatialIssue=false&coordinateUncertaintyInMeters=0,' + ACC + PHYLA;
      const f = await json(q + '&limit=0&facet=datasetKey&facetLimit=60'); // which datasets there are, to ask for all but two of them
      const sets = ((f.facets || [])[0] || { counts: [] }).counts.map(c => c.name).filter(k => k !== INAT && k !== EBIRD); if (!sets.length) return;
      for (let off = 0; off < 1200; off += 300) {
        const j = await json(q + sets.map(k => '&datasetKey=' + k).join('') + '&limit=300&offset=' + off);
        for (const x of j.results) {
          const group = x.species && gbifGroup(x); if (!group) continue;
          add({ id: 'g' + x.speciesKey, gbifKey: x.speciesKey, name: x.species, common: '', group },
            { id: 'g' + x.key, lon: x.decimalLongitude, lat: x.decimalLatitude, depth: x.depth > 0 ? x.depth : 0, when: (x.eventDate || '').slice(0, 10) || (x.year ? String(x.year) : ''), who: x.datasetName || x.institutionCode || '', by: 'GBIF', href: 'https://www.gbif.org/occurrence/' + x.key });
        }
        if (j.endOfRecords) return;
      }
    }
    let busy = false, waitTo = 0;
    async function near(lat, lon) {
      const [E, N] = toNztm(lon, lat);
      if (busy || performance.now() < waitTo || done.some(([a, b]) => Math.hypot(a - E, b - N) < AGAIN)) return;
      busy = true; life.state = 'loading';
      const got = await Promise.allSettled([inat(lat, lon, 'Actinopterygii,Mollusca,Animalia,Chromista,Plantae,Mammalia,Reptilia', 4).then(() => inat(lat, lon, 'Aves', 2)), gbif(lat, lon)]), bad = got.filter(g => g.status === 'rejected');
      for (const b of bad) console.warn(b.reason);
      if (bad.length) waitTo = performance.now() + 3e4; else done.push([E, N]); // one didn't answer: again in a while
      life.state = bad.length === 2 ? 'error' : 'ok'; busy = false;
    }
    /* Where there's little on record (offshore, mostly), kinds recorded round here are placed where the seabed is as deep as they're
       usually found: from OBIS, the depths of all their records, the middle 80% of them. One maybe in each square, the same each time,
       none near real records; a kind OBIS knows too few depths for isn't placed. */
    const depths = new Map(); let asking = 0; const queue = [];
    function depthOf(s) { // { lo, hi, n } in metres, null if not known enough, undefined while it's being asked
      if (depths.has(s.name)) return depths.get(s.name);
      depths.set(s.name, undefined); queue.push(s); pump(); return undefined;
    }
    function pump() {
      while (asking < 4 && queue.length) {
        const s = queue.shift(); asking++;
        json('https://api.obis.org/v3/statistics/env?scientificname=' + encodeURIComponent(s.name)).then(j => {
          const h = (j && j.depth || []).filter(b => b.records > 0), n = h.reduce((t, b) => t + b.records, 0), all = j && j.depth || [];
          if (n < 10) { depths.set(s.name, null); return; }
          let c = 0, lo = null, hi = 0;
          for (let i = 0; i < all.length; i++) { const b = all[i], w = all[i + 1] ? all[i + 1].from - b.from : 100; c += b.records; if (lo === null && c >= n * .1) lo = b.from; if (c >= n * .9) { hi = b.from + w; break; } }
          depths.set(s.name, { lo, hi, n });
        }).catch(() => depths.set(s.name, null)).finally(() => { asking--; pump(); });
      }
    }
    const SQ = 60, FILL = 300, CLEAR = 80, made = new Set(); // a square's side, how far round you, how far from real records
    function fill(E, N, depthAt, ok) { // depthAt(E, N): the seabed's depth there, m (negative ashore), or null; ok(kind): may it be placed (in a reserve's dive, only kinds recorded in it)
      if (busy) return; // the records round here first, so none go near them
      const pool = [...kinds.values()].filter(s => s.group !== 'bird' && (!ok || ok(s)));
      if (!pool.length) return;
      for (const s of pool) depthOf(s);
      for (let x = Math.floor((E - FILL) / SQ); x * SQ < E + FILL; x++) for (let y = Math.floor((N - FILL) / SQ); y * SQ < N + FILL; y++) {
        const key = x + '/' + y; if (made.has(key)) continue;
        const rnd = (k) => { const v = Math.sin(x * 12.9898 + y * 78.233 + k * 37.719) * 43758.5453; return v - Math.floor(v); }; // the same for a square every time
        const cx = (x + .2 + rnd(1) * .6) * SQ, cy = (y + .2 + rnd(2) * .6) * SQ, d = depthAt(cx, cy);
        if (d == null) continue; // no ground read there yet: later
        if (pool.some(s => depths.get(s.name) === undefined)) return; // still asking OBIS: once all are in, so a square's choice doesn't change
        made.add(key);
        if (d < .5 || rnd(3) > .4 || list.some(r => !r.pulled && Math.hypot(r.E - cx, r.N - cy) < CLEAR)) continue;
        const fit = pool.filter(s => { const q = depths.get(s.name); return q && d >= q.lo && d <= q.hi; });
        if (!fit.length) continue;
        const s = fit[Math.floor(rnd(4) * fit.length)], q = depths.get(s.name);
        list.push({ id: 'p' + key, pulled: q, lon: 0, lat: 0, E: cx, N: cy, kind: s, group: s.group, when: '', who: '', by: 'OBIS',
          href: s.inat ? 'https://www.inaturalist.org/taxa/' + s.inat : s.gbifKey ? 'https://www.gbif.org/species/' + s.gbifKey : '',
          up: s.group === 'fish' || s.group === 'mammal' ? 1 + rnd(5) * 1.6 : .45 });
      }
    }
    life.fill = fill; life.depthOf = depthOf; life.pileOf = (r) => r.pk ? piles.get(r.pk) || 0 : 0;
    return life;
  }
  window.seaLife = seaLife;
  window.seaGroup = { inat: inatGroup, gbif: gbifGroup };
})();
