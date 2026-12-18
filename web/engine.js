/* HowDeep's dive renderer: how the swim is drawn (view3d.js says what's where). It runs on three.js, but does its own light, water and picture:

   - waves     a patch of sea, its ripples' slopes worked out each frame. The surface, the light on the seabed and the sunbeams all come from it
   - caustics  that patch's light, bent through the surface and gathered on the bottom below: a grid of it, spread or squeezed, its brightness by its area
   - water     light is lost by colour as it goes: red first, then green. Down from the surface, and along the way to your eye
   - shadows   from the sun as it's bent by the surface, for the ground, stones and seaweed near you
   - the scene in HDR, then sunbeams (marched through the water, by the caustics) and the shade in hollows (AO), at half size; bloom; a film curve
   - markers, names, boundaries and flags are drawn last, straight to the screen and full size, so their colours and words stay as they were

   const E = ReefGL(THREE, renderer, quality)   null if the browser can't (no WebGL 2 or float buffers): the caller then draws the plain way
     E.ground, E.stone, E.weed   materials; E.sky, E.sea, E.flecks   meshes to add to the scene
     E.env({ ... })              the moment: time, sea level, depth, sun, viz, murk, chop
     E.render(scene, camera)     everything; what's on layer OVER is drawn last
     E.set(quality)              'auto', 'low', 'medium', 'high', 'ultra'
     E.tune({ res, shadows, beams, weed })   the person's own changes to it: res, a share of the screen's pixels each way (0: the quality's own); shadows and beams, on or off; weed, times as much
   It's for looks: the seabed's shape is the LiDAR's, but not what it's made of, nor the stones and weed on it. */
window.ReefGL = (() => {
  const OVER = 2, CAST = 3; // layers: drawn last; casts a shadow
  const TIERS = {
    low: { scale: .6, dpr: 1, msaa: 0, shadow: 0, rays: 6, ao: 0, weed: .55, flecks: 900, tri: 0 },
    medium: { scale: .75, dpr: 1, msaa: 2, shadow: 1024, rays: 7, ao: 6, weed: .8, flecks: 1500, tri: 0 },
    high: { scale: 1, dpr: 1, msaa: 4, shadow: 2048, rays: 11, ao: 8, weed: 1, flecks: 2200, tri: 1 },
    ultra: { scale: 1, dpr: 2, msaa: 4, shadow: 4096, rays: 18, ao: 14, weed: 1.35, flecks: 3000, tri: 1 },
  };
  const TILE = 8, // metres across the patch of waves
    SUN = [-.566, .6, -.566]; // where the sun is: the north-west, as for the map's shading

  const COMMON = `
    uniform float uT, uSea, uOver, uChop, uLift, uNight, uMoon, uTorch, uMud, uEyeH; uniform vec3 uSun, uSunW, uSunC, uSkyC, uAbs, uKd, uScat, uBed, uRockD, uRockL, uSandD, uSandL, uTorchD; uniform vec2 uMoonL;
    uniform sampler2D uCaus, uSlope, uNoise, uSand;
    float sat(float x) { return clamp(x, 0., 1.); }
    /* The torch's beam, 0 to 1, along dir from your eye */
    float beam(vec3 dir) { return uTorch * smoothstep(.86, .975, dot(dir, uTorchD)); }
    /* The torch's light on p, facing n: from your eye, losing its red in the water on the way */
    vec3 torchAt(vec3 p, vec3 n) { vec3 v = cameraPosition - p; float d = max(length(v), .05); v /= d; return vec3(5., 4.7, 4.2) * beam(-v) * max(dot(n, v), 0.) * exp(-uAbs * d) / (1. + d * d * .12); }
    /* The colour of open water, looking along dir from d metres down */
    vec3 waterCol(vec3 dir, float d) {
      vec3 c = uScat * exp(-uKd * max(0., d - dir.y * 4.)) * mix(.5, 1.3, smoothstep(-1., .8, dir.y));
      float s = max(dot(dir, uSunW), 0.); return c * (1. + (pow(s, 5.) * .9 + pow(s, 40.) * 1.2) * exp(-d / 12.) * (1. - uOver)) + beam(dir) * (vec3(.02, .035, .04) + uAbs * .03); // the beam lights the water it goes through
    }
    /* A colour at p as it reaches the eye: what the water between takes, and the light it adds. lag: seaweed keeps dark a while before
       it's lost in the water, or it would look blue */
    vec3 through(vec3 c, vec3 p, float lag) {
      vec3 v = p - cameraPosition; float L = max(length(v), 1e-3), cd = uSea - cameraPosition.y, pd = uSea - p.y; vec3 dir = v / L;
      if (cd <= 0. && pd <= 0.) { // in the air: a sea haze, thicker low down and far off, whatever the weather, then the sky's own
        float lo = max(0., (cameraPosition.y + p.y) * .5 - uSea), hz = (1. - exp(-L / 1400.)) * exp(-lo / 90.) * .6; vec3 hc = mix(uSkyC * 1.1, vec3(dot(uSkyC, vec3(.36))) * 1.2, .45);
        return mix(mix(c, hc, hz), uSkyC * 1.1, 1. - exp(-L / 7000.)); }
      float l = cd > 0. ? (pd > 0. ? L : L * cd / (cd - pd)) : L * pd / (pd - cd); vec3 T = exp(-uAbs * l);
      vec3 w = cd > 0. ? waterCol(dir, cd) : waterCol(normalize(vec3(dir.x, -.6, dir.z)), pd * .35);
      return c * T + w * pow(1. - T, vec3(lag));
    }
    /* Light on p from the ripples above it, 1 on average. Sharpest a few metres down, and softer the deeper */
    vec3 caustic(vec3 p) {
      float d = uSea - p.y; if (d < 0.) return vec3(1.);
      vec2 q = p.xz + uSunW.xz / uSunW.y * d; float lod = max(0., log2(.6 + d * .16) * 1.1);
      vec2 a = q / 8., b = mat2(.8, .6, -.6, .8) * q / 11.3 + .37;
      #ifdef TRI
        float w = .00013 * min(d, 6.); vec3 c = vec3(texture2DLodEXT(uCaus, a + w, lod).r, texture2DLodEXT(uCaus, a, lod).r, texture2DLodEXT(uCaus, a - w, lod).r);
      #else
        vec3 c = vec3(texture2DLodEXT(uCaus, a, lod).r);
      #endif
      float k = texture2DLodEXT(uCaus, b, lod + .6).r;
      c = min(c * (.35 + .65 * k), 5.5);
      return mix(vec3(1.), c, smoothstep(.05, .9, d) * exp(-d / 17.) * .95 * (1. - uOver * .85));
    }
    vec3 sunAt(vec3 p) { float d = uSea - p.y; return d > 0. ? uSunC * exp(-uKd * d / uSunW.y) * caustic(p) : uSunC; }
    vec3 skyAt(vec3 p) { float d = uSea - p.y; return uSkyC * (d > 0. ? exp(-uKd * d) * .9 + uScat * .25 : vec3(1.)); }
  `;
  const SHADOW = `
    #ifdef SHADOWS
      uniform sampler2D uShad; uniform mat4 uShadM; uniform float uShadPx;
      float shadowAt(vec3 p, vec3 n) {
        vec3 q = (uShadM * vec4(p + n * .07, 1.)).xyz; vec2 e = abs(q.xy - .5); float edge = smoothstep(.5, .42, max(e.x, e.y)); if (edge <= 0. || q.z > 1.) return 1.;
        float a = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * 6.2832, s = 0.; mat2 r = mat2(cos(a), sin(a), -sin(a), cos(a));
        float soft = (1.6 + min(6., max(0., uSea - p.y) * .35)) * uShadPx; // the water blurs them with depth
        s += step(q.z, texture2D(uShad, q.xy + r * vec2(.2, .1) * soft).r + .0006); s += step(q.z, texture2D(uShad, q.xy + r * vec2(-.5, .35) * soft).r + .0006);
        s += step(q.z, texture2D(uShad, q.xy + r * vec2(.35, -.65) * soft).r + .0006); s += step(q.z, texture2D(uShad, q.xy + r * vec2(-.3, -.75) * soft).r + .0006);
        s += step(q.z, texture2D(uShad, q.xy + r * vec2(.85, .3) * soft).r + .0006); s += step(q.z, texture2D(uShad, q.xy + r * vec2(-.95, -.1) * soft).r + .0006);
        s += step(q.z, texture2D(uShad, q.xy + r * vec2(.1, .95) * soft).r + .0006); s += step(q.z, texture2D(uShad, q.xy + r * vec2(.7, -.2) * soft).r + .0006);
        return mix(1., s / 8., edge * (1. - .25 * smoothstep(3., 18., uSea - p.y)));
      }
    #else
      float shadowAt(vec3 p, vec3 n) { return 1.; }
    #endif
  `;
  const SKY = `
    vec3 skyCol(vec3 d, float disc) {
      float h = max(d.y, 0.); vec3 c = mix(vec3(.50, .68, .82), vec3(.10, .27, .58), pow(sat(h * 1.25), .55));
      float s = max(dot(d, uSun), 0.); c += vec3(1., .82, .58) * (pow(s, 8.) * .16 + pow(s, 90.) * .5) * (1. - uOver);
      vec2 p = d.xz / (h + .12) * .035 + uT * .00035; float n = texture2DLodEXT(uSand, p, 1.).a * .62 + texture2DLodEXT(uSand, p * 2.7 + .3, 1.).a * .26 + texture2DLodEXT(uSand, p * 7.1, 1.).a * .12;
      float cl = smoothstep(mix(.53, .2, uOver), mix(.72, .5, uOver), n) * smoothstep(.0, .16, h);
      vec3 cc = mix(vec3(.95, .96, .98), vec3(.52, .57, .62), uOver * .8) * (1. - .35 * smoothstep(.5, .9, n)) + vec3(1., .85, .65) * pow(s, 12.) * .5 * (1. - uOver);
      c = mix(c, vec3(.55, .61, .66), uOver * .85); c = mix(c, cc, cl * .9);
      if (uNight > 0.) { // night: dark blue, stars, and the moon where the sun would be, lit as it is tonight
        c *= mix(vec3(1.), vec3(.010, .016, .032) * (.35 + .65 * uMoon), uNight);
        vec3 g = floor(d * 420.); float st = fract(sin(dot(g, vec3(12.9898, 78.233, 37.719))) * 43758.5);
        c += vec3(.9, .95, 1.) * smoothstep(.9975, 1., st) * smoothstep(.02, .2, h) * (1. - cl) * (1. - uOver) * uNight * .35;
        vec3 rt = normalize(cross(uSun, vec3(0., 1., 0.))), up = cross(rt, uSun); float R = .024; vec2 q = vec2(dot(d, rt), dot(d, up)) / R; float rr = dot(q, q);
        if (rr < 1.2 && dot(d, uSun) > 0.) { float z = sqrt(max(0., 1. - rr)), lit = smoothstep(-.06, .06, q.x * uMoonL.x + z * uMoonL.y);
          float mare = .8 + .2 * texture2DLodEXT(uSand, q * .12 + .5, 0.).a;
          c += vec3(.85, .88, .9) * (lit * mare * 2.2 + .015) * smoothstep(1.05, .95, rr) * (1. - cl * .9) * (1. - uOver) * uNight; }
        c += vec3(.6, .65, .75) * pow(s, 60.) * .05 * uMoon * (1. - uOver) * uNight; // its glow
        return c;
      }
      return c + vec3(1., .93, .8) * smoothstep(.99955, .9998, s) * 60. * disc * (1. - smoothstep(.15, .6, uOver)) * pow(1. - cl, 3.); // hidden by cloud
    }
  `;
  /* Swell you float on: the same sum in swell(), below */
  const SWELL = [[.8, 17, .075], [.35, 11.3, .05], [1.5, 7.1, .028], [-.5, 5.2, .016]]; // direction, length, height (m)
  const swellSum = SWELL.map(([a, l, h]) => { const k = 6.2832 / l, n = (x) => x.toFixed(5); return 'b = dot(p, vec2(' + n(Math.cos(a) * k) + ',' + n(Math.sin(a) * k) + ')) - uT * ' + n(Math.sqrt(9.8 * k)) + '; r += vec3(vec2(' + n(Math.cos(a) * k * h) + ',' + n(Math.sin(a) * k * h) + ') * cos(b), ' + n(h) + ' * sin(b));'; }).join('\n');
  const SWELLGL = 'vec3 swell(vec2 p) { vec3 r = vec3(0.); float b; ' + swellSum + ' return r * uLift; }';

  return function (THREE, renderer, want, air) { // air: the aerial photo's uniforms (view3d.js), to colour the land
    const gl = renderer.getContext(); if (!renderer.capabilities.isWebGL2 || !gl.getExtension('EXT_color_buffer_float')) return null;
    let tier, scale = 1, auto = false, size = [0, 0, 0], own = { res: 0, shadows: true, beams: true, weed: 1 }; const V2 = THREE.Vector2, V3 = THREE.Vector3;
    const U = { uT: { value: 0 }, uSea: { value: 0 }, uOver: { value: 0 }, uChop: { value: 0 }, uLift: { value: 1 }, uNight: { value: 0 }, uMoon: { value: 1 }, uTorch: { value: 0 }, uTorchD: { value: new V3(0, 0, -1) }, uMoonL: { value: new V2(0, 1) }, uSun: { value: new V3(...SUN).normalize() }, uSunW: { value: new V3() }, uSunC: { value: new V3() }, uSkyC: { value: new V3() },
      uAbs: { value: new V3() }, uKd: { value: new V3() }, uScat: { value: new V3() }, uBed: { value: new V3(.1, .1, .09) }, uMud: { value: 0 }, uEyeH: { value: 1 }, uRockD: { value: new V3(.045, .047, .05) }, uRockL: { value: new V3(.19, .19, .188) }, uSandD: { value: new V3(.20, .185, .155) }, uSandL: { value: new V3(.34, .32, .275) }, uCaus: { value: null }, uSlope: { value: null }, uNoise: { value: null }, uSand: { value: null },
      uShad: { value: null }, uShadM: { value: new THREE.Matrix4() }, uShadPx: { value: 1 / 2048 }, uAer: air.uAer, uAerSand: air.uAerSand, uAerC: air.uAerC, uAerS: air.uAerS, uAerOn: air.uAerOn };
    { const s = U.uSun.value, x = s.x / 1.333, z = s.z / 1.333; U.uSunW.value.set(x, Math.sqrt(1 - x * x - z * z), z); } // bent as it goes into the water

    /* ---------- full-screen passes ---------- */
    const quadG = new THREE.BufferGeometry(); quadG.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const quad = new THREE.Mesh(quadG); quad.frustumCulled = false; const flat = new THREE.Camera(), quadS = new THREE.Scene(); quadS.add(quad);
    const pass = (uniforms, fragmentShader, o = {}) => new THREE.ShaderMaterial({ uniforms, vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: 'varying vec2 vUv;\n' + fragmentShader, depthTest: false, depthWrite: false, ...o });
    const draw = (m, to) => { quad.material = m; renderer.setRenderTarget(to); renderer.render(quadS, flat); };
    const HF = THREE.HalfFloatType, target = (w, h, o = {}) => new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), { type: HF, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, ...o });

    /* ---------- rock and sand, made once: normal in rg, height in b, tint in a; they repeat without a seam ---------- */
    const tiled = { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter };
    const bake = (height) => {
      const t = target(1024, 1024, { ...tiled, type: THREE.UnsignedByteType, anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()) });
      const m = pass({}, `
        float h1(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        float vn(vec2 p, float n) { vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6. - 15.) + 10.);
          #define H(a) h1(mod(i + a, n) + n * 1.7)
          return mix(mix(H(vec2(0., 0.)), H(vec2(1., 0.)), f.x), mix(H(vec2(0., 1.)), H(vec2(1., 1.)), f.x), f.y); }
        float fb(vec2 u, float n) { float s = 0., a = .5; for (int i = 0; i < 6; i++) { s += a * vn(u * n, n); n *= 2.; a *= .52; } return s; }
        vec2 cell(vec2 u, float n) { vec2 p = u * n, i = floor(p), f = fract(p); float a = 9., b = 9.; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), c = mod(i + g, n) + n * 3.1; vec2 o = vec2(h1(c), h1(c + 7.3)); float d = length(g + o - f); if (d < a) { b = a; a = d; } else if (d < b) b = d; } return vec2(a, b); }
        ${height}
        void main() { float e = 1. / 1024., h = height(vUv); vec2 g = vec2(height(vUv + vec2(e, 0.)) - h, height(vUv + vec2(0., e)) - h) / e * BUMP; vec3 n = normalize(vec3(-g, 1.)); gl_FragColor = vec4(n.xy * .5 + .5, h, tint(vUv)); }`);
      draw(m, t); m.dispose(); return t;
    };
    const old = renderer.getRenderTarget();
    /* The rock: each place's own (look's stone). cn, cn2: blocks across a tile, big and small (whole numbers, so it tiles); warp: how
       bent their edges are; ck: how deep the cracks; brk 0 to 1: how many of the block edges are no crack at all; bould: rounded
       boulder tops; layer, ln: beds of sedimentary rock, how strong and how many; pit: small holes */
    const STONE = { cn: 7, cn2: 13, warp: .09, ck: .16, brk: .6, bould: 0, layer: 0, ln: 9, pit: .1, seed: 0 };
    const rockSrc = (o) => { const f = (k) => (+o[k]).toFixed(3); return `#define BUMP .11
      float height(vec2 u) { u += ${f('seed')}; vec2 w = u + max(.14, ${f('warp')}) * vec2(fb(u + .1, 4.), fb(u + .6, 4.)) + .05 * vec2(fb(u + .3, 8.) - .5, fb(u + .9, 8.) - .5); /* bent at two scales, so no block has straight sides (they read as hexagons from afar) */ float r = fb(w, 4.), ridge = 1. - abs(fb(w + .3, 6.) * 2. - 1.);
        vec2 c = cell(w, ${f('cn')}), c2 = cell(w + .37, ${f('cn2')}), p = cell(w + .2, 26.);
        float keep = mix(1., smoothstep(.38, .62, fb(u + .8, 3.)), ${f('brk')}), keep2 = mix(1., smoothstep(.42, .66, fb(u + .45, 4.)), ${f('brk')}); // not every edge is a crack
        float crack = (1. - smoothstep(0., .04 + .1 * fb(u + .4, 5.), c.y - c.x)) * keep, crack2 = (1. - smoothstep(0., .05, c2.y - c2.x)) * keep2 * .5;
        float dome = sqrt(max(0., 1. - c.x * c.x / .5)) * (.6 + .4 * h1(mod(floor(w * ${f('cn')}), ${f('cn')}) + 4.)), beds = sin((w.y + fb(w, 3.) * .25) * ${f('ln')} * 6.2832) * .5 + .5, pit = smoothstep(.1, .42, p.x);
        return clamp(r * .62 + ridge * .3 - (crack + crack2) * ${f('ck')} + (dome - .5) * ${f('bould')} + (beds - .5) * ${f('layer')} - (1. - pit) * ${f('pit')} + fb(u, 40.) * .13 - .1, 0., 1.); }
      float tint(vec2 u) { return smoothstep(.3, .7, fb(u + .5 + ${f('seed')}, 5.)); }`; };
    let stoneK = JSON.stringify(STONE), rockT = bake(rockSrc(STONE));
    const restone = (st) => { // a reserve's own rock, baked again when it differs
      const o = { ...STONE, ...(st || {}) }, k = JSON.stringify(o); if (k === stoneK) return; stoneK = k;
      const was = renderer.getRenderTarget(), t = bake(rockSrc(o)); renderer.setRenderTarget(was); rockT.dispose(); rockT = t; U.uNoise.value = t.texture;
    };
    const sandT = bake(`#define BUMP .05
      float height(vec2 u) { float w = fb(u, 3.); float r = sin((u.y * 9. + w * 1.5 + .35 * sin(u.x * 6.2832)) * 6.2832) * .5 + .5; vec2 c = cell(u, 60.); return clamp(pow(r, 1.4) * .4 + .2 + fb(u, 60.) * .25 + (1. - smoothstep(.05, .16, c.x)) * .12 * step(.82, h1(floor(u * 60.))), 0., 1.); }
      float tint(vec2 u) { return fb(u, 8.); }`);
    U.uNoise.value = rockT.texture; U.uSand.value = sandT.texture;

    /* ---------- the waves' slopes, and the light they throw ---------- */
    const slopeT = target(256, 256, tiled), causT = target(512, 512, tiled); U.uSlope.value = slopeT.texture; U.uCaus.value = causT.texture;
    let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647; const waves = [];
    for (let i = 0; waves.length < 22 && i < 200; i++) { const a = .7 + (rnd() - .5) * 3.4, k = 1 + rnd() * rnd() * 13, x = Math.round(Math.cos(a) * k), y = Math.round(Math.sin(a) * k); if (x || y) waves.push([x, y, rnd() * 6.28, .028 + .03 * rnd()]); }
    const slopeM = pass({ uT: U.uT, uChop: U.uChop }, 'uniform float uT, uChop; void main() { vec3 r = vec3(0.); float b;\n' + waves.map(([x, y, p, s]) => { const k = Math.hypot(x, y) * 6.2832 / TILE; return 'b = dot(vUv, vec2(' + x + '.,' + y + '.)) * 6.28318 + ' + p.toFixed(3) + ' - uT * ' + Math.sqrt(9.8 * k).toFixed(4) + '; r += vec3(vec2(' + (x / Math.hypot(x, y)).toFixed(4) + ',' + (y / Math.hypot(x, y)).toFixed(4) + ') * cos(b), sin(b) * ' + (1 / k).toFixed(4) + ') * ' + s.toFixed(4) + ';'; }).join('\n') + '\n gl_FragColor = vec4(r * (1. + uChop * 1.1), 1.); }');
    const N = 200, cg = new THREE.PlaneGeometry(1.36, 1.36, N, N), causM = new THREE.ShaderMaterial({ uniforms: { uSlope: U.uSlope }, depthTest: false, depthWrite: false, side: THREE.DoubleSide, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      vertexShader: 'uniform sampler2D uSlope; varying vec2 vO; void main() { vec2 p = position.xy + .5; vO = p; vec2 s = textureLod(uSlope, p, 0.).xy; gl_Position = vec4((p - s * ' + (.25 * 2.9 / TILE).toFixed(5) + ') * 2. - 1., 0., 1.); }', // light reaching 2.9 m down, moved by the slope it came through
      fragmentShader: 'varying vec2 vO; void main() { vec2 a = dFdx(vO), b = dFdy(vO); gl_FragColor = vec4(min(abs(a.x * b.y - a.y * b.x) * 262144., 24.)); }' });
    const causMesh = new THREE.Mesh(cg, causM); causMesh.frustumCulled = false; const causS = new THREE.Scene(); causS.add(causMesh);

    /* ---------- the ground, and stones on it ---------- */
    const groundSrc = (inst) => ({
      vertexShader: 'varying vec3 vP, vN;\n' + (inst ? 'varying float vR;\n' : '') + 'void main() { vec4 p = vec4(position, 1.); vec3 n = normal;\n' + (inst ? 'p = instanceMatrix * p; n = mat3(instanceMatrix) * n; vR = instanceMatrix[3].x * 3.1 + instanceMatrix[3].z * 1.7;\n' : '') + 'p = modelMatrix * p; vP = p.xyz; vN = normalize(mat3(modelMatrix) * n); gl_Position = projectionMatrix * viewMatrix * p; }',
      fragmentShader: COMMON + SHADOW + `
        uniform sampler2D uAer, uAerSand; uniform float uAerS, uAerOn; uniform vec2 uAerC; varying vec3 vP, vN; ${inst ? 'varying float vR;' : ''}
        vec4 rockAt(vec3 p, vec3 w, float s, out vec3 n) { // the rock from three sides, so steep faces aren't smeared
          vec4 y = texture2D(uNoise, p.xz / s); n = vec3(y.r - .5, 0., y.g - .5) * 2. * w.y; vec4 c = y * w.y;
          if (w.x > .02) { vec4 x = texture2D(uNoise, p.zy / s + .31); n += vec3(0., x.g - .5, x.r - .5) * 2. * w.x; c += x * w.x; }
          if (w.z > .02) { vec4 z = texture2D(uNoise, p.xy / s + .63); n += vec3(z.r - .5, z.g - .5, 0.) * 2. * w.z; c += z * w.z; }
          return c;
        }
        void main() {
          vec3 N = normalize(vN + vec3(0., 1e-5, 0.)), P = vP; if (!gl_FrontFacing && N.y < 0.) N = -N; float dist = length(P - cameraPosition), d = uSea - P.y;
          vec3 w = pow(abs(N), vec3(4.)); w /= w.x + w.y + w.z;
          // Cliffs: big patches, rock layers and streaks down the face, and the small pattern warped by them, so it doesn't show as a grid
          float steep = 1. - w.y, hz = mix(P.z, P.x, w.z / (w.x + w.z + 1e-4)), big = .5, mid = .5, streak = 0., band = .5;
          if (steep > .03) { big = texture2D(uNoise, vec2(hz / 57., P.y / 41.) + .13).b; mid = texture2D(uNoise, vec2(hz / 17., P.y / 23.) + .57).a;
            streak = texture2D(uNoise, vec2(hz / 9., P.y / 16.) + .21).r; band = .5 + .5 * sin(P.y * 1.1 + big * 9. + mid * 4.); }
          vec3 Pw = P + (vec3(big, mid, 1. - big) - .5) * 1.6 * steep; // a gentle warp: more made the grain swirl
          vec3 n1, n2; vec4 r1 = rockAt(Pw${inst ? ' + vR' : ''}, w, 3.4, n1), r2 = rockAt(Pw * vec3(1., .83, 1.), w, 13.7, n2);
          float m1 = mix(texture2D(uNoise, P.xz / 71.).b, big, steep), m2 = texture2D(uNoise, P.xz / 29. + .4).a, m3 = texture2D(uNoise, P.xz / 47. + .7).a, hgt = r1.b * .6 + r2.b * .4;
          vec3 n3 = vec3(0.); float near = 1. - smoothstep(3., 11., dist); if (near > 0.) { vec4 r3 = rockAt(P${inst ? ' * 1.7' : ''}, w, .62, n3); hgt += (r3.b - .5) * .35 * near; } // the grain, close up
          // sand lies in the flat places, and fills the hollows first
          float sand = ${inst ? '0.' : 'sat(smoothstep(.95, .998, N.y) * 1.1 + (m1 - .55) * 3. - smoothstep(.36, .66, hgt) * .9 - .25)'}; sand = smoothstep(.25, .6, sand);${inst ? '' : `
          if (uAerOn > 0.) { vec2 ts = (P.xz - uAerC) / uAerS + .5; vec4 am = texture2D(uAerSand, vec2(ts.x, 1. - ts.y)); sand = max(sand, am.r * am.a * smoothstep(.8, .93, N.y) * smoothstep(0., .04, min(min(ts.x, ts.y), min(1. - ts.x, 1. - ts.y)))); } // where the aerial photo shows sand (view3d.js sandMap), on the flat`}
          sand = max(sand, uMud); // a mudflat: mud everywhere
          vec3 c = mix(uRockD, uRockL, smoothstep(.25, .8, hgt)); // New Zealand rock: greywacke and basalt, near black to mid grey
          c = mix(c, vec3(.17, .145, .12), smoothstep(.55, .95, r2.a) * .35); // a little rust-grey
          float under = smoothstep(-.1, .6, d), up = smoothstep(.2, .85, N.y);
          vec3 turf = mix(vec3(.055, .058, .022), vec3(.12, .105, .045), r1.a); c = mix(c, turf, under * up * smoothstep(.42, .75, m2 * .6 + r1.b * .45) * .75); // olive-brown turf on top
          vec3 pink = mix(vec3(.30, .15, .17), vec3(.40, .25, .25), r1.b); c = mix(c, pink, under * smoothstep(.55, .85, m3 * .55 + r1.a * .45) * (1. - .4 * up) * .55); // pink coralline crust
          c *= mix(.55 + .75 * smoothstep(.15, .62, hgt), .8 + .35 * smoothstep(.15, .62, hgt), steep); // less contrast in the grain on cliffs
          c *= mix(1., (.8 + .3 * big + .06 * band) * mix(1., .88, smoothstep(.55, .85, streak)) * (.93 + .14 * mid), steep); // the cliff's own light and dark
          vec4 s1 = texture2D(uSand, P.xz / 2.3), s2 = texture2D(uSand, mat2(.8, .6, -.6, .8) * P.xz / 7.9);
          vec3 sc = mix(uSandD, uSandL, s1.b * .6 + s2.a * .5); c = mix(c, sc, sand);
          float fade = 1. - smoothstep(25., 120., dist);
          vec3 bump = mix(n1 * .85 + n2 * .7 + n3 * .55 * near, vec3(s1.r - .5, 0., s1.g - .5) * 1.3 + vec3(s2.r - .5, 0., s2.g - .5) * .9, sand); vec3 n = normalize(N + bump * fade);
          float dry = smoothstep(.05, -.35, d), rough = mix(.62, .9, max(sand, dry)), ao = mix(.45, 1., smoothstep(.1, .55, hgt)); ao = mix(ao, 1., sand * .8);
          if (dry > 0.) { // ashore: coloured from the aerial photo, or grass past it, with a beach between
            vec3 land = mix(vec3(.30, .26, .19), vec3(.085, .135, .038) * (.7 + .9 * m2 * r2.b + .3 * r1.b), smoothstep(-.9, -2.6, d + (m1 - .5) * 1.5)); float lev = smoothstep(.55, .78, N.y), gentle = smoothstep(.82, .94, N.y); /* plants up to about 50°, steeper is bare cliff; the photo, looked down on, only where it's gentle (else it smears down the slope) */ land = mix(c * 1.2, land, lev);
            if (uAerOn > 0.) { vec2 t = (P.xz - uAerC) / uAerS + .5; vec4 a = texture2D(uAer, vec2(t.x, 1. - t.y)); land = mix(land, pow(a.rgb, vec3(2.2)) * 1.25 * (.8 + .4 * r1.b), a.a * gentle * smoothstep(0., .06, min(min(t.x, t.y), min(1. - t.x, 1. - t.y))) * .9); }
            c = mix(c, land, dry);
          }
          c *= mix(1., .55, smoothstep(.0, -.12, d) * (1. - smoothstep(-.25, -.6, d))); // wet above the waterline
          vec3 L = d > 0. ? uSunW : uSun; float nl = max(dot(n, L), 0.) * smoothstep(-.05, .2, dot(N, L)), sh = nl > 0. ? shadowAt(P, N) : 1.; vec3 V = normalize(cameraPosition - P), H = normalize(L + V);
          vec3 sun = sunAt(P), sky = skyAt(P);
          vec3 o = c * (sun * nl * sh + sky * ao * mix(.38, 1., n.y * .5 + .5) + uBed * sun * .16 * (1. - n.y * .5));
          o += sun * sh * nl * pow(max(dot(n, H), 0.), mix(60., 10., rough)) * mix(.16, .02, rough) * ao;
          o += c * torchAt(P, n) * ao;
          float wash = d + .05 * sin(uT * .9 + P.x * .35 + P.z * .22) + .09 * sin(uT * .55 + P.x * .11 - P.z * .16); // foam where the sea meets the shore
          float fm = smoothstep(.16, .03, wash) * smoothstep(-.09, .0, wash) * smoothstep(.35, .62, texture2D(uNoise, P.xz / 1.9 + uT * .01).b + .2 * texture2D(uNoise, P.xz / 9. - uT * .006).b); o = mix(o, (uSunC * .22 + uSkyC * .7), fm * .85);
          gl_FragColor = vec4(through(o, P, 1.), 1.);
        }` });
    const mats = [], mk = (src, o = {}) => { const m = new THREE.ShaderMaterial({ uniforms: U, ...src, ...o }); m.extensions = { derivatives: true, shaderTextureLOD: true }; mats.push(m); return m; };
    const depthOnly = { colorWrite: false, side: THREE.DoubleSide, fragmentShader: 'void main() { gl_FragColor = vec4(1.); }' };
    const ground = mk(groundSrc(false), { side: THREE.DoubleSide }), stone = mk(groundSrc(true));
    ground.userData.cast = mk({ vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }' }, depthOnly);
    stone.userData.cast = mk({ vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.); }' }, depthOnly);

    /* ---------- seaweed: lit from both sides, glowing where the sun comes through a blade ---------- */
    const SWAY = `
      vec3 sway(vec3 p, mat4 im) { float ph = im[3].x * .37 + im[3].z * .23, y = p.y, k = smoothstep(.12, 1., y); // stiff at the base
        float sw = sin(uT * .9 + ph) * .5 + .5; p.x += (sin(uT * 1.6 + ph - y * 6.) * .09 + (sw - .5) * .35) * k; p.z += (cos(uT * 1.3 + ph * 1.7 - y * 5.) * .07 + sin(uT * 2.3 + ph * 3. + y * 9. + p.x * 8.) * .025) * k; p.y -= abs(sw - .5) * .18 * k * k; return p; }`;
    const weed = mk({
      vertexShader: 'uniform float uT;\n' + SWAY + `
        varying vec3 vP, vN, vC; varying vec2 vB; varying float vY, vS;
        void main() { vec3 p = sway(position, instanceMatrix); vY = position.y; vB = uv; vS = color.r; vC = pow(instanceColor, vec3(2.2)); float r = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9, 78.2))) * 43758.5); vC *= .8 + .5 * r;
          vec4 w = modelMatrix * instanceMatrix * vec4(p, 1.); vP = w.xyz; vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: COMMON + SHADOW + `
        varying vec3 vP, vN, vC; varying vec2 vB; varying float vY, vS;
        void main() {
          vec3 n = normalize(vN + vec3(1e-4, 2e-4, 0.)), V = normalize(cameraPosition - vP); if (dot(n, V) < 0.) n = -n;
          float e = abs(vB.x), rib = exp(-e * e * 60.), vein = sin(vB.y * 46. + e * 9.) * .5 + .5; n = normalize(n + normalize(cross(n, vec3(0., 1., .01)) + vec3(1e-3, 0., 0.)) * vB.x * .45);
          vec3 L = uSea > vP.y ? uSunW : uSun, sun = sunAt(vP) * shadowAt(vP, vec3(0.)), sky = skyAt(vP);
          float nl = dot(n, L), root = mix(.28, 1., smoothstep(0., .55, vY)); // darker down among the stalks
          vec3 c = max(vC, 0.) * mix(.75, 1.15, vein * .5 + e * .5) * mix(1., .6, rib) * mix(.5, 1.15, vS); vec3 glow = c * vec3(1.5, 1.25, .45) * (1. - rib * .6); // what comes through is yellower
          vec3 o = c * (sun * max(nl, 0.) * .95 + sky * (.45 + .4 * n.y) * 1.15) * root + glow * sun * (max(-nl, 0.) * .85 + .22 + pow(max(dot(-V, L), 0.), 6.) * 1.1) * root;
          o += sun * pow(max(dot(n, normalize(L + V)), 0.), 34.) * .13 * root + sky * pow(1. - clamp(dot(n, V), 0., 1.), 4.) * .07;
          o += c * torchAt(vP, n) * (.4 + .6 * root);
          gl_FragColor = vec4(through(o, vP, 1.45), 1.);
        }` }, { side: THREE.DoubleSide, vertexColors: true });
    weed.userData.cast = mk({ vertexShader: 'uniform float uT;\n' + SWAY + 'void main() { gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(sway(position, instanceMatrix), 1.); }' }, depthOnly);

    /* ---------- the sky, or open water all round when you're under ---------- */
    // under or above by your eye against the wave you're on, not the flat sea level: in a trough you're still above it
    const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), mk({ vertexShader: 'varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.); gl_Position = p.xyww; }',
      fragmentShader: COMMON + SKY + 'varying vec3 vD; void main() { vec3 d = normalize(vD); float cd = -uEyeH;  gl_FragColor = vec4(cd > 0. ? waterCol(d, cd) : d.y > 0. ? skyCol(d, 1.) : waterCol(normalize(vec3(d.x, -.6, d.z)), 3.), 1.); }' }, { side: THREE.BackSide, depthWrite: false }));
    sky.frustumCulled = false; sky.renderOrder = -10;

    /* ---------- the sea's surface: a round net of rings, finer near you, riding the swell ---------- */
    const rings = 90, spokes = 96, sp = [], si = []; for (let i = 0; i <= rings; i++) { const r = i ? .25 * Math.pow(1.142, i) : 0; for (let j = 0; j < spokes; j++) sp.push(Math.cos(j * 2 * Math.PI / spokes) * r, 0, Math.sin(j * 2 * Math.PI / spokes) * r); }
    for (let i = 0; i < rings; i++) for (let j = 0; j < spokes; j++) { const a = i * spokes + j, b = i * spokes + (j + 1) % spokes; si.push(a, a + spokes, b, b, a + spokes, b + spokes); }
    const seaG = new THREE.BufferGeometry(); seaG.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); seaG.setIndex(si);
    const sea = new THREE.Mesh(seaG, mk({
      vertexShader: 'uniform float uT, uLift, uSea; varying vec3 vP;\n' + SWELLGL + 'void main() { vec4 w = modelMatrix * vec4(position, 1.); w.y = uSea + swell(w.xz).z * (1. - smoothstep(30., 90., length(position.xz))); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: COMMON + SKY + SWELLGL + DiveFX.CHOP + `
        varying vec3 vP;
        void main() {
          vec3 v = cameraPosition - vP; float dist = length(v), ch = chop(vP.xz); v /= dist; vec2 p = vP.xz, s1 = texture2D(uSlope, p / 8.).xy, s2 = texture2D(uSlope, mat2(.8, .6, -.6, .8) * p / 23. + uT * .004).xy, s3 = texture2D(uSlope, mat2(.6, -.8, .8, .6) * p / 2.7 + uT * .02).xy;
          vec3 sw = swell(p) * (1. - smoothstep(60., 400., dist)); vec2 s = sw.xy + (s1 * .75 + s2 * .9 + s3 * .8 + texture2D(uSlope, mat2(.28, .96, -.96, .28) * p / 1.1 - uT * .03).xy * .5 * (1. - smoothstep(6., 30., dist))) * (1. + ch);
          if (uEyeH > 0.) {
            vec3 n = normalize(vec3(-s.x, 1., -s.y)); float nv = clamp(dot(n, v), .02, 1.), F = .02 + .98 * pow(1. - nv, 5.); F = mix(F, min(F, .72), smoothstep(30., 600., dist)); // a far sea is all slopes, so it never mirrors fully
            vec3 r = reflect(-v, n); r.y = abs(r.y) + .02; r = normalize(r); vec3 c = skyCol(r, 0.); float a = max(dot(r, uSun), 0.), wide = 1. + dist * .02; // glitter, spread out further off
            c += uSunC * (pow(a, 900. / wide) * 14. / wide + pow(a, 60.) * .12) * (1. - uOver);
            vec3 o = c * F; float A = F, cap = ch * smoothstep(.2, .42, length(s)) * smoothstep(.45, .7, texture2D(uNoise, p / 5. + uT * .02).b + .12); // whitecaps
            o = mix(o, uSunC * .2 + uSkyC * .6, cap * .7); A = max(A, cap * .7); o += uScat * (.10 + .5 * max(0., sw.z + .05)) * (1. - A); // light through the backs of the waves
            gl_FragColor = vec4(o, A);
          } else { // from below: the sky through Snell's window, and past its edge the water mirrored
            vec3 n = normalize(vec3(s.x * 1.15, -1., s.y * 1.15)), i = -v; float co = clamp(dot(n, v), 0., 1.), k = 1. - 1.777 * (1. - co * co); float cd = uSea - cameraPosition.y;
            vec3 m = reflect(i, n); vec3 low = waterCol(normalize(vec3(m.x, min(m.y, -.05), m.z)), .5) * 1.15 + uBed * uSunC * .05; vec3 c = low;
            if (k > 0.) { vec3 t = normalize(1.333 * i + (1.333 * co - sqrt(k)) * n); float F = .02 + .98 * pow(1. - sqrt(k), 5.); t.y = max(t.y, .01); c = mix(skyCol(normalize(t), 1.) * 1.25 + uSunC * .03, low, sat(F + 1. - smoothstep(0., .4, k))); }
            float net = texture2D(uCaus, p / 8.).r; c += uScat * max(0., net - 1.) * .22 * (1. - uOver);
            gl_FragColor = vec4(through(c, vP - vec3(0., .02, 0.), 1.), 1.);
          }
        }` }, { side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
    sea.frustumCulled = false; sea.renderOrder = 5;

    /* ---------- flecks in the water, kept round you by the graphics card; the nearest out of focus ---------- */
    const FN = 3000, BOX = 11, fp = new Float32Array(FN * 3).map(() => Math.random() * BOX), fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.BufferAttribute(fp, 3));
    const fleckU = { ...U, uPx: { value: 1 }, uMurk: { value: 0 }, uRise: { value: 0 } };
    const flecks = new THREE.Points(fg, mk({
      vertexShader: 'uniform float uT, uPx, uSea, uMurk, uRise; varying float vA, vB; varying vec3 vP; void main() { vec3 b = position; float id = fract(b.x * 7.13 + b.y * 3.7); b += vec3(uT * .06 + sin(uT * .5 + b.z * 9.) * .12, -uT * .02 + sin(uT * .31 + b.x * 5.) * .06, uT * .03 + cos(uT * .4 + b.y * 8.) * .12);' +
        ' float bub = step(.45, fract(id * 13.7)) * uRise; vB = bub; b += bub * vec3(sin(uT * 1.1 + id * 40.) * .09 + sin(uT * 2.3 + id * 17.) * .03, uT * (.12 + .2 * fract(id * 5.3)), cos(uT * .9 + id * 31.) * .09);' + // tiny bubbles: up, swirling as they go
        ' vec3 h = vec3(' + (BOX / 2).toFixed(2) + '); vP = cameraPosition - h + mod(b - cameraPosition, ' + BOX.toFixed(1) + '); vec4 m = viewMatrix * vec4(vP, 1.); float z = max(-m.z, .05), s = (.0035 + .006 * id * id) * (1. + bub * .3) * uPx / z, blur = uPx * .004 * max(0., .9 - z) / z; gl_PointSize = clamp(s + blur, 1.2, 46.); vA = (.25 + .5 * uMurk + .35 * id + .35 * bub) * min(1., s * s / 1.44) * (s / (s + blur)) * (s / (s + blur)) * smoothstep(' + (BOX / 2).toFixed(2) + ', 2., z) * smoothstep(.08, .35, z) * step(vP.y, uSea - .05); gl_Position = projectionMatrix * m; }',
      fragmentShader: COMMON + 'varying float vA, vB; varying vec3 vP; void main() { vec2 q = gl_PointCoord * 2. - 1.; float r = dot(q, q); if (r > 1. || vA < .004) discard; vec3 tv = vP - cameraPosition; gl_FragColor = vec4((sunAt(vP) * .3 + skyAt(vP) * .5 + uScat * .4 + vec3(.9, .85, .8) * beam(normalize(tv)) / (1. + dot(tv, tv) * .3) + vB * (skyAt(vP) * .9 + sunAt(vP) * .25)), vA * smoothstep(1., .3, r)); }' }, { transparent: true, depthWrite: false }));
    flecks.material.uniforms = fleckU; flecks.frustumCulled = false; flecks.renderOrder = 4;

    /* ---------- the picture ---------- */
    let sceneT = null, halfT = null, halfB = null, shadT = null, mips = [];
    const cam = { uProjI: { value: new THREE.Matrix4() }, uViewI: { value: new THREE.Matrix4() }, uCam: { value: new V3() }, uNear: { value: .1 }, uFar: { value: 1e4 } };
    const WORLD = 'uniform mat4 uProjI, uViewI; uniform vec3 uCam; uniform float uNear, uFar; vec3 viewAt(vec2 uv, float z) { vec4 p = uProjI * vec4(uv * 2. - 1., z * 2. - 1., 1.); return p.xyz / p.w; } float lin(float z) { return uNear * uFar / (uFar - z * (uFar - uNear)); }\n';
    const D = { value: null }, S = { value: null }, half = { value: null }, bloomU = { value: null }, px = { value: new V2() };
    const beams = pass({ ...U, ...cam, uD: D, uPx: px, uUnder: { value: 0 }, uSee: { value: 20 } }, 'uniform sampler2D uD; uniform vec2 uPx; uniform float uUnder, uSee;\n' + COMMON + WORLD + `
      #ifdef SHADOWS
        uniform sampler2D uShad; uniform mat4 uShadM;
      #endif
      void main() {
        float z = texture2D(uD, vUv).r; vec3 p = viewAt(vUv, z), vd = normalize(p), dir = normalize(mat3(uViewI) * vd); float L = z >= 1. ? 1e4 : length(p), ig = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))), ao = 1.;
        vec2 eg = (vUv - .5) * 2.; float side = smoothstep(.45, .8, length(eg * vec2(.75, 1.))); // an oval in the middle at full quality, wider than tall; past it, fewer samples, falling off fast
        #if AO > 0
          if (z < 1. && L < 45. && side < .97) { // none at the very edges
            vec3 ex = viewAt(vUv + vec2(uPx.x, 0.), texture2D(uD, vUv + vec2(uPx.x, 0.)).r) - p, wx = p - viewAt(vUv - vec2(uPx.x, 0.), texture2D(uD, vUv - vec2(uPx.x, 0.)).r), ny = viewAt(vUv + vec2(0., uPx.y), texture2D(uD, vUv + vec2(0., uPx.y)).r) - p, sy = p - viewAt(vUv - vec2(0., uPx.y), texture2D(uD, vUv - vec2(0., uPx.y)).r);
            vec3 n = normalize(cross(abs(ex.z) < abs(wx.z) ? ex : wx, abs(ny.z) < abs(sy.z) ? ny : sy)); float rad = .75, o = 0., sr = min(.12, rad / -p.z * .6); int na = int(ceil(float(AO) * mix(1., .1, side)));
            for (int i = 0; i < AO; i++) { if (i >= na) break; float f = (float(i) + .5) / float(na), a = float(i) * 2.4 + ig * 6.2832; vec2 q = vUv + vec2(cos(a), sin(a) * uPx.y / uPx.x) * sr * sqrt(f); vec3 e = viewAt(q, texture2D(uD, q).r) - p; float l2 = dot(e, e); o += max(0., dot(e, n) - .02 + p.z * .0015) / (l2 + .05) * max(0., 1. - l2 / (rad * rad * 2.2)); }
            ao = mix(1., max(0., 1. - o * 1.15 / float(na)), exp(-L / 22.));
          }
        #endif
        vec3 sum = vec3(0.);
        if (uUnder > .5 && uOver < .98) {
          #if RAYS > 0
          float far = min(L, min(uSee * .9, 26.)); if (dir.y > 0.) far = min(far, (uSea - uCam.y) / dir.y); far = max(far, 0.); int nr = int(ceil(float(RAYS) * mix(1., .05, side))); float st = far / float(nr), g = dot(dir, uSunW), ph = .22 + .9 * pow(max(g, 0.), 3.) + 1.4 * pow(max(g, 0.), 22.);
          for (int i = 0; i < RAYS; i++) { if (i >= nr) break; float t = (float(i) + ig) * st; vec3 q = uCam + dir * t; float d = max(uSea - q.y, 0.); vec2 u = q.xz + uSunW.xz / uSunW.y * d;
            float c = texture2DLodEXT(uCaus, u / 19., 3.1).r * .6 + texture2DLodEXT(uCaus, mat2(.8, .6, -.6, .8) * u / 41., 2.6).r * .4; c = pow(max(0., c - .62), 1.7) * 1.5;
            #ifdef SHADOWS
              vec3 h = (uShadM * vec4(q, 1.)).xyz; if (abs(h.x - .5) < .49 && abs(h.y - .5) < .49) c *= step(h.z, texture2D(uShad, h.xy).r + .001);
            #endif
            sum += c * exp(-uKd * d / uSunW.y - uAbs * t) * st; }
          sum *= ph * uSunC * uScat * .085 * (1. - uOver);
          #endif
        }
        gl_FragColor = vec4(min(sum, vec3(4.)), ao);
      }`, { extensions: { derivatives: true, shaderTextureLOD: true } });
    const blurU = { uS: { value: null }, uD: D, uDir: { value: new V2() }, uNear: cam.uNear, uFar: cam.uFar };
    const blur = pass(blurU, 'uniform sampler2D uS, uD; uniform vec2 uDir; uniform float uNear, uFar; float lin(float z) { return uNear * uFar / (uFar - z * (uFar - uNear)); } void main() { float z = lin(texture2D(uD, vUv).r), w = 1.; vec4 s = texture2D(uS, vUv); for (int i = -3; i <= 3; i++) { if (i == 0) continue; vec2 q = vUv + uDir * float(i); float k = exp(-float(i * i) / 7.) / (1. + abs(lin(texture2D(uD, q).r) - z) / (z * .03 + .04)); s += texture2D(uS, q) * k; w += k; } gl_FragColor = s / w; }');
    const downU = { uS: { value: null }, uPx: { value: new V2() }, uFirst: { value: 0 } };
    const down = pass(downU, 'uniform sampler2D uS; uniform vec2 uPx; uniform float uFirst; vec3 g(vec2 o) { vec3 c = texture2D(uS, vUv + o * uPx).rgb; if (!(c.r >= 0. && c.r < 1e4 && c.g >= 0. && c.g < 1e4 && c.b >= 0. && c.b < 1e4)) c = vec3(0.); c = min(c, 40.); return uFirst > .5 ? c / (1. + max(c.r, max(c.g, c.b)) * .25) : c; } void main() { gl_FragColor = vec4(g(vec2(0.)) * .25 + (g(vec2(-1., -1.)) + g(vec2(1., -1.)) + g(vec2(-1., 1.)) + g(vec2(1., 1.))) * .1875, 1.); }');
    const up = pass(downU, 'uniform sampler2D uS; uniform vec2 uPx; void main() { vec3 s = texture2D(uS, vUv).rgb * .25; s += (texture2D(uS, vUv + vec2(uPx.x, 0.)).rgb + texture2D(uS, vUv - vec2(uPx.x, 0.)).rgb + texture2D(uS, vUv + vec2(0., uPx.y)).rgb + texture2D(uS, vUv - vec2(0., uPx.y)).rgb) * .125; s += (texture2D(uS, vUv + uPx).rgb + texture2D(uS, vUv - uPx).rgb + texture2D(uS, vUv + vec2(uPx.x, -uPx.y)).rgb + texture2D(uS, vUv - vec2(uPx.x, -uPx.y)).rgb) * .0625; gl_FragColor = vec4(s * .85, 1.); }', { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
    const FILM = 'vec3 film(vec3 x) { x *= .82; return pow(clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.), vec3(.4545)); }';
    const film = (x) => { x *= .82; return Math.pow(Math.max(0, Math.min(1, (x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14))), .4545); };
    /* Bubbles going under and drops on the mask coming up: each a little lens over the picture. x, y on screen (0 to 1), z its size (a drop's
       is negative), w how much it shows. Both are too close to the eye to be in focus,
       so each blurs what's behind it, with a soft edge: a bubble a little brighter round the rim, a drop a little darker */
    const DROPS = 28, dropU = { value: Array.from({ length: DROPS }, () => new THREE.Vector4()) }, aspU = { value: 1 }, flashU = { value: 0 };
    const last = pass({ ...cam, uS: S, uD: D, uH: half, uB: bloomU, uSlope: U.uSlope, uSea: U.uSea, uExp: { value: 1 }, uUnder: beams.uniforms.uUnder, uDrops: dropU, uAsp: aspU, uFlash: flashU }, 'uniform sampler2D uS, uD, uH, uB, uSlope; uniform float uExp, uUnder, uSea, uAsp, uFlash; uniform vec4 uDrops[' + DROPS + '];\n' + WORLD + FILM + `
      void main() {
        vec2 uv = vUv; float z = texture2D(uD, uv).r; float rim = 0., dark = 0., glint = 0., bl = 0., br = 0.;
        for (int i = 0; i < ${DROPS}; i++) {
          vec4 d = uDrops[i]; if (d.w <= 0.) continue;
          bool drip = d.z < 0.; float r = abs(d.z); vec2 q = (vUv - d.xy) * vec2(uAsp, 1.);
          if (drip) { q.y /= 2.3; q.x /= mix(.75, 1.15, smoothstep(r, -r, q.y)); } // long, fuller at the bottom
          float f = length(q) / r; if (f >= 1.) continue;
          vec2 n = q / r; float m = smoothstep(1., .25, f) * d.w; // too close to the eye to be sharp: a soft blur with no hard edge
          if (drip) { uv.y += .25 * r * m; dark += smoothstep(.4, 1., f) * smoothstep(1., .8, f) * m * .5; }
          else { uv += n * f * f * r * .25 / vec2(uAsp, 1.) * m; rim += smoothstep(.4, .92, f) * m * .7; }
          glint += smoothstep(.75, .0, length(n - vec2(-.3, .35))) * m * (drip ? .25 : .45);
          bl = max(bl, m); br = max(br, r);
        }
        uv = clamp(uv, .001, .999);
        if (uUnder < .5) { // the seabed wavers, seen through the surface
          vec3 p = viewAt(uv, z), w = (uViewI * vec4(p, 1.)).xyz, dir = normalize(w - uCam); if (w.y < uSea && dir.y < -.01) { float t = (uCam.y - uSea) / -dir.y; vec2 q = (uCam + dir * t).xz; vec2 o = texture2D(uSlope, q / 8.).xy * min(.028, .05 * (uSea - w.y) / (t + 2.)); vec2 u2 = clamp(uv + o, .001, .999); if ((uViewI * vec4(viewAt(u2, texture2D(uD, u2).r), 1.)).y < uSea) uv = u2; }
        }
        vec4 h = texture2D(uH, uv); vec3 c = clamp(texture2D(uS, uv).rgb, 0., 100.) * mix(1., h.a, .9) + h.rgb; c = mix(c, texture2D(uB, uv).rgb, .07); if (!(c.r >= 0. && c.r < 1e5 && c.g >= 0. && c.g < 1e5 && c.b >= 0. && c.b < 1e5)) c = vec3(.02, .06, .08); // a bad value (at the waterline) mustn't show, or spread
        if (bl > 0.) { vec3 b = vec3(0.); for (int k = 0; k < 16; k++) { float a = float(k) * 2.39996, t = sqrt((float(k) + .5) / 16.) * br * .7; vec2 u2 = clamp(uv + vec2(cos(a) / uAsp, sin(a)) * t, .001, .999); vec4 h2 = texture2D(uH, u2); b += clamp(texture2D(uS, u2).rgb, 0., 100.) * mix(1., h2.a, .9) + h2.rgb; }
          c = mix(c, b / 16. * 1.12, bl); }
        vec2 e = vUv - .5; c *= uExp * (1. - dot(e, e) * .42); c = film(c);
        float l = dot(c, vec3(.2126, .7152, .0722)); c = mix(vec3(l), c, 1.1);
        c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.; // no bands in the blue
        c = c * (1. - .3 * dark) + rim * vec3(.75, .88, .95) * .45 + glint * .35 + uFlash * vec3(.9, .96, 1.);
        gl_FragColor = vec4(c, 1.); gl_FragDepthEXT = z;
      }`, { depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth }); last.extensions = { fragDepth: true };

    const shadCam = new THREE.OrthographicCamera(-30, 30, 30, -30, 1, 140); shadCam.layers.set(CAST); const REACH = 30;
    function drop() { for (const t of [sceneT, halfT, halfB, ...mips]) if (t) { if (t.depthTexture) t.depthTexture.dispose(); t.dispose(); } sceneT = halfT = halfB = null; mips = []; }
    function fit() {
      const c = renderer.domElement, css = c.clientWidth || 1, dpr = c.width / css, k = own.res || Math.min(1, tier.dpr / dpr) * tier.scale * scale, w = Math.max(64, Math.round(c.width * k)), h = Math.max(64, Math.round(c.height * k));
      if (sceneT && size[0] === w && size[1] === h && size[2] === tier) return; drop(); size = [w, h, tier];
      sceneT = target(w, h, { depthBuffer: true, samples: tier.msaa }); sceneT.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); sceneT.depthTexture.minFilter = sceneT.depthTexture.magFilter = THREE.NearestFilter;
      const hw = w >> 1, hh = h >> 1; halfT = target(hw, hh); halfB = target(hw, hh); for (let i = 1, a = hw, b = hh; i <= 5 && a > 8 && b > 8; i++) { mips.push(target(a, b)); a >>= 1; b >>= 1; }
      S.value = sceneT.texture; D.value = sceneT.depthTexture; half.value = halfT.texture; bloomU.value = mips[0].texture; px.value.set(1 / hw, 1 / hh);
    }
    function apply(name) {
      tier = { ...TIERS[name], name }; if (!own.shadows) tier.shadow = 0; if (!own.beams) tier.rays = 0; tier.weed *= own.weed; if (shadT) { shadT.depthTexture.dispose(); shadT.dispose(); shadT = null; }
      if (tier.shadow) { shadT = target(tier.shadow, tier.shadow, { type: THREE.UnsignedByteType, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); shadT.depthTexture = new THREE.DepthTexture(tier.shadow, tier.shadow, THREE.UnsignedIntType); U.uShad.value = shadT.depthTexture; /* none: the materials don't ask for it */ U.uShadPx.value = 1 / Math.min(2048, tier.shadow); }
      const def = { ...(tier.shadow ? { SHADOWS: 1 } : {}), ...(tier.tri ? { TRI: 1 } : {}) };
      for (const m of mats) { m.defines = { ...def }; m.needsUpdate = true; }
      beams.defines = { ...def, RAYS: tier.rays, AO: tier.ao }; beams.needsUpdate = true; fg.setDrawRange(0, tier.flecks); E.weedMore = tier.weed;
    }
    /* Auto: starts at medium. Too slow, it gives up sharpness, then a whole step of quality, until it keeps up; with room, it goes up to high */
    const ORDER = ['low', 'medium', 'high'], SC = [1, .85, .72]; let step = 5, tAt = 0, slow = 0, n = 0, roomy = 0, wait = 0, worst = 99; // worst: the step that was too slow, not tried again
    /* Auto quality: by the typical frame (the median of 50), so a stutter while the seabed loads doesn't count. Two slow spells in a row
       before it steps down; up again after six quick ones. A step that was too slow isn't tried again this dive: each change of step builds its shaders again, a jolt */
    const dts = []; let slowRuns = 0, worstAt = 0;
    function pace(now) {
      const dt = now - tAt; tAt = now; if (!auto || dt > 400 || dt <= 0) return; if (wait-- > 0) return; // not while it settles, or after a pause
      dts.push(dt); if (dts.length < 50) return; const ms = dts.sort((a, b) => a - b)[25]; dts.length = 0;
      const by = own.res ? 3 : 1; // with the resolution fixed, only whole steps of quality change anything
      if (ms > 23 && step > 0) { roomy = 0; if (++slowRuns >= 2) { slowRuns = 0; worst = step; worstAt = now; step = Math.max(0, step - by); go(); } }
      else { slowRuns = 0; if (ms < 17.6 && step + by < Math.min(9, worst)) { if (++roomy >= 6) { roomy = 0; step += by; go(); } } else roomy = 0; }
    }
    function go() { const name = ORDER[Math.floor(step / 3)]; scale = SC[2 - step % 3]; if (!tier || tier.name !== name) apply(name); wait = 40; }

    let drops = [], flashAt = -1e9;
    function stepDrops(now) {
      const cv = renderer.domElement; aspU.value = (cv.clientWidth || 1) / (cv.clientHeight || 1); flashU.value = Math.max(0, .3 * (1 - (now - flashAt) / 500));
      drops = drops.filter(d => now < d.at + d.life);
      dropU.value.forEach((v, i) => { const d = drops[i]; if (!d) { v.w = 0; return; } const t = (now - d.at) / 1000;
        if (t < 0) { v.w = 0; return; }
        if (d.up) { const y = -.08 + t * d.v; v.set(d.x + Math.sin(t * 9 + d.ph) * .012, y, d.r * (1 + .12 * Math.sin(t * 13 + d.ph)), Math.min(1, t * 6) * (1 - Math.max(0, (y - .75) / .4))); }
        else { const go = t < .45 ? t * .2 : .09 + Math.pow(t - .45, 1.6) * d.v; v.set(d.x + Math.sin(t * 2 + d.ph) * .004, d.y - go, -d.r, Math.min(1, t * 8) * Math.max(0, 1 - t / (d.life / 1000))); } }); // a drop clings, then runs
    }
    const mood = { green: new V3(.075, .20, .17), blue: new V3(.032, .205, .36), ocean: new V3(.018, .16, .42) }; let tone = { green: 0, ocean: 0 };
    const E = { OVER, CAST, ground, stone, weed, sky, sea, flecks, U, weedMore: 1, get quality() { return (auto ? 'auto: ' : '') + tier.name + (scale < 1 && !own.res ? ' ' + Math.round(scale * 100) + '%' : ''); },
      set(q) { auto = q === 'auto' || !TIERS[q]; if (auto) { step = 5; worst = 99; slowRuns = 0; dts.length = 0; tier = null; go(); } else { scale = 1; apply(q); } },
      tune(o) { const was = own; own = { ...own, ...o }; if (tier && (own.shadows !== was.shadows || own.beams !== was.beams || own.weed !== was.weed)) apply(tier.name); if (own.res !== was.res) { worst = 99; wait = 40; } },
      get size() { return size.slice(0, 2); }, get tier() { return tier.name; },
      swell(x, z) { let y = 0; for (const [a, l, h] of SWELL) { const k = 6.2832 / l; y += h * Math.sin((x * Math.cos(a) + z * Math.sin(a)) * k - U.uT.value * Math.sqrt(9.8 * k)); } return y * U.uLift.value; },
      /* t: seconds; seaY: the surface's height in the view; h: your eye from the surface; sun 0 to 1; see: how far you see, m; mk: murk 0 to 1; chop 0 to 1 */
      env({ t, seaY, h, sun, see, mk, chop, x, z }) {
        U.uT.value = t; U.uSea.value = seaY; U.uEyeH.value = h; U.uOver.value = Math.max(0, Math.min(1, 1 - sun * 1.15)); U.uChop.value = chop; U.uLift.value = .8 + chop * 1.3;
        const k = 2.9 / see, m = mk * .9; U.uAbs.value.set(k * 1.05 + .05, k * .92, k * (.92 + .3 * m)); // seen through: red goes in a few metres
        U.uKd.value.set(.085 + .04 * m, .036 + .035 * m, .034 + .06 * m); // and down from the surface
        const nt = U.uNight.value, dim = 1 - nt + nt * (.012 + .03 * U.uMoon.value * (1 - U.uOver.value * .7)); // by night: what the moon gives, less under cloud
        U.uSunC.value.set(3.3, 3.05, 2.7).lerp(new V3(2.4, 2.8, 3.4), nt).multiplyScalar((.05 + .95 * sun) * dim); U.uSkyC.value.set(.50, .62, .74).multiplyScalar((1.05 - .05 * sun) * dim);
        U.uScat.value.copy(mood.blue).lerp(mood.ocean, tone.ocean * (1 - m)).lerp(mood.green, Math.min(1, m * .8 + tone.green * .45)).multiplyScalar((.6 + .45 * sun) * dim);
        beams.uniforms.uUnder.value = h < 0 ? 1 : 0; beams.uniforms.uSee.value = see; fleckU.uMurk.value = mk; flecks.visible = h < 0; sea.position.set(x, seaY, z);
        last.uniforms.uExp.value = (h < 0 ? 1.12 + .75 * Math.min(1, -h / 22) : .95) * (1 + nt * .8); // your eyes adjust a little as you go down, and in the dark
      },
      /* Night or day (on true or false). The moon is as it is tonight: its phase from a known new moon, and lit from the side it is in the
         southern hemisphere (the left while it's waxing) */
      night(on) {
        const p = (((Date.now() / 864e5 - 10962.7598) / 29.530588853) % 1 + 1) % 1, a = p * 2 * Math.PI; // days since 6 Jan 2000 18:14 UTC, a new moon
        U.uNight.value = on ? 1 : 0; U.uMoon.value = (1 - Math.cos(a)) / 2; U.uMoonL.value.set(-Math.sin(a), -Math.cos(a));
        return { phase: p, lit: U.uMoon.value };
      },
      /* The torch: on or off, pointing along dir (where you look) */
      torch(on, dir) { U.uTorch.value = on ? 1 : 0; if (dir) U.uTorchD.value.copy(dir); },
      /* A place's own look: green 0 to 1, how green its water is even on a clear day; ocean 0 to 1, how deep a blue; rock and sand,
         [dark, light] colours each, linear */
      look({ green = 0, ocean = 0, rock, sand, bubbles = 0, mud = false, stone } = {}) { tone = { green, ocean }; U.uMud.value = mud ? 1 : 0; restone(stone); fleckU.uRise.value = bubbles; if (rock) { U.uRockD.value.set(...rock[0]); U.uRockL.value.set(...rock[1]); } if (sand) { U.uSandD.value.set(...sand[0]); U.uSandL.value.set(...sand[1]); } },
      /* Open water's colour on screen, looking level from d metres down: what far markers fade into */
      fog(col, d) { const e = last.uniforms.uExp.value, s = U.uScat.value, k = U.uKd.value; col.setRGB(...['x', 'y', 'z'].map(a => film(s[a] * Math.exp(-k[a] * d) * 1.02 * e))); return col; },
      /* A splash: bubbles rising past you as you go under (down), drops on the mask as you come up */
      splash(down) {
        const now = performance.now(); if (!down) flashAt = now;
        drops = Array.from({ length: down ? DROPS : 16 }, () => down ? { up: true, x: Math.random(), r: .006 + Math.pow(Math.random(), 2.2) * .08, v: .9 + Math.random() * .8, at: now + Math.random() * 350, life: 1800, ph: Math.random() * 6 }
          : { up: false, x: Math.random(), y: .55 + Math.random() * .45, r: .008 + Math.random() * .014, v: .18 + Math.random() * .25, at: now + Math.random() * 900, life: 2600 + Math.random() * 1800, ph: Math.random() * 6 });
      },
      render(scene, camera) {
        pace(performance.now()); stepDrops(performance.now()); fit(); const R = renderer, ac = R.autoClear, mask = camera.layers.mask, fog = scene.fog, bg = scene.background; R.autoClear = true;
        draw(slopeM, slopeT); R.setRenderTarget(causT); const cc = new THREE.Color(); R.getClearColor(cc); const ca = R.getClearAlpha(); R.setClearColor(0x000000, 0); R.render(causS, flat);
        if (shadT) { // round you, a little ahead; in steps of its own pixels, so it doesn't crawl
          const f = camera.getWorldDirection(new V3()), L = camera.position.y < U.uSea.value ? U.uSunW.value : U.uSun.value, px = 2 * REACH / tier.shadow, c = camera.position.clone().addScaledVector(new V3(f.x, 0, f.z).normalize(), REACH * .55); c.y = Math.min(c.y, U.uSea.value) - 4;
          shadCam.position.copy(c).addScaledVector(L, 70); shadCam.lookAt(c); shadCam.updateMatrixWorld(); const q = c.clone().applyMatrix4(shadCam.matrixWorldInverse), o = new THREE.Vector3(0, 0, 0).applyMatrix4(shadCam.matrixWorldInverse), dx = (o.x % px), dy = (o.y % px);
          shadCam.left = -REACH + dx; shadCam.right = REACH + dx; shadCam.top = REACH + dy; shadCam.bottom = -REACH + dy; shadCam.updateProjectionMatrix();
          U.uShadM.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(shadCam.projectionMatrix).multiply(shadCam.matrixWorldInverse);
          const was = []; scene.traverse(m => { if (m.isMesh && m.material.userData.cast) { was.push([m, m.material]); m.material = m.material.userData.cast; m.layers.enable(CAST); } });
          scene.fog = null; R.setRenderTarget(shadT); R.render(scene, shadCam); for (const [m, a] of was) m.material = a;
        }
        scene.fog = null; camera.layers.set(0); R.setRenderTarget(sceneT); R.render(scene, camera);
        cam.uProjI.value.copy(camera.projectionMatrixInverse); cam.uViewI.value.copy(camera.matrixWorld); cam.uCam.value.copy(camera.position); cam.uNear.value = camera.near; cam.uFar.value = camera.far; fleckU.uPx.value = sceneT.height / (2 * Math.tan(camera.fov * Math.PI / 360));
        draw(beams, halfT); blurU.uS.value = halfT.texture; blurU.uDir.value.set(px.value.x, 0); draw(blur, halfB); blurU.uS.value = halfB.texture; blurU.uDir.value.set(0, px.value.y); draw(blur, halfT);
        downU.uFirst.value = 1; let from = sceneT; for (const m of mips) { downU.uS.value = from.texture; downU.uPx.value.set(1 / from.width, 1 / from.height); draw(down, m); from = m; downU.uFirst.value = 0; }
        R.autoClear = false; for (let i = mips.length - 1; i > 0; i--) { downU.uS.value = mips[i].texture; downU.uPx.value.set(1 / mips[i].width, 1 / mips[i].height); draw(up, mips[i - 1]); }
        R.autoClear = true; draw(last, null); // and its depths with it, so what's drawn next goes behind the ground where it should
        R.autoClear = false; scene.fog = fog; scene.background = null; camera.layers.set(OVER); R.render(scene, camera);
        camera.layers.mask = mask; R.autoClear = ac; scene.background = bg; R.setClearColor(cc, ca);
      },
      dispose() { drop(); if (shadT) { shadT.depthTexture.dispose(); shadT.dispose(); } for (const t of [rockT, sandT, slopeT, causT]) t.dispose(); for (const m of [...mats, slopeM, causM, beams, blur, down, up, last]) m.dispose(); for (const g of [quadG, cg, seaG, fg, sky.geometry]) g.dispose(); } };
    renderer.setRenderTarget(old); E.set(want || 'auto'); return E;
  };
})();
