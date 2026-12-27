/* Cascade Lines — meltwater puddles and the ripples in them.
 *
 * On a warm, clear day water collects on top of the snow wherever the run goes
 * flat. The puddles are scenery: the sim does not know about them, so par times
 * and stars cannot move. What is simulated is the surface - a real wave
 * equation on a 256-square grid that follows the rider, so skis leave a wake,
 * drops leave rings, and rings cross and bounce through one another. */
(function () {
  'use strict';
  const G = window.G, T = window.THREE;
  if (!T) return;

  /* full-screen pass helper, shared with post.js */
  const fs = (G.fsq = { sc: new T.Scene(), cam: new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), q: null });
  G.fsPass = function (renderer, mat, target) {
    if (!fs.q) { const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); fs.q = new T.Mesh(g, mat); fs.q.frustumCulled = false; fs.sc.add(fs.q); fs.sc.autoUpdate = false; }
    fs.q.material = mat; const sa = renderer.shadowMap.autoUpdate, old = renderer.getRenderTarget(); renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(target || null); renderer.render(fs.sc, fs.cam); renderer.setRenderTarget(old); renderer.shadowMap.autoUpdate = sa;
  };
  G.fsVert = 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  G.canFloat = (r) => { if (r._cf == null) r._cf = !!(r.capabilities.isWebGL2 && (r.extensions.get('EXT_color_buffer_float') || r.extensions.get('EXT_color_buffer_half_float'))); return r._cf; };

  const RES = 256, WIN = 20, MAXD = 10;           /* cells, metres across, drops per step */
  G.Puddles = class {
    constructor(world) {
      this.world = world; this.list = []; const run = world.run, sky = world.sky;
      this.ok = false; this.drops = []; this.acc = 0;
      /* frozen at night and at dawn, buried when it is really snowing */
      if (world.q === 'low' || !/midday|dusk/.test(sky.timeKey) || !/clear|light/.test(sky.wxKey) || !G.canFloat(world.renderer)) return;
      const rnd = G.rng(run.seed ^ 0x9a7e), cand = [], h = (s, x) => run.gridH(s, x);
      for (let s = 14; s < run.L - 14; s += 3) {
        const hw = run.hwAt(s); if (run.powAt(s) > 0.35) continue;
        for (let k = 0; k < 3; k++) {
          const x = (rnd() * 1.7 - 0.85) * hw, gs = (h(s + 3, x) - h(s - 3, x)) / 6, gx = (h(s, x + 3) - h(s, x - 3)) / 6, sl = Math.hypot(gs, gx);
          /* water sits in dips, so a hollow counts as flatter than it is */
          const dip = (h(s + 3, x) + h(s - 3, x) - 2 * h(s, x)) / 9; if (sl > 0.2) continue;
          if (run.kickers.some((q) => s > q.sa - 6 && s < q.sa + q.len + 6 && Math.abs(x - q.x) < q.w * 0.5 + q.side + 4)) continue;
          if (run.rails.some((q) => s > q.s0 - 5 && s < q.s1 + 5 && Math.abs(x - q.x) < 4)) continue;
          cand.push({ s, x, c: sl - dip * 1.5 + rnd() * 0.05 });
        }
      }
      cand.sort((a, b) => a.c - b.c);
      const want = Math.min(30, Math.max(3, Math.round(run.L / 45)));
      for (const c of cand) { if (this.list.length >= want) break; if (this.list.some((p) => Math.abs(p.s - c.s) < 13 && Math.abs(p.x - c.x) < 9)) continue; this.list.push({ s: c.s, x: c.x, rs: 2.2 + rnd() * 2.6, rx: 1.5 + rnd() * 2.1, seed: rnd() * 50 }); }
      if (!this.list.length) return;
      this.ok = true; this.build(); this.buildSim();
    }
    build() {
      const run = this.world.run, N = 14, pos = [], uv = [], sd = [], idx = [], v = new T.Vector3();
      for (const p of this.list) {
        const b = pos.length / 3; run.toWorld(p.s, p.x, run.gridH(p.s, p.x), v); p.X = v.x; p.Y = v.y; p.Z = v.z;
        for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
          const a = (j / N) * 2.6 - 1.3, c = (i / N) * 2.6 - 1.3, s = p.s + c * p.rs, x = p.x + a * p.rx;
          run.toWorld(s, x, run.gridH(s, x) + 0.045, v); pos.push(v.x, v.y, v.z); uv.push(a, c); sd.push(p.seed);
          if (i < N && j < N) { const q = b + i * (N + 1) + j; idx.push(q, q + 1, q + N + 2, q, q + N + 2, q + N + 1); }
        }
      }
      const g = (this.geo = new T.BufferGeometry()); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setAttribute('aSeed', new T.Float32BufferAttribute(sd, 1)); g.setIndex(idx);
      const sky = this.world.sky, C = (h) => ({ value: new T.Color(h) });
      this.mat = new T.ShaderMaterial({
        transparent: true, depthWrite: false, fog: true, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
        uniforms: Object.assign(T.UniformsUtils.clone(T.UniformsLib.fog), { uRip: { value: null }, uWin: { value: new T.Vector4(0, 0, WIN, 0) }, uSun: G.sunU.uSun, uSunCol: G.sunU.uSunCol, uTime: G.sunU.uTime, uTop: C(sky.top), uHor: C(sky.hor), uTree: { value: this.world.run.trees.length ? 1 : 0 }, uAmb: { value: Math.min(1, sky.hemiI * 0.7 + sky.sunI * 0.5) } }),
        vertexShader: `attribute float aSeed; varying vec2 vUv; varying vec3 vW; varying float vS;
          #include <fog_pars_vertex>
          void main(){ vUv = uv; vW = position; vS = aSeed; vec4 mvPosition = viewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
          }`,
        fragmentShader: `varying vec2 vUv; varying vec3 vW; varying float vS; uniform sampler2D uRip; uniform vec4 uWin; uniform vec3 uSun, uSunCol, uTop, uHor; uniform float uTime, uTree, uAmb;
          #include <fog_pars_fragment>
          float H(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float N(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(H(i),H(i+vec2(1,0)),f.x),mix(H(i+vec2(0,1)),H(i+vec2(1,1)),f.x),f.y); }
          void main(){
            float e = length(vUv) + (N(vW.xz * 0.9 + vS) - 0.5) * 0.55 + (N(vW.xz * 3.1 + vS) - 0.5) * 0.18;
            if (e > 1.12) discard;
            float water = smoothstep(0.93, 0.86, e), deep = smoothstep(0.93, 0.35, e);
            vec2 r = (vW.xz - uWin.xy) / uWin.z + 0.5, px = vec2(${(1 / RES).toFixed(6)}, 0.0); float lap = 0.0; vec2 d = vec2(0.0);
            if (uWin.w > 0.5 && all(greaterThan(r, vec2(0.02))) && all(lessThan(r, vec2(0.98)))) {
              float a = texture2D(uRip, r - px.xy).r, b = texture2D(uRip, r + px.xy).r, c = texture2D(uRip, r - px.yx).r, f = texture2D(uRip, r + px.yx).r, m = texture2D(uRip, r).r;
              float edge = smoothstep(0.02, 0.1, min(min(r.x, r.y), min(1.0 - r.x, 1.0 - r.y)));
              d = vec2(b - a, f - c) * 3.4 * edge; lap = (a + b + c + f - 4.0 * m) * edge;
            }
            /* a breath of wind on it when nothing else is happening */
            vec2 w = vW.xz * 5.0 + uTime * vec2(0.7, 0.4); d += (vec2(N(w), N(w + 9.0)) - 0.5) * 0.035;
            vec3 n = normalize(vec3(-d.x, 1.0, -d.y)), V = normalize(cameraPosition - vW), R = reflect(-V, n); R.y = abs(R.y);
            vec3 sky = mix(uHor, uTop, pow(clamp(R.y, 0.0, 1.0), 0.55));
            float az = atan(R.x, R.z) * 14.0, wood = uTree * smoothstep(0.03, 0.0, R.y - 0.10 - 0.10 * N(vec2(az, 2.0)) - 0.05 * N(vec2(az * 4.0, 5.0)));
            sky = mix(sky, vec3(0.09, 0.15, 0.15) * (0.5 + uAmb), wood * 0.8);
            float F = 0.04 + 0.96 * pow(1.0 - max(dot(n, V), 0.0), 4.0);
            vec3 body = mix(vec3(0.62, 0.76, 0.84), vec3(0.17, 0.36, 0.47), deep) * uAmb;
            body += uSunCol * clamp(-lap * 9.0, 0.0, 0.5) * 0.6;             /* light focused by the ripples */
            vec3 col = mix(body, sky, clamp(F * 1.15 + 0.12, 0.0, 1.0));
            float s = max(dot(R, uSun), 0.0); col += uSunCol * (pow(s, 900.0) * 5.0 + pow(s, 60.0) * 0.16) * (1.0 - wood);
            /* wet, grey slush round the shore */
            col = mix(vec3(0.58, 0.68, 0.78) * uAmb, col, water);
            gl_FragColor = vec4(col, mix(0.5 * smoothstep(1.12, 0.95, e), mix(0.8, 0.94, deep), water));
            #include <fog_fragment>
          }`,
      });
      this.mesh = new T.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 1; this.world.scene.add(this.mesh);
    }
    buildSim() {
      const o = { type: T.HalfFloatType, format: T.RGBAFormat, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false };
      this.rt = [new T.WebGLRenderTarget(RES, RES, o), new T.WebGLRenderTarget(RES, RES, o)];
      this.sim = new T.ShaderMaterial({
        depthTest: false, depthWrite: false, uniforms: { uT: { value: null }, uOff: { value: new T.Vector2() }, uN: { value: 0 }, uD: { value: Array.from({ length: MAXD }, () => new T.Vector4()) } }, vertexShader: G.fsVert,
        /* height in r, last height in g. Each cell heads for the mean of its
           neighbours and overshoots: that is the whole wave equation. */
        fragmentShader: `varying vec2 vUv; uniform sampler2D uT; uniform vec2 uOff; uniform int uN; uniform vec4 uD[${MAXD}];
          void main(){ vec2 u = vUv + uOff, p = vec2(${(1 / RES).toFixed(6)}, 0.0); vec4 c = texture2D(uT, u);
            if (any(lessThan(u, vec2(0.0))) || any(greaterThan(u, vec2(1.0)))) { gl_FragColor = vec4(0.0); return; }
            float s = texture2D(uT, u + p.xy).r + texture2D(uT, u - p.xy).r + texture2D(uT, u + p.yx).r + texture2D(uT, u - p.yx).r;
            float h = (s * 0.5 - c.g) * 0.982;
            for (int i = 0; i < ${MAXD}; i++) { if (i >= uN) break; float d = length((vUv - uD[i].xy) * ${WIN.toFixed(1)}) / uD[i].z; if (d < 1.0) h += uD[i].w * (0.5 + 0.5 * cos(d * 3.14159)) * (1.0 - 1.6 * d * d); }
            gl_FragColor = vec4(clamp(h, -1.5, 1.5), c.r, 0.0, 1.0); }`,
      });
      this.cx = 1e9; this.cz = 1e9; this.k = 0;
    }
    /* metres in the world; r radius, a height */
    drop(X, Z, r, a) { if (this.ok && this.drops.length < 60) this.drops.push([X, Z, r, a]); }
    /* which puddle, if any, this point of the run is in */
    at(s, x) {
      for (const p of this.list) { const a = (s - p.s) / p.rs, b = (x - p.x) / p.rx; if (a * a + b * b < 0.8) return p; }
      return null;
    }
    update(dt, pos) {
      if (!this.ok) return;
      let near = null; for (const p of this.list) { const d = Math.hypot(p.X - pos.x, p.Z - pos.z); if (d < 34 && (!near || d < near.d)) near = { d, p }; }
      this.mat.uniforms.uWin.value.w = near ? 1 : 0;
      if (!near) { this.drops.length = 0; this.cx = 1e9; return; }
      /* drips off the trees and thawing edges keep them alive */
      if (Math.random() < dt * 5) { const p = near.p, a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * 0.8; this.drop(p.X + Math.cos(a) * r * p.rx, p.Z + Math.sin(a) * r * p.rx, 0.16, 0.35); }
      const ren = this.world.renderer, cell = WIN / RES, U = this.sim.uniforms;
      let ox = 0, oz = 0; const nx = Math.round(pos.x / cell) * cell, nz = Math.round(pos.z / cell) * cell;
      if (this.cx > 1e8) { ox = oz = 9; } else { ox = (nx - this.cx) / WIN; oz = (nz - this.cz) / WIN; }
      this.acc = Math.min(this.acc + dt, 0.07); let first = true;
      while (this.acc >= 1 / 60) {
        this.acc -= 1 / 60;
        if (first) { this.cx = nx; this.cz = nz; U.uOff.value.set(ox, oz); first = false; } else U.uOff.value.set(0, 0);
        const n = Math.min(MAXD, this.drops.length); U.uN.value = n;
        for (let i = 0; i < n; i++) { const d = this.drops.shift(); U.uD.value[i].set((d[0] - this.cx) / WIN + 0.5, (d[1] - this.cz) / WIN + 0.5, d[2], d[3]); }
        U.uT.value = this.rt[this.k].texture; this.k ^= 1; G.fsPass(ren, this.sim, this.rt[this.k]);
      }
      this.mat.uniforms.uRip.value = this.rt[this.k].texture; this.mat.uniforms.uWin.value.set(this.cx, this.cz, WIN, 1);
    }
    dispose() { if (!this.ok) return; this.geo.dispose(); this.mat.dispose(); this.sim.dispose(); this.rt.forEach((r) => r.dispose()); }
  };
})();
