/* Dive extras for swim mode (view3d.js): seaweed on the seabed, a splash going in and coming out, patches of choppy or murky sea,
   and music, only if you turn it on. Nothing is saved or loaded. */
window.DiveFX = (() => {
  const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // Patches, 0 calm and clear to 1 choppy or murky: slow waves over the view's metres, a few hundred metres across. CHOP is the same sum in the water shader
  const murk = (x, z) => sm(.25, .8, .5 + .3 * Math.sin(x * .0071 + 1.3) * Math.sin(z * .0083 - .4) + .2 * Math.sin((x + z) * .0043 + 2.1));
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

  /* Kelp, Ecklonia radiata: a stiff stalk, then a flat frond with side blades along it, in sections that bend in a wave travelling up
     the plant, so the tips snake about more than the base. One plant is 1 tall (y 0 to 1) and set to size and place per copy */
  function kelpShape(THREE) {
    const P = [], C = [], I = [];
    const strip = (pts, wid, side, shade) => { // a ribbon through pts, wid wide at each, across side(i)
      const o = P.length / 3;
      pts.forEach((c, i) => { const [sx, sy, sz] = side(i), w = wid[i] / 2, sh = shade(i / (pts.length - 1));
        P.push(c[0] - sx * w, c[1] - sy * w, c[2] - sz * w, c[0] + sx * w, c[1] + sy * w, c[2] + sz * w); C.push(sh, sh * .96, sh * .9, sh, sh * .96, sh * .9); });
      for (let i = 0; i < pts.length - 1; i++) { const v = o + i * 2; I.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
    };
    const range = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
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
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I);
    return g;
  }
  function weed(THREE, wet) { // wet: the seabed's { uEye, uWetSee, uWet }, so the weed fades the same seen from above the surface
    const N = 300, CELL = 3.5, R = 42, geo = kelpShape(THREE);
    const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, fog: true, vertexColors: true }), uT = { value: 0 }, uSea = { value: 0 };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, wet, { uT, uSea });
      // Through water the weed goes dark olive first, then is lost in the water's colour: fading its dark brown straight to the water's
      // bright blue made blue plants, bluer than the sand round them. The same underwater (the fog) and looking down from the surface
      sh.fragmentShader = 'uniform float uEye, uWetSee, uSea; uniform vec3 uWet; varying vec3 vWP;\nvec3 lost(vec3 c, vec3 w, float f) { return mix(mix(c, vec3(.15, .23, .19), smoothstep(0., .55, f)), w, smoothstep(.4, 1., f)); }\n' +
        sh.fragmentShader.replace('#include <fog_fragment>', '#ifdef USE_FOG\ngl_FragColor.rgb = lost(gl_FragColor.rgb, fogColor, smoothstep(fogNear, fogFar, vFogDepth));\n#endif\n' +
        'if (uEye > 0. && vWP.y < uSea) { float d = uSea - vWP.y, under = length(cameraPosition - vWP) * d / (max(.01, cameraPosition.y - uSea) + d); gl_FragColor.rgb = lost(gl_FragColor.rgb, uWet, clamp(under / uWetSee, 0., 1.)); }');
      sh.vertexShader = 'uniform float uT; varying vec3 vWP;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvWP = (modelMatrix * instanceMatrix * vec4(transformed, 1.)).xyz;').replace('#include <begin_vertex>', '#include <begin_vertex>\n' +
        'float ph = instanceMatrix[3].x * .37 + instanceMatrix[3].z * .23, y = position.y, k = smoothstep(.15, 1., y);\n' + // stiff at the base
        'float sw = sin(uT * .9 + ph) * .5 + .5;\n' + // the surge, to and fro
        'transformed.x += (sin(uT * 1.6 + ph - y * 6.) * .09 + (sw - .5) * .35) * k;\n' + // a wave up the plant, snaking, on the surge
        'transformed.z += cos(uT * 1.3 + ph * 1.7 - y * 5.) * .07 * k;\n' +
        'transformed.y -= abs(sw - .5) * .18 * k * k;'); // bowing as it leans
    };
    const mesh = new THREE.InstancedMesh(geo, mat, N), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    const COLS = [0x8a6420, 0x7a561c, 0x9a7428, 0x6e4c18, 0xa07a30]; // Ecklonia's golden browns
    mesh.count = 0; mesh.frustumCulled = false; mesh.userData.sea = uSea; let at = null;
    mesh.userData.step = (x, z, t, ground, baseY, exag) => {
      uT.value = t;
      if (at && Math.hypot(x - at[0], z - at[1]) < 8) return;
      at = [x, z]; let n = 0;
      const i0 = Math.floor((x - R) / CELL), i1 = Math.floor((x + R) / CELL), j0 = Math.floor((z - R) / CELL), j1 = Math.floor((z + R) / CELL);
      for (let i = i0; i <= i1 && n < N; i++) for (let j = j0; j <= j1 && n < N; j++) {
        const cx = (i + .5) * CELL, cz = (j + .5) * CELL;
        if ((cx - x) ** 2 + (cz - z) ** 2 > R * R) continue;
        const bed = sm(.45, .7, .5 + .35 * Math.sin(cx * .031 + 2) * Math.sin(cz * .027 - 1) + .15 * Math.sin((cx - cz) * .05)); // kelp beds and bare patches
        if (hash(i, j, 0) > bed * .9) continue;
        const many = 1 + Math.floor(hash(i, j, 1) * 3);
        for (let k = 0; k < many && n < N; k++) {
          const wx = cx + (hash(i, j, 2 + k) - .5) * CELL, wz = cz + (hash(i, j, 7 + k) - .5) * CELL, g = ground(wx, wz);
          if (!g || g[0] > -1.2) continue; // only under water, and not in the shallows
          const tall = Math.min(.7 + hash(i, j, 12 + k) * .9, -g[0] - .5); // up to about 1.6 m
          p.set(wx, baseY(g[0], g), wz); q.setFromAxisAngle(up, hash(i, j, 17 + k) * 6.28); sc.set(tall, tall * exag, tall);
          mesh.setMatrixAt(n, m.compose(p, q, sc)); mesh.setColorAt(n, col.setHex(COLS[Math.floor(hash(i, j, 22 + k) * COLS.length)])); n++;
        }
      }
      mesh.count = n; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };
    mesh.userData.done = () => { geo.dispose(); mat.dispose(); };
    return mesh;
  }

  /* A splash across the screen: bubbles rising as you go under, drops running down as you come up */
  function splash(box, down) {
    const el = document.createElement('div'); el.className = 'v3d-splash ' + (down ? 'in' : 'out'); el.setAttribute('aria-hidden', 'true');
    let h = '';
    for (let i = 0; i < (down ? 22 : 16); i++) h += '<i style="left:' + (Math.random() * 100).toFixed(1) + '%;top:' + (down ? 'auto' : (Math.random() * 30 - 5).toFixed(0) + '%') + ';--s:' + (6 + Math.random() * (down ? 18 : 10)).toFixed(0) + 'px;--d:' + (Math.random() * (down ? .35 : 1.2)).toFixed(2) + 's;--t:' + (down ? .7 + Math.random() * .6 : 1.8 + Math.random() * 1.4).toFixed(2) + 's"></i>';
    el.innerHTML = h; box.appendChild(el); setTimeout(() => el.remove(), down ? 1800 : 4800); // coming up, drops stream down the mask
  }

  /* Music: a slow, calm loop made as it plays (Web Audio): soft chords and a few bell notes, with an echo */
  let ac = null, out = null, low = null, lp = null, shelf = null, hiss = null, wet = false, timer = 0, bar = 0, key = 0;
  const TOP = (w) => w ? 800 : 9000; // muffled under the water, bright out of it
  const AIR = (w) => w ? -6 : 7, HISS = (w) => timer && !w ? .018 : 0; // out of the water: brighter, and a soft hiss of wind and spray
  function under(w) { wet = w; if (!lp) return; const t = ac.currentTime; lp.frequency.setTargetAtTime(TOP(w), t, .12); shelf.gain.setTargetAtTime(AIR(w), t, .12); hiss.gain.setTargetAtTime(HISS(w), t, .25); }
  const CHORDS = [[50, 57, 62, 66], [47, 54, 59, 62], [43, 50, 55, 59], [45, 52, 57, 61]], BELLS = [62, 64, 66, 69, 71, 74, 76, 78];
  function tone(m, t, len, vol, type) {
    const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.value = 440 * 2 ** ((m - 69) / 12);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + Math.min(1.4, len * .3)); g.gain.exponentialRampToValueAtTime(.0004, t + len);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + len + .1);
  }
  function bass(m, t, len) { // fat: two saws a touch apart and a sine an octave down, through a low filter, straight out (no echo)
    const f = ac.createBiquadFilter(), g = ac.createGain(), hz = 440 * 2 ** ((m - 69) / 12); f.type = 'lowpass'; f.frequency.value = 260; f.Q.value = 3;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.16, t + .08); g.gain.setTargetAtTime(.09, t + .1, .6); g.gain.exponentialRampToValueAtTime(.0004, t + len);
    f.connect(g); g.connect(low);
    for (const [type, mul, det, v] of [['sawtooth', 1, -8, 1], ['sawtooth', 1, 8, 1], ['sine', .5, 0, 1.6]]) {
      const o = ac.createOscillator(), og = ac.createGain(); o.type = type; o.frequency.value = hz * mul; o.detune.value = det; og.gain.value = v;
      o.connect(og); og.connect(f); o.start(t); o.stop(t + len + .1);
    }
  }
  /* A new find: a bell with its overtones, higher the more points it's worth */
  function chime(pts) {
    if (!timer) return;
    const step = Math.min(10, Math.round(Math.log2(Math.max(1, pts)) * 1.5)), m = 69 + key + [0, 2, 5, 7, 9][step % 5] + 12 * Math.floor(step / 5), t = ac.currentTime + .02;
    tone(m, t, 2.4, .09, 'sine'); tone(m + 12, t, 1.8, .045, 'sine'); tone(m + 19, t, 1.3, .03, 'sine'); tone(m + 24, t, .9, .02, 'sine');
  }
  function bars() {
    if (bar && bar % 16 === 0 && Math.random() < .6) { const ks = [0, 5, -2, 3, -5, 2].filter(k => k !== key); key = ks[Math.floor(Math.random() * ks.length)]; } // now and then, into a new key
    const t = ac.currentTime + .05, ch = CHORDS[bar++ % CHORDS.length].map(m => m + key);
    bass(ch[0] - 24, t, 4.9);
    for (const m of ch) { tone(m - 12, t, 5.6, .035, 'sine'); tone(m, t, 5.4, .018, 'triangle'); }
    for (let i = 0; i < 4; i++) if (Math.random() < .55) tone(BELLS[Math.floor(Math.random() * BELLS.length)] + key, t + i * 1.2 + Math.random() * .2, 1.8, .05, 'sine');
  }
  function music(on) {
    if (!on) { clearInterval(timer); timer = 0; if (out) { out.gain.setTargetAtTime(0, ac.currentTime, .3); low.gain.setTargetAtTime(0, ac.currentTime, .3); hiss.gain.setTargetAtTime(0, ac.currentTime, .3); } return; }
    if (timer) return;
    try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    ac.resume();
    if (!out) {
      // notes and their echoes all go through the water filter last, so everything still sounding changes as you go in or out
      out = ac.createGain(); low = ac.createGain(); lp = ac.createBiquadFilter(); shelf = ac.createBiquadFilter(); const mix = ac.createGain(), dl = ac.createDelay(), fb = ac.createGain();
      lp.type = 'lowpass'; lp.frequency.value = TOP(wet); shelf.type = 'highshelf'; shelf.frequency.value = 3000; shelf.gain.value = AIR(wet); dl.delayTime.value = .45; fb.gain.value = .35;
      out.connect(mix); out.connect(dl); dl.connect(fb); fb.connect(dl); dl.connect(mix); low.connect(mix); mix.connect(lp); lp.connect(shelf); shelf.connect(ac.destination);
      const n = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = n.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const src = ac.createBufferSource(), hp = ac.createBiquadFilter(), sway = ac.createOscillator(), sg = ac.createGain(); src.buffer = n; src.loop = true; hp.type = 'highpass'; hp.frequency.value = 4500;
      hiss = ac.createGain(); hiss.gain.value = 0; sway.frequency.value = .15; sg.gain.value = .006; sway.connect(sg); sg.connect(hiss.gain); // rising and falling, like waves
      src.connect(hp); hp.connect(hiss); hiss.connect(ac.destination); src.start(); sway.start();
    }
    for (const n of [out, low]) { n.gain.cancelScheduledValues(ac.currentTime); n.gain.setTargetAtTime(.8, ac.currentTime, .5); }
    bars(); timer = setInterval(bars, 4800); under(wet);
  }
  return { murk, chop, CHOP, weed, splash, music, under, chime, svg, drawIcon, playing: () => !!timer };
})();
