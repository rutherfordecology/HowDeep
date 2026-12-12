/* HowDeep's 3D view of the seabed (after HowTall?'s), shared by web/ and the place pages under it.

   open3d(model) shows it, building the dialog the first time. model:
     d:     { n, X, Y, H, ox, oy, K }  n points; X, Y metres east and north of (ox, oy) in NZTM; H height (m, negative under
            water); K, if given, where each height came from: 0 coastal LiDAR, 1 land LiDAR, 2 the offshore grid
     cell:  metres between neighbouring points (1 for the 1 m LiDAR)
     w, h:  the width and height of the area, metres, for the sea surface and the camera
     title, foot: text for the bar and the foot
   drop3d() frees the graphics memory when the data changes; close3d() shuts the view.
   Needs depth-core.js (RAMP, ddm, toLonLat, $) and howdeep.css (.v3d). */
(() => {
  const THREE_JS = 'https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js';
  const ORBIT_JS = 'https://cdn.jsdelivr.net/npm/three@0.147.0/examples/js/controls/OrbitControls.js';
  const v3 = { exag: 1, size: 2, dark: false, draw: 'sheet' };
  try { v3.dark = localStorage.getItem('howdeep.web.dark') === '1'; v3.size = Number(localStorage.getItem('howdeep.web.size')) || 2; v3.draw = localStorage.getItem('howdeep.web.draw') === 'points' ? 'points' : 'sheet'; } catch (e) {}
  const script = (u) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = u; s.onload = ok; s.onerror = () => no(new Error('couldn’t load ' + u.split('/').pop())); document.head.appendChild(s); });
  let threeP = null;
  const threeLibs = () => threeP || (threeP = (window.THREE ? Promise.resolve() : script(THREE_JS)).then(() => THREE.OrbitControls ? null : script(ORBIT_JS)).catch(e => { threeP = null; throw e; }));
  let view = null, viewRun = 0, model = null, built = false;
  const LAND = [0.62, 0.55, 0.45], GREY = [0.80, 0.82, 0.84];

  function dialog() {
    if ($('v3d')) return;
    const el = document.createElement('div');
    el.className = 'v3d'; el.id = 'v3d'; el.hidden = true; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'The seabed in 3D');
    el.innerHTML = '<div class="v3d-bar"><div class="brand"><div class="brand-name">HowDeep <small style="opacity:.85">web</small></div></div>' +
      '<b id="v3dTitle">The seabed in 3D</b>' +
      '<span class="seg" role="group" aria-label="Draw as"><button type="button" data-draw="sheet" title="A solid surface, shaded as if lit from the north-west">Sheet</button><button type="button" data-draw="points" title="One point for each reading">Points</button></span>' +
      '<label>Height × <input type="range" id="v3dExag" min="1" max="10" step="0.1" value="1"><span id="v3dExagVal">1.0×</span></label>' +
      '<label>Points <input type="range" id="v3dSize" min="1" max="6" step="0.5" value="2"><span id="v3dSizeVal">2</span></label>' +
      '<label><input type="checkbox" id="v3dDark"> Dark</label><button class="btn" type="button" id="v3dClose">Close</button></div>' +
      '<div class="v3d-view" id="v3dView"><div class="v3d-msg" id="v3dMsg" hidden></div><div class="v3d-info" id="v3dInfo" hidden></div></div>' +
      '<div class="v3d-foot"><div class="v3d-key" id="v3dKey"></div><div id="v3dFoot"></div></div>';
    document.body.appendChild(el);
    $('v3dInfo').addEventListener('click', ev => { if (ev.target.closest('.v3d-info-x')) $('v3dInfo').hidden = true; });
    $('v3dClose').onclick = close3d;
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('v3d').hidden) close3d(); });
    $('v3dExag').oninput = (e) => { v3.exag = +e.target.value; $('v3dExagVal').textContent = v3.exag.toFixed(1) + '×'; if (view) view.group.scale.y = v3.exag; };
    $('v3dSize').oninput = (e) => { v3.size = +e.target.value; $('v3dSizeVal').textContent = v3.size; try { localStorage.setItem('howdeep.web.size', v3.size); } catch (er) {} if (view && view.pts) view.pts.material.size = v3.size; };
    $('v3dDark').onchange = (e) => { v3.dark = e.target.checked; try { localStorage.setItem('howdeep.web.dark', v3.dark ? '1' : '0'); } catch (er) {} if (view) view.renderer.setClearColor(v3.dark ? 0x000000 : 0xdfe6ea); };
    el.querySelectorAll('[data-draw]').forEach(b => b.onclick = () => { v3.draw = b.dataset.draw; try { localStorage.setItem('howdeep.web.draw', v3.draw); } catch (e) {} show(); });
  }
  const msg = (t) => { $('v3dMsg').hidden = !t; $('v3dMsg').textContent = t || ''; };

  function colours(d) {
    let deep = 1; for (let k = 0; k < d.n; k++) if (-d.H[k] > deep) deep = -d.H[k];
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
  function build() {
    const d = model.d, v = view, cell = model.cell || 1;
    for (const k of ['pts', 'sheet', 'sea']) if (v[k]) { v.group.remove(v[k]); v[k].geometry.dispose(); v[k].material.dispose(); v[k] = null; }
    let lo = Infinity, hi = -Infinity; for (let k = 0; k < d.n; k++) { if (d.H[k] < lo) lo = d.H[k]; if (d.H[k] > hi) hi = d.H[k]; }
    const mid = (lo + hi) / 2, P = new Float32Array(d.n * 3); // heights about the middle, so Height × stretches up and down from there and the view stays put
    for (let k = 0; k < d.n; k++) { P[k * 3] = d.X[k]; P[k * 3 + 1] = d.H[k] - mid; P[k * 3 + 2] = -d.Y[k]; } // x east, y up, z south
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    const { out, deep } = colours(d);
    geo.setAttribute('color', new THREE.BufferAttribute(out, 3));
    v.pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: v3.size, sizeAttenuation: false, vertexColors: true }));
    v.group.add(v.pts); v.group.scale.y = v3.exag;
    // The sheet: two triangles between each point and its neighbours east, south and south-east; a gap stays a hole
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < d.n; k++) { if (d.X[k] < x0) x0 = d.X[k]; if (d.X[k] > x1) x1 = d.X[k]; if (d.Y[k] < y0) y0 = d.Y[k]; if (d.Y[k] > y1) y1 = d.Y[k]; }
    const W = Math.round((x1 - x0) / cell) + 1, Hh = Math.round((y1 - y0) / cell) + 1, at = new Int32Array(W * Hh).fill(-1);
    for (let k = 0; k < d.n; k++) at[Math.round((d.Y[k] - y0) / cell) * W + Math.round((d.X[k] - x0) / cell)] = k;
    const idx = new Uint32Array(Math.min(d.n * 6, 6e7)); let m = 0;
    for (let r = 0; r + 1 < Hh; r++) for (let c = 0; c + 1 < W; c++) {
      const a = at[r * W + c], b = at[r * W + c + 1], e = at[(r + 1) * W + c], f = at[(r + 1) * W + c + 1];
      if (a < 0 || b < 0 || e < 0 || f < 0 || m + 6 > idx.length) continue;
      idx[m++] = a; idx[m++] = e; idx[m++] = b; idx[m++] = b; idx[m++] = e; idx[m++] = f;
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', geo.getAttribute('position')); sg.setAttribute('color', geo.getAttribute('color'));
    sg.setIndex(new THREE.BufferAttribute(idx.subarray(0, m), 1));
    sg.computeVertexNormals();
    v.sheet = new THREE.Mesh(sg, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    v.group.add(v.sheet);
    show();
    if (lo < 0) { // the sea surface, faint, at mean sea level
      v.sea = new THREE.Mesh(new THREE.PlaneGeometry(model.w, model.h), new THREE.MeshBasicMaterial({ color: 0x5fb0cf, transparent: true, opacity: .12, side: THREE.DoubleSide, depthWrite: false }));
      v.sea.rotation.x = -Math.PI / 2; v.sea.position.set(0, -mid, 0); v.group.add(v.sea);
    }
    const span = Math.max(model.w, model.h, 10);
    v.camera.near = span / 1000; v.camera.far = span * 20; v.camera.updateProjectionMatrix();
    v.camera.position.set(0, span * .55, span * .85);
    v.controls.target.set(0, 0, 0); v.controls.update();
    const offshore = d.K && d.K.some(q => q === 2);
    const g = '<span class="ramp" style="background:linear-gradient(90deg,' + [0, .25, .5, .75, 1].map(t => { const i = Math.round(t * 256) * 3; return 'rgb(' + RAMP[i] + ',' + RAMP[i + 1] + ',' + RAMP[i + 2] + ')'; }).join(',') + ')"></span>';
    $('v3dKey').innerHTML = '<span>Depth: 0 m</span>' + g + '<span>' + deep.toFixed(1) + ' m</span>' + (offshore ? '<span><i style="background:#9fb3c0"></i>paler: the offshore grid, a depth every 400 m or so</span>' : '') +
      (hi >= 0 ? '<span><i style="background:#9e8c73"></i>above mean sea level</span>' : '') + (lo < 0 ? '<span><i style="background:#5fb0cf;opacity:.5"></i>sea surface (mean sea level)</span>' : '');
    $('v3dFoot').textContent = model.foot || '';
    $('v3dTitle').textContent = model.title || 'The seabed in 3D';
    view.d = d; built = true;
  }
  function show() { // Sheet or Points
    document.querySelectorAll('[data-draw]').forEach(b => { b.classList.toggle('on', b.dataset.draw === v3.draw); b.setAttribute('aria-pressed', b.dataset.draw === v3.draw); });
    $('v3dSize').parentElement.style.display = v3.draw === 'points' ? '' : 'none';
    if (!view) return;
    if (view.pts) view.pts.visible = v3.draw === 'points';
    if (view.sheet) view.sheet.visible = v3.draw === 'sheet';
  }
  function pick(ev) {
    const box = $('v3dInfo'), v = view, d = v && v.d;
    if (!d || !v.pts) return;
    const rect = v.renderer.domElement.getBoundingClientRect(), rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((ev.clientX - rect.left) / rect.width * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1), v.camera);
    const dist = v.camera.position.distanceTo(v.controls.target), mpp = dist * 2 * Math.tan(v.camera.fov * Math.PI / 360) / rect.height;
    rc.params.Points.threshold = Math.max(0.3 * (model.cell || 1), 4 * mpp);
    const sheet = v3.draw === 'sheet' && v.sheet, hit = rc.intersectObject(sheet ? v.sheet : v.pts, false)[0];
    if (!hit) { box.hidden = true; return; }
    let k = hit.index;
    if (sheet) { // the corner of the triangle nearest where it was clicked
      const p = v.sheet.worldToLocal(hit.point.clone()), pos = v.sheet.geometry.getAttribute('position');
      const far = (i) => Math.hypot(pos.getX(i) - p.x, pos.getY(i) - p.y, pos.getZ(i) - p.z);
      k = [hit.face.a, hit.face.b, hit.face.c].reduce((best, i) => far(i) < far(best) ? i : best);
    }
    const h = d.H[k], q = toLonLat(d.X[k] + d.ox, d.Y[k] + d.oy), src = d.K ? d.K[k] : 0;
    box.innerHTML = '<button type="button" class="v3d-info-x" aria-label="Close">✕</button><b>' +
      (h < 0 ? (src === 2 ? '≈ ' + Math.round(-h) : (-h).toFixed(1)) + ' m deep' : h.toFixed(1) + ' m above mean sea level') + '</b><br>' +
      (src === 2 ? 'Offshore grid, a depth every 400 m or so<br>' : src === 1 ? 'Land LiDAR<br>' : '') + ddm(q[1], 'N', 'S') + ', ' + ddm(q[0], 'E', 'W');
    box.hidden = false;
    const vr = $('v3dView').getBoundingClientRect();
    let x = ev.clientX - vr.left + 12, y = ev.clientY - vr.top + 12;
    if (x + box.offsetWidth > vr.width - 8) x = Math.max(8, ev.clientX - vr.left - box.offsetWidth - 12);
    if (y + box.offsetHeight > vr.height - 8) y = Math.max(8, vr.height - box.offsetHeight - 8);
    box.style.left = x + 'px'; box.style.top = y + 'px';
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
      view = { renderer, scene, group, camera, controls, pts: null, sheet: null, sea: null, d: null, raf: 0 };
      new ResizeObserver(() => { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }).observe(box);
      box.insertBefore(renderer.domElement, $('v3dMsg'));
      let down = null;
      renderer.domElement.addEventListener('pointerdown', ev => { down = [ev.clientX, ev.clientY]; });
      renderer.domElement.addEventListener('pointerup', ev => { if (!down || ev.button !== 0 || Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 5) return; down = null; pick(ev); });
    }
    view.renderer.setClearColor(v3.dark ? 0x000000 : 0xdfe6ea);
    if (!built) { msg('Building the seabed…'); await new Promise(ok => setTimeout(ok, 30)); if (my !== viewRun) return; build(); }
    msg('');
    cancelAnimationFrame(view.raf);
    const tick = () => { view.raf = requestAnimationFrame(tick); view.controls.update(); view.renderer.render(view.scene, view.camera); };
    tick();
  }
  function close3d() { if (!$('v3d')) return; $('v3dInfo').hidden = true; $('v3d').hidden = true; viewRun++; if (view) cancelAnimationFrame(view.raf); }
  function drop3d() { // new data: the old shapes leave the graphics memory
    close3d(); model = null; built = false;
    if (view) for (const k of ['pts', 'sheet', 'sea']) if (view[k]) { view.group.remove(view[k]); view[k].geometry.dispose(); view[k].material.dispose(); view[k] = null; }
    if (view) view.d = null;
  }
  Object.assign(window, { open3d, close3d, drop3d, view3d: () => view });
})();
