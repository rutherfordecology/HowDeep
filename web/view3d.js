/* HowDeep's 3D view of the seabed (after HowTall?'s), shared by web/ and the place pages under it.

   open3d(model) shows it, building the dialog the first time. model:
     d:     { n, X, Y, H, ox, oy, K }  n points; X, Y metres east and north of (ox, oy) in NZTM; H height (m, negative under
            water); K, if given, where each height came from: 0 coastal LiDAR, 1 land LiDAR, 2 the offshore grid
     cell:  metres between neighbouring points (1 for the 1 m LiDAR)
     w, h:  the width and height of the area, metres, for the sea surface and the camera
     title, foot: text for the bar and the foot
     extent (optional): [x0, y0, x1, y1] NZTM, how far the tiles go; tileCell: the coarsest tiles' cell (default the model's);
            covered (optional, NZTM): the part the model itself holds (default its points' bounds)
     marks (optional): [{ lat, lon, label }], little flags stood on the ground there
     refine (optional): async (x0, y0, x1, y1, cell) => d, the same kind of points for an NZTM box at a finer cell (a power of 2).
            With it (and extent) the view loads tiles round where you look, finer the nearer they are, down to 1 m.
   Swim puts the camera at the sea surface (W A S D or the arrows, mouse to look, Space or C held to dive); see startSwim.
     dive (optional): { lat, lon }: start swimming there at once. swimIn (optional): (x, y) => bool, NZTM: where you may swim with no
            ground known (over a hole in the readings), so you don't swim off the edge into nothing
   drop3d() frees the graphics memory when the data changes; close3d() shuts the view.
   Needs depth-core.js (RAMP, SCALES, tidy, ddm, toLonLat, $) and howdeep.css (.v3d). */
(() => {
  const THREE_JS = 'https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js';
  const ORBIT_JS = 'https://cdn.jsdelivr.net/npm/three@0.147.0/examples/js/controls/OrbitControls.js';
  const v3 = { exag: 1, size: 2, dark: false, draw: 'sheet', scale: 0, cont: 0 }; // scale: which of SCALES gets the darkest blue, 0 the deepest here; cont: metres between contours, -1 auto
  try { v3.dark = localStorage.getItem('howdeep.web.dark') === '1'; v3.size = Number(localStorage.getItem('howdeep.web.size')) || 2; v3.draw = localStorage.getItem('howdeep.web.draw') === 'points' ? 'points' : 'sheet'; v3.cont = Number(localStorage.getItem('howdeep.web.cont3d')) || 0; } catch (e) {}
  const script = (u) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = u; s.onload = ok; s.onerror = () => no(new Error('couldn’t load ' + u.split('/').pop())); document.head.appendChild(s); });
  let threeP = null;
  const threeLibs = () => threeP || (threeP = (window.THREE ? Promise.resolve() : script(THREE_JS)).then(() => THREE.OrbitControls ? null : script(ORBIT_JS)).catch(e => { threeP = null; throw e; }));
  let view = null, viewRun = 0, model = null, built = false, lodRun = 0, lodWait = 0;
  const LAND = [0.62, 0.55, 0.45], GREY = [0.80, 0.82, 0.84];

  function dialog() {
    if ($('v3d')) return;
    const el = document.createElement('div');
    el.className = 'v3d'; el.id = 'v3d'; el.hidden = true; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'The seabed in 3D');
    el.innerHTML = '<div class="v3d-bar"><div class="brand"><div class="brand-name">HowDeep <small style="opacity:.85">web</small></div></div>' +
      '<b id="v3dTitle">The seabed in 3D</b>' +
      '<span class="v3d-help" style="font-size:12.5px;opacity:.8">Left-click and drag to rotate. Right-click and drag to move. Scroll to zoom.</span>' +
      '<span class="seg" role="group" aria-label="Draw as"><button type="button" data-draw="sheet" title="A solid surface, shaded as if lit from the north-west">Sheet</button><button type="button" data-draw="points" title="One point for each reading">Points</button></span>' +
      '<label>Height × <input type="range" id="v3dExag" min="1" max="10" step="0.1" value="1"><span id="v3dExagVal">1.0×</span></label>' +
      '<label>Darkest at <input type="range" id="v3dDeep" min="0" max="23" step="1" value="0" title="Far left: the deepest water here"><span id="v3dDeepVal">Auto</span></label>' +
      '<label id="v3dContL">Contours <select id="v3dCont">' + [[0, 'Off'], [-1, 'Auto'], [1, '1 m'], [2, '2 m'], [5, '5 m'], [10, '10 m'], [20, '20 m'], [50, '50 m']].map(([v, t]) => '<option value="' + v + '">' + t + '</option>').join('') + '</select></label>' +
      '<label>Points <input type="range" id="v3dSize" min="1" max="6" step="0.5" value="2"><span id="v3dSizeVal">2</span></label>' +
      '<label><input type="checkbox" id="v3dDark"> Dark</label><button class="btn ghost" type="button" id="v3dSwim" title="Swim at the surface and dive to the seabed">Swim</button><button class="btn" type="button" id="v3dClose">Close</button></div>' +
      '<div class="v3d-view" id="v3dView"><div class="v3d-msg" id="v3dMsg" hidden></div><div id="v3dLod" hidden style="position:absolute;left:10px;top:10px;background:rgba(255,255,255,.85);color:#123;font-size:12px;padding:3px 7px;border-radius:3px;pointer-events:none"></div><div class="v3d-info" id="v3dInfo" hidden></div>' +
      '<div class="v3d-swim" id="v3dHud" hidden><div class="v3d-depth" id="v3dDepth"></div><div class="v3d-keys"><b>W A S D</b> swim · <b>Space</b> (hold) dive · <b>Shift</b> faster · <b>mouse</b> look, click to lock it · <b>Esc</b> frees the mouse, then stops</div>' +
      '<div class="v3d-stick" id="v3dStick" aria-label="Swim"><i></i></div><button class="v3d-dive" type="button" id="v3dDive">Dive</button></div></div>' +
      '<div class="v3d-foot"><div class="v3d-key" id="v3dKey"></div><div id="v3dFoot"></div></div>';
    document.body.appendChild(el);
    $('v3dInfo').addEventListener('click', ev => { if (ev.target.closest('.v3d-info-x')) $('v3dInfo').hidden = true; });
    $('v3dClose').onclick = close3d;
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('v3d').hidden) { if (swim) stopSwim(); else close3d(); } });
    swimControls(el);
    $('v3dExag').oninput = (e) => { v3.exag = +e.target.value; $('v3dExagVal').textContent = v3.exag.toFixed(1) + '×'; if (view) view.group.scale.y = v3.exag; };
    $('v3dSize').oninput = (e) => { v3.size = +e.target.value; $('v3dSizeVal').textContent = v3.size; try { localStorage.setItem('howdeep.web.size', v3.size); } catch (er) {} if (view && view.pts) view.pts.material.size = v3.size; };
    $('v3dDeep').oninput = (e) => { v3.scale = +e.target.value; cancelAnimationFrame(deepRaf); deepRaf = requestAnimationFrame(recolour); };
    $('v3dCont').onchange = (e) => { v3.cont = +e.target.value; try { localStorage.setItem('howdeep.web.cont3d', v3.cont); } catch (er) {} contours(); };
    $('v3dDark').onchange = (e) => { v3.dark = e.target.checked; try { localStorage.setItem('howdeep.web.dark', v3.dark ? '1' : '0'); } catch (er) {} background(); };
    el.querySelectorAll('[data-draw]').forEach(b => b.onclick = () => { v3.draw = b.dataset.draw; try { localStorage.setItem('howdeep.web.draw', v3.draw); } catch (e) {} show(); });
  }
  let deepRaf = 0;
  const deepNow = () => SCALES[v3.scale] || view.base.auto;
  function recolour() { // Darkest at: everything loaded, in the new colours
    const v = view; if (!v || !v.base) return;
    v.base.deep = deepNow();
    const paint = (o) => { const a = o.sheet.geometry.getAttribute('color'); a.array.set(colours(o.sheet.userData.d, v.base.deep).out); a.needsUpdate = true; };
    paint(v); for (const t of v.tiles.values()) if (t.sheet) paint(t);
    contours(); key();
  }
  // Contours are drawn by the sheet's own shader, so they stay sharp at any zoom; where they'd crowd together they fade out
  const CONT = { uStep: { value: 0 }, uMid: { value: 0 } };
  function contours() { if (view && view.base) CONT.uStep.value = v3.cont < 0 ? tidy(view.base.deep / 10) : v3.cont; $('v3dCont').value = v3.cont; }
  function sheetMaterial() {
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    m.extensions = { derivatives: true };
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, CONT);
      s.vertexShader = 'uniform float uMid; varying float vH; varying vec2 vXZ, vTilt;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vH = position.y + uMid; vXZ = position.xz; vTilt = -normal.xz / (abs(normal.y) < .1 ? .1 : normal.y);');
      s.fragmentShader = 'uniform float uStep; varying float vH; varying vec2 vXZ, vTilt;\n' + s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        if (uStep > 0.) {
          // metres of height a pixel covers: this triangle's, or its neighbourhood's if that's more, so a far line doesn't break up
          float px = max(max(fwidth(vH), abs(dot(vTilt, dFdx(vXZ))) + abs(dot(vTilt, dFdy(vXZ)))), 1e-5), off = abs(vH - floor(vH / uStep + .5) * uStep) / px;
          float line = (1. - smoothstep(.5, 1.4, off)) * smoothstep(4., 10., uStep / px) * step(vH, -uStep * .5);
          float lum = dot(diffuseColor.rgb, vec3(.3, .59, .11));
          diffuseColor.rgb = mix(diffuseColor.rgb, lum < .4 ? vec3(1.) : vec3(.04, .1, .16), line * .6);
        }`);
    };
    return m;
  }
  const msg = (t) => { $('v3dMsg').hidden = !t; $('v3dMsg').textContent = t || ''; };

  function colours(d, deepest) {
    let deep = deepest || 1; if (!deepest) for (let k = 0; k < d.n; k++) if (-d.H[k] > deep) deep = -d.H[k];
    const out = new Float32Array(d.n * 3);
    for (let k = 0; k < d.n; k++) {
      const h = d.H[k], j = k * 3;
      if (h >= 0) { const f = Math.min(1, .85 + h / 40); out[j] = LAND[0] * f; out[j + 1] = LAND[1] * f; out[j + 2] = LAND[2] * f; continue; }
      const t = Math.min(256, Math.round(Math.sqrt(-h / deep) * 256)) * 3;
      let r = RAMP[t] / 255, g = RAMP[t + 1] / 255, b = RAMP[t + 2] / 255;
      if (d.K && d.K[k] === 2) { r = (r + GREY[0]) / 2; g = (g + GREY[1]) / 2; b = (b + GREY[2]) / 2; } // the offshore grid, paler
      out[j] = r; out[j + 1] = g; out[j + 2] = b;
    }
    return { out, deep };
  }
  // The sheet: two triangles between each point and its neighbours east, south and south-east; a gap stays a hole.
  // skip: boxes [x0, y0, x1, y1] in the points' own X, Y: squares wholly inside one are left out (something finer covers them)
  function sheetIndex(d, cell, skip) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < d.n; k++) { if (d.X[k] < x0) x0 = d.X[k]; if (d.X[k] > x1) x1 = d.X[k]; if (d.Y[k] < y0) y0 = d.Y[k]; if (d.Y[k] > y1) y1 = d.Y[k]; }
    const W = Math.round((x1 - x0) / cell) + 1, Hh = Math.round((y1 - y0) / cell) + 1, at = new Int32Array(W * Hh).fill(-1);
    for (let k = 0; k < d.n; k++) at[Math.round((d.Y[k] - y0) / cell) * W + Math.round((d.X[k] - x0) / cell)] = k;
    const idx = new Uint32Array(Math.min(d.n * 6, 6e7)); let m = 0;
    for (let r = 0; r + 1 < Hh; r++) for (let c = 0; c + 1 < W; c++) {
      const a = at[r * W + c], b = at[r * W + c + 1], e = at[(r + 1) * W + c], f = at[(r + 1) * W + c + 1];
      if (a < 0 || b < 0 || e < 0 || f < 0 || m + 6 > idx.length) continue;
      if (skip && skip.length) { const xa = x0 + c * cell, ya = y0 + r * cell; if (skip.some(q => xa >= q[0] && xa + cell <= q[2] && ya >= q[1] && ya + cell <= q[3])) continue; }
      idx[m++] = a; idx[m++] = e; idx[m++] = b; idx[m++] = b; idx[m++] = e; idx[m++] = f;
    }
    return { idx: idx.slice(0, m), x0, y0, x1, y1 };
  }
  function shapes(d, cell, mid, deep, dx, dy) { // points and sheet for d, shifted dx, dy into the view's frame
    const P = new Float32Array(d.n * 3);
    for (let k = 0; k < d.n; k++) { P[k * 3] = d.X[k] + dx; P[k * 3 + 1] = d.H[k] - mid; P[k * 3 + 2] = -(d.Y[k] + dy); } // x east, y up, z south
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colours(d, deep).out, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: v3.size, sizeAttenuation: false, vertexColors: true }));
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', geo.getAttribute('position')); sg.setAttribute('color', geo.getAttribute('color'));
    sg.setIndex(new THREE.BufferAttribute(sheetIndex(d, cell).idx, 1));
    sg.computeVertexNormals();
    const sheet = new THREE.Mesh(sg, sheetMaterial());
    pts.userData = sheet.userData = { d };
    return { pts, sheet };
  }
  function flag(label) { // a pole with a pennant and the label, drawn once; it keeps the same size on screen
    const c = document.createElement('canvas'), g = c.getContext('2d'), fs = 26, pad = 8;
    g.font = '600 ' + fs + 'px system-ui, sans-serif';
    const tw = Math.ceil(g.measureText(label).width), W = 6 + tw + pad * 2 + 4, H = 86;
    c.width = W; c.height = H; g.font = '600 ' + fs + 'px system-ui, sans-serif';
    g.fillStyle = '#123'; g.fillRect(0, 0, 4, H); // the pole, its foot at the bottom left
    g.fillStyle = '#e2453c'; g.fillRect(4, 2, tw + pad * 2, fs + 12);
    g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(label, 4 + pad, 2 + (fs + 12) / 2 + 1);
    const tex = new THREE.CanvasTexture(c); tex.minFilter = THREE.LinearFilter;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false, transparent: true, fog: false }));
    sp.center.set(2 / W, 0); sp.renderOrder = 10; sp.userData.px = [W / 2, H / 2]; // drawn at half size, for sharp text
    return sp;
  }
  function placeFlags() { // each frame: on the ground, stretched with Height ×, the same size on screen
    const v = view; if (!v || !v.flags) return;
    const h = v.renderer.domElement.clientHeight || 1, k = 2 * Math.tan(v.camera.fov * Math.PI / 360) / h;
    for (const f of v.flags) { f.position.set(f.userData.x, f.userData.y * v3.exag, f.userData.z); f.scale.set(f.userData.px[0] * k, f.userData.px[1] * k, 1); }
  }
  function dropFlags() {
    const v = view; if (!v || !v.flags) return;
    for (const f of v.flags) { v.scene.remove(f); f.material.map.dispose(); f.material.dispose(); }
    v.flags = null;
  }
  /* Detail by distance. The area is cut into tiles of 256 x 256 cells at tileCell metres (8, say), each splitting into four at
     half the cell, down to 1 m. Once the view has been still a moment, a tile in sight that's near enough to want finer detail
     (about a point every two pixels at its nearest corner) is swapped for its four children as soon as they've all loaded;
     so the ground near you is sharp and the far ground stays light. Loaded tiles are kept (the 60 last used) for coming back. */
  const TC = 256, KEEP = 60;
  const tileBox = (c, ix, iy) => [ix * c * TC, iy * c * TC, (ix + 1) * c * TC, (iy + 1) * c * TC];
  const covered = () => { const m = model, b = view.base; return m.covered || [b.x0 + m.d.ox, b.y0 + m.d.oy, b.x1 + m.d.ox, b.y1 + m.d.oy]; };
  function freeTile(t) { if (t.sheet) for (const o of [t.pts, t.sheet]) { view.group.remove(o); o.geometry.dispose(); o.material.dispose(); } }
  function dropTiles() { const v = view; if (!v) return; if (v.tiles) for (const t of v.tiles.values()) freeTile(t); v.tiles = new Map(); v.tileQ = []; v.baseSig = ''; }
  function lodSoon() { clearTimeout(lodWait); lodWait = setTimeout(lod, 400); }
  function lod() {
    const v = view, m = model;
    if (!v || !m || !m.refine || !m.extent || !v.base || $('v3d').hidden) return;
    const b = v.base, ox = m.d.ox, oy = m.d.oy, cov = covered(), e = m.extent, top = m.tileCell || b.cell, now = performance.now();
    const h = v.renderer.domElement.clientHeight || 1, pa = 2 * Math.tan(v.camera.fov * Math.PI / 360) / h;
    const cam = v.camera.position, camX = cam.x + ox, camY = -cam.z + oy, camH = Math.abs(cam.y);
    v.camera.updateMatrixWorld();
    const fr = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(v.camera.projectionMatrix, v.camera.matrixWorldInverse));
    const yl = (b.lo - b.mid) * v3.exag, yh = Math.max(yl + 1, (b.hi - b.mid) * v3.exag);
    const seen = (bx) => (swim && Math.hypot(Math.max(bx[0] - camX, 0, camX - bx[2]), Math.max(bx[1] - camY, 0, camY - bx[3])) < 150) || fr.intersectsBox(new THREE.Box3(new THREE.Vector3(bx[0] - ox, yl, -(bx[3] - oy)), new THREE.Vector3(bx[2] - ox, yh, -(bx[1] - oy))));
    const want = (bx) => { const nx = Math.max(bx[0], Math.min(camX, bx[2])), ny = Math.max(bx[1], Math.min(camY, bx[3])); return Math.max(1, 2 ** Math.floor(Math.log2(Math.hypot(nx - camX, ny - camY, camH) * pa * 2))); };
    const inside = (bx, c) => bx[0] >= c[0] && bx[2] <= c[2] && bx[1] >= c[1] && bx[3] <= c[3];
    const meets = (bx, c) => bx[0] < c[2] && bx[2] > c[0] && bx[1] < c[3] && bx[3] > c[1];
    const key = (c, ix, iy) => c + '/' + ix + '/' + iy, given = (bx, c) => c >= b.cell && inside(bx, cov); // the opening model has it
    const ready = (c, ix, iy) => { const bx = tileBox(c, ix, iy); if (!meets(bx, e) || given(bx, c)) return true; const t = v.tiles.get(key(c, ix, iy)); if (t) t.used = now; return !!(t && t.done); }; // used: wanted in this pass, so kept
    const need = [], on = new Set();
    v.lodAt = now;
    const ask = (c, ix, iy) => { const k = key(c, ix, iy); if (v.tiles.has(k)) { v.tiles.get(k).used = now; return; } const bx = tileBox(c, ix, iy); need.push({ k, c, bx, far: Math.hypot((bx[0] + bx[2]) / 2 - camX, (bx[1] + bx[3]) / 2 - camY) }); };
    const visit = (c, ix, iy) => {
      const bx = tileBox(c, ix, iy); if (!meets(bx, e)) return;
      if (c > 1 && want(bx) < c && seen(bx)) {
        const kids = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([a, q]) => [c / 2, ix * 2 + a, iy * 2 + q]);
        if (kids.every(k => ready(...k))) { kids.forEach(k => visit(...k)); return; }
        kids.forEach(k => { if (!ready(...k)) ask(...k); });
      }
      if (given(bx, c)) return;
      const t = v.tiles.get(key(c, ix, iy));
      if (t && t.done) { t.used = now; if (t.sheet) on.add(t); } else ask(c, ix, iy);
    };
    const reach = v.camera.position.distanceTo(v.controls.target) * 3 + 1500, T = top * TC;
    for (let iy = Math.floor(Math.max(e[1], camY - reach) / T); iy * T < Math.min(e[3], camY + reach); iy++)
      for (let ix = Math.floor(Math.max(e[0], camX - reach) / T); ix * T < Math.min(e[2], camX + reach); ix++) visit(top, ix, iy);
    for (const t of v.tiles.values()) { t.on = on.has(t); if (t.sheet) { t.sheet.visible = t.on && v3.draw === 'sheet'; t.pts.visible = t.on && v3.draw === 'points'; } }
    // the opening model leaves out its squares under finer tiles, so the two don't flicker through each other
    const fine = [...on].filter(t => t.c < b.cell).map(t => [t.bx[0] - ox, t.bx[1] - oy, t.bx[2] - ox, t.bx[3] - oy]), sig = fine.map(f => f.join()).sort().join(';');
    if (sig !== v.baseSig) { v.baseSig = sig; v.sheet.geometry.setIndex(new THREE.BufferAttribute(sheetIndex(m.d, m.cell || 1, fine).idx, 1)); }
    v.tileQ = need.sort((a, q) => a.far / a.c - q.far / q.c); // near and coarse first
    $('v3dLod').textContent = 'Loading detail… ' + need.length; $('v3dLod').hidden = !need.length;
    while (need.length && (v.workers || 0) < 3) loadTiles(); // three at a time: mostly waiting on the network
  }
  async function loadTiles() {
    const v = view, m = model; v.workers = (v.workers || 0) + 1; v.tileBusy = true;
    try {
      while (v.tileQ.length && m === model) {
        const q = v.tileQ.shift(); if (v.tiles.has(q.k)) continue;
        const t = { k: q.k, c: q.c, bx: q.bx, done: false, used: v.lodAt, on: false }; v.tiles.set(q.k, t);
        let d; try { d = await m.refine(q.bx[0] - q.c, q.bx[1] - q.c, q.bx[2] + q.c, q.bx[3] + q.c, q.c); } catch (er) { console.warn(er); v.tiles.delete(q.k); break; }
        if (m !== model || !view.base) return;
        t.done = true;
        if (d && d.n) {
          const b = v.base, dx = d.ox - m.d.ox, dy = d.oy - m.d.oy, sh = shapes(d, q.c, b.mid, b.deep, dx, dy), cov = covered();
          if (q.c >= b.cell) sh.sheet.geometry.setIndex(new THREE.BufferAttribute(sheetIndex(d, q.c, [[cov[0] - d.ox, cov[1] - d.oy, cov[2] - d.ox, cov[3] - d.oy]]).idx, 1)); // the opening model has that part
          sh.pts.visible = sh.sheet.visible = false; v.group.add(sh.pts); v.group.add(sh.sheet);
          Object.assign(t, { pts: sh.pts, sheet: sh.sheet, d });
        }
        if (v.tiles.size > KEEP) { // let the least lately used go
          const old = [...v.tiles.values()].filter(o => o.done && !o.on && o.used < v.lodAt).sort((a, c) => a.used - c.used); // never one this view still wants
          for (const o of old.slice(0, v.tiles.size - KEEP)) { freeTile(o); v.tiles.delete(o.k); }
        }
        lod();
        if (v.workers > Math.max(1, v.tileQ.length)) break;
      }
    } finally { v.workers--; v.tileBusy = v.workers > 0; }
  }
  function build() {
    stopSwim();
    const d = model.d, v = view, cell = model.cell || 1;
    lodRun++; dropTiles(); $('v3dLod').hidden = true;
    for (const k of ['pts', 'sheet', 'sea']) if (v[k]) { v.group.remove(v[k]); v[k].geometry.dispose(); v[k].material.dispose(); v[k] = null; }
    let lo = Infinity, hi = -Infinity; for (let k = 0; k < d.n; k++) { if (d.H[k] < lo) lo = d.H[k]; if (d.H[k] > hi) hi = d.H[k]; }
    const mid = (lo + hi) / 2; // heights about the middle, so Height × stretches up and down from there and the view stays put
    const auto = Math.max(1, -lo), last = Math.min(SCALES.length - 1, Math.max(1, SCALES.findIndex(q => q >= auto)) + 2); // two steps past the deepest: the tiles round it may go deeper
    if (v3.scale > last) v3.scale = 0;
    $('v3dDeep').max = last; $('v3dDeep').value = v3.scale;
    const deep = SCALES[v3.scale] || auto, sh = shapes(d, cell, mid, deep, 0, 0);
    v.pts = sh.pts; v.sheet = sh.sheet; v.group.add(v.pts); v.group.add(v.sheet); v.group.scale.y = v3.exag;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < d.n; k++) { if (d.X[k] < x0) x0 = d.X[k]; if (d.X[k] > x1) x1 = d.X[k]; if (d.Y[k] < y0) y0 = d.Y[k]; if (d.Y[k] > y1) y1 = d.Y[k]; }
    CONT.uMid.value = mid;
    v.base = { mid, deep, auto, lo, hi, x0, y0, x1, y1, cell };
    dropFlags();
    if (model.marks && model.marks.length) {
      v.flags = [];
      for (const mk of model.marks) {
        const [X, Y] = toNztm(mk.lon, mk.lat), x = X - d.ox, y = Y - d.oy;
        let best = -1, bd = Infinity; for (let k = 0; k < d.n; k++) { const q = (d.X[k] - x) ** 2 + (d.Y[k] - y) ** 2; if (q < bd) { bd = q; best = k; } }
        if (best < 0 || bd > (cell * 3) ** 2) continue; // not in this model
        const f = flag(mk.label); f.userData.x = x; f.userData.y = d.H[best] - mid; f.userData.z = -y;
        v.scene.add(f); v.flags.push(f);
      }
    }
    show();
    if (lo < 0) { // the sea surface, faint, at mean sea level
      const e = model.extent, sw = e ? e[2] - e[0] : model.w, shh = e ? e[3] - e[1] : model.h;
      v.sea = new THREE.Mesh(new THREE.PlaneGeometry(sw, shh), new THREE.MeshBasicMaterial({ color: 0x5fb0cf, transparent: true, opacity: .12, side: THREE.DoubleSide, depthWrite: false }));
      v.sea.rotation.x = -Math.PI / 2; v.sea.position.set(e ? (e[0] + e[2]) / 2 - d.ox : 0, -mid, e ? -((e[1] + e[3]) / 2 - d.oy) : 0); v.group.add(v.sea);
    }
    const span = Math.max(model.w, model.h, 10);
    v.camera.near = span / 1000; v.camera.far = Math.max(span, model.extent ? Math.max(model.extent[2] - model.extent[0], model.extent[3] - model.extent[1]) : 0) * 20; v.camera.updateProjectionMatrix();
    v.camera.position.set(0, span * .55, span * .85);
    v.controls.target.set(0, 0, 0); v.controls.update();
    contours(); key();
    $('v3dFoot').textContent = model.foot || '';
    $('v3dTitle').textContent = model.title || 'The seabed in 3D';
    $('v3dSwim').hidden = !(lo < -SWIM.min);
    view.d = d; built = true;
  }
  function key() {
    const d = model.d, { deep, lo, hi } = view.base;
    $('v3dDeepVal').textContent = v3.scale ? SCALES[v3.scale] + ' m' : 'Auto';
    const offshore = d.K && d.K.some(q => q === 2);
    const g = '<span class="ramp" style="background:linear-gradient(90deg,' + [0, .25, .5, .75, 1].map(t => { const i = Math.round(t * 256) * 3; return 'rgb(' + RAMP[i] + ',' + RAMP[i + 1] + ',' + RAMP[i + 2] + ')'; }).join(',') + ')"></span>';
    $('v3dKey').innerHTML = '<span>Depth: 0 m</span>' + g + '<span>' + (v3.scale ? deep + ' m' + (deep < -lo ? '+' : '') : deep.toFixed(1) + ' m') + '</span>' + (offshore ? '<span><i style="background:#9fb3c0"></i>paler: the offshore grid, a depth every 400 m or so</span>' : '') +
      (hi >= 0 ? '<span><i style="background:#9e8c73"></i>above NZVD2016 (about mean sea level)</span>' : '') + (lo < 0 ? '<span><i style="background:#5fb0cf;opacity:.5"></i>zero: NZVD2016 (about mean sea level)</span>' : '');
  }
  function show() { // Sheet or Points
    document.querySelectorAll('[data-draw]').forEach(b => { b.classList.toggle('on', b.dataset.draw === v3.draw); b.setAttribute('aria-pressed', b.dataset.draw === v3.draw); });
    $('v3dSize').parentElement.style.display = v3.draw === 'points' ? '' : 'none';
    $('v3dContL').style.display = v3.draw === 'sheet' ? '' : 'none'; // they're drawn on the sheet
    if (!view) return;
    if (view.pts) view.pts.visible = v3.draw === 'points';
    if (view.sheet) view.sheet.visible = v3.draw === 'sheet';
    if (view.tiles) for (const t of view.tiles.values()) if (t.sheet) { t.pts.visible = t.on && v3.draw === 'points'; t.sheet.visible = t.on && v3.draw === 'sheet'; }
  }
  function pick(ev) {
    const box = $('v3dInfo'), v = view, d = v && v.d;
    if (!d || !v.pts) return;
    const rect = v.renderer.domElement.getBoundingClientRect(), rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((ev.clientX - rect.left) / rect.width * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1), v.camera);
    const dist = v.camera.position.distanceTo(v.controls.target), mpp = dist * 2 * Math.tan(v.camera.fov * Math.PI / 360) / rect.height;
    rc.params.Points.threshold = Math.max(0.3 * (model.cell || 1), 4 * mpp);
    const sheet = v3.draw === 'sheet', objs = sheet ? [v.sheet] : [v.pts];
    if (v.tiles) for (const t of v.tiles.values()) if (t.sheet && t.on) objs.push(sheet ? t.sheet : t.pts);
    const hit = rc.intersectObjects(objs, false)[0];
    if (!hit) { box.hidden = true; return; }
    let k = hit.index; const obj = hit.object, dd = obj.userData.d || d;
    if (sheet) { // the corner of the triangle nearest where it was clicked
      const p = obj.worldToLocal(hit.point.clone()), pos = obj.geometry.getAttribute('position');
      const far = (i) => Math.hypot(pos.getX(i) - p.x, pos.getY(i) - p.y, pos.getZ(i) - p.z);
      k = [hit.face.a, hit.face.b, hit.face.c].reduce((best, i) => far(i) < far(best) ? i : best);
    }
    const h = dd.H[k], q = toLonLat(dd.X[k] + dd.ox, dd.Y[k] + dd.oy), src = dd.K ? dd.K[k] : 0;
    box.innerHTML = '<button type="button" class="v3d-info-x" aria-label="Close">✕</button><b>' +
      (h < 0 ? (src === 2 ? '≈ ' + Math.round(-h) : (-h).toFixed(1)) + ' m deep' : h.toFixed(1) + ' m above NZVD2016') + '</b><br>' +
      (src === 2 ? 'Offshore grid, a depth every 400 m or so<br>' : src === 1 ? 'Land LiDAR<br>' : '') + ddm(q[1], 'N', 'S') + ', ' + ddm(q[0], 'E', 'W');
    box.hidden = false;
    const vr = $('v3dView').getBoundingClientRect();
    let x = ev.clientX - vr.left + 12, y = ev.clientY - vr.top + 12;
    if (x + box.offsetWidth > vr.width - 8) x = Math.max(8, ev.clientX - vr.left - box.offsetWidth - 12);
    if (y + box.offsetHeight > vr.height - 8) y = Math.max(8, vr.height - box.offsetHeight - 8);
    box.style.left = x + 'px'; box.style.top = y + 'px';
  }
  /* ---------- Swim: the camera at the sea surface, as in a game; down while the dive key is held, back up when it's let go ---------- */
  // Metres and seconds. eye: above the sea at the surface; clear: above the seabed; min: the shallowest water to swim in; see: how far you see underwater
  const SWIM = { eye: .35, clear: .8, min: .5, speed: 5, fast: 15, dive: 4, diveFast: 10, see: 70 };
  let swim = null; // { x, z: in the view's frame; h: the eye's height (NZVD2016); yaw, pitch; vx, vz, vh; was: the orbit camera to go back to }
  const held = new Set(), stick = { x: 0, y: 0 };
  const MOVES = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r', Space: 'dive', KeyC: 'dive', ShiftLeft: 'fast', ShiftRight: 'fast' };
  const letGo = () => { held.clear(); stick.x = stick.y = 0; const k = $('v3dStick'); if (k) k.firstChild.style.transform = ''; };
  function background() { if (view) view.renderer.setClearColor(view.scene.fog ? view.scene.fog.color : v3.dark ? 0x000000 : swim ? 0xc4dfec : 0xdfe6ea); }
  const grids = new WeakMap(); // each set of points as a grid, to look a height up in
  function gridOf(d, cell) {
    let g = grids.get(d); if (g) return g;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < d.n; k++) { if (d.X[k] < x0) x0 = d.X[k]; if (d.X[k] > x1) x1 = d.X[k]; if (d.Y[k] < y0) y0 = d.Y[k]; if (d.Y[k] > y1) y1 = d.Y[k]; }
    const W = Math.round((x1 - x0) / cell) + 1, Hh = Math.round((y1 - y0) / cell) + 1, at = new Int32Array(W * Hh).fill(-1);
    for (let k = 0; k < d.n; k++) at[Math.round((d.Y[k] - y0) / cell) * W + Math.round((d.X[k] - x0) / cell)] = k;
    grids.set(d, g = { x0, y0, W, Hh, at, cell }); return g;
  }
  function heightIn(d, cell, X, Y) { // between the four points round it, or those of them there are; [height, source] or null
    const g = gridOf(d, cell), fx = (X - g.x0) / cell, fy = (Y - g.y0) / cell, c = Math.floor(fx), r = Math.floor(fy);
    let sum = 0, w = 0, src = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      if (c + i < 0 || r + j < 0 || c + i >= g.W || r + j >= g.Hh) continue;
      const k = g.at[(r + j) * g.W + c + i]; if (k < 0) continue;
      const q = Math.abs(1 - i - (fx - c)) * Math.abs(1 - j - (fy - r)); sum += q * d.H[k]; w += q; if (d.K && d.K[k] === 2) src = 2;
    }
    return w > 1e-6 ? [sum / w, src] : null;
  }
  function ground(x, z) { // the ground as it's drawn here: the finest tile showing, else the opening model
    const m = model, E = x + m.d.ox, N = -z + m.d.oy; let best = null;
    for (const t of view.tiles.values()) if (t.on && t.d && E >= t.bx[0] && E <= t.bx[2] && N >= t.bx[1] && N <= t.bx[3] && (!best || t.c < best.c)) best = t;
    return (best && heightIn(best.d, best.c, E - best.d.ox, N - best.d.oy)) || heightIn(m.d, m.cell || 1, x, -z);
  }
  /* The water's surface while swimming: ripples worked out in the shader, no picture to load. From above, clear looking down and
     more like the sky towards the horizon, with glints of sun; from below, bright overhead and fading into the blue. */
  function waterMesh() {
    const m = new THREE.ShaderMaterial({
      transparent: true, side: THREE.DoubleSide, depthWrite: false, extensions: { derivatives: true },
      uniforms: { uT: { value: 0 }, uFog: { value: new THREE.Color() }, uSky: { value: new THREE.Color() }, uSee: { value: SWIM.see }, uUnder: { value: 0 } },
      vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `
        uniform float uT, uSee, uUnder; uniform vec3 uFog, uSky; varying vec3 vW;
        vec2 slope = vec2(0.);
        void wave(vec2 p, float px, float a, float len, float steep) { // one train of ripples, gone once it's finer than the pixels
          vec2 d = vec2(cos(a), sin(a)); float k = 6.2832 / len;
          slope += d * cos(dot(p, d) * k + uT * sqrt(9.8 * k)) * steep * (1. - smoothstep(.15, .5, px / len));
        }
        void main() {
          vec2 p = vW.xz; float px = max(length(dFdx(p)), length(dFdy(p)));
          p += .35 * vec2(sin(p.y * .9 + uT * .5), sin(p.x * .8 - uT * .4)) + 1.6 * vec2(sin(p.y * .13), sin(p.x * .11)); // bent, so they don't line up in rows
          wave(p, px, .5, 9., .07); wave(p, px, 1.3, 5.3, .07); wave(p, px, -.3, 3.1, .08); wave(p, px, 2.1, 1.9, .08); wave(p, px, .9, 1.1, .08); wave(p, px, -1.1, .63, .07);
          vec3 n = normalize(vec3(-slope.x, 1., -slope.y)), v = normalize(cameraPosition - vW);
          float dist = length(cameraPosition - vW); vec3 c; float a;
          if (uUnder < .5) {
            float f = pow(1. - clamp(dot(n, v), 0., 1.), 4.), glint = pow(max(dot(reflect(-v, n), normalize(vec3(-1., 1.4, -1.))), 0.), 260.);
            c = mix(vec3(.10, .40, .52), uSky, clamp(f * 1.1, 0., .85)) + dot(slope, vec2(-.6, -.6)) * 1.1;
            a = mix(.34, .93, clamp(f * 1.5, 0., 1.)) + abs(slope.x + slope.y) * .6;
            c += glint * .8; a += glint;
          } else {
            float up = clamp(dot(-n, v), 0., 1.), net = smoothstep(.10, .0, abs(slope.x + slope.y * .7)); // the bright net light makes on it
            c = mix(uFog * 1.15, vec3(.80, .95, .98), smoothstep(.25, .95, up) * .75) + net * .16 + dot(slope, vec2(.5, .5)) * .5;
            c = mix(c, uFog, smoothstep(uSee * .25, uSee, dist)); a = .9;
          }
          gl_FragColor = vec4(c, clamp(a, 0., 1.));
        }` });
    const w = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m); w.rotation.x = -Math.PI / 2; w.renderOrder = 5; return w;
  }
  function startSwim(at) { // at: { lat, lon } to start there, else the middle of the view
    const v = view; if (!v || !v.base || swim) return;
    // In the water nearest the middle of the view, over LiDAR if there's any, facing the way the view faces
    const d = model.d, q0 = at && toNztm(at.lon, at.lat), t = q0 ? { x: q0[0] - d.ox, z: -(q0[1] - d.oy) } : v.controls.target, dir = v.camera.getWorldDirection(new THREE.Vector3());
    let best = -1, bd = Infinity;
    for (const [deep, fine] of at ? [[SWIM.min, false]] : [[2, true], [2, false], [SWIM.min, false]]) { if (best < 0) for (let k = 0; k < d.n; k++) if (d.H[k] < -deep && !(fine && d.K && d.K[k] === 2)) { const q = (d.X[k] - t.x) ** 2 + (-d.Y[k] - t.z) ** 2; if (q < bd) { bd = q; best = k; } } }
    if (best < 0) return;
    const c = v.camera, g0 = at && ground(t.x, t.z), here = g0 && g0[0] <= -SWIM.min; // the very spot, if it's deep enough
    swim = { x: here ? t.x : d.X[best], z: here ? t.z : -d.Y[best], h: SWIM.eye, yaw: Math.atan2(-dir.x, -dir.z), pitch: -.12, vx: 0, vz: 0, vh: 0, at: performance.now(), lod: 0, hud: 0,
      was: { pos: c.position.clone(), target: v.controls.target.clone(), fov: c.fov, near: c.near } };
    v.controls.enabled = false; c.fov = 70; c.near = .1; c.updateProjectionMatrix();
    v.water = waterMesh(); v.water.scale.setScalar(Math.min(4e4, c.far)); v.scene.add(v.water); if (v.sea) v.sea.visible = false;
    letGo(); $('v3dInfo').hidden = true; $('v3dHud').hidden = false; $('v3d').classList.add('swimming');
    $('v3dSwim').textContent = 'Stop swimming'; $('v3dSwim').blur();
    if (matchMedia('(hover: hover) and (pointer: fine)').matches) lockMouse();
  }
  function stopSwim() {
    if (!swim) return;
    const v = view, c = v.camera, w = swim.was; swim = null; letGo();
    if (document.pointerLockElement === v.renderer.domElement) document.exitPointerLock();
    c.position.copy(w.pos); c.fov = w.fov; c.near = w.near; c.updateProjectionMatrix();
    v.controls.target.copy(w.target); v.controls.enabled = true; v.controls.update();
    v.scene.fog = null; if (v.sea) v.sea.visible = true; background();
    v.scene.remove(v.water); v.water.geometry.dispose(); v.water.material.dispose(); v.water = null;
    $('v3dHud').hidden = true; $('v3d').classList.remove('swimming'); $('v3dSwim').textContent = 'Swim';
    lodSoon();
  }
  function swimStep() {
    const v = view, s = swim, b = v.base, now = performance.now(), dt = Math.min(.1, (now - s.at) / 1000); s.at = now;
    const on = (k) => held.has(k) ? 1 : 0, fast = on('fast') || Math.hypot(stick.x, stick.y) > .95;
    let f = on('f') - on('b') - stick.y, r = on('r') - on('l') + stick.x; const len = Math.hypot(f, r); if (len > 1) { f /= len; r /= len; }
    const sp = fast ? SWIM.fast : SWIM.speed, sin = Math.sin(s.yaw), cos = Math.cos(s.yaw), ease = 1 - Math.exp(-dt * 6);
    s.vx += ((-sin * f + cos * r) * sp - s.vx) * ease; s.vz += ((-cos * f - sin * r) * sp - s.vz) * ease;
    // Stay in the water and on the map: the shore stops you, and you slide along it
    const e = model.extent, o = model.d, X0 = e ? e[0] - o.ox : b.x0, X1 = e ? e[2] - o.ox : b.x1, Y0 = e ? e[1] - o.oy : b.y0, Y1 = e ? e[3] - o.oy : b.y1;
    const free = (x, z) => { if (x < X0 || x > X1 || -z < Y0 || -z > Y1) return false; const g = ground(x, z); return g ? g[0] <= -SWIM.min : !model.swimIn || model.swimIn(x + o.ox, -z + o.oy); };
    const nx = s.x + s.vx * dt, nz = s.z + s.vz * dt;
    if (free(nx, nz)) { s.x = nx; s.z = nz; } else if (free(nx, s.z)) { s.x = nx; s.vz = 0; } else if (free(s.x, nz)) { s.z = nz; s.vx = 0; } else s.vx = s.vz = 0;
    const g = ground(s.x, s.z), floor = Math.min(SWIM.eye, g ? g[0] + SWIM.clear : b.lo), down = on('dive'), vd = on('fast') ? SWIM.diveFast : SWIM.dive;
    s.vh += ((down ? -vd : vd) - s.vh) * ease; s.h += s.vh * dt;
    if (s.h <= floor) { s.h = floor; s.vh = Math.max(0, s.vh); }
    if (s.h >= SWIM.eye) { s.h = SWIM.eye; s.vh = Math.min(0, s.vh); }
    const c = v.camera, y = s.h > 0 ? -b.mid * v3.exag + s.h : (s.h - b.mid) * v3.exag, cp = Math.cos(s.pitch);
    c.position.set(s.x, y, s.z);
    v.controls.target.set(s.x - sin * cp * 10, y + Math.sin(s.pitch) * 10, s.z - cos * cp * 10); c.lookAt(v.controls.target);
    // Underwater: blue closing in, darker with depth; above, a surface you can see
    if (s.h < 0) {
      if (!v.scene.fog) v.scene.fog = new THREE.Fog(0, 1, SWIM.see);
      v.scene.fog.color.setHex(0x3f9dba).lerp(new THREE.Color(0x0c3348), Math.min(1, -s.h / 30));
    } else v.scene.fog = null;
    background();
    const u = v.water.material.uniforms; v.water.position.set(s.x, -b.mid * v3.exag, s.z);
    u.uT.value = now / 1000 % 3600; u.uUnder.value = s.h < 0 ? 1 : 0; v.renderer.getClearColor(u.uSky.value); if (v.scene.fog) u.uFog.value.copy(v.scene.fog.color);
    if (now - s.lod > 700) { s.lod = now; lod(); } // finer ground as you go, not only once you stop
    if (now - s.hud > 100) {
      s.hud = now;
      $('v3dDepth').innerHTML = '<b>' + (s.h < 0 ? (-s.h).toFixed(1) + ' m down' : 'At the surface') + '</b>' + (g ? ' · seabed ' + (g[1] === 2 ? '≈ ' + Math.round(-g[0]) : (-g[0]).toFixed(1)) + ' m' : ' · no reading here');
    }
  }
  function lockMouse() { const el = view.renderer.domElement; if (!el.requestPointerLock) return; try { const p = el.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) {} } // refused: dragging still looks round
  function swimControls(el) {
    $('v3dSwim').onclick = () => swim ? stopSwim() : startSwim(model.dive);
    const key = (ev) => {
      const k = MOVES[ev.code]; if (!swim || !k) return;
      if (ev.type === 'keyup') { held.delete(k); ev.preventDefault(); return; }
      if (ev.ctrlKey || ev.metaKey || ev.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName)) return;
      held.add(k); ev.preventDefault();
    };
    document.addEventListener('keydown', key); document.addEventListener('keyup', key);
    window.addEventListener('blur', letGo); document.addEventListener('visibilitychange', letGo);
    el.querySelector('.v3d-bar').addEventListener('change', () => { if (swim && document.activeElement) document.activeElement.blur(); }); // the keys go back to swimming
    const dive = $('v3dDive'), st = $('v3dStick');
    dive.addEventListener('pointerdown', ev => { dive.setPointerCapture(ev.pointerId); held.add('dive'); ev.preventDefault(); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) dive.addEventListener(t, () => held.delete('dive'));
    dive.addEventListener('contextmenu', ev => ev.preventDefault());
    const move = (ev) => {
      const q = st.getBoundingClientRect(), R = q.width / 2; let x = (ev.clientX - q.left) / R - 1, y = (ev.clientY - q.top) / R - 1; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
      stick.x = x; stick.y = y; st.firstChild.style.transform = 'translate(' + x * R * .6 + 'px,' + y * R * .6 + 'px)';
    };
    st.addEventListener('pointerdown', ev => { st.setPointerCapture(ev.pointerId); move(ev); ev.preventDefault(); });
    st.addEventListener('pointermove', ev => { if (st.hasPointerCapture(ev.pointerId)) move(ev); });
    for (const t of ['pointerup', 'pointercancel']) st.addEventListener(t, () => { stick.x = stick.y = 0; st.firstChild.style.transform = ''; });
  }
  function swimLook(cv) { // the mouse when it's locked, else a drag (mouse or finger)
    let drag = null;
    const turn = (dx, dy, k) => { swim.yaw -= dx * k; swim.pitch = Math.max(-1.5, Math.min(1.5, swim.pitch - dy * k)); };
    cv.addEventListener('pointerdown', ev => { if (swim && !drag) { drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, far: 0 }; if (document.pointerLockElement !== cv) try { cv.setPointerCapture(ev.pointerId); } catch (e) {} } });
    cv.addEventListener('pointermove', ev => {
      if (!swim) return;
      if (document.pointerLockElement === cv) { turn(ev.movementX, ev.movementY, .0022); return; }
      if (!drag || ev.pointerId !== drag.id) return;
      const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y; drag.x = ev.clientX; drag.y = ev.clientY; drag.far += Math.hypot(dx, dy); turn(-dx, -dy, .004); // the scene follows the drag
    });
    for (const t of ['pointerup', 'pointercancel']) cv.addEventListener(t, ev => {
      if (!drag || ev.pointerId !== drag.id) return;
      const click = t === 'pointerup' && drag.far < 5 && ev.pointerType === 'mouse'; drag = null;
      if (click && swim && document.pointerLockElement !== cv) lockMouse();
    });
  }
  async function open3d(m) {
    if (!m || !m.d || !m.d.n) return;
    dialog();
    if (m !== model) { model = m; built = false; }
    const el = $('v3d'), box = $('v3dView');
    el.hidden = false; $('v3dDark').checked = v3.dark; $('v3dExag').value = v3.exag; $('v3dExagVal').textContent = v3.exag.toFixed(1) + '×'; $('v3dSize').value = v3.size; $('v3dSizeVal').textContent = v3.size; show();
    const my = ++viewRun;
    msg('Loading the 3D viewer…');
    try { await threeLibs(); } catch (e) { msg('Couldn’t load the 3D viewer: ' + e.message); return; }
    if (el.hidden || my !== viewRun) return;
    if (!view) {
      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
      const scene = new THREE.Scene(), group = new THREE.Group(); scene.add(group);
      // Light for the sheet: from the north-west and above, like the map's relief, with a soft fill from the sky
      scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, .75));
      const sun = new THREE.DirectionalLight(0xffffff, .7); sun.position.set(-1, 1.4, -1); scene.add(sun);
      const camera = new THREE.PerspectiveCamera(40, 1, 1, 1e5), controls = new THREE.OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.addEventListener('change', () => lodSoon());
      view = { renderer, scene, group, camera, controls, pts: null, sheet: null, sea: null, base: null, tiles: new Map(), tileQ: [], baseSig: '', d: null, raf: 0 };
      new ResizeObserver(() => { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }).observe(box);
      box.insertBefore(renderer.domElement, $('v3dMsg'));
      let down = null;
      renderer.domElement.addEventListener('pointerdown', ev => { down = [ev.clientX, ev.clientY]; });
      renderer.domElement.addEventListener('pointerup', ev => { if (!down || ev.button !== 0 || Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 5) return; down = null; if (!swim) pick(ev); });
      swimLook(renderer.domElement);
    }
    background();
    if (!built) { msg('Building the seabed…'); await new Promise(ok => setTimeout(ok, 30)); if (my !== viewRun) return; build(); }
    msg('');
    if (model.dive) startSwim(model.dive);
    cancelAnimationFrame(view.raf);
    const tick = () => { view.raf = requestAnimationFrame(tick); if (swim) swimStep(); else view.controls.update(); placeFlags(); view.renderer.render(view.scene, view.camera); };
    tick();
  }
  function close3d() { if (!$('v3d')) return; stopSwim(); $('v3dInfo').hidden = true; clearTimeout(lodWait); $('v3d').hidden = true; viewRun++; if (view) cancelAnimationFrame(view.raf); }
  function drop3d() { // new data: the old shapes leave the graphics memory
    close3d(); model = null; built = false; lodRun++; dropFlags(); dropTiles();
    if (view) for (const k of ['pts', 'sheet', 'sea']) if (view[k]) { view.group.remove(view[k]); view[k].geometry.dispose(); view[k].material.dispose(); view[k] = null; }
    if (view) view.d = null;
  }
  Object.assign(window, { open3d, close3d, drop3d, view3d: () => view });
})();
