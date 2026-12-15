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

  /* Seaweed: strands that sway, in beds with bare sand between, on the seabed around you; moved along as you swim */
  function weed(THREE) {
    const N = 360, CELL = 3.5, R = 42, geo = new THREE.PlaneGeometry(.24, 1, 1, 6); geo.translate(0, .5, 0);
    const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, fog: true }), uT = { value: 0 };
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uT = uT;
      sh.vertexShader = 'uniform float uT;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' +
        'float ph = instanceMatrix[3].x * .37 + instanceMatrix[3].z * .23, k = position.y * position.y;\n' +
        'transformed.x += sin(uT * 1.1 + ph) * .5 * k; transformed.z += cos(uT * .8 + ph * 1.3) * .35 * k;');
    };
    const mesh = new THREE.InstancedMesh(geo, mat, N), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    const COLS = [0x5d6b2a, 0x7a5a24, 0x3f7a3a, 0x8a6d2c, 0x2f5e3a];
    mesh.count = 0; mesh.frustumCulled = false; let at = null;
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
          const tall = Math.min(.6 + hash(i, j, 12 + k) * 2, -g[0] - .5);
          p.set(wx, baseY(g[0], g), wz); q.setFromAxisAngle(up, hash(i, j, 17 + k) * 6.28); sc.set(1, tall * exag, 1);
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
  let ac = null, out = null, low = null, timer = 0, bar = 0;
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
    const step = Math.min(10, Math.round(Math.log2(Math.max(1, pts)) * 1.5)), m = 69 + [0, 2, 5, 7, 9][step % 5] + 12 * Math.floor(step / 5), t = ac.currentTime + .02;
    tone(m, t, 2.4, .09, 'sine'); tone(m + 12, t, 1.8, .045, 'sine'); tone(m + 19, t, 1.3, .03, 'sine'); tone(m + 24, t, .9, .02, 'sine');
  }
  function bars() {
    const t = ac.currentTime + .05, ch = CHORDS[bar++ % CHORDS.length];
    bass(ch[0] - 24, t, 4.9);
    for (const m of ch) { tone(m - 12, t, 5.6, .035, 'sine'); tone(m, t, 5.4, .018, 'triangle'); }
    for (let i = 0; i < 4; i++) if (Math.random() < .55) tone(BELLS[Math.floor(Math.random() * BELLS.length)], t + i * 1.2 + Math.random() * .2, 1.8, .05, 'sine');
  }
  function music(on) {
    if (!on) { clearInterval(timer); timer = 0; if (out) { out.gain.setTargetAtTime(0, ac.currentTime, .3); low.gain.setTargetAtTime(0, ac.currentTime, .3); } return; }
    if (timer) return;
    try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    ac.resume();
    if (!out) {
      out = ac.createGain(); const lp = ac.createBiquadFilter(), dl = ac.createDelay(), fb = ac.createGain();
      lp.type = 'lowpass'; lp.frequency.value = 1600; dl.delayTime.value = .45; fb.gain.value = .35;
      out.connect(lp); lp.connect(ac.destination); low = ac.createGain(); low.connect(ac.destination); lp.connect(dl); dl.connect(fb); fb.connect(dl); dl.connect(ac.destination);
    }
    for (const n of [out, low]) { n.gain.cancelScheduledValues(ac.currentTime); n.gain.setTargetAtTime(.8, ac.currentTime, .5); }
    bars(); timer = setInterval(bars, 4800);
  }
  return { murk, chop, CHOP, weed, splash, music, chime, svg, drawIcon, playing: () => !!timer };
})();
