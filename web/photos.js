/* HowDeep: photos of a kind of plant or animal, from wherever there's a licensed one, and a viewer to scroll through them.
   A kind s is { name, common, inat (iNaturalist taxon id) or a numeric id, gbifKey, obs: [{ ph: { url, by } }] }.
   spPhotos(s) gathers them, best first: this place's own sightings, iNaturalist's curated photos for the species,
   then licensed images on GBIF's records of it, then Wikimedia Commons. Only photos with an open licence; each keeps its credit.
   spFirst(s) is a quick single photo for a kind that has none; spViewer(el, s) shows them with ‹ › to scroll, and full size.
   Needs depth-core.js ($, esc). */
(() => {
  const css = `
.spv { position: relative; background: var(--wash); }
.spv img { display: block; width: 100%; height: 300px; object-fit: contain; background: #1b2a33; cursor: zoom-in; }
.spv .nav { position: absolute; top: 50%; margin-top: -18px; width: 36px; height: 36px; border: 0; border-radius: 50%; background: rgba(255,255,255,.88); color: #123; font-size: 22px; line-height: 34px; cursor: pointer; padding: 0; box-shadow: 0 1px 4px rgba(0,0,0,.3); }
.spv .nav.prev { left: 8px; } .spv .nav.next { right: 8px; } .spv .nav[hidden] { display: none; }
.spv .count { position: absolute; left: 8px; bottom: 8px; background: rgba(0,0,0,.6); color: #fff; font: 11.5px var(--font); padding: 1px 7px; border-radius: 9px; }
.spv .cap { font-size: 11.5px; color: var(--grey); padding: 5px 10px 0; line-height: 1.35; }
.spv .msg { height: 300px; display: grid; place-items: center; color: var(--grey); font-size: 12.5px; }
#spvLb { border: 0; padding: 0; background: transparent; max-width: 100vw; max-height: 100vh; width: 100vw; height: 100vh; overflow: hidden; }
#spvLb::backdrop { background: rgba(0,0,0,.9); }
#spvLb .wrap { width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; }
#spvLb img { max-width: 92vw; max-height: calc(100vh - 80px); display: block; }
#spvLb p { margin: 8px 0 0; color: #eee; font: 12.5px/1.4 var(--font); text-align: center; max-width: 90vw; } #spvLb p a { color: #9fd3ff; }
#spvLb .nav { position: fixed; top: 50%; margin-top: -24px; width: 48px; height: 48px; border: 0; border-radius: 50%; background: rgba(255,255,255,.18); color: #fff; font-size: 30px; cursor: pointer; }
#spvLb .nav:hover { background: rgba(255,255,255,.3); } #spvLb .prev { left: 16px; } #spvLb .next { right: 16px; } #spvLb .nav[hidden] { display: none; }
#spvLb .x { position: fixed; top: 10px; right: 16px; background: none; border: 0; color: #fff; font-size: 32px; cursor: pointer; }`;
  let styled = false;
  const style = () => { if (styled) return; styled = true; const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st); };
  const json = (u) => fetch(u, { headers: { Accept: 'application/json' } }).then(r => r.ok ? r.json() : null).catch(() => null);
  const size = (u, s) => u.replace(/\/(square|small|medium|large|original)\./, '/' + s + '.');
  const fromInat = (p, here) => ({ thumb: size(p.url || p.square_url, 'small'), medium: size(p.url || p.square_url, 'medium'), large: size(p.url || p.square_url, 'large'), by: p.attribution || p.by || '', from: here ? 'a sighting here' : 'iNaturalist' });
  // GBIF's own copy of a record's image, w px wide: it's filed under the record and the MD5 of the image's address
  function md5(s) {
    const b = new TextEncoder().encode(s), n = ((b.length + 8 >> 6) + 1) * 16, w = new Int32Array(n), rot = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]];
    b.forEach((c, i) => { w[i >> 2] |= c << i % 4 * 8; }); w[b.length >> 2] |= 128 << b.length % 4 * 8; w[n - 2] = b.length * 8;
    const h = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476];
    for (let o = 0; o < n; o += 16) {
      let [A, B, C, D] = h;
      for (let i = 0; i < 64; i++) {
        const r = i >> 4, f = r === 0 ? B & C | ~B & D : r === 1 ? D & B | ~D & C : r === 2 ? B ^ C ^ D : C ^ (B | ~D), g = [i, 5 * i + 1, 3 * i + 5, 7 * i][r] % 16;
        const t = A + f + Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) + w[o + g] | 0, q = rot[r][i % 4];
        A = D; D = C; C = B; B = B + (t << q | t >>> 32 - q) | 0;
      }
      h[0] = h[0] + A | 0; h[1] = h[1] + B | 0; h[2] = h[2] + C | 0; h[3] = h[3] + D | 0;
    }
    return h.map(x => [0, 8, 16, 24].map(k => (x >>> k & 255).toString(16).padStart(2, '0')).join('')).join('');
  }
  const gbifImg = (key, u, w) => 'https://api.gbif.org/v1/image/cache/fit-in/' + w + 'x/occurrence/' + key + '/media/' + md5(u);
  const taxonOf = (s) => s.inat || (/^\d+$/.test(String(s.id)) ? s.id : null);
  const strip = (h) => String(h || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

  async function gbifKey(s) {
    if (s.gbifKey) return s.gbifKey;
    if (/^g\d+$/.test(String(s.id))) return (s.gbifKey = +String(s.id).slice(1));
    const m = await json('https://api.gbif.org/v1/species/match?name=' + encodeURIComponent(s.name));
    return (s.gbifKey = m && m.usageKey ? (m.speciesKey || m.usageKey) : 0);
  }
  async function gbifMedia(s, n) {
    const k = await gbifKey(s); if (!k) return [];
    const j = await json('https://api.gbif.org/v1/occurrence/search?taxonKey=' + k + '&mediaType=StillImage&limit=40');
    const out = [], seen = new Set();
    for (const o of (j && j.results) || []) for (const m of o.media || []) {
      if (m.type !== 'StillImage' || !m.identifier || !m.license || /rights reserved/i.test(m.license) || seen.has(m.identifier)) continue;
      seen.add(m.identifier);
      const lic = String(m.license).replace(/^https?:\/\/creativecommons\.org\/(licenses|publicdomain)\//, 'CC ').replace(/\/$/, '').toUpperCase();
      out.push({ thumb: gbifImg(o.key, m.identifier, 300), medium: gbifImg(o.key, m.identifier, 800), large: gbifImg(o.key, m.identifier, 1600), raw: m.identifier,
        by: [m.rightsHolder || m.creator || o.recordedBy || '', lic].filter(Boolean).join(', ') + (o.datasetName ? ' · ' + o.datasetName : ''), from: 'GBIF', href: 'https://www.gbif.org/occurrence/' + o.key });
      if (out.length >= n) return out;
    }
    return out;
  }
  async function commons(s, n) {
    const j = await json('https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=' + n + '&gsrsearch=' +
      encodeURIComponent('"' + s.name + '" filetype:bitmap') + '&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=900');
    const pages = j && j.query && j.query.pages ? Object.values(j.query.pages).sort((a, b) => a.index - b.index) : [];
    return pages.map(p => { const i = (p.imageinfo || [])[0]; if (!i) return null; const md = i.extmetadata || {};
      return { thumb: i.thumburl, medium: i.thumburl, large: i.url, by: [strip(md.Artist && md.Artist.value), md.LicenseShortName && md.LicenseShortName.value].filter(Boolean).join(', '), from: 'Wikimedia Commons', href: i.descriptionurl };
    }).filter(Boolean);
  }
  // Everything, for the viewer
  async function spPhotos(s) {
    if (s._photos) return s._photos;
    const out = [], seen = new Set(), add = (p) => { const k = p.large || p.medium; if (p && k && !seen.has(k)) { seen.add(k); out.push(p); } };
    for (const o of s.obs || []) if (o.ph && out.length < 12) add(Object.assign(fromInat(o.ph, true), { href: 'https://www.inaturalist.org/observations/' + o.id }));
    const t = taxonOf(s);
    if (t) {
      const j = await json('https://api.inaturalist.org/v1/taxa/' + t), tx = j && (j.results || [])[0];
      for (const tp of (tx && tx.taxon_photos) || []) if (tp.photo && tp.photo.license_code) add(Object.assign(fromInat(tp.photo), { href: 'https://www.inaturalist.org/taxa/' + t }));
    }
    if (out.length < 4) for (const p of await gbifMedia(s, 8)) add(p);
    if (out.length < 2) for (const p of await commons(s, 6)) add(p);
    return (s._photos = out);
  }
  // One photo for a kind that still has none: GBIF's records, then Commons
  // Each is tried first, as GBIF's copies of museums' photos often don't load; then the museum's own file
  const loads = (u) => new Promise(ok => { const im = new Image(), t = setTimeout(() => ok(false), 12000); im.onload = () => { clearTimeout(t); ok(true); }; im.onerror = () => { clearTimeout(t); ok(false); }; im.src = u; });
  async function spFirst(s) {
    for (const find of [() => gbifMedia(s, 4), () => commons(s, 3)]) for (const p of await find())
      for (const u of [p.thumb, p.raw]) if (u && await loads(u)) return { ...p, thumb: u };
    return null;
  }
  // Full size, with arrows
  let lb = null, lbList = [], lbI = 0;
  function lbShow() {
    const p = lbList[lbI], im = lb.querySelector('img');
    im.src = p.medium; im.src = p.large; im.onerror = () => { im.onerror = null; if (p.ok) im.src = p.ok; }; // the size that loaded in the card
    lb.querySelector('p').innerHTML = (lbList.length > 1 ? (lbI + 1) + ' of ' + lbList.length + ' · ' : '') + esc(p.by || '') + ' · ' + esc(p.from) + (p.href ? ' · <a href="' + esc(p.href) + '" target="_blank" rel="noopener">source</a>' : '');
    lb.querySelector('.prev').hidden = lb.querySelector('.next').hidden = lbList.length < 2;
  }
  function spLightbox(list, i) {
    style();
    if (!lb) {
      document.body.insertAdjacentHTML('beforeend', '<dialog id="spvLb"><div class="wrap"><img alt=""><p></p></div><button type="button" class="nav prev" aria-label="Previous">‹</button><button type="button" class="nav next" aria-label="Next">›</button><button type="button" class="x" aria-label="Close">×</button></dialog>');
      lb = $('spvLb');
      lb.querySelector('.prev').onclick = (e) => { e.stopPropagation(); lbI = (lbI + lbList.length - 1) % lbList.length; lbShow(); };
      lb.querySelector('.next').onclick = (e) => { e.stopPropagation(); lbI = (lbI + 1) % lbList.length; lbShow(); };
      lb.onclick = (e) => { if (e.target.tagName !== 'A' && !e.target.classList.contains('nav')) lb.close(); };
      lb.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') lb.querySelector('.prev').click(); if (e.key === 'ArrowRight') lb.querySelector('.next').click(); });
    }
    lbList = list; lbI = i || 0; lbShow(); lb.showModal();
  }
  // In the card: the photos one at a time, ‹ › to scroll, click for full size. One that won't load (some museums' don't) is left out
  async function spViewer(el, s, opt) { // opt.slide: ms on each photo, as a slideshow: the next one is loaded first, so it never waits on a blank
    style();
    el.className = 'spv'; el.innerHTML = '<div class="msg">Finding photos…</div>';
    const list = await spPhotos(s);
    if (!el.isConnected) return;
    const none = () => { el.innerHTML = '<div class="msg">No openly licensed photo found anywhere.</div>'; };
    if (!list.length) { none(); return; }
    let i = 0;
    const drop = async (p) => {
      const k = list.indexOf(p); if (k < 0) return; const was = k === i;
      list.splice(k, 1); if (k < i) i--;
      if (!list.length && !s._commons) { s._commons = true; list.push(...await commons(s, 6)); if (!el.isConnected) return; }
      if (!list.length) { none(); return; }
      i %= list.length; if (was) show(); else count();
    };
    const count = () => {
      el.querySelector('.count').textContent = (i + 1) + ' / ' + list.length;
      el.querySelector('.prev').hidden = el.querySelector('.next').hidden = el.querySelector('.count').hidden = list.length < 2;
    };
    el.innerHTML = '<img alt="' + esc(s.common || s.name) + '" title="Click for full size"><button type="button" class="nav prev" aria-label="Previous photo">‹</button><button type="button" class="nav next" aria-label="Next photo">›</button><span class="count"></span><div class="cap"></div>';
    let gen = 0; const slide = opt && opt.slide;
    const queue = () => { // after this one's up: fetch the next, and move on once it's in and this has had its time
      if (!slide || list.length < 2) return; const g = ++gen, n = list[(i + 1) % list.length], t0 = performance.now(); let ready = false;
      const go = () => { if (g !== gen || !ready || !el.isConnected) return; const w = slide - (performance.now() - t0); if (w > 0) { setTimeout(go, w); return; } i = (i + 1) % list.length; show(); };
      const pre = new Image(); pre.onload = pre.onerror = () => { ready = true; go(); }; pre.src = n.medium; setTimeout(go, slide);
    };
    const im = el.querySelector('img'), show = () => {
      const p = list[i]; let raw = false; gen++;
      im.onload = () => { if (list[i] === p) { p.ok = im.currentSrc || im.src; queue(); } };
      im.onerror = () => { if (list[i] !== p) return; if (p.raw && !raw) { raw = true; im.src = p.raw; } else drop(p); };
      im.src = p.medium; count();
      el.querySelector('.cap').innerHTML = 'Photo ' + esc(p.by || '') + ' · from ' + esc(p.from) + (p.href ? ' · <a href="' + esc(p.href) + '" target="_blank" rel="noopener">source</a>' : '');
    };
    el.querySelector('.prev').onclick = () => { i = (i + list.length - 1) % list.length; show(); };
    el.querySelector('.next').onclick = () => { i = (i + 1) % list.length; show(); };
    im.onclick = () => spLightbox(list, i);
    let x0 = null; // swipe on touch screens
    im.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    im.addEventListener('touchend', (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 40) (dx < 0 ? el.querySelector('.next') : el.querySelector('.prev')).click(); });
    show();
    // GBIF's others are tried quietly, so the ones that won't load are gone before you get to them
    for (const p of list.slice(1).filter(p => p.raw && !p.ok)) { const t = new Image(); t.onload = () => { p.ok = p.ok || t.src; }; t.onerror = () => { if (t.src !== p.raw) t.src = p.raw; else { t.onerror = null; if (el.isConnected && el.querySelector('.count')) drop(p); } }; t.src = p.medium; }
  }
  Object.assign(window, { spPhotos, spFirst, spViewer, spLightbox });
})();
