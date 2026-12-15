/* Dive extras for swim mode (view3d.js): seaweed on the seabed, a splash going in and coming out, patches of choppy or murky sea,
   and music, only if you turn it on. Nothing is saved or loaded. */
window.DiveFX = (() => {
  const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // Patches, 0 calm and clear to 1 choppy or murky: slow waves over the view's metres, a few hundred metres across. CHOP is the same sum in the water shader
  const murk = (x, z) => sm(.25, .8, .5 + .3 * Math.sin(x * .0071 + 1.3) * Math.sin(z * .0083 - .4) + .2 * Math.sin((x + z) * .0043 + 2.1));
  const chop = (x, z) => sm(.25, .8, .5 + .3 * Math.sin(x * .0062 - .7) * Math.sin(z * .0057 + 2.2) + .2 * Math.sin((x - z) * .0039 + .5));
  const CHOP = 'float chop(vec2 p) { return smoothstep(.25, .8, .5 + .3 * sin(p.x * .0062 - .7) * sin(p.y * .0057 + 2.2) + .2 * sin((p.x - p.y) * .0039 + .5)); }';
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
    for (let i = 0; i < 22; i++) h += '<i style="left:' + (Math.random() * 100).toFixed(1) + '%;--s:' + (6 + Math.random() * (down ? 18 : 12)).toFixed(0) + 'px;--d:' + (Math.random() * .35).toFixed(2) + 's;--t:' + (.7 + Math.random() * .6).toFixed(2) + 's"></i>';
    el.innerHTML = h; box.appendChild(el); setTimeout(() => el.remove(), 1800);
  }

  /* Music: a slow, calm loop made as it plays (Web Audio): soft chords and a few bell notes, with an echo */
  let ac = null, out = null, timer = 0, bar = 0;
  const CHORDS = [[50, 57, 62, 66], [47, 54, 59, 62], [43, 50, 55, 59], [45, 52, 57, 61]], BELLS = [62, 64, 66, 69, 71, 74, 76, 78];
  function tone(m, t, len, vol, type) {
    const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.value = 440 * 2 ** ((m - 69) / 12);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + Math.min(1.4, len * .3)); g.gain.exponentialRampToValueAtTime(.0004, t + len);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + len + .1);
  }
  function bars() {
    const t = ac.currentTime + .05, ch = CHORDS[bar++ % CHORDS.length];
    for (const m of ch) { tone(m - 12, t, 5.6, .035, 'sine'); tone(m, t, 5.4, .018, 'triangle'); }
    for (let i = 0; i < 4; i++) if (Math.random() < .55) tone(BELLS[Math.floor(Math.random() * BELLS.length)], t + i * 1.2 + Math.random() * .2, 1.8, .05, 'sine');
  }
  function music(on) {
    if (!on) { clearInterval(timer); timer = 0; if (out) out.gain.setTargetAtTime(0, ac.currentTime, .3); return; }
    if (timer) return;
    try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    ac.resume();
    if (!out) {
      out = ac.createGain(); const lp = ac.createBiquadFilter(), dl = ac.createDelay(), fb = ac.createGain();
      lp.type = 'lowpass'; lp.frequency.value = 1600; dl.delayTime.value = .45; fb.gain.value = .35;
      out.connect(lp); lp.connect(ac.destination); lp.connect(dl); dl.connect(fb); fb.connect(dl); dl.connect(ac.destination);
    }
    out.gain.cancelScheduledValues(ac.currentTime); out.gain.setTargetAtTime(.8, ac.currentTime, .5);
    bars(); timer = setInterval(bars, 4800);
  }
  return { murk, chop, CHOP, weed, splash, music, playing: () => !!timer };
})();
