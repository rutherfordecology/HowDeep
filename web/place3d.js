/* HowDeep: an area's seabed and shore in 3D, for a marine reserve or a shape you draw.
   const p = place3d({ rings, name, marks, start, where, seaPoints })
     rings:     the outline, a list of rings of [lon, lat]
     name:      for the title
     marks:     flags in the 3D, [{ lat, lon, label }]
     start:     { lat, lon }: where to open the 3D in a big area before there are sightings to go by
     where:     words for that spot, e.g. 'Pouawa'
     seaPoints: () => [[x, y], ...] NZTM of sea-life sightings in the area; the 3D opens where they cluster
     dive:      { lat, lon }: open swimming there
     at, reach: [x, y] NZTM and metres: open with just that much round that point; the rest loads as you go (a dive's outline is far wider)
     tide:      metres to raise the sea by; every height is then from that level
     reserves:  () => the marine reserves, [{ slug, name, short, rings }]: their boundaries are drawn, and a dive that starts in one is its challenge
     outlines:  async (m) => waited for before the view opens, to get the outlines in detail for the reserves round the model m
     noSwim:    () => true to leave out the Swim button
   p.open(btn, dive) opens it (where the sea life is in a big area; all of a small one), swimming at dive if given; p.prep() builds that in the background.
   Inside the outline: coastal LiDAR, then land LiDAR (1 m or more above the sea), then out past the laser the offshore grid,
   eased to meet the LiDAR. Beside it, the shore, LAND_STRIP back. More loads as you move about, sharper the nearer you are.
   Needs depth-core.js and view3d.js. */
(() => {
  const LAND_STRIP = 500, LAND_LEVEL = 2, SMALL = 2500; // land read at 4 m at most; an area under 2.5 km across opens whole
  const FOOT = 'Paler areas are the coarser offshore grid, or filled in between readings. LiDAR: Toitū Te Whenua LINZ, CC BY 4.0. Offshore: NIWA and GEBCO.';
  async function busyBtn(btn, job) {
    if (!btn) return job();
    const was = btn.textContent; btn.disabled = true; btn.textContent = 'Reading the LiDAR…'; busy(1);
    try { return await job(); } finally { busy(-1); btn.disabled = false; btn.textContent = was; }
  }
  function place3d(o) {
    // The outline in NZTM, each ring with its box, so a point far from a ring skips it
    const RINGN = o.rings.map(r => { const p = r.map(([x, y]) => toNztm(x, y)), xs = p.map(q => q[0]), ys = p.map(q => q[1]); return { p, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; });
    const ALL = RINGN.flatMap(r => r.p);
    const inside = (x, y) => { let k = false; for (const R of RINGN) { if (y < R.y0 || y > R.y1 || x > R.x1) continue; const r = R.p; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) k = !k; } } return k; };
    const fromEdge = (x, y) => { let best = Infinity; for (const R of RINGN) { if (x < R.x0 - best || x > R.x1 + best || y < R.y0 - best || y > R.y1 + best) continue; const r = R.p; for (let i = 0; i < r.length; i++) { const [ax, ay] = r[i], [bx, by] = r[(i + 1) % r.length], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy; let t = l2 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t)); best = Math.min(best, Math.hypot(ax + t * dx - x, ay + t * dy - y)); } } return best; };
    const bx = [Math.min(...ALL.map(p => p[0])), Math.min(...ALL.map(p => p[1])), Math.max(...ALL.map(p => p[0])), Math.max(...ALL.map(p => p[1]))];
    const EXTENT = [bx[0] - LAND_STRIP, bx[1] - LAND_STRIP, bx[2] + LAND_STRIP, bx[3] + LAND_STRIP];
    const small = bx[2] - bx[0] < SMALL && bx[3] - bx[1] < SMALL;

    // The area and its shore inside an NZTM box, a point every 2^level metres
    async function buildModel(bx0, by0, bx1, by1, level) {
      const CELL = 2 ** level, X0 = Math.floor(bx0 / CELL) * CELL, Y0 = Math.floor(by0 / CELL) * CELL, X1 = bx1, Y1 = by1;
      const CORN = [[X0, Y0], [X1, Y0], [X0, Y1], [X1, Y1]].map(([x, y]) => toLonLat(x, y)), LONS = CORN.map(q => east(q[0])), LATS = CORN.map(q => q[1]);
      const [coast, land, sea, adj] = await Promise.all([reader(level, X0, Y0, X1, Y1), reader(Math.max(level, LAND_LEVEL), X0, Y0, X1, Y1, LAND_GRID).catch(() => ({ any: false })),
        seaReader(Math.min(...LONS) - .02, Math.min(...LATS) - .02, Math.max(...LONS) + .02, Math.max(...LATS) + .02), seaEdge(X0, Y0, X1, Y1)]);
      const W = Math.ceil((X1 - X0) / CELL), H = Math.ceil((Y1 - Y0) / CELL), C = new Float32Array(W * H).fill(NaN);
      for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) C[r * W + c] = coast.any ? coast.at(X0 + (c + .5) * CELL, Y0 + (r + .5) * CELL) : NaN;
      // Where the laser got no reading: a patch joined to the open sea past the survey gets the offshore grid;
      // a patch the LiDAR closes round (kelp, murk, surf) is filled in from the readings round it, below
      const inA = new Uint8Array(W * H), fill = new Uint8Array(W * H), todo = [];
      for (let r = 0; r < H; r++) { const y = Y0 + (r + .5) * CELL; for (let c = 0; c < W; c++) inA[r * W + c] = inside(X0 + (c + .5) * CELL, y) ? 1 : 0; }
      const R = Math.round(50 / CELL), wide = new Uint8Array(W * H), nearL = new Uint8Array(W * H);
      for (let r = 0; r < H; r++) { let run = 0; for (let c = 0; c < W + R; c++) { if (c < W && C[r * W + c] === C[r * W + c]) run = R * 2 + 1; else if (run) run--; const t = c - R; if (t >= 0 && t < W && run) wide[r * W + t] = 1; } }
      for (let c = 0; c < W; c++) { let run = 0; for (let r = 0; r < H + R; r++) { if (r < H && wide[r * W + c]) run = R * 2 + 1; else if (run) run--; const t = r - R; if (t >= 0 && t < H && run) nearL[t * W + c] = 1; } }
      for (let i = 0; i < W * H; i++) if (inA[i] && !(C[i] === C[i]) && !nearL[i]) { fill[i] = 1; todo.push(i); }
      if (o.at) { fill.set(inA); todo.length = 0; } // a dive: no holes to swim over, so every gap gets the offshore grid, eased to meet the LiDAR
      while (todo.length) {
        const i = todo.pop(), c = i % W;
        for (const j of [c > 0 ? i - 1 : -1, c < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < W * H && !fill[j] && inA[j] && !(C[j] === C[j])) { fill[j] = 1; todo.push(j); }
      }
      // Every cell's height and where it came from, then the gaps left inside the area (the laser closed round them, or the offshore grid
      // reads land there) filled in from the readings round them, ring by ring, so there's no hole to see or swim into
      const HC = new Float32Array(W * H).fill(NaN), KC = new Uint8Array(W * H);
      for (let r = 0; r < H; r++) {
        const y = Y0 + (r + .5) * CELL;
        for (let c = 0; c < W; c++) {
          const i = r * W + c, x = X0 + (c + .5) * CELL;
          if (!inA[i] && fromEdge(x, y) > LAND_STRIP) continue;
          let h = C[i], k = 0;
          // Land LiDAR only where it's ground, 1 m or more above the sea: over water it's a flat sheet at the surface
          if (!(h === h)) { const l = land.any ? land.at(x, y) : NaN; if (l >= 1) { h = l; k = 1; } }
          if (!(h === h) && inA[i] && fill[i]) { const q = toLonLat(x, y), g = adj(x, y, sea.at(east(q[0]), q[1])); if (g < 0) { h = g; k = 2; } }
          if (!inA[i] && !(h >= 0)) continue; // beside the area, only the shore
          HC[i] = h; KC[i] = k;
        }
        if (r % 40 === 39) await new Promise(ok => setTimeout(ok));
      }
      const nb = (i) => { const c = i % W, l = c > 0, rt = c < W - 1; return [l ? i - 1 : -1, rt ? i + 1 : -1, i - W, i + W, l ? i - W - 1 : -1, rt ? i - W + 1 : -1, l ? i + W - 1 : -1, rt ? i + W + 1 : -1]; };
      let ring = [];
      for (let i = 0; i < W * H; i++) if (inA[i] && !(HC[i] === HC[i]) && nb(i).some(j => j >= 0 && j < W * H && HC[j] === HC[j])) ring.push(i);
      while (ring.length) {
        const val = ring.map(i => { let t = 0, m = 0; for (const j of nb(i)) if (j >= 0 && j < W * H && HC[j] === HC[j]) { t += HC[j]; m++; } return m ? t / m : NaN; });
        ring.forEach((i, q) => { HC[i] = val[q]; KC[i] = 3; });
        const next = new Set();
        for (const i of ring) for (const j of nb(i)) if (j >= 0 && j < W * H && inA[j] && !(HC[j] === HC[j])) next.add(j);
        ring = [...next];
      }
      const ox = Math.round((X0 + X1) / 2), oy = Math.round((Y0 + Y1) / 2), cap = W * H;
      const PX = new Float32Array(cap), PY = new Float32Array(cap), PH = new Float32Array(cap), PK = new Uint8Array(cap);
      let n = 0;
      for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
        const i = r * W + c, h = HC[i]; if (!(h === h)) continue;
        PX[n] = X0 + (c + .5) * CELL - ox; PY[n] = Y0 + (r + .5) * CELL - oy; PH[n] = h - (o.tide || 0); PK[n] = KC[i]; n++;
      }
      return { d: { n, X: PX.subarray(0, n), Y: PY.subarray(0, n), H: PH.subarray(0, n), K: PK.subarray(0, n), ox, oy }, cell: CELL, w: X1 - X0, h: Y1 - Y0 };
    }
    // Where to open: all of a small area; in a big one, where its sea-life sightings cluster (often where people snorkel and dive),
    // else a known spot, else the middle
    let here = false;
    function openBox() {
      if (o.at) { here = 'all'; return [o.at[0] - o.reach, o.at[1] - o.reach, o.at[0] + o.reach, o.at[1] + o.reach]; }
      if (small) { here = 'all'; return [bx[0], bx[1], bx[2], bx[3]]; }
      const pts = (o.seaPoints ? o.seaPoints() : []).filter(([x, y]) => inside(x, y));
      let [cx, cy] = o.start ? toNztm(o.start.lon, o.start.lat) : [(bx[0] + bx[2]) / 2, (bx[1] + bx[3]) / 2], best = 0;
      for (const [x, y] of pts) { const k = pts.filter(([a, b]) => Math.abs(a - x) <= 300 && Math.abs(b - y) <= 200).length; if (k > best) { best = k; cx = x; cy = y; } }
      const near = pts.filter(([a, b]) => Math.abs(a - cx) <= 600 && Math.abs(b - cy) <= 450);
      here = near.length >= 5 ? 'sea' : o.start ? 'start' : 'middle';
      if (near.length < 5) return [cx - 400, cy - 300, cx + 400, cy + 300];
      const xs = near.map(p => p[0]), ys = near.map(p => p[1]), mx = (Math.min(...xs) + Math.max(...xs)) / 2, my = (Math.min(...ys) + Math.max(...ys)) / 2;
      const w = Math.min(1400, Math.max(700, Math.max(...xs) - Math.min(...xs) + 200)), h = Math.min(1000, Math.max(500, Math.max(...ys) - Math.min(...ys) + 200));
      return [mx - w / 2, my - h / 2, mx + w / 2, my + h / 2];
    }
    let built = null, builtKey = '', buildP = null;
    function prep(btn) {
      const box = openBox(), key = box.map(Math.round).join();
      if (key === builtKey && buildP) return btn ? busyBtn(btn, () => buildP) : buildP;
      builtKey = key;
      const pad = small ? 100 : 200, m2 = (box[2] - box[0] + 2 * pad) * (box[3] - box[1] + 2 * pad), level = Math.max(0, Math.min(5, Math.ceil(Math.log2(Math.sqrt(m2 / 2.5e5)))));
      const job = () => buildModel(box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad, level).then(m => { m.box = box; m.here = here; built = m; return m; });
      buildP = job().catch(e => { buildP = null; builtKey = ''; throw e; });
      return btn ? busyBtn(btn, () => buildP) : buildP;
    }
    async function open(btn, dive = o.dive) {
      const m = await prep(btn);
      if (!m.d.n) throw new Error('nothing to show here: no LiDAR, land or offshore grid');
      if (o.outlines) await o.outlines(m);
      open3d({ d: m.d, cell: m.cell, w: m.w, h: m.h, marks: o.marks || [], dive, tide: o.tide || 0, reserves: o.reserves, noSwim: !!(o.noSwim && o.noSwim()), swimIn: inside, extent: EXTENT, tileCell: Math.max(8, m.cell),
        refine: (x0, y0, x1, y1, c) => buildModel(x0, y0, x1, y1, Math.log2(c)).then(q => q.d),
        title: (o.title || (o.name || 'This area') + ' in 3D') + (o.where && (m.here === 'sea' || m.here === 'start') ? ' · ' + o.where : ''),
        foot: FOOT + (o.tide ? ' Sea raised ' + o.tide + ' m for a spring high tide.' : '') });
    }
    return { open, prep, inside, fromEdge, extent: EXTENT };
  }
  window.place3d = place3d;
})();
