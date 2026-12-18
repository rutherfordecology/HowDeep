/* Dive extras for swim mode (view3d.js): seaweed on the seabed, a splash going in and coming out, patches of choppy or murky sea,
   and music, only if you turn it on. Nothing is saved or loaded. */
window.DiveFX = (() => {
  const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // Patches, 0 calm and clear to 1 choppy or murky: slow waves over the view's metres, a few hundred metres across. CHOP is the same sum in the water shader
  const murk = (x, z) => sm(.25, .8, .5 + .3 * Math.sin(x * .0071 + 1.3) * Math.sin(z * .0083 - .4) + .2 * Math.sin((x + z) * .0043 + 2.1));
  /* The conditions, drifting as you dive, different each time: viz from 0 (bad, about 5 m) to 1 (clear, about 40 m), changing over
     several minutes; sun from 0 (overcast) to 1 (bright sun), as clouds come and go, a little quicker. Uneven, from sums of slow waves */
  const W0 = Math.random() * 1000;
  function weather(cloud = 0) { // cloud: how much more overcast a place is than most
    const t = performance.now() / 1000 + W0;
    return { viz: sm(.05, .75, .5 + .3 * Math.sin(t / 60) + .15 * Math.sin(t / 23 + 1.7) + .05 * Math.sin(t / 9)),
      sun: (1 - cloud) * sm(.2, .8, .5 + .3 * Math.sin(t / 37 + 2.4) + .18 * Math.sin(t / 14 + .6) + .05 * Math.sin(t / 5)) };
  }
  const chop = (x, z) => sm(.25, .8, .5 + .3 * Math.sin(x * .0062 - .7) * Math.sin(z * .0057 + 2.2) + .2 * Math.sin((x - z) * .0039 + .5));
  const CHOP = 'float chop(vec2 p) { return smoothstep(.25, .8, .5 + .3 * sin(p.x * .0062 - .7) * sin(p.y * .0057 + 2.2) + .2 * sin((p.x - p.y) * .0039 + .5)); }';
  /* Group icons in Occurd's line style (Rutherford Ecology's shared icons.js): a 24 grid, a 2 px round stroke, paths only so a canvas can draw them too.
     fish and bird are Occurd's own; the rest drawn to match */
  const ICONS = {
    fish: ['M3 12c3-4.5 9-4.5 12 0-3 4.5-9 4.5-12 0z', 'M15 12l6-4v8z', 'M6.5 11h.01'],
    bird: ['M16 7h.01', 'M3.4 18H12a8 8 0 0 0 8-8V7a4 4 0 0 0-7.28-2.3L2 20', 'M20 7h2', 'M6 13c1.5 1 3 1.5 4.5 1.5'],
    weed: ['M12 22c-2.5-3 2.5-5 0-8s2.5-5 0-8', 'M7 22c-2-2.5 2-4.5 0-7', 'M17 22c2-2.5-2-4.5 0-7'],
    shell: ['M12 21 3.5 10a9.5 9.5 0 0 1 17 0z', 'M12 21V5.5', 'M12 21 7.5 6.6', 'M12 21l4.5-14.4'],
    nudi: ['M2.5 17.5c2.5-3.5 6-4.5 9.5-4.5s7 1 9.5 4.5c-6 1.5-13 1.5-19 0z', 'M6 14.2 4.5 10', 'M8.5 13.4 8 9.5', 'M15 13.3l1-3 1.5 2.4 1.5-2 .5 3.4'],
    other: ['M6 14a6 4 0 1 0 12 0a6 4 0 1 0-12 0z', 'M6.5 12.5 3 10.5', 'M17.5 12.5l3.5-2', 'M7 16.8 4 19', 'M17 16.8l3 2.2', 'M8.5 10.6 7 6.5', 'M15.5 10.6 17 6.5', 'M5 5.5l2 1 1-2', 'M19 5.5l-2 1-1-2'],
    mammal: ['M3 19h14c2 0 4-1 4-2.5S19 14 17 14c-1 0-2-.8-2-2V9a4 4 0 0 0-8 0v3c0 4-2 5-4 7z', 'M10.5 8.5h.01', 'M13 18l3 2'],
  };
  const svg = (k, size) => '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[k] || []).map(d => '<path d="' + d + '"/>').join('') + '</svg>';
  const drawIcon = (g, k, x, y, size, col) => { g.save(); g.translate(x - size / 2, y - size / 2); g.scale(size / 24, size / 24); g.strokeStyle = col; g.lineWidth = 2.4; g.lineCap = g.lineJoin = 'round'; for (const d of ICONS[k] || []) g.stroke(new Path2D(d)); g.restore(); };
  const hash = (i, j, k) => { const h = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return h - Math.floor(h); };

  /* Seaweed, from what's been recorded in the reserve. Kelp, Ecklonia radiata: a stiff stalk, then a flat frond with side blades along it, in sections that bend in a wave travelling up
     the plant, so the tips snake about more than the base. One plant is 1 tall (y 0 to 1) and set to size and place per copy */
  function build(THREE, draw) { // a plant's shape from the ribbons draw(strip, range) lays out
    const P = [], C = [], I = [], T = []; // T: across the ribbon, -1 to 1, and along it
    const strip = (pts, wid, side, shade) => { // a ribbon through pts, wid wide at each, across side(i)
      const o = P.length / 3;
      pts.forEach((c, i) => { const [sx, sy, sz] = side(i), w = wid[i] / 2, sh = shade(i / (pts.length - 1));
        P.push(c[0] - sx * w, c[1] - sy * w, c[2] - sz * w, c[0] + sx * w, c[1] + sy * w, c[2] + sz * w); C.push(sh, sh * .96, sh * .9, sh, sh * .96, sh * .9); const t = i / (pts.length - 1); T.push(-1, t, 1, t); });
      for (let i = 0; i < pts.length - 1; i++) { const v = o + i * 2; I.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
    };
    const range = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
    draw(strip, range);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I);
    g.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2)); g.computeVertexNormals(); return g;
  }
  function kelpShape(THREE) { return build(THREE, (strip, range) => {
    // the stalk: two narrow ribbons crossed, dark
    const stalk = range(5, t => [0, t * .42, 0]), sw = range(5, t => .03 - t * .01);
    strip(stalk, sw, () => [1, 0, 0], t => .45 + t * .1); strip(stalk, sw, () => [0, 0, 1], t => .45 + t * .1);
    // the middle of the frond, wavy along its edges
    strip(range(12, t => [0, .4 + t * .6, Math.sin(t * 28) * .012]), range(12, t => .03 + .1 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.1)), .6)), () => [1, 0, 0], t => .7 + t * .3);
    // side blades, in pairs, longest midway, angled up and a little out of the frond's plane
    for (let j = 0; j < 7; j++) for (const sd of [-1, 1]) {
      const y0 = .5 + j * .068, L = .26 * (1 - Math.abs(j - 2.5) / 5.5), dx = sd, dy = .45, n = Math.hypot(dx, dy), ux = dx / n, uy = dy / n, zt = (j % 2 ? .06 : -.06) * sd;
      strip(range(5, t => [sd * .035 + ux * L * t, y0 + uy * L * t, zt * t + Math.sin(t * 14 + j) * .01]), range(5, t => .012 + .05 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.05)), .5)), () => [-uy, ux, 0], t => .8 + t * .35);
    }
  }); }
  /* The other seaweeds, drawn the same way, each 1 tall. Bush: Carpophyllum, Sargassum and their kind, stems from one holdfast with
     small blades all along. Strap: Lessonia and bull kelp, broad straps from a short stalk. Tall: giant kelp, Macrocystis, stipes to
     the surface with blades along them (set to the water's depth). Tuft: low turfs of red and coralline weed, or Codium. Sheet: sea
     lettuce, Ulva. Grass: seagrass, Zostera */
  const across = (a) => () => [-Math.sin(a), 0, Math.cos(a)];
  const bushShape = (THREE) => build(THREE, (strip, range) => {
    for (let s = 0; s < 7; s++) {
      const a = s * 1.05 + .3 * Math.sin(s * 3), lean = .12 + .08 * (s % 3), H = .7 + .3 * (s * .37 % 1), ca = Math.cos(a), sa = Math.sin(a);
      const at = (t) => [ca * lean * t + .03 * Math.sin(t * 9 + s), H * t, sa * lean * t + .03 * Math.cos(t * 7 + s)];
      strip(range(8, at), range(8, t => .03 * (1 - t * .5)), across(a), t => .55 + t * .4);
      for (let j = 1; j < 9; j++) for (const sd of [-1, 1]) { const b = at(j / 9.5);
        strip(range(2, u => [b[0] - sd * sa * .09 * u, b[1] + .05 * u, b[2] + sd * ca * .09 * u]), range(2, u => .035 * (1 - u * .6)), () => [ca, 0, sa], u => .7 + u * .3); }
    }
  });
  const strapShape = (THREE) => build(THREE, (strip, range) => {
    const stalk = range(3, t => [0, t * .2, 0]), sw = range(3, () => .04);
    strip(stalk, sw, () => [1, 0, 0], () => .45); strip(stalk, sw, () => [0, 0, 1], () => .45);
    for (let s = 0; s < 6; s++) { const a = s * 1.05 + .4 * Math.sin(s * 5), ca = Math.cos(a), sa = Math.sin(a);
      strip(range(10, t => [ca * (.04 + .3 * t * t), .18 + .8 * t * (.85 + .15 * (s % 2)), sa * (.04 + .3 * t * t) + Math.sin(t * 20 + s) * .01]),
        range(10, t => .02 + .1 * Math.sin(Math.PI * Math.min(1, .12 + t * .92))), across(a), t => .6 + t * .4); }
  });
  const tallShape = (THREE) => build(THREE, (strip, range) => {
    for (let s = 0; s < 3; s++) {
      const a = s * 2.1, at = (t) => [Math.cos(a) * .06 + .1 * Math.sin(t * 5 + s), t, Math.sin(a) * .06 + .1 * Math.cos(t * 4 + s)];
      strip(range(16, at), range(16, () => .012), () => [1, 0, 0], () => .5);
      for (let j = 1; j < 26; j++) { const b = at(j / 26), d = j * 2.4 + s, dx = Math.cos(d), dz = Math.sin(d);
        strip(range(3, u => [b[0] + dx * .32 * u, b[1] + .015 * u, b[2] + dz * .32 * u]), range(3, u => .02 + .07 * Math.sin(Math.PI * Math.min(1, .15 + u * .9))), () => [-dz, 0, dx], u => .7 + u * .3); }
    }
  });
  const tuftShape = (THREE) => build(THREE, (strip, range) => {
    for (let s = 0; s < 10; s++) { const a = s * 2.4, lean = .25 + .2 * (s % 3) / 2, H = .7 + .3 * (s * .61 % 1), ca = Math.cos(a), sa = Math.sin(a);
      strip(range(4, t => [ca * lean * t, H * t, sa * lean * t]), range(4, t => .12 * (1 - t * .6)), across(a), t => .65 + t * .35); }
  });
  const sheetShape = (THREE) => build(THREE, (strip, range) => {
    for (let s = 0; s < 4; s++) { const a = s * 1.6, ca = Math.cos(a), sa = Math.sin(a);
      strip(range(8, t => [ca * .3 * t, .9 * t, sa * .3 * t + .05 * Math.sin(t * 9 + s)]), range(8, t => .06 + .4 * Math.sin(Math.PI * Math.min(1, .1 + t))), across(a), t => .75 + t * .25); }
  });
  const grassShape = (THREE) => build(THREE, (strip, range) => {
    for (let s = 0; s < 8; s++) { const a = s * 2.4, lean = .08 + .1 * (s % 3), ca = Math.cos(a), sa = Math.sin(a);
      strip(range(6, t => [ca * lean * t * t, (.7 + .3 * (s * .43 % 1)) * t, sa * lean * t * t]), range(6, () => .05), across(a), t => .7 + t * .3); }
  });
  // Which shape and colours for a seaweed recorded in the reserve, by its genus. d: depths it grows at (m); h: its height (m)
  const RULES = [
    { re: /^Ecklonia/, shape: 'kelp', cols: [0x8a6420, 0x7a561c, 0x9a7428, 0x6e4c18, 0xa07a30], d: [1.2, 40], h: [.7, 1.6] },
    { re: /^Carpophyllum/, shape: 'bush', cols: [0x5a4416, 0x4a3812, 0x66501c], d: [1.2, 25], h: [.5, 1.4] },
    { re: /^(Sargassum|Cystophora|Landsburgia|Xiphophora|Marginariella|Halopteris|Zonaria|Dictyota|Glossophora|Hormosira|Carpomitra)/, shape: 'bush', cols: [0x8e6e24, 0x9c7c2c, 0x7a5e1e], d: [.8, 30], h: [.3, 1] },
    { re: /^Macrocystis/, shape: 'tall', cols: [0xa07e2c, 0x8e6c24, 0xb08a34], d: [3, 30] },
    { re: /^(Lessonia|Durvillaea|Undaria)/, shape: 'strap', cols: [0x3e2c12, 0x4c3816, 0x5a4418], d: [.6, 20], h: [.6, 1.4] },
    { re: /^(Corallina|Amphiroa|Arthrocardia|Jania|Haliptilon|Lithothamnion|Hydrolithon|Lithophyllum|Sporolithon)/, shape: 'tuft', cols: [0xc98c9c, 0xb67888, 0xd6a2ae], d: [.4, 40], h: [.1, .25] },
    { re: /^(Plocamium|Pterocladia|Gigartina|Sarcothalia|Champia|Rhodymenia|Osmundaria|Delisea|Euptilota|Ballia|Pachymenia|Curdiea|Adamsiella|Laurencia|Gelidium|Hymenena|Asparagopsis|Callophyllis|Pyropia|Porphyra|Gracilaria|Hymenocladia|Melanthalia|Echinothamnion|Polysiphonia|Ceramium|Griffithsia|Craspedocarpus|Schizymenia|Kallymenia|Lenormandia|Vidalia|Dasyclonium|Apoglossum|Phacelocarpus|Microcladia|Cladhymenia|Gloiosaccion|Rhodophyllis|Nancythalia|Streblocladia)/, shape: 'tuft', cols: [0x8a2a32, 0x9c3a3c, 0x72202a, 0xa84a48], d: [.4, 40], h: [.15, .4] },
    { re: /^Ulva/, shape: 'sheet', cols: [0x4e9a2a, 0x5ca838, 0x448a26], d: [.3, 10], h: [.15, .45] },
    { re: /^(Codium|Caulerpa|Chaetomorpha)/, shape: 'tuft', cols: [0x2e5a24, 0x3a6a2a, 0x46782e], d: [.4, 30], h: [.15, .4] },
    { re: /^(Zostera|Halophila)/, shape: 'grass', cols: [0x4a7a2a, 0x5a8a34, 0x3e6a24], d: [.3, 5], h: [.25, .6] },
  ];
  const SMALL = { tuft: 1, sheet: 1, grass: 1 };
  function mixFor(kinds) { // [cumulative share, rule]: each seaweed recorded here, by the square root of how many records of it
    const w = new Map();
    if (kinds) for (const k of kinds.values()) if (k.group === 'weed') { const r = RULES.find(r => r.re.test(k.name || '')); if (r) w.set(r, (w.get(r) || 0) + Math.sqrt(k.n || 1)); }
    if (!w.size) for (const [i, v] of [[0, 3], [1, 2], [5, 2], [6, 1]]) w.set(RULES[i], v); // nothing recorded (or Sea life off): what most NZ reefs have
    let sum = 0; const out = []; for (const [r, v] of w) { sum += v; out.push([sum, r]); } for (const o of out) o[0] /= sum; return out;
  }
  /* For the new renderer, up close: kelp with more, longer blades, each drooping and ruffled along its edges */
  const kelpFine = (THREE) => build(THREE, (strip, range) => {
    const stalk = range(6, t => [.012 * Math.sin(t * 5), t * .44, .01 * Math.sin(t * 4)]), sw = range(6, t => .026 - t * .008);
    strip(stalk, sw, () => [1, 0, 0], t => .4 + t * .15); strip(stalk, sw, () => [0, 0, 1], t => .4 + t * .15);
    strip(range(18, t => [0, .42 + t * .58, Math.sin(t * 24) * .014]), range(18, t => .035 + .1 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.08)), .6)), (i) => { const a = Math.sin(i * 1.3) * .25; return [Math.cos(a), 0, Math.sin(a)]; }, t => .7 + t * .3);
    for (let j = 0; j < 11; j++) for (const sd of [-1, 1]) {
      const y0 = .45 + j * .044 + (sd > 0 ? .02 : 0), L = .36 * (1 - Math.abs(j - 3.6) / 9.5), zt = Math.sin(j * 2.1 + sd) * .16, r = j * 1.7 + sd;
      strip(range(9, t => [sd * (.03 + L * .86 * t), y0 + L * (.62 * t - .62 * t * t), zt * t + Math.sin(t * 11 + r) * .016]), range(9, t => .014 + .062 * Math.pow(Math.sin(Math.PI * Math.min(1, t * .97 + .02)), .55)),
        (i) => { const a = Math.sin(i * 1.9 + r) * .5, c = Math.cos(a); return [-sd * .45 * c, .89 * c, Math.sin(a)]; }, t => .75 + t * .35);
    }
  });
  /* Stones lying about on the bottom near you, none bigger than your head. For looks: the LiDAR doesn't show them */
  function stones(THREE, mat, more) {
    const CAP = 420, CELL = 3, R = 26, group = new THREE.Group(), ms = [0, 1, 2].map(v => {
      const g = new THREE.IcosahedronGeometry(1, 3), p = g.attributes.position, q = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) { q.fromBufferAttribute(p, i); const k = 1 + .22 * Math.sin(q.x * 2.3 + v * 5) * Math.sin(q.y * 2.9 + v) + .13 * Math.sin(q.z * 4.1 + q.x * 3 + v * 2) - .1 * Math.abs(Math.sin(q.y * 5 + q.z * 4 + v)); p.setXYZ(i, q.x * k * (1 + v * .15), q.y * k * .68, q.z * k); }
      // its corners are shared by place, so it's smooth
      const sum = new Map(), key = (i) => [p.getX(i), p.getY(i), p.getZ(i)].map(n => n.toFixed(4)).join(); g.computeVertexNormals(); const n = g.attributes.normal;
      for (let i = 0; i < p.count; i++) { const k = key(i), s = sum.get(k) || sum.set(k, new THREE.Vector3()).get(k); s.x += n.getX(i); s.y += n.getY(i); s.z += n.getZ(i); }
      for (let i = 0; i < p.count; i++) { const s = sum.get(key(i)).clone().normalize(); n.setXYZ(i, s.x, s.y, s.z); }
      const m = new THREE.InstancedMesh(g, mat, CAP); m.count = 0; m.frustumCulled = false; group.add(m); return m; });
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3(); let at = null;
    group.userData.step = (x, z, ground, baseY) => {
      if (at && Math.hypot(x - at[0], z - at[1]) < 5) return; at = [x, z]; const n = [0, 0, 0];
      for (let i = Math.floor((x - R) / CELL); i * CELL < x + R; i++) for (let j = Math.floor((z - R) / CELL); j * CELL < z + R; j++) {
        const many = Math.floor(sm(.42, .75, .5 + .3 * Math.sin(i * .37 + 1) * Math.sin(j * .31) + .3 * (hash(i, j, 90) - .5)) * 9 * more);
        for (let k = 0; k < many; k++) {
          const v = Math.floor(hash(i, j, 91 + k * 5) * 3), wx = (i + hash(i, j, 92 + k * 5)) * CELL, wz = (j + hash(i, j, 93 + k * 5)) * CELL, g = ground(wx, wz); if (!g || g[0] > -.2 || n[v] >= CAP) continue;
          const s = .035 + .15 * Math.pow(hash(i, j, 94 + k * 5), 3.2); p.set(wx, baseY(g[0], g) + s * .12, wz); e.set((hash(i, j, 95 + k * 5) - .5) * .7, hash(i, j, 96 + k * 5) * 6.28, (hash(i, j, 97 + k * 5) - .5) * .7); ms[v].setMatrixAt(n[v]++, m.compose(p, q.setFromEuler(e), sc.setScalar(s)));
        }
      }
      ms.forEach((o, v) => { o.count = n[v]; o.instanceMatrix.needsUpdate = true; });
    };
    group.userData.redo = () => { at = null; }; group.userData.done = () => { for (const o of ms) { o.geometry.dispose(); o.dispose(); } };
    return group;
  }
  function weed(THREE, wet, hd) { // hd (new renderer): { mat, more }, its own material, and how much weed. wet: the seabed's { uEye, uWetSee, uWet }, so the weed fades the same seen from above the surface
    const CAP = hd ? 1100 : 400, LOW = hd ? 2600 : 400, // LOW: of the small kinds
       CELL = 3.5, R = hd ? 40 + 8 * hd.more : 42;
    const mat = hd ? hd.mat : new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, fog: true, vertexColors: true }), uT = { value: 0 }, uSea = { value: 0 };
    if (!hd) mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, wet, { uT, uSea });
      // Through water the weed goes dark olive first, then is lost in the water's colour: fading its dark brown straight to the water's
      // bright blue made blue plants, bluer than the sand round them. Looking down from the surface (lostTop) it stays a darker olive longer,
      // as weed beds look from a boat: dark patches, not blue ones
      sh.fragmentShader = 'uniform float uEye, uWetSee, uSea; uniform vec3 uWet; varying vec3 vWP;\nvec3 lost(vec3 c, vec3 w, float f) { return mix(mix(c, vec3(.15, .23, .19), smoothstep(0., .55, f)), w, smoothstep(.4, 1., f)); }\nvec3 lostTop(vec3 c, vec3 w, float f) { return mix(mix(c, vec3(.12, .15, .08), smoothstep(0., .6, f)), w, smoothstep(.55, 1., f) * .9); }\n' +
        sh.fragmentShader.replace('#include <fog_fragment>', '#ifdef USE_FOG\ngl_FragColor.rgb = lost(gl_FragColor.rgb, fogColor, smoothstep(fogNear, fogFar, vFogDepth));\n#endif\n' +
        'if (uEye > 0. && vWP.y < uSea) { float d = uSea - vWP.y, under = length(cameraPosition - vWP) * d / (max(.01, cameraPosition.y - uSea) + d); gl_FragColor.rgb = lostTop(gl_FragColor.rgb, uWet, clamp(under / uWetSee, 0., 1.)); }');
      sh.vertexShader = 'uniform float uT; varying vec3 vWP;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvWP = (modelMatrix * instanceMatrix * vec4(transformed, 1.)).xyz;').replace('#include <begin_vertex>', '#include <begin_vertex>\n' +
        'float ph = instanceMatrix[3].x * .37 + instanceMatrix[3].z * .23, y = position.y, k = smoothstep(.15, 1., y);\n' + // stiff at the base
        'float sw = sin(uT * .9 + ph) * .5 + .5;\n' + // the surge, to and fro
        'transformed.x += (sin(uT * 1.6 + ph - y * 6.) * .09 + (sw - .5) * .35) * k;\n' + // a wave up the plant, snaking, on the surge
        'transformed.z += cos(uT * 1.3 + ph * 1.7 - y * 5.) * .07 * k;\n' +
        'transformed.y -= abs(sw - .5) * .18 * k * k;'); // bowing as it leans
    };
    const geos = { kelp: hd ? kelpFine(THREE) : kelpShape(THREE), bush: bushShape(THREE), strap: strapShape(THREE), tall: tallShape(THREE), tuft: tuftShape(THREE), sheet: sheetShape(THREE), grass: grassShape(THREE) };
    const group = new THREE.Group(), meshes = {}, m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    for (const k in geos) { const ms = meshes[k] = new THREE.InstancedMesh(geos[k], mat, SMALL[k] ? LOW : CAP); ms.setColorAt(0, col.setHex(0xffffff)); ms.count = 0; ms.frustumCulled = false; group.add(ms); }
    group.userData.sea = uSea; let at = null, mix = null, seen, seenN = -1;
    group.userData.step = (x, z, t, ground, baseY, exag, kinds) => { // kinds: the sea life recorded here (sealife.js), for which seaweeds
      uT.value = t;
      if (kinds !== seen || (kinds ? kinds.size : 0) !== seenN) { seen = kinds; seenN = kinds ? kinds.size : 0; mix = mixFor(kinds); at = null; }
      if (at && Math.hypot(x - at[0], z - at[1]) < 8) return;
      at = [x, z]; const n = {}; for (const k in meshes) n[k] = 0;
      const i0 = Math.floor((x - R) / CELL), i1 = Math.floor((x + R) / CELL), j0 = Math.floor((z - R) / CELL), j1 = Math.floor((z + R) / CELL);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const cx = (i + .5) * CELL, cz = (j + .5) * CELL;
        if ((cx - x) ** 2 + (cz - z) ** 2 > R * R) continue;
        const bed = sm(.45, .7, .5 + .35 * Math.sin(cx * .031 + 2) * Math.sin(cz * .027 - 1) + .15 * Math.sin((cx - cz) * .05)); // weed beds and bare patches
        if (hash(i, j, 0) > bed * .9) continue;
        const many = Math.round((1 + Math.floor(hash(i, j, 1) * 3)) * (hd ? hd.more * (1 + 3.2 * sm(.62, .92, bed)) : 1)); // the new renderer: thick in the middle of a bed
        for (let k = 0; k < many * 3; k++) {
          const u = hash(i, j, 40 + k * 7), r = (mix.find(o => u <= o[0]) || mix[mix.length - 1])[1];
          if (k >= many && !SMALL[r.shape]) continue; // low turfs grow thicker
          if (n[r.shape] >= (SMALL[r.shape] ? LOW : CAP)) continue;
          const wx = cx + (hash(i, j, 41 + k * 7) - .5) * CELL, wz = cz + (hash(i, j, 42 + k * 7) - .5) * CELL, g = ground(wx, wz);
          if (!g || -g[0] < r.d[0] || -g[0] > r.d[1]) continue; // only under water, at the depths it grows
          let tall, wide;
          if (r.shape === 'tall') { tall = Math.min(-g[0] - .3, 18); wide = 1.3; } // giant kelp reaches the surface
          else tall = wide = Math.min(r.h[0] + hash(i, j, 43 + k * 7) * (r.h[1] - r.h[0]), -g[0] - .3);
          p.set(wx, baseY(g[0], g), wz); q.setFromAxisAngle(up, hash(i, j, 44 + k * 7) * 6.28); sc.set(wide, tall * exag, wide);
          const ms = meshes[r.shape]; ms.setMatrixAt(n[r.shape], m.compose(p, q, sc)); ms.setColorAt(n[r.shape]++, col.setHex(r.cols[Math.floor(hash(i, j, 45 + k * 7) * r.cols.length)]));
        }
      }
      for (const k in meshes) { const ms = meshes[k]; ms.count = n[k]; ms.instanceMatrix.needsUpdate = true; ms.instanceColor.needsUpdate = true; }
    };
    group.userData.done = () => { for (const k in geos) geos[k].dispose(); for (const k in meshes) meshes[k].dispose(); if (!hd) mat.dispose(); };
    group.userData.redo = () => { at = null; };
    return group;
  }

  /* A splash across the screen: bubbles rising as you go under, drops running down as you come up */
  function splash(box, down) {
    const el = document.createElement('div'); el.className = 'v3d-splash ' + (down ? 'in' : 'out'); el.setAttribute('aria-hidden', 'true');
    let h = '';
    for (let i = 0; i < (down ? 22 : 16); i++) h += '<i style="left:' + (Math.random() * 100).toFixed(1) + '%;top:' + (down ? 'auto' : (Math.random() * 30 - 5).toFixed(0) + '%') + ';--s:' + (6 + Math.random() * (down ? 18 : 10)).toFixed(0) + 'px;--d:' + (Math.random() * (down ? .35 : 1.2)).toFixed(2) + 's;--t:' + (down ? .7 + Math.random() * .6 : 1.8 + Math.random() * 1.4).toFixed(2) + 's"></i>';
    el.innerHTML = h; box.appendChild(el); setTimeout(() => el.remove(), down ? 1800 : 4800); // coming up, drops stream down the mask
  }

  /* Music: a slow, calm loop made as it plays (Web Audio): soft chords and a few bell notes, with an echo */
  let gurgle = null, blank = null, lifeT = 0, ac = null, noiseB = null, out = null, low = null, lp = null, shelf = null, hiss = null, wet = false, timer = 0, bar = 0, key = 0, turn = 1, surf = null, surfF = null, surfMix = null, deep = null, waveT = 0, musicG = null, fxG = null;
  const vol = { m: 50, f: 50 }, gainOf = (v, k) => (v * k / 70) ** 2; // 0 to 100 on the sliders; 50 plays the music as 40 used to, the sea as 30 did
  const MK = .8, FK = .6;
  const TOP = (w) => w ? 1400 : 9000; // the treble gone the moment you're under; depth() takes it lower as you go down
  const AIR = (w) => w ? -6 : 7, HISS = (w) => timer && !w ? 1 : 0; // out of the water: brighter, and a little hiss of spray over the waves
  function under(w) { wet = w; if (!lp) return; const t = ac.currentTime; lp.frequency.setTargetAtTime(TOP(w), t, w ? .02 : .12); lastF = 0; shelf.gain.setTargetAtTime(AIR(w), t, .12); hiss.gain.setTargetAtTime(HISS(w), t, .25); surfMix.gain.setTargetAtTime(timer && !w ? 1 : 0, t, .15); deep.gain.setTargetAtTime(timer && w ? .55 : 0, t, .2); gurgle.gain.setTargetAtTime(timer && w ? 1 : 0, t, .3); } // waves above, a muffled roar below
  const CHORDS = [[50, 57, 62, 66], [47, 54, 59, 62], [43, 50, 55, 59], [45, 52, 57, 61]], BELLS = [62, 64, 66, 69, 71, 74, 76, 78];
  function tone(m, t, len, vol, type, to = out, att) { // att: how long it takes to swell, else up to a third of it
    const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.value = 440 * 2 ** ((m - 69) / 12);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + (att != null ? att : Math.min(1.4, len * .3))); g.gain.exponentialRampToValueAtTime(.0004, t + len);
    o.connect(g); g.connect(to); o.start(t); o.stop(t + len + .1);
  }
  function tick(t, len, vol) { // a short burst of noise: the 8-bit hi-hat
    const s = ac.createBufferSource(), g = ac.createGain(), hp = ac.createBiquadFilter(); s.buffer = noiseB; hp.type = 'highpass'; hp.frequency.value = 6000;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0004, t + len); s.connect(hp); hp.connect(g); g.connect(low); s.start(t, Math.random() * 4); s.stop(t + len + .05);
  }
  function bass(m, t, len) { // round: a sine, a soft triangle and a quiet sine an octave up so small speakers carry it, through a gentle low filter, straight out (no echo)
    while (m < 33) m += 12; while (m > 44) m -= 12; // kept between 55 and 104 Hz, whatever the key
    const f = ac.createBiquadFilter(), g = ac.createGain(), hz = 440 * 2 ** ((m - 69) / 12); f.type = 'lowpass'; f.frequency.value = 420; f.Q.value = .7;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.2, t + .25); g.gain.setTargetAtTime(.13, t + .3, .8); g.gain.exponentialRampToValueAtTime(.0004, t + len);
    f.connect(g); g.connect(low);
    for (const [type, mul, det, v] of [['sine', 1, 0, 1], ['triangle', 1, 3, .35], ['sine', 2, 0, .3]]) {
      const o = ac.createOscillator(), og = ac.createGain(); o.type = type; o.frequency.value = hz * mul; o.detune.value = det; og.gain.value = v;
      o.connect(og); og.connect(f); o.start(t); o.stop(t + len + .1);
    }
  }
  /* A new find: higher the more points it's worth, in the music's own sound: a bell (Slow Swell), a square-wave run (Pixel Reef), a fast arpeggio (Tide Pulse) */
  function chime(pts) {
    if (!timer) return;
    const step = Math.min(10, Math.round(Math.log2(Math.max(1, pts)) * 1.5)), m = 69 + key + [0, 2, 5, 7, 9][step % 5] + 12 * Math.floor(step / 5), t = ac.currentTime + .02;
    const r = 74 + key + (step >= 5 ? 12 : 0), top = r + [0, 4, 7, 9, 12][step % 5]; // the key's own chord, up to a note higher the more it's worth
    if (style === 'pixel') { [0, 4, 7].forEach((d, i) => tone(r + d, t + i * .055, .12, .05, 'square', low, .002)); tone(top + 12, t + .17, .35, .04, 'square', low, .002); return; } // a quick square-wave run up
    if (style === 'pulse') { [-12, -5, 0, 4, 7].forEach((d, i) => tone(r + d, t + i * .07, .3, .07, 'sawtooth', arpF, .004)); tone(top, t + .35, .6, .07, 'sawtooth', arpF, .004); return; } // a fast arpeggio through the tide filter
    tone(m, t, 2.4, .09, 'sine'); tone(m + 12, t, 1.8, .045, 'sine'); tone(m + 19, t, 1.3, .03, 'sine'); tone(m + 24, t, .9, .02, 'sine');
  }
  /* Three kinds of music, each a bar of 4.8 s on the same chords and key changes:
     Slow Swell: soft chords and a few bell notes, with an echo. Calm.
     Pixel Reef: an old game console: square-wave tunes, a bouncing triangle bass and noise ticks, dry. Chirpy.
     Tide Pulse: a steady run of chord notes, up and down two octaves, through a filter that opens and closes like a tide; a soft pad under it. Driving. */
  const STYLES = { swell: 'Slow Swell', pixel: 'Pixel Reef', pulse: 'Tide Pulse' };
  let style = 'swell', tune = 0, arpF = null;
  const PENTA = [0, 2, 4, 7, 9];
  /* Pixel Reef: I–V–vi–IV over and over, in one key, with a four-bar tune made once and repeated; every fourth time round, its last
     bar is made again, so it mostly repeats but doesn't wear out. Bass and ticks the same each time */
  const POP = [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]], MAJ = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19];
  let motif = null, rhythm = null, loops = 0;
  function tuneBar(c) { // one bar's tune: chord notes on the beats, steps of the scale between
    let at = MAJ.indexOf(c[0] % 12) >= 0 ? MAJ.indexOf(c[0] % 12) : 0;
    return rhythm.map(([on, long], i) => { if (!on) return null;
      if (i % 4 === 0) { const want = c[Math.floor(Math.random() * 3)] % 12; at = MAJ.findIndex((m, k) => k >= 2 && m % 12 === want); if (at < 0) at = 4; }
      else at = Math.max(0, Math.min(MAJ.length - 1, at + [-1, -1, 1, 1, 2, -2][Math.floor(Math.random() * 6)]));
      return [MAJ[at], long]; });
  }
  function pixelBar(t, n) {
    const step = .3, k = (n % 4), base = 62 + key, c = POP[k]; // D, as the other two
    if (!motif) { rhythm = Array.from({ length: 16 }, (_, i) => [i % 4 === 0 || Math.random() < .55, Math.random() < .2]); motif = POP.map(tuneBar); loops = 0; }
    if (k === 0 && n > 0 && ++loops % 4 === 0) motif[3] = tuneBar(POP[3]); // a new ending now and then
    for (let i = 0; i < 16; i++) { // eighths at 100 a minute
      const at = t + i * step;
      tone(base + c[0] - (i % 2 ? 24 : 36), at, step * .9, .07, 'triangle', low, .005); // the bass, jumping octaves
      if (i % 2) tick(at, .05, .05 + (i % 4 === 3 ? .03 : 0));
      const q = motif[k][i]; if (q) tone(base + 12 + q[0], at, step * (q[1] ? 1.8 : .8), .022, 'square', low, .004);
      if (i % 4 === 2) for (const m of c) tone(base + m, at, step * .5, .006, 'square', low, .003); // the chord, a short stab off the beat
    }
  }
  function pulseBar(t, ch) {
    const notes = [...ch, ...ch.map(m => m + 12), ch[0] + 24], seq = [...notes, ...notes.slice(1, -1).reverse()], step = 4.8 / 24;
    for (let i = 0; i < 24; i++) tone(seq[i % seq.length], t + i * step, step * 1.6, i % 4 ? .028 : .04, 'sawtooth', arpF, .006);
    for (const m of ch) tone(m - 12, t, 5.2, .016, 'triangle', out, 1.2); // the pad
    bass(ch[0] - 12, t, 4.9);
  }
  function bars() {
    if (style !== 'pixel' && bar && bar % 16 === 0 && Math.random() < .6) { if (Math.random() < .2) turn = -turn; key = ((key + 7 * turn) % 12 + 17) % 12 - 5; } // now and then, a step round the circle of fifths (mostly on the same way round), kept within -5..6 so it doesn't drift up or down
    const t = ac.currentTime + .05, ch = CHORDS[bar++ % CHORDS.length].map(m => m + key);
    if (style === 'pixel') return pixelBar(t, bar - 1); if (style === 'pulse') return pulseBar(t, ch);
    bass(ch[0] - 12, t, 4.9);
    for (const m of ch) { tone(m - 12, t, 5.6, .035, 'sine'); tone(m, t, 5.4, .02, 'sine'); tone(m + 12, t, 4.6, .006, 'sine'); }
    for (let i = 0; i < 4; i++) if (Math.random() < .55) tone(BELLS[Math.floor(Math.random() * BELLS.length)] + key, t + i * 1.2 + Math.random() * .2, 1.8, .05, 'sine');
  }
  let lastF = 0;
  function depth(d) { // under the water, d m down: the deeper, the more muffled, till by 15 m or so it's only the bass
    if (!lp || !wet) return;
    const f = Math.max(160, 1400 * 2 ** (-d / 5)); if (lastF && Math.abs(f - lastF) / f < .03) return; lastF = f;
    const t = ac.currentTime; lp.frequency.setTargetAtTime(f, t, .25); shelf.gain.setTargetAtTime(-6 - Math.min(18, d), t, .25);
  }
  /* One wave: up as it breaks, brighter the bigger it is, then the wash; the next after an uneven gap. Uneven in sets, as the sea is:
     a few bigger ones together, then a lull of small ones, and now and then a short pause or two close on each other */
  let setLeft = 0, setBig = 1;
  function wave() {
    if (!timer) return;
    if (setLeft-- <= 0) { setLeft = 2 + Math.floor(Math.random() * 5); setBig = Math.random() < .4 ? .85 + Math.random() * .3 : .45 + Math.random() * .3; } // a set of bigger ones, or a lull
    const t = ac.currentTime + .05, big = Math.min(1.1, setBig * (.7 + Math.random() * .5)), rise = .7 + Math.random() * 1.6 * big, wash = 2.2 + Math.random() * 3.5 * big, g = surf.gain, f = surfF.frequency;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(.45 * big, t + rise); g.setTargetAtTime(.06 + Math.random() * .04, t + rise, wash / 3);
    f.cancelScheduledValues(t); f.setValueAtTime(f.value, t); f.exponentialRampToValueAtTime((700 + 1100 * big) * (.85 + Math.random() * .3), t + rise); f.setTargetAtTime(380 + Math.random() * 140, t + rise, wash / 2.5);
    const gap = Math.random() < .15 ? -wash * .5 : Math.random() < .15 ? 2 + Math.random() * 4 : Math.random() * 2.5; // sometimes the next comes in on this one's wash; sometimes a pause
    waveT = setTimeout(wave, Math.max(1.2, rise + wash + gap) * 1000);
  }
  function volumes(m, f) { // the sliders, 0 to 100: either above 0 and it plays, both at 0 and it stops
    if (m != null) vol.m = m; if (f != null) vol.f = f;
    const on = vol.m > 0 || vol.f > 0; if (on && !timer) music(true); else if (!on && timer) music(false);
    if (musicG) { const t = ac.currentTime; musicG.gain.setTargetAtTime(gainOf(vol.m, MK), t, .1); fxG.gain.setTargetAtTime(gainOf(vol.f, FK), t, .1); }
    return { ...vol };
  }
  function music(on) {
    if (!on) { clearInterval(timer); clearInterval(lifeT); clearTimeout(waveT); timer = 0; if (out) { surfMix.gain.setTargetAtTime(0, ac.currentTime, .3); deep.gain.setTargetAtTime(0, ac.currentTime, .3); out.gain.setTargetAtTime(0, ac.currentTime, .3); low.gain.setTargetAtTime(0, ac.currentTime, .3); hiss.gain.setTargetAtTime(0, ac.currentTime, .3); } return; }
    if (timer) return;
    try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    ac.resume();
    if (!out) {
      // notes and their echoes all go through the water filter last, so everything still sounding changes as you go in or out
      out = ac.createGain(); low = ac.createGain(); lp = ac.createBiquadFilter(); shelf = ac.createBiquadFilter(); const mix = ac.createGain(), dl = ac.createDelay(), fb = ac.createGain();
      lp.type = 'lowpass'; lp.frequency.value = TOP(wet); shelf.type = 'highshelf'; shelf.frequency.value = 3000; shelf.gain.value = AIR(wet); dl.delayTime.value = .45; fb.gain.value = .35;
      out.connect(mix); out.connect(dl); dl.connect(fb); fb.connect(dl); dl.connect(mix); low.connect(mix); mix.connect(lp); lp.connect(shelf); musicG = ac.createGain(); fxG = ac.createGain(); musicG.gain.value = gainOf(vol.m, MK); fxG.gain.value = gainOf(vol.f, FK); shelf.connect(musicG); blank = ac.createGain(); blank.connect(ac.destination); musicG.connect(blank); fxG.connect(blank); // music and the sea, each with its own slider
      const n = noiseB = ac.createBuffer(1, ac.sampleRate * 6, ac.sampleRate), d = n.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      arpF = ac.createBiquadFilter(); arpF.type = 'lowpass'; arpF.frequency.value = 1200; arpF.Q.value = 6; arpF.connect(out); const tideL = ac.createOscillator(), tideG = ac.createGain(); tideL.frequency.value = 1 / 19.2; tideG.gain.value = 900; tideL.connect(tideG); tideG.connect(arpF.frequency); tideL.start(); // Tide Pulse's filter, opening and closing over four bars
      const src = ac.createBufferSource(), hp = ac.createBiquadFilter(), sway = ac.createOscillator(), sg = ac.createGain(); src.buffer = n; src.loop = true; hp.type = 'highpass'; hp.frequency.value = 4500;
      const hw = ac.createGain(); hw.gain.value = .008; hiss = ac.createGain(); hiss.gain.value = 0; sway.frequency.value = .15; sg.gain.value = .006; sway.connect(sg); sg.connect(hw.gain); // rising and falling, like waves; hiss switches it on and off, so none gets through under the water
      src.connect(hp); hp.connect(hw); hw.connect(hiss); hiss.connect(fxG); src.start(); sway.start();
      // The waves: the same noise, low, swelling as each one breaks and dying away as it washes back
      surfF = ac.createBiquadFilter(); surfF.type = 'lowpass'; surfF.frequency.value = 450; surfF.Q.value = .3; surf = ac.createGain(); surf.gain.value = .08; surfMix = ac.createGain(); surfMix.gain.value = 0;
      src.connect(surfF); surfF.connect(surf); surf.connect(surfMix); surfMix.connect(fxG);
      // Under the water: a low roar, rising and falling slowly
      const ul = ac.createBiquadFilter(), rollG = ac.createGain(), roll = ac.createOscillator(), rd = ac.createGain(); ul.type = 'lowpass'; ul.frequency.value = 180; ul.Q.value = .4;
      deep = ac.createGain(); deep.gain.value = 0; roll.frequency.value = .09; rd.gain.value = .3; roll.connect(rd); rd.connect(rollG.gain);
      src.connect(ul); ul.connect(rollG); rollG.connect(deep); deep.connect(fxG); roll.start();
      // And a steady low gurgle: noise through a low, wandering band, its loudness shaken by slow noise, one in each ear
      gurgle = ac.createGain(); gurgle.gain.value = 0; gurgle.connect(fxG);
      for (const side of [-.6, .6]) {
        const a = ac.createBufferSource(), bp = ac.createBiquadFilter(), am = ac.createGain(), sh = ac.createBufferSource(), shF = ac.createBiquadFilter(), shG = ac.createGain(), wob = ac.createOscillator(), wobG = ac.createGain(), pan = ac.createStereoPanner ? ac.createStereoPanner() : ac.createGain();
        a.buffer = n; a.loop = true; bp.type = 'bandpass'; bp.frequency.value = 220; bp.Q.value = 2.5; am.gain.value = 0;
        sh.buffer = n; sh.loop = true; shF.type = 'lowpass'; shF.frequency.value = 7; shG.gain.value = 3.2; // the shake: noise slowed to a few wobbles a second
        wob.frequency.value = .3 + Math.random() * .3; wobG.gain.value = 120; wob.connect(wobG); wobG.connect(bp.frequency); if (pan.pan) pan.pan.value = side;
        a.connect(bp); bp.connect(am); sh.connect(shF); shF.connect(shG); shG.connect(am.gain); am.connect(pan); pan.connect(gurgle);
        a.start(0, Math.random() * 5); sh.start(0, Math.random() * 5); wob.start();
      }
    }
    for (const n of [out, low]) { n.gain.cancelScheduledValues(ac.currentTime); n.gain.setTargetAtTime(.8, ac.currentTime, .5); }
    bars(); timer = setInterval(bars, 4800); under(wet); wave(); clearInterval(lifeT); lifeT = setInterval(reefLife, 250);
  }
  function faint(on) { if (!blank) return; const t = ac.currentTime; blank.gain.cancelScheduledValues(t); blank.gain.setValueAtTime(blank.gain.value, t); blank.gain.setTargetAtTime(on ? 0 : 1, t, on ? .9 : 1.5); } // blacking out: music and sea fade to nothing; coming to, back
  /* Under the water, the reef's own sounds: snapping shrimp crackle (short clicks, now and then a run of them) and bubbles, each a little rising ping */
  const spot = (to, w = 1) => { if (!ac.createStereoPanner) return to; const p = ac.createStereoPanner(); p.pan.value = (Math.random() * 2 - 1) * w; p.connect(to); return p; }; // each sound from its own side
  function reefLife() {
    if (!timer || !wet || !blank) return; const t0 = ac.currentTime + .02;
    for (let i = 0, n = Math.random() < .2 ? 6 + Math.random() * 10 : 1 + Math.random() * 4; i < n; i++) { // clicks
      const t = t0 + Math.random() * .25, src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
      src.buffer = noiseB; f.type = 'bandpass'; f.frequency.value = 700 * 10 ** Math.random(); f.Q.value = 1.5; const v = .05 + Math.random() ** 3 * .35;
      g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.0005, t + .004 + Math.random() * .01);
      src.connect(f); f.connect(g); g.connect(spot(fxG)); src.start(t, Math.random() * 5, .03);
    }
    if (Math.random() < .3) for (let i = 0, n = Math.random() < .3 ? 3 + Math.random() * 5 : 1, side = spot(fxG, .8); i < n; i++) { // a bubble, or a few, from one place
      const t = t0 + Math.random() * .25 + i * (.04 + Math.random() * .08), o = ac.createOscillator(), g = ac.createGain(), f0 = 60 * 10 ** Math.random(), len = .04 + Math.random() * .08;
      o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0 * (1.4 + Math.random() * .6), t + len);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.05 + Math.random() * .06, t + .005); g.gain.exponentialRampToValueAtTime(.0005, t + len);
      o.connect(g); g.connect(side); o.start(t); o.stop(t + len + .02);
    }
  }
  function setStyle(k) { if (STYLES[k]) style = k; return style; }
  return { murk, weather, chop, CHOP, weed, stones, splash, music, volumes, under, faint, depth, chime, svg, drawIcon, STYLES, setStyle, playing: () => !!timer };
})();
