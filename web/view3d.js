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
   Swim puts the camera at the sea surface (W A S D or the arrows, mouse to look, Space or C held to dive, Q to swim up); see startSwim.
   Weights change how you sink and rise; in a Dive Challenge there's breath to watch and rest to take; see DIVE.
   A round map of the aerial photos shows where you are; see miniMap.
     dive (optional): { lat, lon, face }: start swimming there at once, facing face ([x, y] NZTM) if given. swimIn (optional): (x, y) => bool, NZTM: where you may swim with no
            ground known (over a hole in the readings), so you don't swim off the edge into nothing. noSwim (optional): no Swim button
   With sealife.js and finds.js, there are markers in the water for what's been recorded there, to swim to and open, for points; see LIFE.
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
  /* The new renderer (engine.js) draws the swim; the 3D model is drawn as before. gfx: how good, from the settings (the cog); 'original' is the old look. own: the person's own changes to that.
     HD is null when it's off, or the browser can't */
  const GFX0 = matchMedia('(pointer: coarse)').matches ? 'original' : 'auto'; // phones start on the plain look: the new renderer is too much for most, and glitches; the cog has the rest
  let HD = null, gfx = GFX0; try { gfx = localStorage.getItem('howdeep.hd.q') || GFX0; } catch (e) {}
  const OWN = { res: 0, shadows: true, beams: true, weed: 1, fps: false }; let own = { ...OWN }; try { own = { ...OWN, ...JSON.parse(localStorage.getItem('howdeep.hd.own') || '{}') }; } catch (e) {}
  const COG = Array.from({ length: 8 }, (_, i) => { const a = i * Math.PI / 4, q = (r, t) => (12 + r * Math.sin(a + t)).toFixed(2) + ' ' + (12 - r * Math.cos(a + t)).toFixed(2); return (i ? 'L' : 'M') + q(7.3, -.3) + 'L' + q(10, -.18) + 'L' + q(10, .18) + 'L' + q(7.3, .3); }).join('') + 'Z';
  const LAND = [0.62, 0.55, 0.45], GREY = [0.80, 0.82, 0.84];

  function dialog() {
    if ($('v3d')) return;
    document.head.insertAdjacentHTML('beforeend', `<style>
        .v3d:not(.swimming) .v3d-gfx { display: none; } .v3d-bar .v3d-gfx { padding: 0 9px; display: inline-flex; align-items: center; }
        #gfxSet { margin: 64px 16px auto auto; border: 0; border-radius: 8px; padding: 16px 18px; width: 330px; max-width: calc(100vw - 20px); max-height: calc(100dvh - 84px); overflow: auto; box-sizing: border-box; background: var(--bg); color: var(--text); box-shadow: 0 6px 30px rgba(0,0,0,.4); font: 15px/1.4 var(--font); }
        #gfxSet::backdrop { background: none; } #gfxSet h2 { font-size: 18px; margin: 0 40px 6px 0; } #gfxSet h3 { font-size: 15px; margin: 12px 0 0; padding-top: 12px; border-top: 1px solid var(--rule); } #v3dTide small { display: block; margin-top: -4px; color: var(--grey); font-size: 13px; } #gfxSet .x { position: absolute; right: 8px; top: 8px; width: 40px; height: 40px; border: 0; background: none; color: inherit; font-size: 16px; cursor: pointer; }
        #gfxSet label { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 42px; } #gfxSet label.off { opacity: .45; } #gfxSet output { font-variant-numeric: tabular-nums; }
        #gfxSet select { font: inherit; font-size: 16px; padding: 5px 8px; border: 1px solid var(--rule); background: var(--bg); color: var(--text); } #gfxSet input[type=range] { width: 100%; margin: 0 0 8px; accent-color: var(--base); } #gfxSet input[type=checkbox] { width: 22px; height: 22px; accent-color: var(--base); }
        #gfxSet .now { margin: 8px 0 12px; padding: 8px 10px; background: var(--wash); border-radius: 4px; font-size: 14px; font-variant-numeric: tabular-nums; } #gfxSet .now b { font-size: 17px; }
        #v3dFps { position: absolute; left: 50%; top: 52px; transform: translateX(-50%); z-index: 2; padding: 2px 9px; border-radius: 4px; background: rgba(8,32,46,.72); color: #fff; font-size: 12px; white-space: nowrap; pointer-events: none; font-variant-numeric: tabular-nums; }
      </style>`);
    const el = document.createElement('div');
    el.className = 'v3d'; el.id = 'v3d'; el.hidden = true; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'The seabed in 3D');
    el.innerHTML = '<div class="v3d-bar"><div class="brand"><div class="brand-name"><a href="./" target="_blank" rel="noopener" style="color:inherit;text-decoration:none" title="HowDeep, in a new tab">HowDeep</a></div><a class="brand-by" href="https://www.rutherfordecology.co.nz/" target="_blank" rel="noopener" style="text-decoration:none">by <strong>Rutherford</strong>&nbsp;<em>ecology</em></a></div>' +
      '<b id="v3dTitle">The seabed in 3D</b><button class="btn v3d-other" type="button" id="v3dOther">Choose another reserve</button>' +
      '<span class="v3d-help" style="font-size:12.5px;opacity:.8">Left-click and drag to rotate. Right-click and drag to move. Scroll to zoom.</span>' +
      '<button class="btn ghost" type="button" id="v3dAbout" aria-haspopup="dialog">About</button><span class="v3d-model-opts"><span class="seg" role="group" aria-label="Draw as"><button type="button" data-draw="sheet" title="A solid surface, shaded as if lit from the north-west">Sheet</button><button type="button" data-draw="points" title="One point for each reading">Points</button></span>' +
      '<label>Height × <input type="range" id="v3dExag" min="1" max="10" step="0.1" value="1"><span id="v3dExagVal">1.0×</span></label>' +
      '<label class="v3d-bydepth">Darkest at <input type="range" id="v3dDeep" min="0" max="23" step="1" value="0" title="Far left: the deepest water here"><span id="v3dDeepVal">Auto</span></label>' +
      '<label id="v3dContL">Contours <select id="v3dCont">' + [[0, 'Off'], [-1, 'Auto'], [1, '1 m'], [2, '2 m'], [5, '5 m'], [10, '10 m'], [20, '20 m'], [50, '50 m']].map(([v, t]) => '<option value="' + v + '">' + t + '</option>').join('') + '</select></label>' +
      '<label>Points <input type="range" id="v3dSize" min="1" max="6" step="0.5" value="2"><span id="v3dSizeVal">2</span></label>' +
      '<label class="v3d-lifeon" id="v3dLifeL" hidden title="Markers where sea life has been recorded, to swim to and open"><input type="checkbox" id="v3dLifeOn"> Sea life</label><label><input type="checkbox" id="v3dDark"> Dark</label></span><button class="btn ghost v3d-gfx" type="button" id="v3dCog" aria-label="Settings" aria-haspopup="dialog" title="Settings: tide, sound and graphics"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="' + COG + '"/><circle cx="12" cy="12" r="3.2"/></svg></button><button class="btn ghost" type="button" id="v3dSwim" title="Swim at the surface and dive to the seabed">Swim</button><button class="btn" type="button" id="v3dClose">Close</button></div>' +
      '<div class="v3d-view" id="v3dView"><div class="v3d-msg" id="v3dMsg" hidden></div><div id="v3dLod" hidden style="position:absolute;left:10px;top:10px;background:rgba(255,255,255,.85);color:#123;font-size:12px;padding:3px 7px;border-radius:3px;pointer-events:none"></div><div class="v3d-info" id="v3dInfo" hidden></div>' +
      '<div class="v3d-swim" id="v3dHud" hidden><div class="v3d-depth" id="v3dDepth"></div><div class="v3d-mission" id="v3dMission" hidden></div><div class="v3d-keys"><b>W A S D</b> swim · <b>Space</b> (hold) dive · <b>Q</b> (hold) up · <b>Shift</b> faster · <b>+ −</b> weights · <b>mouse</b> look, click to lock it · <b>E</b> or click opens a marker · <b>wheel</b> or <b>M</b> map zoom · <b>Esc</b> frees the mouse</div>' +
      '<button class="v3d-mini" type="button" id="v3dMini" aria-label="Map of where you are: change how far it shows" title="Change how far the map shows (mouse wheel, or M)"><canvas></canvas><span id="v3dMiniSay"></span></button>' +
      '<div class="v3d-stick" id="v3dStick" aria-label="Swim"><i></i></div><button class="v3d-dive" type="button" id="v3dDive">Dive</button><button class="v3d-dive v3d-up" type="button" id="v3dUp">Up</button>' +
      '<div class="v3d-dim" id="v3dDim"></div><div class="v3d-air" id="v3dAir" hidden><b></b><span></span></div>' +
      '<div class="v3d-kg" role="group" aria-label="Weights"><button type="button" id="v3dLess" aria-label="1 kg less weight" title="1 kg less ( [ )">−</button><span><b id="v3dKg"></b> weights</span><button type="button" id="v3dMore" aria-label="1 kg more weight" title="1 kg more ( ] )">+</button></div>' +
      '<button class="v3d-safe" type="button" id="v3dSafe" aria-label="Dive safety" aria-haspopup="dialog" title="Dive safety"><svg viewBox="0 0 48 43" aria-hidden="true"><path d="M24 3 45 40H3Z" fill="#ffd23f" stroke="#17242c" stroke-width="3.5" stroke-linejoin="round"/><path d="M24 15v12" stroke="#17242c" stroke-width="4.5" stroke-linecap="round"/><circle cx="24" cy="33.5" r="2.6" fill="#17242c"/></svg></button>' +
      '<i class="v3d-aim"></i><div class="v3d-life" id="v3dLife" hidden></div><div class="v3d-ask" id="v3dAsk" hidden><span class="k"><b>E</b> or click: what is it?</span><span class="t">Tap it: what is it?</span></div><div class="v3d-ask" id="v3dSay" hidden></div><div class="v3d-ask" id="v3dLock" hidden></div><div class="v3d-ask" id="v3dFind" hidden><b>F</b> to find out more</div><div class="v3d-pop" id="v3dPop" role="status" hidden></div><div class="v3d-card" id="v3dCard" hidden></div><div class="v3d-medal" id="v3dMedal" role="status" hidden></div></div></div>' +
      '<div class="v3d-foot"><div class="v3d-key" id="v3dKey"></div><div id="v3dFoot"></div></div>';
    el.insertAdjacentHTML('beforeend', '<div class="v3d-phonebar"><button type="button" id="v3dCog2" aria-label="Settings">⚙</button><button type="button" id="v3dCards">Cards</button><button type="button" id="v3dExit" aria-label="Leave the dive">✕</button></div>' +
      '<div class="v3d-turn" id="v3dTurn"><div><span>⟳</span>Turn your phone sideways</div></div>');
    document.body.appendChild(el);
    $('v3dInfo').addEventListener('click', ev => { if (ev.target.closest('.v3d-info-x')) $('v3dInfo').hidden = true; });
    $('v3dClose').onclick = () => { if (swim && !confirm('Do you want to finish your dive?')) return; close3d(); }; // easy to hit when you meant a card's ✕
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('v3d').hidden) { if (document.querySelector('dialog[open]')) return; if (caught) uncatch(); else if (!swim) close3d(); } }); // swimming, Esc only frees the mouse (the browser does that); leaving is Go to 3D model
    swimControls(el); settingsBox();
    $('v3dCog').onclick = () => { $('v3dCog').blur(); settings(); };
    $('v3dExag').oninput = (e) => { v3.exag = +e.target.value; $('v3dExagVal').textContent = v3.exag.toFixed(1) + '×'; if (view) view.group.scale.y = v3.exag; };
    $('v3dSize').oninput = (e) => { v3.size = +e.target.value; $('v3dSizeVal').textContent = v3.size; try { localStorage.setItem('howdeep.web.size', v3.size); } catch (er) {} if (view && view.pts) view.pts.material.size = v3.size; };
    $('v3dDeep').oninput = (e) => { v3.scale = +e.target.value; cancelAnimationFrame(deepRaf); deepRaf = requestAnimationFrame(recolour); };
    $('v3dCont').onchange = (e) => { v3.cont = +e.target.value; try { localStorage.setItem('howdeep.web.cont3d', v3.cont); } catch (er) {} contours(); };
    $('v3dLifeOn').checked = LIFE.on; // its toggle stays hidden: sea life is always on
    $('v3dLifeOn').onchange = (e) => { LIFE.on = e.target.checked; try { localStorage.setItem('howdeep.web.life', LIFE.on ? '1' : '0'); } catch (er) {} if (swim) { swim.look = undefined; if (!LIFE.on) dropLife(); } };
    $('v3dOther').onclick = () => { close3d(); if (window.showAllReserves) window.showAllReserves(); else location.href = '?reserves=1'; }; // back to the map, with all the reserves to pick from
    $('v3dAbout').onclick = () => { const a = document.getElementById('about'); if (a && a.showModal) a.showModal(); };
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
  const CONT = { uSun: { value: 1 }, uStep: { value: 0 }, uMid: { value: 0 }, uRock: { value: 0 }, uT: { value: 0 }, uEye: { value: -1 }, uWetSee: { value: 20 }, uWet: { value: null }, uAer: { value: null }, uAerSand: { value: null }, uAerC: { value: [0, 0] }, uAerS: { value: 3000 }, uAerOn: { value: 0 } }; // uAer: the aerial photo round you while swimming (see aerial) // uWet's colour is made with the first sheet, once THREE is loaded // uEye: m above the sea, looking down into it while swimming; -1 otherwise
  /* While swimming the seabed is rock coloured, not coloured by depth: grey to black, mottled with olive, rust and paler patches, darker where it's steep. It's
     for looks: the LiDAR doesn't say what the bottom is made of. The grain is worked out in the shader, and goes once it's finer than the pixels */
  const ROCK = `
    uniform float uRock, uT;
    float hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float patches(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
      return mix(mix(hash2(i), hash2(i + vec2(1., 0.)), f.x), mix(hash2(i + vec2(0., 1.)), hash2(i + vec2(1., 1.)), f.x), f.y); }
    /* Sunlight through the ripples: the same waves as the sea's surface (waterMesh), at the same moment. Where a wave above bulges,
       its light gathers into a bright line on the seabed below; the deeper, the more it gathers and the fainter it gets */
    ${DiveFX.CHOP}
    float curve(vec2 p, float px, float a, float len, float steep) { // how much one train of ripples bends the surface here
      vec2 d = vec2(cos(a), sin(a)); float k = 6.2832 / len;
      return -sin(dot(p, d) * k + uT * sqrt(9.8 * k)) * steep * k * (1. - smoothstep(.15, .5, px / len));
    }
    float caustic(vec2 q, float px, float h) {
      vec2 p = q + .35 * vec2(sin(q.y * .9 + uT * .5), sin(q.x * .8 - uT * .4)) + 1.6 * vec2(sin(q.y * .13), sin(q.x * .11));
      p += 1.3 * (vec2(patches(q * .45 + uT * .07), patches(q * .45 + 17. - uT * .06)) - .5) + .55 * (vec2(patches(q * 1.3 - uT * .15 + 5.), patches(q * 1.3 + 9. + uT * .12)) - .5); // bent by random noise, drifting, so no two places match
      float L = curve(p, px, .5, 9., .07) + curve(p, px, 1.3, 5.3, .07) + curve(p, px, -.3, 3.1, .08) + curve(p, px, 2.1, 1.9, .08) + curve(p, px, .9, 1.1, .08) + curve(p, px, -1.1, .63, .07)
        + curve(p, px, 2.7, .83, .06) + curve(p, px, -2.3, 1.43, .07) + curve(p, px, .23, 2.37, .05); // more trains, at odd angles
      L *= (1. + 1.8 * chop(q)) * (.25 + 1.1 * patches(q * .18 + vec2(uT * .03, -uT * .02)) * patches(q * .5 - 3. + uT * .05)); // random brighter and fainter patches, drifting
      float g = 1. / max(.06, 1. + L * min(-h, 5.) * .35), f = pow(smoothstep(.8, 7., g), .7) * .5 + (min(g, 2.) - 1.) * .05; // graduated: bright where it gathers, shading off through softer light to a touch darker between
      return f * exp(h / 9.) * smoothstep(-.15, -.6, h);
    }
    vec3 rock(vec2 p, float px, float steep) {
      mat2 m = mat2(.8, .6, -.6, .8); float big = patches(p / 17.) * .6 + patches(m * p / 6.) * .4;
      float small = mix(.5, patches(m * p / 1.7), 1. - smoothstep(.4, 1.2, px)) * .5 + mix(.5, patches(p / .55), 1. - smoothstep(.12, .4, px)) * .3 + mix(.5, patches(m * p / .16), 1. - smoothstep(.04, .12, px)) * .2;
      vec3 c = mix(vec3(.21, .21, .22), vec3(.45, .45, .46), smoothstep(.25, .75, big)); // NZ rock: greywacke and basalt, near black to mid grey
      c = mix(c, vec3(.29, .32, .27), smoothstep(.5, .85, patches(m * p / 9. + 40.)) * .55); // mottled: olive-grey with growth
      c = mix(c, vec3(.37, .31, .29), smoothstep(.55, .9, patches(p / 13. + 80.)) * .4); // a little rust-grey staining
      c = mix(c, vec3(.56, .55, .53), smoothstep(.6, .9, patches(m * p / 4. + 120.)) * .35); // paler flecks of stone
      return c * (.72 + .56 * small) * mix(1., .72, smoothstep(.4, 1.6, steep));
    }
  `;
  function contours() { if (view && view.base) CONT.uStep.value = v3.cont < 0 ? tidy(view.base.deep / 10) : v3.cont; $('v3dCont').value = v3.cont; }
  function sheetMaterial() {
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    m.extensions = { derivatives: true }; if (!CONT.uWet.value) CONT.uWet.value = new THREE.Color();
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, CONT);
      s.vertexShader = 'uniform float uMid; varying float vH, vD; varying vec2 vXZ, vTilt;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vH = position.y + uMid; vXZ = position.xz; vTilt = -normal.xz / (abs(normal.y) < .1 ? .1 : normal.y); vD = length((modelViewMatrix * vec4(transformed, 1.)).xyz);');
      s.fragmentShader = 'uniform float uSun, uStep, uEye, uWetSee, uAerS, uAerOn; uniform vec3 uWet; uniform vec2 uAerC; uniform sampler2D uAer; varying float vH, vD; varying vec2 vXZ, vTilt;\n' + ROCK + s.fragmentShader.replace('#include <fog_fragment>', `if (uAerOn > 0.) { float dry = smoothstep(-.3, .5, vH); gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(gl_FragColor.rgb, diffuseColor.rgb, .45) * .85, dry); } // dry land while swimming: the two lights together wash the photo out and shade slopes hard, so half the shading and a little dimmer
        #include <fog_fragment>
        if (uEye > 0. && vH < 0.) { float under = vD * -vH / (uEye - vH); gl_FragColor.rgb = mix(gl_FragColor.rgb, uWet, clamp(under / uWetSee, 0., 1.)); } // from above, the seabed fades with the water it's seen through, as it does underwater`).replace('#include <color_fragment>', `#include <color_fragment>
        if (uRock > 0. && vH < 0.) { float px = max(length(dFdx(vXZ)), length(dFdy(vXZ))); diffuseColor.rgb = rock(vXZ, px, length(vTilt));
          diffuseColor.rgb *= 1. + caustic(vXZ, px, vH) * uSun * mix(.6, .3, smoothstep(.4, 1.6, length(vTilt))) * vec3(.95, 1., 1.05); } // light, less on steep sides
        if (uAerOn > 0. && vH > -.3) { // dry land coloured from the aerial photo, low-res; not on steep faces, which the photo, taken from above, only smears down
          vec2 t = (vXZ - uAerC) / uAerS + .5; vec4 a = texture2D(uAer, vec2(t.x, 1. - t.y));
          float lev = 1. - smoothstep(.8, 1.8, length(vTilt)), w = a.a * smoothstep(-.3, .5, vH) * lev * smoothstep(0., .06, min(min(t.x, t.y), min(1. - t.x, 1. - t.y)));
          vec3 green = vec3(.36, .46, .27) * (.82 + .3 * patches(vXZ / 90.) + .12 * patches(vXZ / 23. + 7.)); // past the photo: generic grass and scrub, in patches, above the beach
          diffuseColor.rgb = mix(diffuseColor.rgb, green, smoothstep(.5, 3., vH) * lev * .9);
          diffuseColor.rgb = mix(diffuseColor.rgb, a.rgb * 1.1, w * .9); }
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
  function pointsMaterial() {
    const m = new THREE.PointsMaterial({ size: v3.size, sizeAttenuation: false, vertexColors: true });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, CONT);
      s.vertexShader = 'uniform float uMid; varying float vH; varying vec2 vXZ;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vH = position.y + uMid; vXZ = position.xz;');
      s.fragmentShader = 'varying float vH; varying vec2 vXZ;\n' + ROCK + s.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n if (uRock > 0. && vH < 0.) diffuseColor.rgb = rock(vXZ, .3, 0.);');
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
      if (d.K && d.K[k] >= 2) { r = (r + GREY[0]) / 2; g = (g + GREY[1]) / 2; b = (b + GREY[2]) / 2; } // the offshore grid, paler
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
    const pts = new THREE.Points(geo, pointsMaterial());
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
  function freeTile(t) { if (t.sheet) for (const o of [t.pts, t.sheet]) { plain(o); view.group.remove(o); o.geometry.dispose(); o.material.dispose(); } }
  function dropTiles() { const v = view; if (!v) return; if (v.tiles) for (const t of v.tiles.values()) freeTile(t); v.tiles = new Map(); v.tileQ = []; v.baseSig = ''; }
  function lodSoon() { clearTimeout(lodWait); lodWait = setTimeout(lod, 400); }
  function lod() {
    const v = view, m = model;
    if (!v || !m || !m.refine || !m.extent || !v.base || $('v3d').hidden) return;
    const b = v.base, ox = m.d.ox, oy = m.d.oy, cov = covered(), e = m.extent, top = m.tileCell || b.cell, now = performance.now();
    const h = v.renderer.domElement.clientHeight || 1, pa = 2 * Math.tan(v.camera.fov * Math.PI / 360) / h;
    const cam = v.camera.position, camX = cam.x + ox, camY = -cam.z + oy, camH = Math.abs(swim && swim.camY != null ? swim.camY : cam.y); // swimming: without the bob, so the detail doesn't flip back and forth with it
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
    if (sig !== v.baseSig) { v.baseSig = sig; 
      // into the same buffer: a new one each time would leave the old in the graphics memory
      const g = v.sheet.geometry, idx = sheetIndex(m.d, m.cell || 1, fine).idx; g.setDrawRange(0, idx.length);
      if (idx.length) { g.index.array.set(idx); g.index.updateRange = { offset: 0, count: idx.length }; g.index.needsUpdate = true; }
    }
    v.tileQ = need.sort((a, q) => a.far / a.c - q.far / q.c); // near and coarse first
    $('v3dLod').textContent = 'Loading detail… ' + need.length; $('v3dLod').hidden = !need.length;
    while (need.length && (v.workers || 0) < 3) loadTiles(); // three at a time: mostly waiting on the network
  }
  async function loadTiles() {
    const v = view, m = model; v.workers = (v.workers || 0) + 1; v.tileBusy = true;
    try {
      while (v.tileQ.length && m === model && v === view) {
        const q = v.tileQ.shift(); if (v.tiles.has(q.k)) continue;
        const t = { k: q.k, c: q.c, bx: q.bx, done: false, used: v.lodAt, on: false }; v.tiles.set(q.k, t);
        let d; try { d = await m.refine(q.bx[0] - q.c, q.bx[1] - q.c, q.bx[2] + q.c, q.bx[3] + q.c, q.c); } catch (er) { console.warn(er); v.tiles.delete(q.k); break; }
        if (m !== model || v !== view || !v.base) return;
        t.done = true;
        if (d && d.n) {
          const b = v.base, dx = d.ox - m.d.ox, dy = d.oy - m.d.oy, sh = shapes(d, q.c, b.mid, b.deep, dx, dy), cov = covered();
          if (q.c >= b.cell) sh.sheet.geometry.setIndex(new THREE.BufferAttribute(sheetIndex(d, q.c, [[cov[0] - d.ox, cov[1] - d.oy, cov[2] - d.ox, cov[3] - d.oy]]).idx, 1)); // the opening model has that part
          sh.pts.visible = sh.sheet.visible = false; v.group.add(sh.pts); v.group.add(sh.sheet);
          Object.assign(t, { pts: sh.pts, sheet: sh.sheet, d }); fancy(sh.sheet);
        }
        const keep = lite ? 25 : KEEP; if (v.tiles.size > keep) { // let the least lately used go
          const old = [...v.tiles.values()].filter(o => o.done && !o.on && o.used < v.lodAt).sort((a, c) => a.used - c.used); // never one this view still wants
          for (const o of old.slice(0, v.tiles.size - keep)) { freeTile(o); v.tiles.delete(o.k); }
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
    for (const k of ['pts', 'sheet', 'sea']) if (v[k]) { plain(v[k]); v.group.remove(v[k]); v[k].geometry.dispose(); v[k].material.dispose(); v[k] = null; }
    let lo = Infinity, hi = -Infinity; for (let k = 0; k < d.n; k++) { if (d.H[k] < lo) lo = d.H[k]; if (d.H[k] > hi) hi = d.H[k]; }
    const mid = (lo + hi) / 2; // heights about the middle, so Height × stretches up and down from there and the view stays put
    const auto = Math.max(1, -lo), last = Math.min(SCALES.length - 1, Math.max(1, SCALES.findIndex(q => q >= auto)) + 2); // two steps past the deepest: the tiles round it may go deeper
    if (v3.scale > last) v3.scale = 0;
    $('v3dDeep').max = last; $('v3dDeep').value = v3.scale;
    const deep = SCALES[v3.scale] || auto, sh = shapes(d, cell, mid, deep, 0, 0);
    v.pts = sh.pts; v.sheet = sh.sheet; v.group.add(v.pts); v.group.add(v.sheet); v.group.scale.y = v3.exag;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < d.n; k++) { if (d.X[k] < x0) x0 = d.X[k]; if (d.X[k] > x1) x1 = d.X[k]; if (d.Y[k] < y0) y0 = d.Y[k]; if (d.Y[k] > y1) y1 = d.Y[k]; }
    CONT.uMid.value = mid - SEA;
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
    const tt = model.title || 'The seabed in 3D'; $('v3dTitle').textContent = tt.replace(/ Marine Reserve$/, ''); $('v3dTitle').title = tt; // short, to fit beside the button
    $('v3dSwim').hidden = !(lo < -SWIM.min) || !!model.noSwim;
    view.d = d; built = true;
  }
  function key() {
    const d = model.d, { deep, lo, hi } = view.base;
    $('v3dDeepVal').textContent = v3.scale ? SCALES[v3.scale] + ' m' : 'Auto';
    const offshore = d.K && d.K.some(q => q >= 2);
    const g = '<span class="ramp" style="background:linear-gradient(90deg,' + [0, .25, .5, .75, 1].map(t => { const i = Math.round(t * 256) * 3; return 'rgb(' + RAMP[i] + ',' + RAMP[i + 1] + ',' + RAMP[i + 2] + ')'; }).join(',') + ')"></span>';
    $('v3dKey').innerHTML = '<span>Depth: 0 m</span>' + g + '<span>' + (v3.scale ? deep + ' m' + (deep < -lo ? '+' : '') : deep.toFixed(1) + ' m') + '</span>' + (offshore ? '<span><i style="background:#9fb3c0"></i>paler: the offshore grid (a depth every 400 m or so) or filled in</span>' : '') +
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
      (h < 0 ? (src >= 2 ? '≈ ' + Math.round(-h) : (-h).toFixed(1)) + ' m deep' : h.toFixed(1) + ' m above NZVD2016') + '</b><br>' +
      (src === 3 ? 'Filled in between readings<br>' : src === 2 ? 'Offshore grid, a depth every 400 m or so<br>' : src === 1 ? 'Land LiDAR<br>' : '') + ddm(q[1], 'N', 'S') + ', ' + ddm(q[0], 'E', 'W');
    box.hidden = false;
    const vr = $('v3dView').getBoundingClientRect();
    let x = ev.clientX - vr.left + 12, y = ev.clientY - vr.top + 12;
    if (x + box.offsetWidth > vr.width - 8) x = Math.max(8, ev.clientX - vr.left - box.offsetWidth - 12);
    if (y + box.offsetHeight > vr.height - 8) y = Math.max(8, vr.height - box.offsetHeight - 8);
    box.style.left = x + 'px'; box.style.top = y + 'px';
  }
  /* ---------- Swim: the camera at the sea surface, as in a game; down while the dive key is held, back up when it's let go ---------- */
  // Metres and seconds. eye: above the sea at the surface; clear: above the seabed; min: the shallowest water to swim in; see: how far you see underwater
  const SWIM = { eye: .35, clear: .8, min: .5, speed: 1.6, fast: 3, dive: 1.3, diveFast: 2.5, see: 20, // m/s: a snorkeller with fins cruises at 1 to 1.5, sprints at about 2.5
   
    tall: 2, wade: .8, walk: 1.4, run: 4, steep: 2 }; // where it's too shallow to swim you stand up and walk, ashore too. tall: your eyes above the ground; wade: the deepest water you stand in; steep: the most it may rise in a metre
  /* Weights, in kg: more sinks you faster and is harder to come up with. Near the surface you float; deeper, less so (level: the depth
     where what you usually wear neither floats nor sinks), and then you sink.
     A Dive Challenge has breath too: air, seconds of it (quicker when you're swimming fast), and at none you're taken up. Each second under asks for rest seconds at the surface; owing more than giddy
     sways the view, and at faint there's no diving till it's down to giddy again. It never owes more than faint, so that's the longest rest. */
  const DIVE = { kg: 4, kgMax: 10, heavy: 7, perKg: .35, level: 5, lift: .35, air: 30, hard: 1.6, fill: 5, fast: 2, rest: .4, giddy: 8, faint: 20 };
  let kg = DIVE.kg; try { const k = localStorage.getItem('howdeep.web.kg'); if (k !== null && +k >= 0 && +k <= DIVE.kgMax) kg = Math.round(+k); } catch (e) {}
  const floats = (h) => (DIVE.kg - kg) * DIVE.perKg + DIVE.lift * Math.max(-1.5, Math.min(1, 1 + h / DIVE.level)); // m/s up, left to yourself: gently, so the usual weights hold you down at reef depths
  function weigh(by) {
    const to = Math.max(0, Math.min(DIVE.kgMax, kg + by)); if (to !== kg) { kg = to; try { localStorage.setItem('howdeep.web.kg', kg); } catch (e) {} }
    $('v3dKg').textContent = kg + ' kg'; $('v3dLess').disabled = kg === 0; $('v3dMore').disabled = kg === DIVE.kgMax;
    if (by) say(kg + ' kg: ' + (kg >= DIVE.heavy ? 'too heavy. You sink fast, and coming up is hard work' : kg > DIVE.kg ? 'sinks faster, slower to come up' : kg === DIVE.kg ? 'about right' : 'floats more, slower to get down'), 2500);
  }
  function breathe(s, dt, fast) { // the Dive Challenge's breath and rest
    // Diving well: 6 or more dives in the last 5 minutes with no blackout, and you're relaxed enough for 40 s. Black out and it's back to 30
    const now = performance.now(); s.play = (s.play || 0) + dt; if (!s.cap) s.cap = DIVE.air; s.dives = s.dives || [];
    if ((s.h < 0) !== !!s.down) { s.down = s.h < 0; if (s.down) s.dives.push(now); }
    while (s.dives.length && now - s.dives[0] > 300000) s.dives.shift();
    if (s.cap < 40 && s.play > 300 && s.dives.length >= 6 && !(now - (s.lastOut || -1e9) < 300000)) { s.cap = 40; say('Lots of good dives, no blackouts: you\'re relaxed and diving well. 40 seconds of breath now', 4500); }
    if (s.h < 0) {
      const card = $('v3dCard'); if (caught && !card.hidden && card.style.visibility !== 'hidden' || !document.hasFocus()) return; // time stands still while you read a card, or are away reading more about it
      s.air = Math.max(0, s.air - dt * (fast ? DIVE.hard : 1)); s.owe = Math.min(DIVE.faint, s.owe + dt * DIVE.rest); if (s.owe >= DIVE.faint) s.faint = true;
      if (s.air < 10 && !s.warned) { s.warned = true; say('Head up now', 2500); }
      if (!s.air && !s.spent) { s.spent = true; s.out = s.lastOut = performance.now(); DiveFX.faint(true); if (s.cap > DIVE.air) { s.cap = DIVE.air; s.air = Math.min(s.air, s.cap); } } // out of breath you black out where you are
    } else {
      s.spent = s.warned = false;
      s.air = Math.min(s.cap, s.air + dt * s.cap / DIVE.fill); s.owe = Math.max(0, s.owe - dt);
      if (s.owe <= DIVE.giddy) s.faint = false;
    }
    if (s.out && performance.now() - s.out > 5000) { // and come to at the surface, brought up, with the longest rest to do
      s.out = 0; DiveFX.faint(false); s.spent = false; s.h = SWIM.eye; s.vh = s.vx = s.vz = 0; s.owe = DIVE.faint; s.faint = true;
      if (s.res && Math.random() < .8) { // most times it costs you this reserve's challenge: cards, points and medals; you start again
        const slug = s.res.slug, L = lifeOf(); finds.clear(slug); if (window.missions) missions.clear(slug); uncatch(); if (L) { for (const r of L.list) if (r.open) { r.open = false; dropSprite(r); } score(L); }
        say('You blacked out. Close call: your dive buddy brought you up. But your points here are gone: start again', 8000);
      } else say('You blacked out. Close call: your dive buddy brought you up. Lucky this time: rest now', 6000);
    }
    s.dizzy = Math.max(0, Math.min(1, (s.owe - DIVE.giddy) / (DIVE.faint - DIVE.giddy)));
  }
  function cantDive(s) { // why not, or ''
    return !s.res || s.h < 0 ? '' : s.faint ? 'Too dizzy to dive. Rest for ' + Math.ceil(s.owe - DIVE.giddy) + ' s' : s.air < 4 ? 'Get your breath back first' : '';
  }
  function breathHud(s) {
    const up = s.h >= 0, left = Math.ceil(s.air), box = $('v3dAir');
    $('v3dSafe').classList.toggle('on', kg >= DIVE.heavy || s.dizzy > 0 || !up && !!s.res && s.air < 7);
    // Running out: the view narrows, fading in and out, quicker and closer as the breath goes, before it goes black
    const dim = $('v3dDim'), near = up || !s.res ? 0 : Math.min(1, Math.max(0, 1 - s.air / 12)), t = performance.now(); // pulsing from 12 s left
    const pulse = near ? .7 + .3 * Math.sin(t / (420 - 220 * near)) : 0, shut = near * (.7 + .3 * pulse);
    dim.classList.toggle('out', !!s.out); dim.style.setProperty('--in', (25 - 22 * shut).toFixed(1) + '%'); dim.style.setProperty('--out', (78 - 45 * shut).toFixed(1) + '%');
    dim.style.opacity = !s.res ? 0 : s.out ? 1 : Math.max(s.dizzy * .6, near * pulse).toFixed(2);
    if (!s.res) return;
    box.style.setProperty('--air', s.air / (s.cap || DIVE.air)); box.className = 'v3d-air' + (s.air < 5 ? ' low' : s.air <= 10 ? ' half' : '');
    box.firstChild.textContent = left; box.lastChild.textContent = !up ? 'breath' : s.faint ? 'dizzy: rest\u00a0' + Math.ceil(s.owe - DIVE.giddy) + '\u00a0s' : s.owe >= 1 ? 'rest\u00a0' + Math.ceil(s.owe) + '\u00a0s' : 'rested';
  }
  let safety = null;
  function diveSafety() { // the card behind the yellow triangle; the dive waits while it's open
    if (document.pointerLockElement) document.exitPointerLock(); letGo();
    if (!safety) {
      document.body.insertAdjacentHTML('beforeend', '<dialog id="diveSafe" aria-labelledby="diveSafeH"><button type="button" class="x" aria-label="Close">✕</button><h2 id="diveSafeH">Dive safety</h2><p>Holding your breath underwater can kill you, even in shallow water and even if you’re a strong swimmer.</p><ul>' +
        ['<b>Never dive alone.</b> One down, one up: your buddy watches you the whole dive and for a while after you’re back.', '<b>Rest between dives,</b> at least twice as long as you were under.', '<b>Breathe normally before a dive.</b> Don’t take lots of fast or deep breaths: they don’t give you more air, and they hide the need to breathe.',
          '<b>Go up early.</b> Don’t wait until you’re desperate for air, and don’t push for longer or deeper.', '<b>Don’t wear too much weight.</b> You should float at the surface, even after breathing out. In trouble, drop your weights.', '<b>Dizzy, cold or tired?</b> Get out, and stop for the day.'].map(t => '<li>' + t + '</li>').join('') +
        '</ul><p class="note">This is a game, not training. Its 30 seconds isn’t a safe limit for you. Before you dive for real, take a freediving course.</p></dialog>');
      safety = $('diveSafe'); safety.querySelector('.x').onclick = () => safety.close(); safety.onclick = (e) => { if (e.target === safety) safety.close(); };
      for (const t of ['keydown', 'keyup']) safety.addEventListener(t, e => e.stopPropagation()); // not for swimming
    }
    safety.showModal();
  }
  let swim = null; // { x, z: in the view's frame; h: the eye's height (NZVD2016); yaw, pitch; vx, vz, vh; was: the orbit camera to go back to }
  const held = new Set(), stick = { x: 0, y: 0 };
  const MOVES = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r', Space: 'dive', KeyC: 'dive', ShiftLeft: 'fast', ShiftRight: 'fast', KeyQ: 'up' };
  const letGo = () => { held.clear(); stick.x = stick.y = 0; const k = $('v3dStick'); if (k) k.firstChild.style.transform = ''; };
  /* Flecks drifting by underwater: nearly the colour of the sea, so you only just see them. A box of them round you, wrapping as you swim */
  const FLECK = { n: 1500, box: 12 };
  function flecks(v, s, now, mk) {
    let f = v.flecks;
    if (!f) {
      const P = new Float32Array(FLECK.n * 3), B = new Float32Array(FLECK.n * 3); for (let i = 0; i < B.length; i++) B[i] = Math.random() * FLECK.box;
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
      f = v.flecks = new THREE.Points(geo, new THREE.PointsMaterial({ size: .015, transparent: true, depthWrite: false }));
      f.userData.base = B; f.frustumCulled = false; f.renderOrder = 4; v.scene.add(f);
    }
    f.visible = !!v.scene.fog; if (!f.visible) return;
    f.material.color.copy(v.scene.fog.color).lerp(new THREE.Color(0xffffff), .18); f.material.opacity = .5 + .3 * mk; // more of them to see in murky water
    const B = f.userData.base, P = f.geometry.attributes.position.array, t = now / 1000 % 3600, cam = v.camera.position, W = FLECK.box, h = W / 2;
    const dx = t * .06, dy = -t * .015, dz = t * .03; // a slow current, and sinking a little
    for (let i = 0; i < B.length; i += 3) {
      const w = Math.sin(t * .5 + i) * .15;
      P[i] = cam.x - h + (((B[i] + dx + w - cam.x) % W) + W) % W;
      P[i + 1] = cam.y - h + (((B[i + 1] + dy - cam.y) % W) + W) % W;
      P[i + 2] = cam.z - h + (((B[i + 2] + dz + w - cam.z) % W) + W) % W;
    }
    f.geometry.attributes.position.needsUpdate = true;
  }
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
      const q = Math.abs(1 - i - (fx - c)) * Math.abs(1 - j - (fy - r)); sum += q * d.H[k]; w += q; if (d.K && d.K[k] >= 2) src = 2;
    }
    return w > 1e-6 ? [sum / w, src] : null;
  }
  function ground(x, z) { // the ground as it's drawn here: the finest tile showing, else the opening model
    const m = model, E = x + m.d.ox, N = -z + m.d.oy; let best = null;
    for (const t of view.tiles.values()) if (t.on && t.d && E >= t.bx[0] && E <= t.bx[2] && N >= t.bx[1] && N <= t.bx[3] && (!best || t.c < best.c)) best = t;
    const g = (best && heightIn(best.d, best.c, E - best.d.ox, N - best.d.oy)) || heightIn(m.d, m.cell || 1, x, -z);
    return g && SEA ? [g[0] - SEA, g[1]] : g; // from the sea as the tide has it
  }
  /* The tide: how high the sea is above NZVD2016 (about mean sea level), from the slider in the settings while swimming. The ground stays put;
     while swimming every height is from the sea as it is. Its range: the mean spring range, about, at the nearest LINZ standard port, or
     a secondary port where the coast is different; the slider runs from a low to a high spring tide. Each port keeps the tide you set. */
  const TIDE_PORTS = [['Auckland', 174.77, -36.84, 2.8], ['Onehunga', 174.78, -36.93, 3.5], ['Leigh', 174.79, -36.27, 2.4], ['Marsden Point', 174.5, -35.84, 2.3],
    ['Opua', 174.12, -35.31, 2], ['Whitianga', 175.71, -36.83, 1.7], ['Tauranga', 176.18, -37.64, 1.6], ['Gisborne', 178.03, -38.68, 1.4], ['Napier', 176.92, -39.47, 1.6],
    ['Raglan', 174.87, -37.8, 2.8], ['Port Taranaki', 174.04, -39.06, 3.1], ['Wellington', 174.78, -41.28, 1.2], ['Kapiti', 174.95, -40.86, 1.3], ['Picton', 174, -41.28, 1.2],
    ['Nelson', 173.28, -41.26, 3.7], ['Collingwood', 172.68, -40.68, 3.6], ['Westport', 171.6, -41.74, 2.7], ['Jackson Bay', 168.62, -43.97, 2.4], ['Kaikōura', 173.7, -42.42, 1.6],
    ['Lyttelton', 172.72, -43.61, 2], ['Akaroa', 172.97, -43.8, 1.9], ['Timaru', 171.26, -44.39, 1.9], ['Port Chalmers', 170.62, -45.81, 1.8], ['Bluff', 168.35, -46.6, 2.3],
    ['Deep Cove', 167.46, -45.46, 2]];
  let SEA = 0, tidePort = null; const tideBy = {};
  function tideHere(x, z) {
    const [lon, lat] = toLonLat(x + model.d.ox, -z + model.d.oy), k = Math.cos(lat * Math.PI / 180); let best = TIDE_PORTS[0], bd = Infinity;
    for (const p of TIDE_PORTS) { const d = Math.hypot((p[1] - lon) * k, p[2] - lat); if (d < bd) { bd = d; best = p; } }
    return best;
  }
  function setTide(t) {
    SEA = t; const b = view && view.base;
    if (b) { CONT.uMid.value = b.mid - SEA; if (view.sea) view.sea.position.y = SEA - b.mid; placeFence(); }
    if (model && model.life) for (const r of model.life.list) r.again = 0; // their ground again, from the new sea
    const box = $('v3dTide'); if (!box || !tidePort) return;
    const R = tidePort[3], q = SEA / R + .5, words = q > .85 ? 'High tide' : q > .6 ? 'Rising to high' : q >= .4 ? 'Mid tide' : q >= .15 ? 'Towards low' : 'Low tide';
    box.querySelector('b').textContent = words; box.querySelector('small').textContent = (SEA >= 0 ? '+' : '−') + Math.abs(SEA).toFixed(1) + ' m · springs ' + R + ' m at ' + tidePort[0];
  }
  function tideStart() { // swimming: the slider for the nearest port, at the tide you last set there
    tidePort = tideHere(swim.x, swim.z); const R = tidePort[3], i = $('v3dTide').querySelector('input');
    i.min = -R / 2; i.max = R / 2; i.value = tidePort[0] in tideBy ? tideBy[tidePort[0]] : R / 2; // high tide to start
    i.oninput = () => { tideBy[tidePort[0]] = +i.value; setTide(+i.value); swim.redo = true; };
    setTide(+i.value);
  }
  /* The water's surface while swimming: ripples worked out in the shader, no picture to load. From above, clear looking down and
     more like the sky towards the horizon, with glints of sun; from below, bright overhead and fading into the blue. */
  /* Swimming with the new renderer: the ground gets its material, and the sky, sea, seaweed, stones and flecks are its own. The old ones otherwise */
  const fancy = (o) => { if (HD && swim && !o.userData.own) { o.userData.own = o.material; o.material = HD.ground; } };
  const plain = (o) => { if (o.userData.own) { o.material = o.userData.own; o.userData.own = null; } };
  const sheets = () => [view.sheet, ...[...view.tiles.values()].map(t => t.sheet)].filter(Boolean);
  function dress() {
    const v = view, wet = { uEye: CONT.uEye, uWetSee: CONT.uWetSee, uWet: CONT.uWet };
    if (gfx !== 'original' && window.ReefGL) try { HD = v.hd || (v.hd = ReefGL(THREE, v.renderer, lite ? 'low' : gfx, CONT)); if (HD) { HD.tune(own); HD.set(lite ? 'low' : gfx); } } catch (e) { console.warn('new renderer', e); HD = null; }
    if (HD) {
      sheets().forEach(fancy); v.hdAdd = [HD.sky, HD.sea, HD.flecks]; for (const o of v.hdAdd) v.scene.add(o); plant(); const L = v.scene.userData; L.hemi.layers.enable(HD.OVER); L.sun.layers.enable(HD.OVER);
    } else { v.water = waterMesh(); v.water.scale.setScalar(Math.min(4e4, v.camera.far)); v.scene.add(v.water); v.weed = DiveFX.weed(THREE, wet); }
    if (!HD) v.scene.add(v.weed); $('v3d').classList.toggle('hd', !!HD);
  }
  function plant() { // seaweed and stones, as many as this quality takes; again when Auto changes it
    const v = view; v.more = HD.weedMore;
    if (v.stones) { v.scene.remove(v.stones); v.hdAdd = v.hdAdd.filter(o => o !== v.stones); v.stones.userData.done(); } if (v.weed) { v.scene.remove(v.weed); v.weed.userData.done(); }
    v.stones = DiveFX.stones(THREE, HD.stone, v.more); v.weed = DiveFX.weed(THREE, {}, { mat: HD.weed, more: v.more }); v.hdAdd.push(v.stones); v.scene.add(v.stones, v.weed);
    if (swim) swim.redo = true; // placed at once, even with the dive waiting
  }
  /* The settings behind the cog: tide, sound and graphics. The dive waits while they're open, but it's still drawn, so each change shows at once.
     The graphics are kept on this device; the tide and sound only till the page is closed */
  let box = null, rate = 0;
  /* Night dives: dark but for the moon, as it is tonight, and your torch (T). Deep finds show only in its beam; shallow ones faintly by moonlight */
  const night = { on: false, torch: true, deep: 8, moon: null }; let aim = null; // where you look, for the torch
  const MOONS = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  function setNight(on) {
    if (!HD) return; night.on = on; const m = night.moon = HD.night(on), cb = $('gsN'); if (cb) cb.checked = on;
    const name = MOONS[Math.round(m.phase * 8) % 8], say1 = name + ', ' + Math.round(m.lit * 100) + '% lit'; if ($('gsNs')) $('gsNs').textContent = say1;
    if (swim) say(on ? 'Night dive. ' + say1 + '. T turns your torch ' + (night.torch ? 'off' : 'on') + '; deep finds show only in its beam' : 'Day dive', 4000);
  }
  function nightSee(r, s) { // how much of a marker shows at night: 1 in the torch's beam, less the deeper it is by moonlight
    if (!night.on || !HD || !aim || r.h >= 0) return 1;
    // by moonlight: only shallow and close by, and faint. Far off they fade out, not to the black of the water round them
    const moon = Math.max(0, 1 + r.h / night.deep) * .2 * night.moon.lit * Math.max(0, 1 - r.far / 4), reach = Math.min(LIFE.see * (s.clear || 1), 14);
    if (!night.torch || r.far > reach) return moon;
    const p = r.sp.position, c = view.camera.position, d = Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z) || 1;
    const cos = ((p.x - c.x) * aim.x + (p.y - c.y) * aim.y + (p.z - c.z) * aim.z) / d;
    return Math.max(moon, Math.max(0, Math.min(1, (cos - .88) / .07)) * Math.pow(1 - r.far / reach, .7));
  }
  const keepOwn = () => { try { localStorage.setItem('howdeep.hd.q', gfx); localStorage.setItem('howdeep.hd.own', JSON.stringify(own)); } catch (e) {} };
  const store3 = (k, d) => { try { return localStorage.getItem('howdeep.' + k) || d; } catch (e) { return d; } };
  function settingsBox() { // made with the dive's view
    document.body.insertAdjacentHTML('beforeend', '<dialog id="gfxSet" aria-labelledby="gfxSetH"><h2 id="gfxSetH">Settings</h2><button type="button" class="x" aria-label="Close">✕</button>' +
      '<div id="v3dTide"><label for="gsT"><span>Tide</span> <b></b></label><input type="range" id="gsT" step="0.05"><small></small></div>' +
      '<h3>Dive</h3><label>Night dive (N) <input type="checkbox" id="gsN"></label><small id="gsNs"></small>' +
      '<h3>Sound</h3><label>Music style <select id="gsMs">' + Object.entries(DiveFX.STYLES).map(([v, t]) => '<option value="' + v + '">' + t + '</option>').join('') + '</select></label><label for="gsM">Music <output id="gsMv">Off</output></label><input type="range" id="gsM" min="0" max="100" step="5" value="0"><label for="gsF2">Sea <output id="gsF2v">Off</output></label><input type="range" id="gsF2" min="0" max="100" step="5" value="0">' +
      '<h3>Graphics</h3>' +
      '<label>Quality <select id="gsQ">' + [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra'], ['original', 'Original look']].map(([v, t]) => '<option value="' + v + '">' + t + '</option>').join('') + '</select></label>' +
      '<label for="gsR">Resolution <output id="gsRv"></output></label><input type="range" id="gsR" min="25" max="105" step="5">' +
      '<label for="gsW">Seaweed and stones <output id="gsWv"></output></label><input type="range" id="gsW" min="25" max="150" step="25">' +
      '<label>Shadows <input type="checkbox" id="gsS"></label><label>Sunbeams <input type="checkbox" id="gsB"></label><label>Show the frame rate while diving <input type="checkbox" id="gsF"></label>' +
      '<p class="now" id="gsNow"></p><button type="button" class="btn" id="gsReset">Reset graphics</button></dialog>');
    box = $('gfxSet'); box.querySelector('.x').onclick = () => box.close(); box.onclick = (e) => { if (e.target === box) { const r = box.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) box.close(); } };
    for (const t of ['keydown', 'keyup']) box.addEventListener(t, e => e.stopPropagation()); // not for swimming
    $('gsN').onchange = (e) => setNight(e.target.checked);
    $('gsMs').value = DiveFX.setStyle(store3('music.style', 'swell')); $('gsMs').onchange = () => { DiveFX.setStyle($('gsMs').value); try { localStorage.setItem('howdeep.music.style', $('gsMs').value); } catch (e) {} }; // the next bar is in the new style
    for (const i of [$('gsM'), $('gsF2')]) i.oninput = () => { $(i.id + 'v').textContent = +i.value ? i.value + '%' : 'Off'; sound.m = +$('gsM').value; sound.f = +$('gsF2').value; DiveFX.volumes(sound.m, sound.f); }; // both at 0 and it stops
    const tune = (o) => { Object.assign(own, o); keepOwn(); if (HD) { HD.tune(own); if (swim && view.more !== HD.weedMore) plant(); } fill(); };
    $('gsQ').onchange = (e) => { gfx = e.target.value; keepOwn(); if (swim) { undress(); dress(); swim.redo = true; } fill(); };
    $('gsR').oninput = (e) => tune({ res: +e.target.value > 100 ? 0 : +e.target.value / 100 }); // past the right end: whatever the quality uses
    $('gsW').oninput = (e) => { $('gsWv').textContent = e.target.value + '%'; }; $('gsW').onchange = (e) => tune({ weed: +e.target.value / 100 }); // once it's let go: it's all planted again
    $('gsS').onchange = (e) => tune({ shadows: e.target.checked }); $('gsB').onchange = (e) => tune({ beams: e.target.checked }); $('gsF').onchange = (e) => tune({ fps: e.target.checked });
    $('gsReset').onclick = () => { gfx = GFX0; own = { ...OWN }; keepOwn(); if (swim) { undress(); dress(); swim.redo = true; } fill(); };
  }
  function settings() {
    if (document.pointerLockElement) document.exitPointerLock(); letGo();
    fill(); box.showModal();
  }
  function fill() {
    $('gsN').disabled = !HD; $('gsN').checked = night.on; $('gsN').parentNode.classList.toggle('off', !HD); if (HD) { const m = HD.night(night.on); $('gsNs').textContent = 'Tonight: ' + MOONS[Math.round(m.phase * 8) % 8].toLowerCase() + ', ' + Math.round(m.lit * 100) + '% lit'; night.moon = m; } else $('gsNs').textContent = 'Needs a quality other than Original look';
    const none = gfx === 'original' || !!swim && !HD, low = !none && HD && HD.tier === 'low';
    $('gsQ').value = gfx; $('gsR').value = own.res ? own.res * 100 : 105; $('gsRv').textContent = own.res ? Math.round(own.res * 100) + '%' : 'Set by quality'; $('gsW').value = own.weed * 100; $('gsWv').textContent = Math.round(own.weed * 100) + '%';
    $('gsS').checked = own.shadows && !low; $('gsB').checked = own.beams; $('gsF').checked = own.fps;
    for (const [id, off] of [['gsR', none], ['gsW', none], ['gsS', none || low], ['gsB', none]]) { $(id).disabled = off; (box.querySelector('label[for=' + id + ']') || $(id).closest('label')).classList.toggle('off', off); } // Low has no shadows
    nowSay();
  }
  function nowSay() { // the frame rate, in the settings and, if asked for, on the view
    const cv = view && view.renderer.domElement, at = HD ? HD.size : cv ? [cv.width, cv.height] : [0, 0], q = HD && HD.quality.replace(/ \d+%$/, '');
    if (box && box.open) { fillLow(); $('gsNow').innerHTML = rate ? '<b>' + rate + '</b> frames a second, drawn at ' + at[0] + ' × ' + at[1] + (gfx === 'auto' && HD ? ' (' + q + ')' : '') + (rate < 30 ? '.<br>Choppy? Turn down the resolution first.' : '') : 'Measuring the frame rate…'; }
    let f = $('v3dFps'); if (own.fps && swim) { if (!f) { f = document.createElement('div'); f.id = 'v3dFps'; $('v3dHud').appendChild(f); } f.textContent = (rate || '…') + ' fps · ' + at[0] + ' × ' + at[1]; } else if (f) f.remove();
  }
  function fillLow() { const low = !!HD && HD.tier === 'low'; if (HD && $('gsS').disabled !== low) { $('gsS').disabled = low; $('gsS').checked = own.shadows && !low; $('gsS').closest('label').classList.toggle('off', low); } } // Auto went to or from Low
  let ticks = 0, tickAt = 0;
  function count() { const now = performance.now(); ticks++; if (now - tickAt < 1000) return; rate = now - tickAt < 3000 ? Math.round(ticks * 1000 / (now - tickAt)) : 0; ticks = 0; tickAt = now; if (swim) nowSay(); }
  function undress() {
    const v = view; sheets().forEach(plain); if (v.hdAdd) for (const o of v.hdAdd) v.scene.remove(o); v.hdAdd = null; if (v.stones) v.stones.userData.done(); v.stones = null;
    if (v.water) { v.scene.remove(v.water); v.water.geometry.dispose(); v.water.material.dispose(); v.water = null; }
    if (v.weed) { v.scene.remove(v.weed); v.weed.userData.done(); v.weed = null; } if (v.flecks) v.flecks.visible = !HD && v.flecks.visible; HD = null; $('v3d').classList.remove('hd');
  }
  /* Markers, names, boundaries and flags go on their own layer, drawn last and sharp */
  function topLayer() { const v = view; for (const o of v.scene.children) if (o !== v.group && !o.isLight && o !== v.weed && o !== v.flecks && !(v.hdAdd && v.hdAdd.includes(o)) && !o.userData.top) { o.userData.top = true; o.traverse(q => q.layers.set(HD.OVER)); } }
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
        ${DiveFX.CHOP}
        void main() {
          float ch = chop(vW.xz);
          vec2 p = vW.xz; float px = max(length(dFdx(p)), length(dFdy(p)));
          p += .35 * vec2(sin(p.y * .9 + uT * .5), sin(p.x * .8 - uT * .4)) + 1.6 * vec2(sin(p.y * .13), sin(p.x * .11)); // bent, so they don't line up in rows
          wave(p, px, .5, 9., .07); wave(p, px, 1.3, 5.3, .07); wave(p, px, -.3, 3.1, .08); wave(p, px, 2.1, 1.9, .08); wave(p, px, .9, 1.1, .08); wave(p, px, -1.1, .63, .07);
          slope *= 1. + 1.8 * ch; // rougher in the choppy patches
          vec3 n = normalize(vec3(-slope.x, 1., -slope.y)), v = normalize(cameraPosition - vW);
          float dist = length(cameraPosition - vW); vec3 c; float a;
          if (uUnder < .5) {
            float f = pow(1. - clamp(dot(n, v), 0., 1.), 4.), glint = pow(max(dot(reflect(-v, n), normalize(vec3(-1., 1.4, -1.))), 0.), 260.);
            c = mix(vec3(.10, .40, .52), uSky, clamp(f * 1.1, 0., .85)) + dot(slope, vec2(-.6, -.6)) * 1.1;
            a = mix(.34, .93, clamp(f * 1.5, 0., 1.)) + abs(slope.x + slope.y) * .6;
            c += glint * .8; a += glint;
            float cap = ch * smoothstep(.16, .3, abs(slope.x + slope.y)); c = mix(c, vec3(.95), cap * .6); a = max(a, cap * .8); // whitecaps
          } else {
            float up = clamp(dot(-n, v), 0., 1.), net = smoothstep(.10, .0, abs(slope.x + slope.y * .7)); // the bright net light makes on it
            c = mix(uFog * 1.1, min(uFog * 2.1 + .08, vec3(1.)), smoothstep(.25, .95, up) * .7) + (net * .1 + dot(slope, vec2(.3, .3))) * length(uFog) * 1.5; // brighter overhead, but only as bright as the water's own light, so dimmer deeper down
            c = mix(c, uFog, smoothstep(uSee * .25, uSee, dist)); a = .9;
          }
          gl_FragColor = vec4(c, clamp(a, 0., 1.));
        }` });
    const w = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m); w.rotation.x = -Math.PI / 2; w.renderOrder = 5; return w;
  }
  /* Swimming is the game: the solid seabed at true height, no contours, not dark, whatever the 3D model's options are; they come back
     with Go to 3D model, and their controls show only then */
  function game(on) {
    if (on) { v3.was = { draw: v3.draw, exag: v3.exag, cont: v3.cont, dark: v3.dark }; Object.assign(v3, { draw: 'sheet', exag: 1, cont: 0, dark: false }); }
    else if (v3.was) { Object.assign(v3, v3.was); v3.was = null; const L = view && view.scene.userData; CONT.uSun.value = 1; if (L && L.hemi) { L.hemi.intensity = .75; L.sun.intensity = .7; } }
    else return;
    if (view) view.group.scale.y = v3.exag; $('v3dExag').value = v3.exag; $('v3dExagVal').textContent = v3.exag.toFixed(1) + '×'; $('v3dDark').checked = v3.dark;
    contours(); show(); background();
  }
  const sound = { m: 50, f: 50 }; // music and the sea are on when a dive starts; turned down in Settings, they stay as you set them till the page closes
  function startSwim(at) { // at: { lat, lon, face } to start there, else the middle of the view
    if ($('gsM')) { $('gsM').value = sound.m; $('gsF2').value = sound.f; $('gsMv').textContent = sound.m ? sound.m + '%' : 'Off'; $('gsF2v').textContent = sound.f ? sound.f + '%' : 'Off'; DiveFX.volumes(sound.m, sound.f); }
    const v = view; if (!v || !v.base || swim) return;
    game(true);
    // In the water nearest the middle of the view, over LiDAR if there's any, facing the way the view faces
    const d = model.d, q0 = at && toNztm(at.lon, at.lat), t = q0 ? { x: q0[0] - d.ox, z: -(q0[1] - d.oy) } : v.controls.target, dir = v.camera.getWorldDirection(new THREE.Vector3());
    let best = -1, bd = Infinity;
    for (const [deep, fine] of at ? [[SWIM.min, false]] : [[2, true], [2, false], [SWIM.min, false]]) { if (best < 0) for (let k = 0; k < d.n; k++) if (d.H[k] < -deep && !(fine && d.K && d.K[k] >= 2)) { const q = (d.X[k] - t.x) ** 2 + (-d.Y[k] - t.z) ** 2; if (q < bd) { bd = q; best = k; } } }
    if (best < 0) return;
    const c = v.camera, g0 = at && ground(t.x, t.z), here = g0 && g0[0] <= -SWIM.min; // the very spot, if it's deep enough
    swim = { x: here ? t.x : d.X[best], z: here ? t.z : -d.Y[best], h: SWIM.eye, yaw: Math.atan2(-dir.x, -dir.z), pitch: -.12, vx: 0, vz: 0, vh: 0, at: performance.now(), lod: 0, hud: 0, air: DIVE.air, owe: 0, dizzy: 0, faint: false, spent: false, warned: false,
      was: { pos: c.position.clone(), target: v.controls.target.clone(), fov: c.fov, near: c.near } };
    if (at && at.face) swim.yaw = Math.atan2(swim.x - (at.face[0] - d.ox), swim.z + (at.face[1] - d.oy));
    placeFence(); swim.res = fenceAt(swim.x, swim.z); setLook(swim.res); if (swim.res) { finds.clear(swim.res.slug); groupsWere.clear(); foundGroups = new Set(); if (model.life) for (const r of model.life.list) if (r.open) { r.open = false; dropSprite(r); } } // each dive starts from no points; the leaderboard keeps your best
    $('v3dAir').hidden = !swim.res; tideStart(); weigh(0); breathHud(swim); // started in a marine reserve: its challenge, inside its boundary. Anywhere else is just exploring
    CONT.uRock.value = 1; $('v3dFoot').textContent = (model.foot || '').replace(/^Paler[^.]*\. /, ''); v.controls.enabled = false; c.fov = 70; c.near = .1; c.updateProjectionMatrix();
    dress(); if (v.sea) v.sea.visible = false;
    letGo(); $('v3dInfo').hidden = true; $('v3dHud').hidden = false; $('v3d').classList.add('swimming'); phoneOn(true);
    $('v3dAsk').querySelector('.k').innerHTML = '<b>E</b> or click: ' + (swim.res ? 'what is it?' : 'see more'); $('v3dAsk').querySelector('.t').textContent = swim.res ? 'Tap it: what is it?' : 'Tap it to see more';
    flash(swim.res ? '<small>Dive Challenge</small>' + esc(swim.res.short) + ' Marine Reserve' + '<small>Collect a card for each species living here, inside the yellow boundary. Rare ones are worth more. You have ' + DIVE.air + ' seconds of breath</small>'
      : 'Exploring<small>Swim as far as you like and see what lives here</small>', 'intro', 5500);
    $('v3dSwim').textContent = 'Go to 3D model'; $('v3dSwim').title = 'Stop swimming, and see this place as a 3D model to turn round'; $('v3dSwim').blur();
    if (matchMedia('(hover: hover) and (pointer: fine)').matches) lockMouse();
  }
  /* On a phone: the dive fills the screen, sideways, with only what you swim with; the menus go, and Cards shows your collection.
     Full screen needs a tap, so the first tap in the dive asks for it (and to stay sideways, where the phone allows) */
  const PHONE = matchMedia('(pointer: coarse)');
  function phoneOn(on) {
    const el = $('v3d'); if (!el) return; const ph = on && PHONE.matches; el.classList.toggle('phone', ph); el.classList.remove('cards');
    if (!ph && document.fullscreenElement === el && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    if (ph && !el.dataset.wired) { el.dataset.wired = '1';
      const full = () => { if (!el.classList.contains('phone') || document.fullscreenElement || !el.requestFullscreen) return; el.requestFullscreen({ navigationUI: 'hide' }).then(() => { try { const p = screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape'); if (p && p.catch) p.catch(() => {}); } catch (e) {} }).catch(() => {}); };
      el.addEventListener('pointerdown', full, true);
      $('v3dCards').onclick = () => el.classList.toggle('cards'); $('v3dCog2').onclick = () => { $('v3dCog2').blur(); settings(); };
      $('v3dExit').onclick = () => { if (swim && !confirm('Do you want to finish your dive?')) return; if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {}); close3d(); };
    }
  }
  function stopSwim() { DiveFX.faint(false); if (window.missions) { missions.stop(); $('v3dMission').hidden = true; }
    if (!swim) return;
    dropLife(); noMedal(); $('v3dSay').hidden = $('v3dPop').hidden = true; CONT.uRock.value = CONT.uAerOn.value = 0; AER.at = null; tidePort = null; setTide(0); $('v3dFoot').textContent = model && model.foot || '';
    const v = view, c = v.camera, w = swim.was; swim = null; letGo(); game(false);
    if (document.pointerLockElement === v.renderer.domElement) document.exitPointerLock();
    c.position.copy(w.pos); c.fov = w.fov; c.near = w.near; c.updateProjectionMatrix();
    v.controls.target.copy(w.target); v.controls.enabled = true; v.controls.update();
    v.scene.fog = null; if (v.sea) v.sea.visible = true; background();
    undress(); DiveFX.music(false); // quiet out of the water; back as it was at the next dive
   
    $('v3dHud').hidden = true; $('v3d').classList.remove('swimming'); phoneOn(false); $('v3dSwim').textContent = 'Swim'; $('v3dSwim').title = 'Swim at the surface and dive to the seabed';
    lodSoon();
  }
  // A height in the view, NZVD2016 to its y: exaggerated up to the sea's surface or the ground, whichever's higher, and true above that
  const standY = (h, g) => { const on = Math.max(0, g ? g[0] : 0), mid = view.base.mid - SEA; return h > on ? (on - mid) * v3.exag + h - on : (h - mid) * v3.exag; }; // h and g from the sea as the tide has it
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  function swimStep() {
    if (document.querySelector('dialog[open]')) { swim.at = performance.now(); if (!swim.redo) return; } swim.redo = false; // the dive waits
    const v = view, s = swim, b = v.base, now = performance.now(), dt = Math.min(.1, (now - s.at) / 1000); s.at = now;
    const on = (k) => held.has(k) ? 1 : 0, fast = on('fast') || Math.hypot(stick.x, stick.y) > .95;
    let f = on('f') - on('b') - stick.y, r = on('r') - on('l') + stick.x; if (s.out) f = r = 0; const len = Math.hypot(f, r); if (len > 1) { f /= len; r /= len; }
    const g1 = ground(s.x, s.z), foot = g1 ? Math.max(0, Math.min(1, (g1[0] + SWIM.wade) / .5)) : 0; // 0 swimming to 1 walking, by how shallow it is
    const sp = (fast ? SWIM.fast : SWIM.speed) * (1 - foot) + (fast ? SWIM.run : SWIM.walk) * foot, sin = Math.sin(s.yaw), cos = Math.cos(s.yaw), ease = 1 - Math.exp(-dt * 6);
    // Finning: going forward comes in kicks, one leg then the other, a surge with each and a slight sway from side to side
    const kicking = (1 - foot) * Math.max(0, Math.min(1, f)); s.kickA = (s.kickA || 0) + (kicking - (s.kickA || 0)) * ease;
    if (kicking) s.kph = ((s.kph || 0) + dt * Math.PI * (fast ? 3.2 : 2)) % (2 * Math.PI);
    const thrust = calm.matches ? 1 : 1 + s.kickA * (.7 * Math.abs(Math.sin(s.kph || 0)) - .45); // averages 1, so no faster or slower overall
    s.vx += ((-sin * f + cos * r) * sp * thrust - s.vx) * ease; s.vz += ((-cos * f - sin * r) * sp * thrust - s.vz) * ease;
    // Stay on the map: its edge and steep banks stop you, and you slide along them
    const e = model.extent, o = model.d, X0 = e ? e[0] - o.ox : b.x0, X1 = e ? e[2] - o.ox : b.x1, Y0 = e ? e[1] - o.oy : b.y0, Y1 = e ? e[3] - o.oy : b.y1;
    const free = (x, z) => { if (s.res && !inFence(s.res, x, z)) { if (now - (s.told || -1e4) > 4000) { s.told = now; say('This is the edge of the reserve'); } return false; } if (x < X0 || x > X1 || -z < Y0 || -z > Y1) return false; const g = ground(x, z);
      if (!g) return !(g1 && g1[0] > -SWIM.min) && (!model.swimIn || model.swimIn(x + o.ox, -z + o.oy)); // from the shore, not into a hole in the readings
      if (!g1 || g[0] <= Math.max(-SWIM.min, g1[0])) return true; // swimming, or downhill
      const go = Math.hypot(x - s.x, z - s.z) || 1, q = ground(s.x + (x - s.x) / go, s.z + (z - s.z) / go); // a metre on
      if (!q || q[0] - g1[0] <= SWIM.steep) return true;
      if (now - (s.told || -1e4) > 4000) { s.told = now; say('Too steep to climb here'); } return false;
    };
    const nx = s.x + s.vx * dt, nz = s.z + s.vz * dt;
    if (free(nx, nz)) { s.x = nx; s.z = nz; } else if (free(nx, s.z)) { s.x = nx; s.vz = 0; } else if (free(s.x, nz)) { s.z = nz; s.vx = 0; } else s.vx = s.vz = 0;
    const g = ground(s.x, s.z), top = g && g[0] > -SWIM.wade ? Math.max(SWIM.eye, g[0] + SWIM.tall) : SWIM.eye, floor = Math.min(top, g ? g[0] + SWIM.clear : b.lo - SEA), vd = on('fast') ? s.res ? DIVE.fast : SWIM.diveFast : SWIM.dive, lift = floats(s.h), no = on('dive') && !(g && g[0] > -SWIM.clear) && cantDive(s); // too shallow to go under, it only crouches
    if (no && now - (s.said || -1e4) > 1500) { s.said = now; say(no); }
    if (caught && s.res && caught.h0 < -1 && s.h - caught.h0 > 1.2 && !on('up') && kg < DIVE.heavy && (s.weightTips || 0) < 2 && now - (s.weightTold || -6e4) > 6e4) { // floating off while reading a card: say what holds you down
      s.weightTips = (s.weightTips || 0) + 1; s.weightTold = now; say('Floating up while you read? Add weights with ] or + to stay down', 5000); }
    const down = on('dive') && !no && !s.spent, up = on('up');
    // Blacked out you don't float up, you hang or sink; at the surface you stay up without trying
    const vt = s.spent ? Math.min(-.15, lift) : down ? Math.min(-.8, lift - vd) : up ? Math.max(.8, vd + lift) : s.h >= -.3 ? Math.max(1, lift, top > SWIM.eye ? (top - s.h) * 6 : 0) : lift;
    s.vh += (vt - s.vh) * ease; s.h += s.vh * dt;
    if (s.h <= floor) { s.h = floor; s.vh = Math.max(0, s.vh); }
    if (s.h >= top) { s.h = top; s.vh = Math.min(0, s.vh); }
    if (s.res) breathe(s, dt, fast && (len > .1 || down || up));
    const bk = s.bend ? (now - s.bend) / 1200 : 1, dip = bk < 1 && !calm.matches ? Math.sin(Math.PI * bk) : 0; // bending down and up again
    const c = v.camera, y = standY(s.h, g) - dip * .9, cp = Math.cos(s.pitch - dip * .7);
    c.position.set(s.x, y, s.z);
    const ch = DiveFX.chop(s.x, s.z), pm = DiveFX.murk(s.x, s.z), wx = s.wx = DiveFX.weather(look.cloud), mk = Math.max(pm, 1 - wx.viz), sun = .15 + .85 * wx.sun; // patches of choppy and murky sea, and the day's viz and sun
    s.clear = Math.min(2.4, Math.max(.2, (.25 + 1.75 * Math.pow(wx.viz, 1.4)) * (1 - .3 * pm) * look.see)); // a place's own water: see LOOKS // how far you see, times SWIM.see: about 5 to 40 m, mostly 15 to 30
    CONT.uSun.value = sun; const L = v.scene.userData; if (L.hemi) { L.hemi.intensity = .4 + .4 * sun; L.sun.intensity = .2 + .6 * sun; } // bright sun: light dancing on the seabed; overcast: flat and dim
    const rock = s.h >= -.3 && top <= SWIM.eye && !calm.matches ? ch : 0; s.camY = y; // bobbing and rolling in the chop, on two uneven swells: floating, not on your feet
    if (rock) c.position.y += (Math.sin(now / 520) * .3 + Math.sin(now / 310 + 1.3) * .12) * rock;
    if (HD) { // with the new renderer: it has the sea, the light and the water's colour; you ride its swell
      const ride = top > SWIM.eye ? 0 : s.h >= 0 ? 1 : Math.exp(s.h * .8); if (!calm.matches || s.h > -.4) c.position.y += HD.swell(s.x, s.z) * ride;
    }
    const surf = (SEA - b.mid) * v3.exag + (HD ? HD.swell(s.x, s.z) : 0), eh = s.eh = c.position.y - surf; // the eye's own height from the surface over it: drawn above or under by that, so a bob under shows the water
    if (HD) HD.env({ t: now / 1000 % 3600, seaY: (SEA - b.mid) * v3.exag, h: eh, sun, see: SWIM.see * s.clear, mk, chop: ch, x: s.x, z: s.z });
    v.controls.target.set(s.x - sin * cp * 10, y + Math.sin(s.pitch - dip * .7) * 10, s.z - cos * cp * 10); c.lookAt(v.controls.target);
    if (HD) { // the torch, in a hand that swings with each kick: more the faster you swim, settling when you stop
      const dt = Math.min(.1, (now - (s.tAt || now)) / 1000), moved = s.tX == null ? 0 : Math.hypot(s.x - s.tX, s.z - s.tZ); s.tAt = now; s.tX = s.x; s.tZ = s.z;
      const v1 = dt > 0 ? Math.min(3, moved / dt) : 0; s.tSp = (s.tSp || 0) + (v1 - (s.tSp || 0)) * Math.min(1, dt * 3); s.tPh = (s.tPh || 0) + moved * 2.2 + dt * .6; // a stroke about every 3 m, and a little drift at rest
      const a = .025 + .07 * Math.min(1, s.tSp / 1.6), st = Math.floor(s.tPh / Math.PI); // each half stroke its own size, so no two swings match
      if (st !== s.tSt) { s.tSt = st; s.tK = .55 + Math.random() * .9; }
      if (!(now < s.tWn)) { s.tWn = now + 500 + Math.random() * 1200; s.tWx = (Math.random() - .5) * 2; s.tWy = (Math.random() - .5) * 2; } // and the hand wanders off a little, now and then
      const e = Math.min(1, dt * 1.5); s.tJx = (s.tJx || 0) + (s.tWx - (s.tJx || 0)) * e; s.tJy = (s.tJy || 0) + (s.tWy - (s.tJy || 0)) * e; s.tKs = (s.tKs || 1) + (s.tK - (s.tKs || 1)) * Math.min(1, dt * 4);
      const side = Math.sin(s.tPh) * a * s.tKs + s.tJx * a * .45;
      aim = (aim || new THREE.Vector3()).subVectors(v.controls.target, c.position).normalize();
      aim.x += Math.cos(s.yaw) * side; aim.z -= Math.sin(s.yaw) * side; aim.y += Math.sin(s.tPh * 2 + .7) * a * .5 * s.tKs + s.tJy * a * .3; aim.normalize(); // side to side, and up and down twice a stroke
      HD.torch(night.on && night.torch, aim);
    }
    if (s.kickA > .01 && !calm.matches) { const w = Math.sin(s.kph || 0) * s.kickA; c.rotateY(w * .012); c.rotateZ(w * .008); } // the sway of each kick
    if (rock) { c.rotateZ((Math.sin(now / 900) * .1 + Math.sin(now / 470 + .8) * .04) * rock); c.rotateX(Math.sin(now / 700 + 2) * .03 * rock); } // tipping side to side
    if (s.dizzy && !calm.matches) { c.rotateZ(Math.sin(now / 900) * .16 * s.dizzy); c.rotateY(Math.sin(now / 1300) * .07 * s.dizzy); }
    // Underwater: blue closing in, darker with depth; above, a surface you can see, and the seabed through it fading the same way
    aerial(s); CONT.uEye.value = eh < 0 ? -1 : Math.max(.3, eh + SWIM.eye); CONT.uWetSee.value = SWIM.see * s.clear;
    CONT.uWet.value.setHex(0x3f9dba).lerp(new THREE.Color(0x4f7d68), .45 * mk).multiplyScalar(.8);
    if (eh < 0) {
      if (!v.scene.fog) v.scene.fog = new THREE.Fog(0, 1, SWIM.see);
      v.scene.fog.color.setHex(0x3f9dba).lerp(new THREE.Color(0x0c3348), Math.min(1, -eh / 30)).lerp(new THREE.Color(0x4f7d68), .45 * mk).multiplyScalar(.6 + .4 * sun); v.scene.fog.far = SWIM.see * s.clear; v.scene.fog.near = v.scene.fog.far * .1; // the nearest few metres crisp
      if (HD) HD.fog(v.scene.fog.color, -eh); // markers fade into the water as it's drawn
      v.renderer.setClearColor(v.scene.fog.color);
    } else { v.scene.fog = null; v.renderer.setClearColor(new THREE.Color(0xa9b3b9).lerp(new THREE.Color(0xc4dfec), wx.sun)); } // the sky: grey when it's overcast
    if (!HD) flecks(v, s, now, mk);
    const wet = s.h < -.15 ? true : s.h > 0 ? false : s.wet;
     eyeIn.value = wet ? 1 : 0; if (wet !== s.wet) DiveFX.under(!!wet); if (wet) DiveFX.depth(Math.max(0, -s.h)); if (s.wet != null && wet !== s.wet && !calm.matches) (HD && HD.splash ? HD.splash(wet) : DiveFX.splash($('v3dHud'), wet)); s.wet = wet; // a splash, going in and coming out
    background();
    if (HD) { if (v.more !== HD.weedMore) plant(); v.stones.visible = !look.mud; if (!look.mud) v.stones.userData.step(s.x, s.z, rockGround, standY); topLayer(); }
    else { const u = v.water.material.uniforms; v.water.position.set(s.x, (SEA - b.mid) * v3.exag, s.z); v.weed.userData.sea.value = v.water.position.y;
    u.uT.value = now / 1000 % 3600; CONT.uT.value = u.uT.value; /* the seabed's light keeps time with the surface */ u.uUnder.value = eh < 0 ? 1 : 0; v.renderer.getClearColor(u.uSky.value); if (v.scene.fog) u.uFog.value.copy(v.scene.fog.color); u.uSee.value = SWIM.see * s.clear; }
    if (now - s.lod > 700) { s.lod = now; lod(); } // finer ground as you go, not only once you stop
    lifeStep(now); cardStep(now); missionStep(now, s); miniMap(); v.weed.visible = !look.mud; if (!look.mud) v.weed.userData.step(s.x, s.z, now / 1000 % 3600, rockGround, standY, v3.exag, model.life && model.life.kinds);
    if (now - s.hud > 100) {
      s.hud = now; breathHud(s); $('v3dHud').classList.toggle('ashore', !!g && g[0] >= 0); // no mask on dry land
      $('v3dDepth').innerHTML = '<b>' + (s.h < 0 ? (-s.h).toFixed(1) + ' m down' : !g || g[0] <= -SWIM.wade ? 'At the surface' : g[0] < 0 ? 'Wading' : 'On the shore') + '</b>' + (g && g[0] >= 0 ? ' · ground ' + g[0].toFixed(1) + ' m above the sea' : g ? ' · seabed ' + (g[1] === 2 ? '≈ ' + Math.round(-g[0]) : (-g[0]).toFixed(1)) + ' m' : ' · no reading here') + (model.tide ? ' · high tide, +' + model.tide + ' m' : '');
      const sky = wx.sun > .7 ? 'sunny' : wx.sun > .35 ? 'cloudy' : 'overcast', sea = s.h < 0 ? 'viz ' + Math.round(SWIM.see * s.clear) + ' m' : ch > .5 ? 'choppy here' : '';
      $('v3dDepth').insertAdjacentText('beforeend', ' · ' + sky + (sea ? ' · ' + sea : ''));
    }
  }
  /* The marine reserves' boundaries: a yellow band standing on the water and, while you swim, a curtain under it. A dive that starts in
     a reserve stays inside its one; from outside, you can swim through them. */
  const FENCE = { tall: 1.2, deep: 5, far: 25000 }; // the curtain hangs 5 m down
  const inFence = (f, x, z) => f.rings.some(r => { let k = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, zi] = r[i], [xj, zj] = r[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) k = !k; } return k; });
  const fenceAt = (x, z) => ((model && model.fences) || []).find(f => x >= f.x0 && x <= f.x1 && z >= f.z0 && z <= f.z1 && inFence(f, x, z)) || null;
  function outOf(r) { // in a challenge, is this record outside the reserve?
    if (!swim.res) return false;
    if (r.slug === undefined) { const f = fenceAt(r.E - model.d.ox, -(r.N - model.d.oy)); r.slug = f ? f.slug : ''; }
    return r.slug !== swim.res.slug;
  }
  function dropFence() { if (!view || !view.fence) return; view.scene.remove(view.fence); view.fence.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); view.fence = null; }
  function placeFence() {
    const v = view, all = model && model.reserves ? model.reserves() : []; if (!v.base) return;
    if (v.fenceOf !== model || v.fenceN !== all.length) {
      dropFence(); v.fenceOf = model; v.fenceN = all.length; const d = model.d; model.fences = [];
      for (const r of all) {
        const rings = r.rings.map(g => g.map(([lon, lat]) => { const q = toNztm(lon > 180 ? lon - 360 : lon, lat); return [q[0] - d.ox, -(q[1] - d.oy)]; })), p = rings.flat();
        if (!p.some(([x, z]) => Math.hypot(x, z) < FENCE.far)) continue;
        const xs = p.map(q => q[0]), zs = p.map(q => q[1]); model.fences.push({ slug: r.slug, name: r.name, short: r.short, rings, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) });
      }
      if (model.fences.length) {
        const fadeOut = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <fog_fragment>', '#include <fog_fragment>\n#ifdef USE_FOG\ngl_FragColor.a *= 1. - fogFactor;\n#endif'); }; // gone where the water hides it, not a band of its colour
        const wall = (y0, y1, opacity) => { // a strip along every boundary
          const P = []; for (const f of model.fences) for (const r of f.rings) for (let i = 0; i < r.length; i++) { const [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length]; P.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y0, az, bx, y1, bz, ax, y1, az); }
          const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
          const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide })); m.renderOrder = 5;
          m.material.onBeforeCompile = fadeOut; return m;
        };
        const g = v.fence = new THREE.Group(), under = wall(-FENCE.deep, 0, .3); under.name = 'under'; g.add(under, wall(0, FENCE.tall, .45));
        for (const f of model.fences) for (const r of f.rings) { const l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(r.map(([x, z]) => new THREE.Vector3(x, FENCE.tall, z))), new THREE.LineBasicMaterial({ color: 0xffd23f, transparent: true })); l.renderOrder = 5; l.material.onBeforeCompile = fadeOut; g.add(l); } // a line, so it shows from far off too
        v.scene.add(g);
      }
    }
    if (v.fence) { v.fence.position.y = (SEA - v.base.mid) * v3.exag; const u = v.fence.getObjectByName('under'); u.scale.y = v3.exag; u.visible = !!swim; }
  }
  /* Sea life to find (sealife.js): each record is a marker by the seabed in its group's colour with a ? on it, and what it is only
     shows once you swim within reach and open it (a click, a tap or E). That's in a reserve's challenge; exploring elsewhere, they have their names on. Fish need water deep enough to swim in; the rest can be in
     the shallows or on the shore, to walk to. One placed anywhere else moves up to 25 m to the nearest place that will do. Birds float on the water, and the rest are
     under it. Through the surface, either way, you only see those within a few metres; the round map has the others. */
  const LIFE = { see: 20, seeBirds: 120, reach: 10, solid: 10, fade: 4, through: 6, shore: 1.5, on: true }; // shore: how far above the sea they may be, m; solid: nearer than this, a glowing 3D bubble rather than a flat picture: the same as reach, so the glow says you can collect it
  LIFE.on = true; // always: it's the game
  let caught = null; // the marker whose card is open
  const lifeOf = () => LIFE.on && model && window.seaLife ? model.life || (model.life = seaLife()) : null;
  const eyeIn = { value: 1 }; // 1 while your eye is under the water
  const clearFog = (sh) => { sh.uniforms.uEyeIn = eyeIn; sh.fragmentShader = 'uniform float uEyeIn;\n' + sh.fragmentShader.replace('#include <fog_fragment>', 'vec3 pre = gl_FragColor.rgb;\n#include <fog_fragment>\n#ifdef USE_FOG\nif (uEyeIn > .5) gl_FragColor = vec4(mix(pre, gl_FragColor.rgb, .4), gl_FragColor.a * (1. - fogFactor * fogFactor));\n#endif'); }; // the flat picture fades the same way as the bubble, so the two match
  const faces = new Map(); // the markers' pictures, by colour and mark
  function face(col, mark) {
    const k = col + mark; if (faces.has(k)) return faces.get(k);
    const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.scale(2, 2); const glow = g.createRadialGradient(64, 64, 24, 64, 64, 64);
    glow.addColorStop(0, col); glow.addColorStop(.35, col + '66'); glow.addColorStop(1, col + '00');
    g.fillStyle = glow; g.fillRect(0, 0, 128, 128);
    if (mark) { // with none, just the glow, for round the 3D one
      g.beginPath(); g.arc(64, 64, 33, 0, 7); g.fillStyle = col; g.fill(); g.lineWidth = 4; g.strokeStyle = '#fff'; g.stroke();
      if (mark[0] === '@') DiveFX.drawIcon(g, mark.slice(1), 64, 64, 42, '#0b2a3a'); // a group you've found one of: its icon
      else { g.fillStyle = col === GOLD ? '#4a2c00' : '#fff'; /* as the 3D one up close */ g.font = '800 46px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(mark, 64, 67); }
    }
    const t = new THREE.CanvasTexture(c); faces.set(k, t); return t;
  }
  /* Up close, a marker is a glassy bubble in its colour with a solid ? (or a tick) in it, so it's sharp however near you get.
     Shapes and materials are made once and shared. */
  let solids = null;
  const GOLD = '#ffd400'; // nudibranchs: a golden orb, solid rather than glassy
  function solid(col, open, plain) { // plain: no mark in it
    if (!solids) {
      const v = (x, y) => new THREE.Vector3(x, y, 0), bar = (pts, r) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 64, r, 14);
      const ball = (x, y, r) => new THREE.SphereGeometry(r, 18, 14).translate(x, y, 0);
      solids = { mats: new Map(), bubble: new THREE.SphereGeometry(.36, 48, 32),
        ask: [bar([v(-.11, .09), v(-.085, .155), v(0, .195), v(.085, .155), v(.105, .08), v(.06, .015), v(.005, -.03), v(0, -.095)], .034), ball(-.11, .09, .034), ball(0, -.095, .034), ball(0, -.185, .043)],
        tick: [bar([v(-.13, .01), v(-.085, -.045), v(-.04, -.1)], .034), bar([v(-.04, -.1), v(.05, .02), v(.14, .14)], .034), ball(-.13, .01, .034), ball(-.04, -.1, .036), ball(.14, .14, .034)] };
    }
    const k = col + open; let m = solids.mats.get(k);
    if (!m) {
      const gold = col === GOLD;
      m = { glyph: new THREE.MeshPhongMaterial({ color: gold ? 0x4a2c00 : 0xffffff, emissive: gold ? 0x2a1700 : 0x8a9499, specular: 0x666666, shininess: 60, transparent: true }), // transparent only to be drawn late
        bubble: new THREE.ShaderMaterial({ transparent: true, depthWrite: false, fog: true, // fogged like the rest, so it comes out of the murk
          uniforms: Object.assign(THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uCol: { value: new THREE.Color(col) }, uA: { value: open ? .55 : 1 }, uGold: { value: gold ? 1 : 0 } }]), { uEyeIn: eyeIn }),
          vertexShader: '#include <fog_pars_vertex>\nvarying vec3 vN, vP; void main() { vec4 w = modelMatrix * vec4(position, 1.); vP = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;\n#include <fog_vertex>\n}',
          fragmentShader: `#include <fog_pars_fragment>
            uniform vec3 uCol; uniform float uA, uGold, uEyeIn; varying vec3 vN, vP;
            void main() {
              vec3 n = normalize(vN), v = normalize(cameraPosition - vP); float rim = pow(1. - max(dot(n, v), 0.), 2.2);
              float shine = pow(max(dot(reflect(-v, n), normalize(vec3(-.5, 1., -.4))), 0.), 50.), sky = smoothstep(.2, 1., n.y) * .25;
              if (uGold > .5) { // polished metal: dark gold to pale by which way it faces, with the mark showing through the middle
                float lit = clamp(dot(n, normalize(vec3(-.5, 1., -.4))) * .5 + .5, 0., 1.);
                vec3 c = mix(vec3(.62, .36, .02), vec3(1., .82, .16), smoothstep(.1, .6, lit)); c = mix(c, vec3(1., .97, .75), smoothstep(.72, 1., lit) * .7 + shine);
                gl_FragColor = vec4(min(c, 1.), clamp(.3 + rim * 1.6 + shine, 0., 1.) * mix(.7, 1., uA));
              } else { // a translucent pearl: milky and tinted, a rainbow lustre where it turns away, a soft sheen and a sharp glint, glowing through on its shaded side
                vec3 L = normalize(vec3(-.5, 1., -.4)); float nv = max(dot(n, v), 0.), lit = dot(n, L) * .5 + .5, edge = 1. - nv;
                vec3 c = mix(uCol, vec3(1., .97, .94), .42) * (.62 + .48 * lit) + uCol * smoothstep(.55, .0, lit) * .18;
                vec3 irid = .5 + .5 * cos(6.2832 * (edge * 1.3 + vec3(0., .33, .67))); c = mix(c, c * (.7 + .7 * irid), smoothstep(.15, .85, edge) * .45);
                float soft = pow(max(dot(reflect(-v, n), L), 0.), 9.) * .3, sharp = pow(max(dot(reflect(-v, n), L), 0.), 140.) * 1.3;
                c = c * mix(1., .78, edge * edge * edge) + soft + sharp + sky * .3;
                gl_FragColor = vec4(min(c, 1.), clamp((.42 + .45 * smoothstep(0., .85, edge) + sharp) * uA, 0., 1.));
              }
              vec3 pre = gl_FragColor.rgb;
              #include <fog_fragment>
              #ifdef USE_FOG
              if (uEyeIn > .5) gl_FragColor = vec4(mix(pre, gl_FragColor.rgb, .4), gl_FragColor.a * (1. - fogFactor * fogFactor)); // under, a little of the murk's colour and fading late, as the picture does; into the murk it goes see-through, not dark; seen from the surface, the water tints it
              #endif
            }` }) };
      m.back = new THREE.MeshBasicMaterial({ color: gold ? new THREE.Color(col) : new THREE.Color(col).lerp(new THREE.Color(0xfff6ee), .3).multiplyScalar(.8), transparent: true, opacity: gold ? (open ? .7 : .97) : open ? .4 : .82, depthWrite: false, side: THREE.BackSide }); // most of the colour, behind the mark so it stands out
      solids.mats.set(k, m);
    }
    const g = new THREE.Group(), glyph = new THREE.Group(); g.userData.glyph = glyph; g.add(glyph);
    if (!plain) for (const geo of open ? solids.tick : solids.ask) { const q = new THREE.Mesh(geo, m.glyph); q.renderOrder = 7; glyph.add(q); }
    const back = new THREE.Mesh(solids.bubble, m.back), front = new THREE.Mesh(solids.bubble, m.bubble); back.renderOrder = 6.5; front.renderOrder = 8; g.add(back, front);
    return g;
  }
  function settle(r) { // where its marker goes, once the ground there is known; r.x is null if there's nowhere
    const x = r.E - model.d.ox, z = -(r.N - model.d.oy), g = ground(x, z); if (!g) return;
    const most = r.group !== 'bird' && r.up > .5 ? -SWIM.min - .2 : LIFE.shore, wet = (a, b) => { const q = ground(a, b); return q && q[0] <= most; };
    // A pile: often one diver's list for a whole dive, put at the last place the camera's GPS worked (it doesn't under water). Each is
    // spread over the ground a dive covers, up to PILE m, to a place as deep as it's usually found (OBIS); else it stays in the pile
    const L = model.life;
    if (L && L.pileOf && L.pileOf(r) >= 5 && r.group !== 'bird') {
      const q = L.depthOf(r.kind); if (q === undefined) return; // still asking: settled later
      if (q) {
        const PILE = q.hi <= 10 ? 300 : 150; // the shallow strip is narrow, so what lives there goes further along it
        const h = (k) => { const v = Math.sin(r.E * 12.9898 + r.N * 78.233 + k * 37.719) * 43758.5453; return v - Math.floor(v); }; // the same place each time
        // Most go to one of a few patches the pile has (the same for all its species), loosely bunched; a quarter are scattered on their own
        let pn = 0; for (const ch of String(r.pk)) pn = (pn * 31 + ch.charCodeAt(0)) % 1e6;
        const ph = (k) => { const v = Math.sin(pn * .0137 + k * 91.17) * 43758.5453; return v - Math.floor(v); }, bunch = h(99) > .25;
        for (let i = 0; i < 40; i++) {
          let a = h(i) * 2 * Math.PI, far = 10 + Math.sqrt(h(i + 50)) * (PILE - 10), px = x + far * Math.cos(a), pz = z + far * Math.sin(a);
          if (bunch && i < 24) { const j = Math.floor(h(i + 100) * 4), ca = ph(j) * 2 * Math.PI, cf = 15 + Math.sqrt(ph(j + 10)) * (PILE - 15), rr = 3 + h(i + 150) ** 1.5 * 22, ra = h(i + 200) * 2 * Math.PI;
            px = x + cf * Math.cos(ca) + rr * Math.cos(ra); pz = z + cf * Math.sin(ca) + rr * Math.sin(ra); }
          const pg = ground(px, pz);
          if (pg && -pg[0] >= q.lo && -pg[0] <= q.hi && pg[0] <= most && (!swim || !swim.res || fenceAt(px, pz) === swim.res)) { r.moved = PILE; r.x = px; r.z = pz; r.g = pg; return; }
        }
      }
    }
    r.x = null;
    if (wet(x, z)) { r.x = x; r.z = z; r.g = g; return; }
    for (const far of r.group === 'bird' ? [5, 10, 15, 20, 25, 40, 60] : [5, 10, 15, 20, 25]) for (let i = 0; i < 8; i++) { const a = x + far * Math.cos(i * Math.PI / 4), b = z + far * Math.sin(i * Math.PI / 4); if (wet(a, b)) { r.x = a; r.z = b; r.g = ground(a, b); return; } }
  }
  const dropSolid = (r) => { if (r.ball) { view.scene.remove(r.ball); r.ball.traverse(o => { if (o.material && o.material.userData.own) o.material.dispose(); }); r.ball = null; } };
  function fadeable(b) { // its own copies of the shared materials, to fade it in by
    b.traverse(o => { if (!o.material || o.material.userData.own) return; const m = o.material.clone(); m.userData = { own: true, a: m.uniforms && m.uniforms.uA ? m.uniforms.uA.value : 1 }; if (m.uniforms && m.uniforms.uEyeIn) m.uniforms.uEyeIn = eyeIn; o.material = m; }); // (a copy's uniforms are copies too: keep the shared one)
    return b;
  }
  function fadeTo(b, a) { b.traverse(o => { const m = o.material; if (!m || !m.userData.own) return; if (m.uniforms && m.uniforms.uA) m.uniforms.uA.value = m.userData.a * a; else m.opacity = a; }); }
  const dropName = (r) => { if (r.lab) { view.scene.remove(r.lab); r.lab.material.map.dispose(); r.lab.material.dispose(); r.lab = null; } };
  function nameTag(t) { // a species' name on a dark plate, facing you
    const c = document.createElement('canvas'), g = c.getContext('2d'), font = '600 40px system-ui, sans-serif'; g.font = font;
    c.width = Math.ceil(g.measureText(t).width) + 36; c.height = 60; g.font = font;
    g.fillStyle = 'rgba(8,32,46,.82)'; g.beginPath(); if (g.roundRect) g.roundRect(0, 0, c.width, 60, 12); else g.rect(0, 0, c.width, 60); g.fill();
    g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(t, 18, 32);
    const m = new THREE.CanvasTexture(c); m.minFilter = THREE.LinearFilter; m.generateMipmaps = false;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: m, transparent: true, depthWrite: false })); sp.renderOrder = 9; sp.userData = { t, wide: c.width / 60 }; return sp;
  }
  const dropSprite = (r) => { if (!r.sp) return; dropSolid(r); dropName(r); view.scene.remove(r.sp); r.sp.material.dispose(); r.sp = null; };
  function dropLife() { uncatch(); if (model && model.life) model.life.list.forEach(dropSprite); $('v3dLife').hidden = $('v3dAsk').hidden = $('v3dLock').hidden = true; }
  // fish that live on the bottom, by scientific or common name; other fish swim up in the water
  const SURFACE = /piper|garfish|halfbeak|hyporhamphus|hemiramph|needlefish|belonid|flying ?fish|exocoet/i; // just under the surface
  const BOTTOM = /goatfish|goat fish|upeneichthys|red mullet|triplefin|tripterygi|forsterygion|ruanoho|notoclinus|blenny|blennius|parablennius|goby|gobi|clingfish|gobiesoc|scorpion|scorpaen|flounder|sole\b|rhombosolea|peltorhamphus|stargazer|uranoscop|leptoscopus|\bray\b|stingray|eagle ray|myliobat|dasyat|bathytoshia|torpedo|eel|conger|moray|gymnothorax|blue cod|parapercis|rock ?cod|lotella|hiwihiwi|chironemus|kelpfish|weedfish|cristiceps|seahorse|hippocampus|pipefish|stigmatopora|toadstool|gurnard|chelidonichthys|skate|zearaja|horned|carpet shark|cephaloscyllium/i;
  function lifeStep(now) {
    const L = lifeOf(), s = swim, b = view.base; if (!L) return;
    if (!(now - s.look < 2000)) { // what's round here, and places for the new ones
      s.look = now;
      const go = Math.hypot(s.vx, s.vz), far = go > 1 ? 250 / go : 0, q = toLonLat(s.x + s.vx * far + model.d.ox, -(s.z + s.vz * far) + model.d.oy); L.near(q[1], q[0]); // looked up ahead of you, so it's there when you are
      if (L.fill) L.fill(s.x + model.d.ox, -s.z + model.d.oy, (E, N) => { const g = ground(E - model.d.ox, -(N - model.d.oy)); return g ? -g[0] : null; }, s.res && ((k) => (k.inRes || (k.inRes = {}))[s.res.slug] || (k.inRes[s.res.slug] = k.at.some(([E, N]) => fenceAt(E - model.d.ox, -(N - model.d.oy)) === s.res)))); // where little's on record, kinds from round here at their usual depths
      const at = s.res || fenceAt(s.x, s.z); if (!s.res && at && at !== L.place) say('You’re in ' + at.short + ' Marine Reserve. Start a dive in it for its Dive Challenge', 5000);
      L.place = at;
      for (const r of L.list) if (r.x === undefined) settle(r);
      score(L);
    }
    const above = s.h >= 0, see = above ? LIFE.seeBirds : LIFE.see * (s.clear || 1), pxPerM = view.renderer.domElement.clientHeight / (2 * Math.tan(view.camera.fov * Math.PI / 360));
    let near = null, nd = Infinity; const named = [];
    for (const r of L.list) {
      if (r.x == null) continue;
      if (outOf(r)) { dropSprite(r); continue; }
      const d2 = Math.hypot(r.x - s.x, r.z - s.z);
      const bird = r.group === 'bird', out = bird || !!r.g && r.g[0] > -.4, across = out !== above, lim = across ? LIFE.through : see * 1.15 + 3; // made a little past where the fog hides it, so it isn't seen to appear // out: it's above the water. across: the surface is between you
      if (d2 > lim) { dropSprite(r); continue; }
      if (!r.g || !(now < r.again)) { r.g = ground(r.x, r.z); r.again = now + 400 + Math.random() * 200; } // the ground sharpens as you near it
      const g = r.g; if (!g) { dropSprite(r); continue; }
      if (r.lvl == null) r.lvl = r.group !== 'fish' ? -1 : SURFACE.test((r.kind && (r.kind.name + ' ' + (r.kind.common || ''))) || '') ? 1 : BOTTOM.test((r.kind && (r.kind.name + ' ' + (r.kind.common || ''))) || '') ? 0 : .15 + Math.random() * .7; // a fish: on the bottom (triplefins and the like), or somewhere up in the water
      const free = r.up > .5, sway = Math.sin(now / 900 + r.E) * .15;
      r.h = bird ? Math.max(0, g[0]) + .5 + Math.sin(now / 800 + r.E) * .07 // bobbing on the water
        : r.lvl === 0 ? Math.min(g[0] + .3, -.25) // resting on the seabed; never out of the water
        : r.lvl > 0 ? Math.max(g[0] + .6, Math.min(-.6, g[0] * (1 - r.lvl) + sway)) // that far up from the seabed to the surface
        : Math.max(g[0] + .4, Math.min(-.55, free && r.depth && -r.depth > g[0] + .4 ? -r.depth : g[0] + r.up + (free ? sway : 0)));
      r.far = Math.hypot(d2, r.h - s.h); if (across && r.far > lim) { dropSprite(r); continue; }
      if (!r.sp) { r.sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: null, transparent: true, depthWrite: false })); r.sp.material.onBeforeCompile = clearFog; r.sp.renderOrder = 6; view.scene.add(r.sp); r.near = null; r.mk = null; } // a new picture: set its face below
      r.sp.position.set(r.x, standY(r.h, g), r.z);
      const close = r.far < LIFE.reach, shows = across ? Math.max(0, Math.min(1, (lim - r.far) / 1.5)) : 1, // through the surface, it grows as you near it
        size = Math.max(.001, shows) * Math.max(bird ? 24 * r.far / pxPerM : 0, (r.open ? .9 : 1.25) * (r.group === 'nudi' ? 1.2 : 1)) * (close && !r.open ? 1.12 + Math.sin(now / 260) * .05 : 1) * (bird || out ? 1 : Math.max(.4, Math.min(1, (-r.h - .08) / .5))); r.sp.scale.setScalar(size); // in shallow water, smaller, so none pokes out of the surface
      // From LIFE.solid + fade metres in, the 3D bubble fades in over the flat picture; inside LIFE.solid it's all bubble
      const solidNow = r.far < LIFE.solid + LIFE.fade + (r.near ? 1 : 0), inside = r.far < LIFE.solid, fa = Math.max(0, Math.min(1, (LIFE.solid + LIFE.fade - r.far) / LIFE.fade));
      const mk = r.open ? '@' + r.group : inside ? '' : !s.res ? ' ' : '?'; // ? until you open it, then the icon of its group (up close, inside the bubble)
      if (mk !== r.mk) { r.mk = mk; r.sp.material.map = face(L.groups[r.group][1], mk); r.sp.material.needsUpdate = true; }
      if (solidNow !== r.near) {
        r.near = solidNow;
        if (solidNow) { r.ball = fadeable(solid(L.groups[r.group][1], r.open, !s.res || r.open)); view.scene.add(r.ball); } else dropSolid(r);
      }
      if (r.ball) fadeTo(r.ball, fa * fa * (3 - 2 * fa));
      const sink = across && above ? -4 : 0; // seen from above the water, it's drawn before the sea (5), so the surface lies over it, not it on the surface
      r.sp.renderOrder = 6 + sink;
      if (HD) { const lay = sink ? 0 : HD.OVER; r.sp.userData.top = true; r.sp.layers.set(lay); if (r.ball && r.ball.userData.lay !== lay) { r.ball.userData.lay = lay; r.ball.userData.top = true; /* topLayer leaves them be */ r.ball.traverse(o => o.layers.set(lay)); } } // HD: seen from above, in the main picture with the sea, so its surface lies over them; else drawn last, sharp
      if (r.ball && r.ball.userData.sink !== sink) { r.ball.userData.sink = sink; r.ball.traverse(o => { if (!o.isMesh) return; if (o.userData.ro0 == null) o.userData.ro0 = o.renderOrder; o.renderOrder = o.userData.ro0 + sink; }); }
      if (r.ball) { // it faces you, swinging from side to side to show it's solid
        r.ball.position.copy(r.sp.position); r.ball.scale.setScalar(size / 1.25);
        r.ball.userData.glyph.rotation.y = Math.atan2(s.x - r.x, s.z - r.z) + Math.sin(now / 900 + r.N) * (r.open ? .25 : .7);
      }
      const ns = r.vis = nightSee(r, s); if (r.ball) r.ball.visible = ns > .15;
      r.sp.material.opacity = Math.max(0, Math.min(1, (see - r.far) / Math.max(6, see * .4))) * shows * (r.open ? .6 : 1) * (r.group !== 'nudi' && !r.open ? 1 - .45 * fa : 1) * ns;
      if (!s.res && r.far < 60) named.push([r, size, shows]); else dropName(r);
      if (close && ns > .15 && !r.open && r.far < nd && onScreen(r) && !hiddenBy(r)) { nd = r.far; near = r; }
    }
    photosAhead(L); // the next card's photos, before you get there
    // Exploring, the nearest have their names on
    named.sort((a, q) => a[0].far - q[0].far).forEach(([r, size, shows], i) => {
      if (i >= 14) { dropName(r); return; }
      const t = r.kind.common || r.kind.name; if (!r.lab || r.lab.userData.t !== t) { dropName(r); r.lab = nameTag(t); view.scene.add(r.lab); }
      const h = 24 * r.far / pxPerM; r.lab.scale.set(h * r.lab.userData.wide, h, 1); r.lab.position.copy(r.sp.position); r.lab.position.y += size * .42 + h * .6; r.lab.material.opacity = shows * Math.max(0, Math.min(1, (60 - r.far) / 15));
    });
    const ask = $('v3dAsk'); ask.hidden = !near || !!caught;
    lockHint(now);
  }
  function onScreen(r) { // px from the view's top left, or null behind you or off it
    const p = r.sp && r.sp.position.clone().project(view.camera), c = view.renderer.domElement;
    return p && p.z < 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1 ? [(p.x + 1) / 2 * c.clientWidth, (1 - p.y) / 2 * c.clientHeight] : null;
  }
  function hiddenBy(r) { // is the seabed in the way?
    const n = Math.max(8, Math.min(30, Math.round(r.far / 8)));
    for (let i = 1; i < n; i++) { const f = i / n, g = ground(swim.x + (r.x - swim.x) * f, swim.z + (r.z - swim.z) * f); if (g && g[0] > swim.h + (r.h - swim.h) * f) return true; } return false;
  }
  // The marker at a point on the view (or, with none, the nearest to its middle): opens it if it's in reach. True if there was one
  function tryOpen(at) {
    const L = lifeOf(), cv = view.renderer.domElement; if (!L || swim.spent) return false;
    const pxPerM = cv.clientHeight / (2 * Math.tan(view.camera.fov * Math.PI / 360)); let best = null, bd = Infinity;
    for (const r of L.list) {
      const p = r.sp && onScreen(r); if (!p || (!at && r.open)) continue;
      const d = Math.hypot(p[0] - (at ? at[0] : cv.clientWidth / 2), p[1] - (at ? at[1] : cv.clientHeight / 2));
      if (at ? d > Math.max(26, pxPerM * .6 / r.far) : r.far > LIFE.reach) continue;
      if (d < bd && !hiddenBy(r)) { bd = d; best = r; }
    }
    if (!best) return false;
    if (best.far > LIFE.reach) { say(swim.res ? 'Get closer to see what it is' : 'Get closer to see more'); return true; }
    open(best, L); return true;
  }
  let sayT = 0;
  function say(t, ms = 1800) { const e = $('v3dSay'); e.textContent = t; e.classList.toggle('left', !$('v3dCard').hidden); e.hidden = false; clearTimeout(sayT); sayT = setTimeout(() => { e.hidden = true; }, ms); }
  let popT = 0;
  /* Missions (missions.js): Random mission picks one that can be done here; 3 minutes, counted on the HUD */
  /* What a card's photos are found from: kept on the marker, so the list found ahead of time is the one the card uses */
  function lookOf(r) {
    if (r._look) return r._look; const k = r.kind, obs = r.ph ? [{ id: r.inat, ph: r.ph }, ...k.obs.filter(o => o.id !== r.inat)] : k.obs;
    return (r._look = { name: k.name, common: k.common, id: k.id, inat: k.inat, gbifKey: k.gbifKey, obs });
  }
  /* The nearest unopened marker within 30 m: its photos are found and its first two fetched, one marker at a time, so its card is quick */
  let ahead = null;
  function photosAhead(L) {
    if (ahead || !window.spPhotos) return; let best = null;
    for (const r of L.list) if (r.sp && !r.open && !r.pre && r.far < 30 && (!best || r.far < best.far)) best = r;
    if (!best) return; best.pre = true; ahead = best;
    spPhotos(lookOf(best)).then(list => { for (const p of list.slice(0, 2)) { const im = new Image(); im.src = p.medium; } }).catch(() => {}).finally(() => { ahead = null; });
  }
  function startMission(L) {
    if (!swim || !swim.res || !window.missions) return;
    if (missions.on && !confirm('Give up this mission and start another?')) return;
    const left = L.list.filter(r => r.x != null && !outOf(r) && !r.open).map(r => r.kind);
    let deepest = 0; for (const r of L.list) if (r.g && !outOf(r)) deepest = Math.max(deepest, -r.g[0]); // the seabed under the markers: known, and in the reserve
    for (let i = 0; i < 400; i++) { const a = Math.random() * 6.283, d = Math.sqrt(Math.random()) * 300, x = swim.x + d * Math.cos(a), z = swim.z + d * Math.sin(a), g = ground(x, z); if (g && fenceAt(x, z) === swim.res) deepest = Math.max(deepest, -g[0]); }
    const on = missions.pick(swim.res.slug, left, deepest);
    if (!on) { say('No mission can be done from here: not enough left to find, and not deep enough', 3500); return; }
    flash('<small>Mission</small><b>' + on.m.icon + '</b> ' + esc(on.m.say) + '<small>You have 3 minutes</small>', 'gold', 3200); DiveFX.chime(4);
  }
  function missionWon(w, L) {
    if (w.more) { // 5 done: keep going to 10 for triple points
      setTimeout(() => { if (!swim) return; flash('<small>Mission complete!</small><b>' + w.m.icon + '</b> ' + esc(w.m.say) + '<small>' + (w.fresh ? '+' + w.pts + ' points and its medal. ' : '') + 'Find 10 in time for triple points!</small>', 'gold', 4200); DiveFX.chime(w.fresh ? 40 : 10); if (L) score(L); }, 1600);
      return;
    }
    setTimeout(() => { if (!swim) return; flash('<small>' + (w.top ? 'Triple points!' : 'Mission complete!') + '</small><b>' + w.m.icon + '</b> ' + esc(w.m.say) + '<small>' + (w.fresh ? '+' + w.pts + ' points and its ' + (w.top ? 'gold ' : '') + 'medal' : 'You have its medal here already') + '</small>', 'gold', 4200); DiveFX.chime(w.fresh ? 40 : 10); if (L) score(L); }, 1600);
    $('v3dMission').hidden = true;
  }
  function missionStep(now, s) {
    if (!window.missions) return; const el = $('v3dMission');
    const w = missions.depth(s.h); if (w) missionWon(w, lifeOf());
    const lost = missions.tick(now); if (lost && lost.ended) { el.hidden = true; say('Time’s up: you found 5. Find 10 next time for triple points!', 3500); return; }
    if (lost) { el.hidden = true; say('Time’s up: ' + lost.m.say.toLowerCase() + ' not done. Try another!', 3500); return; }
    const t = missions.status(now); if (el.hidden !== !t) el.hidden = !t; if (t && el.textContent !== t) el.textContent = t;
  }
  function flash(html, cls, ms) { // big, for a moment
    const p = $('v3dPop'); p.className = 'v3d-pop ' + cls; p.innerHTML = html;
    p.hidden = false; p.style.animation = 'none'; p.offsetWidth; p.style.animation = ''; clearTimeout(popT); popT = setTimeout(() => { p.hidden = true; }, ms);
  }
  const pop = (e) => flash('<b>+' + e.pts + '</b> point' + (e.pts === 1 ? '' : 's') + '<small>' + esc(e.tier) + '</small>', e.group === 'nudi' ? 'gold' : '', 2800); // the points for a new find
  /* A new nudibranch: its gold medal drops in over the card, with rays and confetti, and goes by itself (or with a click) */
  const SLUG = '<path d="M27 73c-5-4-2-9 3-9 3-9 16-14 30-13 14 0 23 5 27 12 6 0 9 6 4 10-4 4-9 1-13 3-5 3-9 0-14 1-5 2-9-1-14 0-5 1-8-2-12-1-4 1-8 0-11-3Z" fill="#e23f8f" stroke="#7a3d00" stroke-width="2" stroke-linejoin="round"/>' + // the frilly mantle
    '<path d="M35 66c5-8 15-11 25-10 11 0 19 4 22 10-13 5-34 5-47 0Z" fill="#ff8ac0"/>' +
    '<g fill="none" stroke-linecap="round"><path d="M36 58c-5-5-9-7-8-15M36 56c-2-7-3-10 1-17M38 55c2-6 4-9 10-13" stroke="#7a3d00" stroke-width="6.5"/><path d="M36 58c-5-5-9-7-8-15M36 56c-2-7-3-10 1-17M38 55c2-6 4-9 10-13" stroke="#ffb52e" stroke-width="3.5"/>' + // its gills
    '<path d="M75 56c0-6 1-10 4-14M83 60c2-5 4-8 8-11" stroke="#7a3d00" stroke-width="7.5"/><path d="M75 56c0-6 1-10 4-14M83 60c2-5 4-8 8-11" stroke="#8b5cf6" stroke-width="4.5"/></g>' + // its rhinophores, to smell with
    '<g fill="#fff6c8"><circle cx="46" cy="62" r="2.6"/><circle cx="56" cy="59.5" r="2.2"/><circle cx="64" cy="63.5" r="2.8"/><circle cx="73" cy="62" r="2"/></g><circle cx="86" cy="67" r="1.7" fill="#3a1d00"/><path d="M83 71.5q3 2.2 5.5-.5" fill="none" stroke="#3a1d00" stroke-width="1.5" stroke-linecap="round"/>';
  const medalArt = '<svg viewBox="0 0 120 150" aria-hidden="true"><defs><linearGradient id="mdG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff3a6"/><stop offset=".45" stop-color="#ffcf24"/><stop offset="1" stop-color="#c98500"/></linearGradient></defs>' +
    '<path d="M30 0h24l14 44-20 8Z" fill="#1683b8"/><path d="M90 0H66L52 44l20 8Z" fill="#23a6d9"/><path d="M38 0h8l14 46-7 3ZM82 0h-8L60 46l7 3Z" fill="#fff" opacity=".85"/>' +
    '<g transform="translate(0 32)"><circle cx="60" cy="60" r="54" fill="url(#mdG)" stroke="#9a6300" stroke-width="3"/><circle cx="60" cy="60" r="45" fill="#ffe27a" stroke="#b87a00" stroke-width="2"/>' + SLUG + '</g></svg>';
  let medalT = 0;
  const noMedal = () => { clearTimeout(medalT); const m = $('v3dMedal'); if (m) { m.hidden = true; m.innerHTML = ''; } };
  function medal(e, nth) {
    const m = $('v3dMedal'), cols = ['#ffd400', '#e23f8f', '#8b5cf6', '#23a6d9', '#fff', '#ff8a2b'];
    const bits = Array.from({ length: 44 }, (_, i) => { const a = i * 2.4, far = 130 + (i * 61 % 170); return '<i style="--x:' + Math.round(Math.cos(a) * far) + 'px;--y:' + Math.round(Math.sin(a) * far * .8) + 'px;--t:' + (i * 137 % 720 - 360) + 'deg;--w:' + (i % 5 * .05).toFixed(2) + 's;background:' + cols[i % 6] + '"></i>'; }).join('');
    m.innerHTML = '<div class="rays"></div>' + bits + '<div class="disc">' + medalArt + '</div><div class="txt"><b>Nudibranch medal!</b><span>' + esc(e.common || e.name) + '</span><small>' + (nth > 1 ? 'Your ' + ordinal(nth) + ' nudibranch' : 'Your first nudibranch') + '</small><em></em></div>';
    m.hidden = false; m.onclick = noMedal; clearTimeout(medalT); medalT = setTimeout(noMedal, 4600);
    if (caught && caught.shut !== Infinity) caught.shut = Math.max(caught.shut, performance.now() + 5000) + 4000; // the card stays while the medal's up, and 4 s after
  }
  const ordinal = (n) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  const medalPts = (e) => { const t = $('v3dMedal').querySelector('em'); if (t) t.textContent = '+' + e.pts + ' points · ' + e.tier; return !!t; };
  function open(r, L) {
    if (caught && caught !== r) uncatch(); // another card's up: this one takes its place
    const k = r.kind, res = swim.res, f = finds.add(k, r.href, res && res.slug), gain = f.here, // a kind you have already still counts once in each reserve
       e = f.entry, box = $('v3dCard'), relock = document.pointerLockElement === view.renderer.domElement;
    if (swim) { const gg = ground(swim.x, swim.z); if (gg && swim.h >= -.3 && swim.h - gg[0] < SWIM.tall + .3) swim.bend = performance.now(); } // standing: bend down to pick it up
    r.open = true; dropSprite(r); caught = r; r.h0 = swim ? swim.h : 0; r.relock = relock; r.side = null; r.held = false; letGo(); // you keep steering with the mouse; F opens its page, and Esc frees the mouse to use the card
    const obs = r.ph ? [{ id: r.inat, ph: r.ph }, ...k.obs.filter(o => o.id !== r.inat)] : k.obs, col = L.groups[k.group][1];
    const words = () => {
      box.querySelector('.say').innerHTML = '<span class="tag"><i style="background:' + col + '"></i>' + esc(L.groups[k.group][0]) + (res && !gain ? ' · in your collection' : '') + '</span><b>' + esc(k.common || k.name) + '</b>' + (k.common ? '<em>' + esc(k.name) + '</em>' : '') +
        (!r.pulled && (r.who || r.by !== 'GBIF') ? '<p class="cred">' + (r.who ? 'Seen here by ' + esc(r.who) : '') + (r.by === 'GBIF' ? '' : (r.who ? ' · ' : '') + '<a href="' + esc(r.href) + '" target="_blank" rel="noopener">' + r.by + '</a>') + '</p>' : '') + // just whose it is: the photos are theirs
        (k.inat || k.more ? '<a class="more" href="https://www.inaturalist.org/taxa/' + (k.inat || k.more) + (k.about === false ? '#map-tab' : '#articles-tab') + '" target="_blank" rel="noopener">Find out more</a>' : ''); // its species page on iNaturalist; GBIF's has nothing more to tell
      box.dataset.tier = res && e.tier ? e.tier.toLowerCase().replace(/\s+/g, '-') : ''; // the card's edge shows its rarity
    };
    box.innerHTML = '<button type="button" class="v3d-info-x" aria-label="Close">✕</button><div class="spv"></div><div class="say"></div>'; words(); box.classList.remove('going'); box.style.visibility = 'hidden'; box.hidden = false; $('v3dHud').classList.add('carded');
    if (res && window.missions) { const mw = missions.found(k); if (mw && mw.won) missionWon(mw, L); }
    r.at = performance.now(); if (res && gain && swim) beside(r, 'New card!', 'new', true);
    const bo = f.bonus; if (res && bo && bo.pts && swim) setTimeout(() => { // 4 in a row of one group, or 4 different: bonus points
      const say = bo.kind === 'same' ? '4 ' + esc(L.groups[bo.group][3]) + ' in a row!' : '4 different kinds!';
      beside(r, '<b>+' + bo.pts + '</b> bonus<small>' + say + '</small>', 'gold', true); DiveFX.chime(bo.pts * 2);
    }, 1300);
    box.querySelector('.v3d-info-x').onclick = () => { uncatch(); if (r.relock) lockMouse(); }; // back to looking round with the mouse
    r.shut = Infinity; // it stays till you swim away from it (cardStep), however long its photos take
    const look = lookOf(r);
    if (window.spViewer) spViewer(box.querySelector('.spv'), look, { slide: 2000 }); // its photos go by on their own, 2 s each
    if (k.inat && k.about == null) { k.about = true; // "Find out more" opens its About tab, unless that's empty: then its Map tab
      fetch('https://api.inaturalist.org/v1/taxa/' + k.inat).then(q => q.json()).then(j => { const t = j.results && j.results[0]; if (t && !t.wikipedia_summary) { k.about = false; if (caught === r) words(); } }).catch(() => {});
    }
    if (!k.common && !k.asked) { // known only to GBIF, or by a subspecies: its everyday name from iNaturalist
      k.asked = true;
      fetch('https://api.inaturalist.org/v1/taxa?per_page=5&q=' + encodeURIComponent(k.name)).then(q => q.json()).then(j => { const t = (j.results || []).find(q => q.name === k.name); if (t && !k.more) { k.more = t.id; if (caught === r) words(); } if (t && t.preferred_common_name) { k.common = t.preferred_common_name; finds.named(k.name, k.common); if (caught === r) words(); } }).catch(() => {});
    }
    score(L);
    const won = k.group === 'nudi' && (res ? gain : f.fresh); if (won) medal(e, finds.in(res && res.slug).filter(q => q.group === 'nudi').length);
    if (res) finds.rate(e).catch(er => console.warn('points', er)).then(() => { if (caught === r) words(); if (gain && e.pts != null && swim) DiveFX.chime(e.pts); if (gain && e.pts != null && swim && !(won && medalPts(e))) { if (caught === r) beside(r, '<b>+' + e.pts + '</b> point' + (e.pts === 1 ? '' : 's') + '<small>' + esc(e.tier) + '</small>', e.group === 'nudi' ? 'gold' : '', false); else pop(e); } if (swim && model && model.life === L) score(L); });
  }
  function beside(r, html, cls, left) { // floats up from one side of the card ("New card!" left, the points right), once the card is out of its bubble
    setTimeout(() => {
      const box = $('v3dCard'), hud = box.parentNode; if (caught !== r || box.hidden || box.style.visibility === 'hidden') return;
      const b = box.getBoundingClientRect(), h = hud.getBoundingClientRect(), d = document.createElement('div');
      d.className = 'v3d-float ' + cls + (left ? ' l' : ''); d.innerHTML = html;
      d.style.top = (b.top - h.top + b.height * .3) + 'px'; d.style.left = Math.max(8, Math.min(h.width - 8, left ? b.left - h.left - 12 : b.right - h.left + 12)) + 'px';
      hud.appendChild(d); setTimeout(() => d.remove(), 2700);
    }, Math.max(0, r.at + 350 - performance.now()));
  }
  function uncatch() { // the card goes back into the bubble
    if (!caught) return; caught = null; const box = $('v3dCard'); $('v3dHud').classList.remove('carded');
    if (box.hidden || box.style.visibility === 'hidden' || calm.matches) { box.hidden = true; box.innerHTML = ''; return; }
    box.classList.add('going'); clearTimeout(box.gone); box.gone = setTimeout(() => { if (!caught) { box.hidden = true; box.innerHTML = ''; box.classList.remove('going'); } }, 260);
  }
  // The species card sits beside its bubble, on the side it came out; it goes after 5 s unless you've touched it
  function moreAt(box) { // F to find out more: its own bubble just under the card, with a mouse, while the card shows
    const m = $('v3dFind'), show = FINE.matches && !!caught && !box.hidden && box.style.visibility !== 'hidden' && !!box.querySelector('a.more');
    if (m.hidden !== !show) m.hidden = !show; if (!show) return;
    const b = box.getBoundingClientRect(), c = m.offsetParent ? m.offsetParent.getBoundingClientRect() : { left: 0, top: 0 };
    m.style.left = (b.left - c.left + b.width / 2) + 'px'; m.style.top = (b.bottom - c.top + 8) + 'px';
  }
  function cardStep(now) {
    if (!caught) { if (!$('v3dFind').hidden) $('v3dFind').hidden = true; }
    const box = $('v3dCard');
    if (!caught || box.hidden) return;
    if (now > caught.shut || (swim && caught.x != null && Math.hypot(caught.x - swim.x, caught.z - swim.z, (caught.h || 0) - swim.h) > LIFE.reach + 2)) { uncatch(); return; } // swum away: back in its bubble
    moreAt(box);
    if (caught.held && swim && swim.bend && now - swim.bend < 1200) return; // bending to pick it up tips the view: the card stays put till you're up again
    caught.held = true;
    const p = onScreen(caught), cv = view.renderer.domElement, cw = cv.clientWidth; box.style.visibility = p ? '' : 'hidden'; if (!p) return;
    if (cw < 720) { box.style.left = box.style.top = ''; box.classList.remove('left'); return; } // a narrow screen: held in the middle
    if (caught.side == null) caught.side = p[0] > cw / 2; // which side of its bubble is chosen once, so it doesn't flip as you turn
    const w = box.offsetWidth + 32, h = box.offsetHeight / 2 + 10, x = caught.side ? Math.max(w, p[0]) : Math.min(cw - w, p[0]);
    box.classList.toggle('left', caught.side); box.style.left = x + 'px'; box.style.top = Math.max(h, Math.min(cv.clientHeight - h, p[1])) + 'px';
  }
  const groupsWere = new Map(); // finds in each group last time, to see one fill up
  let foundGroups = new Set(); // groups you've found one of, in this reserve
  const openG = new Set(); // the card holder's groups showing their names
  function score(L) { // how many kinds of each group you've found, of those with a marker
    const kinds = new Map(); for (const r of L.list) if (r.x != null && !outOf(r)) kinds.set(r.kind.name, r.kind.group);
    const all = [...kinds], res = swim.res, mine = finds.in(res && res.slug), has = new Set(mine.map(f => f.name)), got = (l) => l.filter(([n]) => has.has(n)).length, box = $('v3dLife');
    const html = '<strong class="mode' + (res ? ' res' : '') + '">' + (res ? 'Dive Challenge<small>' + esc(res.short) + ' Marine Reserve' + '</small>' : 'Exploring<small>' + (L.place ? 'Passing through ' + esc(L.place.short) : 'Outside the marine reserves') + '</small>') + '</strong>' +
      '<b>' + (all.length ? (res ? got(all) + ' of ' + all.length + ' species cards collected' : all.length + ' species recorded round here') : L.state === 'loading' ? 'Looking for sea life…' : L.state === 'error' ? 'Sea life didn’t load; trying again soon' : 'No sea life recorded here yet') + '</b>' + (res && mine.length ? '<a class="learn" href="https://occurd.rutherfordecology.co.nz/looklike/?s=' + mine.map(f => encodeURIComponent(f.name)).join('|') + '" target="_blank" rel="noopener" title="Photos of every species you have a card for here, in LookLike (a new tab)">Learn about what you’ve collected</a>' : '') + // LookLike: Occurd's photo flicker, given the list
      Object.entries(L.groups).map(([g, [name, col, icon, few]]) => { // a group's icon once you've found one of it; all of it in a reserve, a cheer
        const l = all.filter(q => q[1] === g); if (!l.length) return '';
        const n = got(l), key = (res ? res.slug : '') + ':' + g, was = groupsWere.get(key), full = !!res && n === l.length; groupsWere.set(key, n);
        if (full && was != null && was < n) setTimeout(() => { if (swim) flash('<small>Group complete!</small><b>' + DiveFX.svg(icon, 34) + '</b> All the ' + few + ' here<small>Every kind recorded in this reserve</small>', 'gold', 4200); }, 3000);
        if (res) { // the card holder: each group's cards as you collect them, the newest last; nothing till you've found one
          const cards = mine.filter(f => f.group === g && l.some(([q]) => q === f.name)).reverse(), step = Math.max(3, Math.min(21, (206 - 19) / Math.max(1, cards.length - 1)));
          return '<div class="stack' + (full ? ' full' : '') + (openG.has(g) ? ' open' : '') + '" data-g="' + g + '" style="--c:' + col + ';--step:' + step.toFixed(1) + 'px"><button type="button" class="lab" aria-expanded="' + openG.has(g) + '" title="Show or hide their names">' + DiveFX.svg(icon, 13) + '<u>' + name + '</u><b>' + n + '/' + l.length + (full ? ' ✓' : '') + '</b></button>' + (cards.length ? '<span class="deck">' : '<span>') +
            cards.map((f, i) => '<a class="card' + (/rare/i.test(f.tier || '') ? ' rare' : '') + (i === cards.length - 1 && was != null && was < n ? ' new' : '') + '" href="' + esc(f.href) + '" target="_blank" rel="noopener" title="' + esc((f.common || f.name) + (f.tier ? ' · ' + f.tier : '')) + '">' + DiveFX.svg(icon, 12) + '</a>').join('') +
            '</span>' +
            (openG.has(g) && cards.length ? '<ol>' + cards.map(f => '<li><a href="' + esc(f.href) + '" target="_blank" rel="noopener">' + esc(f.common || f.name) + '</a>' + '<u>' + (f.pts == null ? '…' : f.pts) + '</u></li>').join('') + '</ol>' : '') + '</div>';
        }
        return '<span' + (full ? ' class="full"' : '') + '>' + (n ? '<em class="ic' + (was === 0 ? ' new' : '') + '" title="' + esc(name) + '" style="color:' + col + '">' + DiveFX.svg(icon, 14) + '</em>' : '<i style="background:' + col + '"></i>') + '<u>' + name + '</u> ' + (res ? n + '/' : '') + l.length + (full ? ' ✓' : '') + '</span>'; }).join('');
    if (res) finds.catchUp();
    foundGroups = new Set(mine.map(f => f.group));
    const nud = mine.filter(f => f.group === 'nudi').length, medals = nud ? '<span class="medals" title="Nudibranch medals">' + medalArt.replace(/mdG/g, 'mdS') + '<b>' + nud + '</b> nudibranch medal' + (nud > 1 ? 's' : '') + '</span>' : '';
    const pts = res ? finds.total(res.slug) : 0, rare = mine.filter(f => /rare/i.test(f.tier || '')).length, more = !res && !mine.length ? '' : '<div class="mine"><b>' + (res ? pts.toLocaleString('en-NZ') + ' point' + (pts === 1 ? '' : 's') + (window.missions && missions.medals(res.slug).length ? ' <span class="mmedals" title="Mission medals">' + missions.medals(res.slug).map(id => missions.byId(id).icon).join('') + '</span>' : '') : mine.length + ' species card' + (mine.length > 1 ? 's' : '')) + '</b>' + medals + (res ? '' : '<ol>' +
      mine.map(f => '<li title="' + esc(f.name + (f.tier ? ': ' + f.tier.toLowerCase() : '') + (f.n != null ? ', ' + f.n.toLocaleString('en-NZ') + ' records in New Zealand' : '')) + '"><i style="background:' + (L.groups[f.group] || ['', '#fff'])[1] + '"></i><a href="' + esc(f.href) + '" target="_blank" rel="noopener">' + esc(f.common || f.name) + '</a>' + (res ? '<u>' + (f.pts == null ? '…' : f.pts) + '</u>' : '') + '</li>').join('') +
      '</ol>') + (res ? '<em>' + (rare ? rare + ' rare card' + (rare > 1 ? 's' : '') + '. ' : '') + 'The rarer in New Zealand, the more a card is worth.</em><span class="btns"><button type="button" class="mission">Random mission</button><button type="button" class="lb">Leaderboard</button><button type="button" class="again">Start again</button></span>' : '') + '</div>';
    if (box.dataset.html !== html + more) {
      const ol = box.querySelector('.mine ol'), down = ol && ol.children.length === mine.length ? ol.scrollTop : 0; box.innerHTML = html + more; box.dataset.html = html + more;
      if (more && box.querySelector('.mine ol')) box.querySelector('.mine ol').scrollTop = down;
      for (const b of box.querySelectorAll('.stack .lab')) b.onclick = () => { const g = b.parentNode.dataset.g; openG.has(g) ? openG.delete(g) : openG.add(g); score(L); };
      if (res) {
        box.querySelector('.lb').onclick = () => { letGo(); scoreBoard(res.slug); };
        box.querySelector('.mission').onclick = (e) => { e.currentTarget.blur(); startMission(L); }; // blur: Space is for diving
        box.querySelector('.again').onclick = () => { letGo(); if (!confirm('Start this Dive Challenge again? Your cards and points here are cleared.')) return; finds.clear(res.slug); if (window.missions) missions.clear(res.slug); uncatch(); for (const r of L.list) if (r.open) { r.open = false; dropSprite(r); } score(L); };
      }
    }
    box.hidden = false;
  }
  /* The round map while swimming: the aerial photos from above, turned so ahead is up, you in the middle, N on the rim.
     M, or a click or tap on it, changes how far it shows. Where there's no photo that close in, a wider one is stretched. */
  const MINI = { steps: [100, 250, 600], reach: 250, min: 30, max: 2000, z: 18, keep: 160, // metres from the middle to the rim
    url: (z, x, y) => 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/' + z + '/' + y + '/' + x + '?blankTile=false' };
  /* Clearer photos of the sea floor for some reserves, from LINZ Basemaps, laid over Esri's (they stop a few hundred metres out).
     Needs LINZ's free Developer API key in LINZ_KEY; without it, Esri's photos only */
  const LINZ_KEY = '', CLEAR = { 'te-tapuwae-o-rongokako': 'gisborne-rural-2017-2019-0.3m' }; // Malcolm chose it: the reefs show, not the surf
  const clearOf = () => LINZ_KEY && swim && swim.res && CLEAR[swim.res.slug] || '';
  const linzUrl = (L, z, x, y) => 'https://basemaps.linz.govt.nz/v1/tiles/' + L + '/WebMercatorQuad/' + z + '/' + x + '/' + y + '.webp?api=' + LINZ_KEY;
  const photos = new Map(); // 'layer/z/x/y' => { img, ok, bad: when it failed }, the last used at the end
  function photo(z, x, y, ask) {
    const L = clearOf(), k = L + '/' + z + '/' + x + '/' + y; let t = photos.get(k);
    if (t && t.bad && ask && performance.now() - t.bad > 3e4) { photos.delete(k); t = null; } // try again: the connection may be back
    if (!t) {
      if (!ask) return null;
      t = { img: new Image(), ok: false, bad: 0 }; t.img.crossOrigin = 'anonymous'; /* so the ground's shader can use it too */ t.img.onerror = () => { t.bad = performance.now(); }; t.img.src = MINI.url(z, x, y);
      if (!L) t.img.onload = () => { t.ok = true; };
      else { // Esri's, then LINZ's over it where it has a photo; if LINZ's fails, Esri's alone
        const esri = t.img, top = new Image(); top.crossOrigin = 'anonymous'; let n = 0;
        const both = () => { if (++n < 2 || !esri.complete || !esri.naturalWidth) return; const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
          g.drawImage(esri, 0, 0, 256, 256); if (top.naturalWidth) g.drawImage(top, 0, 0, 256, 256); t.img = c; t.ok = true; };
        esri.onload = both; top.onload = top.onerror = both; top.src = linzUrl(L, z, x, y);
      }
    } else photos.delete(k);
    photos.set(k, t); if (photos.size > MINI.keep) photos.delete(photos.keys().next().value);
    return t;
  }
  const mercator = (E, N) => { const q = toLonLat(E, N); return [(q[0] + 180) / 360, (1 - Math.asinh(Math.tan(q[1] * Math.PI / 180)) / Math.PI) / 2]; }; // 0 to 1 across the world
  /* The ground's colours from the aerial photos: one picture, 1024 px over 3 km round you (3 m a pixel, about the photos' own at zoom 15: low-res, but enough for hills and paddocks),
     drawn again when you've gone a quarter of the way to its edge, or as its photos come in. Where a photo hasn't come, it's see-through */
  /* Each diveable reserve's own water and seabed, from what's known of it: see, how far you see against the usual; green, how green
     its water stays (river silt, plankton); ocean, how deep a blue; cloud, how much more often it's overcast; bubbles, tiny bubbles rising through the water; rock and sand, [dark, light] in linear colour (own: the rock's colour isn't nudged from the aerial photo); stone, the rock's own pattern (engine.js STONE). The shore's rock
     colour is then nudged from the aerial photo (shoreTone). Matched on the reserve's slug */
  const LOOKS = [
    ['whangarei', { stone: { cn: 8, cn2: 17, warp: .07, ck: .18, brk: .5, seed: .53 }, see: .55, green: .7, rock: [[.04, .042, .04], [.16, .16, .15]], sand: [[.13, .12, .10], [.22, .20, .16]] }], // a harbour: tide and silt
    ['okakari', { stone: { cn: 4, ck: .1, brk: .8, warp: .15, layer: .25, ln: 14, seed: .61 }, see: .85, green: .4, rock: [[.06, .055, .045], [.22, .20, .17]], sand: [[.22, .20, .17], [.36, .33, .28]] }], // Goat Island: Waitematā sandstone
    ['tawharanui', { stone: { cn: 9, cn2: 19, warp: .06, ck: .18, brk: .55, seed: .67 }, see: .95, green: .35, rock: [[.04, .045, .045], [.17, .175, .17]], sand: [[.26, .23, .19], [.42, .38, .32]] }], // greywacke, pale sand
    ['hei', { stone: { cn: 3, ck: .08, brk: .9, warp: .2, pit: .25, layer: .08, ln: 5, seed: .71 }, see: 1.05, green: .25, ocean: .25, rock: [[.26, .23, .17], [.66, .60, .47]], own: true, sand: [[.34, .30, .23], [.55, .49, .38]] }], // Cathedral Cove: pale ignimbrite, white sand
    ['tuhua', { stone: { cn: 6, warp: .1, ck: .15, brk: .5, seed: .79 }, see: 1.6, green: 0, ocean: 1, rock: [[.025, .025, .028], [.14, .13, .125]], sand: [[.20, .20, .19], [.36, .35, .33]] }], // off shore, no rivers: clear and blue; obsidian and rhyolite
    ['rongokako', { stone: { cn: 8, cn2: 17, warp: .14, ck: .2, brk: .55, layer: .22, ln: 10, pit: .06, seed: .83 }, see: .7, green: .6, rock: [[.10, .10, .09], [.26, .26, .23]], sand: [[.15, .14, .12], [.25, .23, .20]] }], // pale papa mudstone, river silt
    ['tapuae', { stone: { cn: 4, bould: .3, ck: .25, brk: .1, warp: .1, seed: .89 }, see: .7, green: .5, rock: [[.035, .035, .035], [.15, .145, .14]], sand: [[.04, .04, .042], [.09, .09, .095]] }], // andesite boulders, black ironsand
    ['tonga', { stone: { cn: 3, bould: .35, ck: .25, brk: .1, warp: .15, seed: .97 }, see: 1.1, green: .3, ocean: .15, rock: [[.09, .08, .07], [.30, .26, .22]], sand: [[.30, .22, .12], [.48, .37, .22]] }], // granite and golden sand
    ['horoirangi', { stone: { cn: 5, bould: .25, ck: .22, brk: .2, warp: .12, seed: .11 }, see: .7, green: .5, rock: [[.035, .04, .035], [.15, .155, .14]], sand: [[.14, .13, .11], [.24, .22, .19]] }], // dark boulders, river silt
    ['taputeranga', { stone: { cn: 9, cn2: 21, warp: .05, ck: .2, brk: .5, seed: .23 }, see: .9, green: .35, rock: [[.04, .045, .045], [.17, .175, .17]], sand: [[.17, .16, .14], [.29, .27, .24]] }], // Wellington greywacke
    ['orau', { stone: { cn: 11, warp: .09, ck: .2, brk: .3, pit: .2, seed: .37 }, see: 1.25, green: .15, ocean: .45, cloud: .45, bubbles: 1, rock: [[.03, .03, .03], [.14, .135, .13]], sand: [[.22, .18, .12], [.36, .30, .21]] }], // Otago, off Dunedin: little silt, so clear and blue, but often overcast; tiny bubbles rising in the swell; basalt
    ['okaihae', { stone: { cn: 12, warp: .09, ck: .18, brk: .35, pit: .22, seed: .41 }, see: 1.2, green: .2, ocean: .4, cloud: .45, bubbles: 1, rock: [[.04, .04, .035], [.16, .15, .14]], sand: [[.20, .17, .12], [.33, .28, .20]] }],
    ['waikaraka', { see: .45, green: .75, mud: true, rock: [[.06, .056, .048], [.15, .14, .12]], sand: [[.07, .064, .052], [.15, .138, .11]] }]]; // Whangārei Harbour's tidal mudflats: rippled grey-brown mud, silty water, no seaweed or stones
  const PLAIN = { see: 1, green: 0, ocean: 0, rock: [[.045, .047, .05], [.19, .19, .188]], sand: [[.20, .185, .155], [.34, .32, .275]] };
  let look = PLAIN;
  const part = (res) => { // Whangārei Harbour is two places: Waikaraka, mudflats up the harbour (west), and Motukaroro, a rocky passage
    if (!res || !res.slug.includes('whangarei') || !swim) return res && res.slug;
    return toLonLat(swim.x + model.d.ox, -swim.z + model.d.oy)[0] < 174.42 ? 'waikaraka' : res.slug;
  };
  function setLook(res) { const p = part(res), f = p && LOOKS.find(([k]) => p.includes(k)); look = { ...PLAIN, ...(f ? f[1] : {}) }; look.toned = false; if (HD && HD.look) HD.look(look); }
  /* The shore's rock in the aerial photo, a few metres above the sea, leaving out green (plants): its colour, half and half with the table's */
  function shoreTone() {
    if (look.toned || look.own || !AER.cv || !AER.at) return; look.toned = true; // own: its rock colour is known, kept as it is
    let px; try { px = AER.cv.getContext('2d').getImageData(0, 0, AER.W, AER.W).data; } catch (e) { return; }
    const sum = [0, 0, 0]; let n = 0;
    for (let j = 0; j < AER.W; j += 16) for (let i = 0; i < AER.W; i += 16) {
      const o = (j * AER.W + i) * 4; if (px[o + 3] < 250) continue; const R = px[o], G = px[o + 1], B = px[o + 2];
      if (G > R * 1.08 && G > B * 1.05) continue; const g = ground(AER.at[0] + (i / AER.W - .5) * AER.M, AER.at[1] + (j / AER.W - .5) * AER.M);
      if (!g || g[0] < .3 || g[0] > 5) continue; sum[0] += (R / 255) ** 2.2; sum[1] += (G / 255) ** 2.2; sum[2] += (B / 255) ** 2.2; n++;
    }
    if (n < 30) return; const a = sum.map(v => v / n), L = look.rock[1].map((v, k) => v * .5 + Math.min(.4, a[k] * 1.1) * .5);
    look.rock = [L.map(v => v * .24), L]; if (HD && HD.look) HD.look(look);
  }
  const AER = { W: 1024, M: 3000, z: 15, cv: null, tex: null, at: null, done: false, next: 0 };
  /* Sand, from the aerial photo: through the water, sand is a smooth even patch, no darker than round it; reef and weed are mottled
     or darker. One cell is 4 of the photo's pixels (about 12 m); it's worked out once the photo round you is all in, then softened */
  const SANDM = { W: 256, cv: null, tex: null, val: null, at: null };
  const sandAt = (x, z) => { // 0 to 1, from the sand map: how surely it's sand here
    const S = SANDM; if (!S.val || !S.at) return 0; const i = Math.floor(((x - S.at[0]) / AER.M + .5) * S.W), j = Math.floor(((z - S.at[1]) / AER.M + .5) * S.W);
    return i < 0 || j < 0 || i >= S.W || j >= S.W ? 0 : S.val[j * S.W + i];
  };
  const rockGround = (x, z) => HD && sandAt(x, z) > .4 ? null : ground(x, z); // where seaweed and stones may go: not on the sand
  function sandMap() {
    let px; try { px = AER.cv.getContext('2d').getImageData(0, 0, AER.W, AER.W).data; } catch (e) { return; }
    const W = SANDM.W, k = AER.W / W, L = new Float32Array(W * W), V = new Float32Array(W * W), ok = new Uint8Array(W * W);
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) { // each cell: its mean brightness, and how much it varies inside
      let s = 0, s2 = 0, n = 0;
      for (let y = j * k; y < j * k + k; y++) for (let x = i * k; x < i * k + k; x++) { const o = (y * AER.W + x) * 4; if (px[o + 3] < 250) continue; const l = px[o] * .3 + px[o + 1] * .55 + px[o + 2] * .15; s += l; s2 += l * l; n++; }
      const c = j * W + i; if (n < k * k / 2) continue; ok[c] = 1; L[c] = s / n; V[c] = Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
    }
    const R = 4, raw = new Float32Array(W * W);
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
      const c = j * W + i; if (!ok[c]) continue; let m = 0, n = 0, d = 0, dn = 0;
      for (let y = Math.max(0, j - R); y <= Math.min(W - 1, j + R); y++) for (let x = Math.max(0, i - R); x <= Math.min(W - 1, i + R); x++) {
        const q = y * W + x; if (!ok[q]) continue; m += L[q]; n++; if (Math.abs(x - i) <= 1 && Math.abs(y - j) <= 1 && q !== c) { d += Math.abs(L[q] - L[c]); dn++; }
      }
      m /= n; const ref = Math.max(8, m), rough = (V[c] + (dn ? d / dn : 0)) / ref, lift = (L[c] - m) / ref; // rough: mottled inside or against its neighbours; lift: lighter than round it
      const a = Math.max(0, Math.min(1, (.16 - rough) / .1)), b = Math.max(0, Math.min(1, (lift + .06) / .1));
      raw[c] = a * b;
    }
    if (!SANDM.cv) { SANDM.cv = document.createElement('canvas'); SANDM.cv.width = SANDM.cv.height = W; SANDM.tex = new THREE.CanvasTexture(SANDM.cv); CONT.uAerSand.value = SANDM.tex; }
    const g = SANDM.cv.getContext('2d'), im = g.createImageData(W, W), val = new Float32Array(W * W);
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) { // softened: the mean of the 3 by 3 round it
      let s = 0, n = 0; for (let y = Math.max(0, j - 1); y <= Math.min(W - 1, j + 1); y++) for (let x = Math.max(0, i - 1); x <= Math.min(W - 1, i + 1); x++) { s += raw[y * W + x]; n++; }
      const o = (j * W + i) * 4; val[j * W + i] = ok[j * W + i] ? s / n : 0; im.data[o] = Math.round(s / n * 255); im.data[o + 3] = ok[j * W + i] ? 255 : 0;
    }
    g.putImageData(im, 0, 0); SANDM.tex.needsUpdate = true; SANDM.val = val; SANDM.at = AER.at.slice();
    const v = view; if (v && v.stones) v.stones.userData.redo(); if (v && v.weed && v.weed.userData.redo) v.weed.userData.redo(); // planted again, off the sand
  }
  function aerial(s) {
    const now = performance.now(), moved = !AER.at || Math.hypot(s.x - AER.at[0], s.z - AER.at[1]) > AER.M / 4;
    if (!moved && (AER.done || now < AER.next)) return;
    if (!AER.cv) { AER.cv = document.createElement('canvas'); AER.cv.width = AER.cv.height = AER.W; AER.tex = new THREE.CanvasTexture(AER.cv); CONT.uAer.value = AER.tex; }
    if (moved) { AER.at = [s.x, s.z]; if (SANDM.cv) { SANDM.cv.getContext('2d').clearRect(0, 0, SANDM.W, SANDM.W); SANDM.tex.needsUpdate = true; } SANDM.val = null; } AER.next = now + 400; // the old sand map would be in the wrong place
    const d = model.d, [x0, z0] = AER.at, E = x0 + d.ox, N = -z0 + d.oy, P = 2 ** AER.z * 256, m0 = mercator(E, N), mE = mercator(E + 100, N), mN = mercator(E, N + 100);
    // a metre east and a metre south in the view, in the photos' pixels; NZTM's grid is turned a little from theirs
    const a = (mE[0] - m0[0]) * P / 100, b = -(mN[0] - m0[0]) * P / 100, c = (mE[1] - m0[1]) * P / 100, e = -(mN[1] - m0[1]) * P / 100, det = a * e - b * c, k = AER.W / AER.M;
    const X0 = m0[0] * P, Y0 = m0[1] * P, h = AER.M / 2, rx = (Math.abs(a) + Math.abs(b)) * h, ry = (Math.abs(c) + Math.abs(e)) * h;
    const g = AER.cv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, AER.W, AER.W);
    g.setTransform(k * e / det, -k * c / det, -k * b / det, k * a / det, AER.W / 2, AER.W / 2); // the photos' pixels, from here, to the picture's
    let all = true;
    for (let ty = Math.floor((Y0 - ry) / 256); ty <= Math.floor((Y0 + ry) / 256); ty++) for (let tx = Math.floor((X0 - rx) / 256); tx <= Math.floor((X0 + rx) / 256); tx++) {
      const t = photo(AER.z, tx, ty, true); if (t && t.ok) g.drawImage(t.img, tx * 256 - X0, ty * 256 - Y0, 256.6, 256.6); else if (!t || !t.bad) all = false;
    }
    AER.done = all; if (all) { shoreTone(); sandMap(); } AER.tex.needsUpdate = true; CONT.uAerC.value[0] = x0; CONT.uAerC.value[1] = z0; CONT.uAerS.value = AER.M; CONT.uAerOn.value = 1;
  }
  function miniZoom() { MINI.reach = MINI.steps.find(m => m > MINI.reach * 1.05) || MINI.steps[0]; }
  function miniMax() { // out far enough to see the whole reserve from where you are, its farthest boundary just inside the rim
    let far = 0; for (const f of model.fences || []) for (const r of f.rings) for (const [a, c] of r) far = Math.max(far, Math.hypot(a - swim.x, c - swim.z));
    return Math.max(MINI.max, Math.min(30000, far * 1.08));
  }
  function miniWheel(ev) { // the mouse's wheel, over the round map or the view
    if (!swim) return; ev.preventDefault();
    const px = ev.deltaY * (ev.deltaMode === 1 ? 33 : ev.deltaMode === 2 ? 400 : 1); MINI.reach = Math.max(MINI.min, Math.min(miniMax(), MINI.reach * Math.exp(Math.max(-200, Math.min(200, px)) * .002)));
  }
  function miniMap() {
    const cv = $('v3dMini').firstChild, D = cv.clientWidth, dpr = Math.min(2, devicePixelRatio || 1), s = swim; if (!D) return;
    if (cv.width !== Math.round(D * dpr) || cv.height !== cv.width) cv.width = cv.height = Math.round(D * dpr);
    const g = cv.getContext('2d'), R = D / 2, reach = MINI.reach, k = R / reach, sin = Math.sin(s.yaw), cos = Math.cos(s.yaw);
    // Where you are in the photos' frame, and 100 m ahead: that gives the turn and the scale (NZTM's north isn't quite the photos')
    const E = s.x + model.d.ox, N = -s.z + model.d.oy, [u, w] = mercator(E, N), [u1, w1] = mercator(E - sin * 100, N + cos * 100);
    const du = u1 - u - Math.round(u1 - u), dw = w1 - w, world = 100 * k / Math.hypot(du, dw), turn = Math.atan2(-du, -dw); // world: the whole world's width at this scale, px
    const z = Math.min(MINI.z, Math.ceil(Math.log2(world * dpr / 256) - .3)), n = 2 ** z, T = world / n, cx = u * n, cy = w * n, far = R / T;
    g.setTransform(dpr, 0, 0, dpr, R * dpr, R * dpr); g.fillStyle = '#1d4f66'; g.fillRect(-R, -R, D, D);
    g.save(); g.rotate(turn);
    for (let y = Math.max(0, Math.floor(cy - far)); y <= Math.min(n - 1, cy + far); y++) for (let x = Math.floor(cx - far); x <= cx + far; x++) {
      if (Math.hypot(Math.max(x - cx, 0, cx - x - 1), Math.max(y - cy, 0, cy - y - 1)) > far) continue; // past the rim
      const X = ((x % n) + n) % n;
      for (let up = 0, ask = true; up <= 6 && z - up >= 0; up++) { // this photo, else the part of a wider one
        const q = 2 ** up, t = photo(z - up, X >> up, y >> up, ask); if (t && !t.bad) ask = false;
        if (!t || !t.ok) continue;
        const a = 256 / q; g.drawImage(t.img, (X % q) * a, (y % q) * a, a, a, (x - cx) * T, (y - cy) * T, T + .6, T + .6); break;
      }
    }
    g.restore();
    const spot = (x, zz) => { const a = x - s.x, b = zz - s.z; return [(a * cos - b * sin) * k, (a * sin + b * cos) * k]; }; // the view's frame to the round map
    for (const f of view.flags || []) { const [x, y] = spot(f.userData.x, f.userData.z); g.beginPath(); g.arc(x, y, 4, 0, 7); g.fillStyle = '#e2453c'; g.fill(); g.lineWidth = 1.5; g.strokeStyle = '#fff'; g.stroke(); }
    g.beginPath(); for (const f of model.fences || []) for (const r of f.rings) { r.forEach(([a, c], i) => { const [x, y] = spot(a, c); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); } g.lineWidth = 2.5; g.strokeStyle = '#ffd23f'; g.stroke(); // the reserves' boundaries
    const L = lifeOf(); if (L) for (const r of L.list) { // sea life: a dot in its group's colour, a ring once it's found
      if (r.x == null || outOf(r)) continue; const [x, y] = spot(r.x, r.z); if (Math.hypot(x, y) > R) continue;
      g.beginPath(); g.arc(x, y, (r.open ? 3 : 2.6) + (r.group === 'nudi' ? 1.4 : 0), 0, 7); g.lineWidth = r.open ? 1.5 : 1; g.strokeStyle = r.open ? L.groups[r.group][1] : 'rgba(0,0,0,.55)'; if (!r.open) { g.fillStyle = L.groups[r.group][1]; g.fill(); } g.stroke();
    }
    const half = Math.atan(Math.tan(view.camera.fov * Math.PI / 360) * view.camera.aspect), beam = g.createRadialGradient(0, 0, 0, 0, 0, R * .6); // what you're looking at
    beam.addColorStop(0, 'rgba(255,255,255,.5)'); beam.addColorStop(1, 'rgba(255,255,255,0)');
    g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, R * .6, -Math.PI / 2 - half, -Math.PI / 2 + half); g.closePath(); g.fillStyle = beam; g.fill();
    g.beginPath(); g.moveTo(0, -9); g.lineTo(6.5, 7); g.lineTo(0, 3.5); g.lineTo(-6.5, 7); g.closePath(); g.fillStyle = '#ffd23c'; g.fill(); g.lineWidth = 1.5; g.strokeStyle = '#123'; g.lineJoin = 'round'; g.stroke();
    const nx = Math.sin(turn) * (R - 11), ny = -Math.cos(turn) * (R - 11);
    g.beginPath(); g.arc(nx, ny, 9, 0, 7); g.fillStyle = 'rgba(8,32,46,.85)'; g.fill(); g.fillStyle = '#fff'; g.font = '700 12px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('N', nx, ny + .5);
    const wide = Number((reach * 2).toPrecision(2)), say = (wide < 1000 ? wide + ' m' : wide / 1000 + ' km') + ' across · © Esri' + (clearOf() ? ', LINZ' : ''), b = $('v3dMiniSay'); if (b.textContent !== say) b.textContent = say;
  }
  /* With a mouse: steering with it is the usual way. The browser only allows that after a click, so until then a hint asks for one;
     once it's steering, a hint for a few seconds says how to get the cursor back */
  const FINE = matchMedia('(hover: hover) and (pointer: fine)'); let lockedAt = 0;
  document.addEventListener('pointerlockchange', () => { lockedAt = document.pointerLockElement ? performance.now() : 0; });
  function lockHint(now) {
    const sy = $('v3dSay'), side = !$('v3dCard').hidden; if (sy.classList.contains('left') !== side) sy.classList.toggle('left', side); // tips go beside the card, not behind it
    const el = $('v3dLock'), on = !!document.pointerLockElement, t = on ? 'Esc: get your cursor back' : 'Click to steer with the mouse';
    const hide = !swim || !FINE.matches || !!caught || on && now - lockedAt > 5000; if (el.hidden !== hide) el.hidden = hide; if (el.textContent !== t) el.textContent = t;
  }
  function lockMouse() { const el = view.renderer.domElement; if (!el.requestPointerLock) return; try { const p = el.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) {} } // refused: dragging still looks round
  function swimControls(el) {
    $('v3dSwim').onclick = () => swim ? stopSwim() : startSwim(model.dive);
    $('v3dMini').onclick = () => { miniZoom(); $('v3dMini').blur(); }; // blur: Space is for diving
    const onward = () => {}; // moving off keeps the card: it stays with its bubble, and goes after 5 s
    $('v3dMini').addEventListener('wheel', miniWheel, { passive: false });
    const key = (ev) => {
      if (swim && ev.code === 'KeyM' && ev.type === 'keydown' && !ev.repeat && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !/^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName)) { miniZoom(); return; }
      if (swim && caught && ev.code === 'KeyF' && ev.type === 'keydown' && !ev.repeat && !ev.ctrlKey && !ev.metaKey && !ev.altKey) { const a = $('v3dCard').querySelector('a.more'); if (a) window.open(a.href, '_blank', 'noopener'); return; } // the species' page, without letting go of the mouse
      if (swim && ev.code === 'KeyE' && ev.type === 'keydown' && !ev.repeat && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !/^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName)) { tryOpen(); return; } // the next one, card up or not: a card goes by itself
      const once = { BracketLeft: () => weigh(-1), BracketRight: () => weigh(1), Minus: () => weigh(-1), Equal: () => weigh(1), NumpadSubtract: () => weigh(-1), NumpadAdd: () => weigh(1), KeyN: () => setNight(!night.on), KeyT: () => { if (!night.on) return; night.torch = !night.torch; say(night.torch ? 'Torch on' : 'Torch off', 1500); } }[ev.code];
      if (swim && once && ev.type === 'keydown' && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !/^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName)) { if (!ev.repeat) once(); return; }
      const k = MOVES[ev.code]; if (!swim || !k) return;
      if (ev.type === 'keyup') { held.delete(k); ev.preventDefault(); return; }
      if (ev.ctrlKey || ev.metaKey || ev.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName)) return;
      ev.preventDefault();
      if (caught) { if (!ev.repeat) onward(k); else if (k !== 'dive') return; } // a key still held from before doesn't count, but keeps you down
      held.add(k);
    };
    document.addEventListener('keydown', key); document.addEventListener('keyup', key);
    window.addEventListener('blur', letGo); document.addEventListener('visibilitychange', letGo);
    el.querySelector('.v3d-bar').addEventListener('change', () => { if (swim && document.activeElement) document.activeElement.blur(); }); // the keys go back to swimming
    const dive = $('v3dDive'), st = $('v3dStick');
    for (const [el2, k] of [[dive, 'dive'], [$('v3dUp'), 'up']]) {
      el2.addEventListener('pointerdown', ev => { el2.setPointerCapture(ev.pointerId); onward(); held.add(k); ev.preventDefault(); });
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el2.addEventListener(t, () => held.delete(k));
      el2.addEventListener('contextmenu', ev => ev.preventDefault());
    }
    for (const [id, f] of [['v3dLess', () => weigh(-1)], ['v3dMore', () => weigh(1)], ['v3dSafe', diveSafety]]) $(id).onclick = () => { $(id).blur(); f(); }; // blur: Space is for diving
    const move = (ev) => {
      const q = st.getBoundingClientRect(), R = q.width / 2; let x = (ev.clientX - q.left) / R - 1, y = (ev.clientY - q.top) / R - 1; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
      stick.x = x; stick.y = y; st.firstChild.style.transform = 'translate(' + x * R * .6 + 'px,' + y * R * .6 + 'px)';
    };
    st.addEventListener('pointerdown', ev => { st.setPointerCapture(ev.pointerId); onward(); move(ev); ev.preventDefault(); });
    st.addEventListener('pointermove', ev => { if (st.hasPointerCapture(ev.pointerId)) move(ev); });
    for (const t of ['pointerup', 'pointercancel']) st.addEventListener(t, () => { stick.x = stick.y = 0; st.firstChild.style.transform = ''; });
  }
  function swimLook(cv) { // the mouse when it's locked, else a drag (mouse or finger)
    cv.addEventListener('wheel', miniWheel, { passive: false });
    let drag = null;
    const turn = (dx, dy, k) => { swim.yaw -= dx * k; swim.pitch = Math.max(-1.5, Math.min(1.5, swim.pitch - dy * k)); };
    cv.addEventListener('pointerdown', ev => { if (swim && !drag) { drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, far: 0 }; if (document.pointerLockElement !== cv) try { cv.setPointerCapture(ev.pointerId); } catch (e) {} } });
    cv.addEventListener('pointermove', ev => {
      if (!swim) return;
      if (document.pointerLockElement === cv) { turn(ev.movementX, ev.movementY, .0012); return; }
      if (!drag || ev.pointerId !== drag.id) return;
      const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y; drag.x = ev.clientX; drag.y = ev.clientY; drag.far += Math.hypot(dx, dy); turn(-dx, -dy, .004); // the scene follows the drag
    });
    for (const t of ['pointerup', 'pointercancel']) cv.addEventListener(t, ev => {
      if (!drag || ev.pointerId !== drag.id) return;
      const mouse = ev.pointerType === 'mouse', tap = t === 'pointerup' && drag.far < (mouse ? 5 : 12), locked = document.pointerLockElement === cv; drag = null;
      if (!tap || !swim) return;
      const q = cv.getBoundingClientRect();
      if (tryOpen(locked ? [q.width / 2, q.height / 2] : [ev.clientX - q.left, ev.clientY - q.top])) return;
      if (mouse && !locked) lockMouse();
    });
  }
  /* The browser takes the 3D away when the graphics memory runs out (or the graphics card restarts). What's left of the view is put
     away, then built again where you were, lighter: no smoothing of edges, fewer tiles kept. The first time that happens by itself;
     again within a minute, it waits for you to ask. */
  let lite = false, lostAt = -1e6, resume = null; // resume: { swim } to go back to, or swim null if you weren't swimming
  function lost() {
    const v = view, s = swim, el = v.renderer.domElement, now = performance.now(), again = now - lostAt < 60000, m = model;
    const keep = s && { x: s.x, z: s.z, h: s.h, yaw: s.yaw, pitch: s.pitch, air: s.air, owe: s.owe, faint: s.faint };
    lite = true; lostAt = now; cancelAnimationFrame(v.raf); clearTimeout(lodWait); stopSwim(); clearTimeout(lodWait); viewRun++; $('v3dInfo').hidden = $('v3dLod').hidden = true;
    dropTiles(); dropFlags(); dropFence(); v.sized.disconnect(); v.controls.dispose(); if (v.hd) v.hd.dispose(); v.renderer.dispose(); el.remove(); view = null; built = false;
    if ($('v3d').hidden || !m) return;
    const my = viewRun, back = () => { if (my !== viewRun || $('v3d').hidden) return; resume = { swim: keep }; open3d(m); };
    if (!again) { msg('The 3D view ran out of graphics memory. Bringing it back…'); setTimeout(back, 1500); } else askBack('The 3D view ran out of graphics memory again. Closing other tabs and programs will help.', back);
  }
  const backTo = (s) => { const q = toLonLat(s.x + model.d.ox, -s.z + model.d.oy); return { lat: q[1], lon: q[0] }; };
  function askBack(t, back) {
    msg(t); const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = 'Bring it back'; b.onclick = back; b.style.cssText = 'display:block;margin:10px auto 0'; $('v3dMsg').append(b);
  }
  async function open3d(m) {
    if (!m || !m.d || !m.d.n) return;
    dialog();
    if (m !== model) { model = m; built = false; }
    const from = resume; resume = null;
    const el = $('v3d'), box = $('v3dView');
    el.hidden = false; $('v3dDark').checked = v3.dark; $('v3dExag').value = v3.exag; $('v3dExagVal').textContent = v3.exag.toFixed(1) + '×'; $('v3dSize').value = v3.size; $('v3dSizeVal').textContent = v3.size; show();
    const my = ++viewRun;
    msg('Loading the 3D viewer…');
    try { await threeLibs(); } catch (e) { msg('Couldn’t load the 3D viewer: ' + e.message); return; }
    if (el.hidden || my !== viewRun) return;
    if (!view) {
      let renderer; try { renderer = new THREE.WebGLRenderer({ antialias: !lite && !PHONE.matches }); } catch (e) { askBack('This browser couldn’t start the 3D view. Closing other tabs and programs may help.', () => { resume = from; open3d(m); }); return; }
      renderer.setPixelRatio(Math.min(lite || PHONE.matches ? 1 : 2, devicePixelRatio || 1)); // phones: one pixel a dot, so there's less to draw
      renderer.domElement.addEventListener('webglcontextlost', () => setTimeout(() => { if (view && view.renderer === renderer) lost(); }));
      const scene = new THREE.Scene(), group = new THREE.Group(); scene.add(group);
      // Light for the sheet: from the north-west and above, like the map's relief, with a soft fill from the sky
      const hemi = new THREE.HemisphereLight(0xffffff, 0x8899aa, .75); scene.add(hemi);
      const sun = new THREE.DirectionalLight(0xffffff, .7); sun.position.set(-1, 1.4, -1); scene.add(sun); scene.userData.hemi = hemi; scene.userData.sun = sun; // swimming, the weather dims them
      const camera = new THREE.PerspectiveCamera(40, 1, 1, 1e5), controls = new THREE.OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.addEventListener('change', () => lodSoon());
      view = { renderer, scene, group, camera, controls, pts: null, sheet: null, sea: null, base: null, tiles: new Map(), tileQ: [], baseSig: '', d: null, raf: 0 };
      view.sized = new ResizeObserver(() => { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }); view.sized.observe(box);
      box.insertBefore(renderer.domElement, $('v3dMsg'));
      let down = null;
      renderer.domElement.addEventListener('pointerdown', ev => { down = [ev.clientX, ev.clientY]; });
      renderer.domElement.addEventListener('pointerup', ev => { if (!down || ev.button !== 0 || Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 5) return; down = null; if (!swim) pick(ev); });
      swimLook(renderer.domElement);
    }
    background();
    if (!built) { msg('Building the seabed…'); await new Promise(ok => setTimeout(ok, 30)); if (my !== viewRun) return; build(); }
    msg('');
    if (from ? from.swim : model.dive) startSwim(from ? backTo(from.swim) : model.dive);
    if (from && from.swim && swim) Object.assign(swim, from.swim); // just where you were
    cancelAnimationFrame(view.raf);
    const tick = () => { view.raf = requestAnimationFrame(tick); count(); if (swim) swimStep(); else { CONT.uEye.value = -1; view.controls.update(); } placeFlags(); placeFence(); if (HD && swim) HD.render(view.scene, view.camera); else view.renderer.render(view.scene, view.camera); };
    tick();
  }
  function close3d() { if (!$('v3d')) return; stopSwim(); $('v3dInfo').hidden = true; clearTimeout(lodWait); $('v3d').hidden = true; viewRun++; if (view) cancelAnimationFrame(view.raf); }
  function drop3d() { // new data: the old shapes leave the graphics memory
    close3d(); model = null; built = false; lodRun++; dropFlags(); dropFence(); if (view) view.fenceOf = null; dropTiles();
    if (view) for (const k of ['pts', 'sheet', 'sea']) if (view[k]) { view.group.remove(view[k]); view[k].geometry.dispose(); view[k].material.dispose(); view[k] = null; }
    if (view) view.d = null;
  }
  Object.assign(window, { open3d, close3d, drop3d, view3d: () => view });
})();
