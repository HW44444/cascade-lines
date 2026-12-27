/* Cascade Lines — fire, and everything done to the picture after it is drawn:
 * volumetric smoke, sunbeams, heat haze and per-object motion blur.
 *
 * Frame order:  scene -> (velocity of moving things) -> (smoke + sunbeams, half
 * size) -> one combine pass to the screen. Only the "ultra" setting runs any of
 * it; "high" and "low" draw straight to the canvas as they always did. */
(function () {
  'use strict';
  const G = window.G, T = window.THREE;
  if (!T) return;

  /* ---------------- fire ---------------- */
  const FIRE_FS = `varying vec2 vUv; uniform float uTime, uSeed, uPow;
    float H(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float N(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(H(i),H(i+vec2(1,0)),f.x),mix(H(i+vec2(0,1)),H(i+vec2(1,1)),f.x),f.y); }
    void main(){
      vec2 p = vec2(vUv.x * 2.0 - 1.0, vUv.y); float t = uTime * 2.4 + uSeed;
      p.x += (N(vec2(p.x * 2.0 + uSeed, p.y * 3.0 - t * 1.3)) - 0.5) * 0.9 * p.y;
      float n = N(vec2(p.x * 3.2 + uSeed, p.y * 3.4 - t * 1.6)) * 0.6 + N(vec2(p.x * 7.0, p.y * 7.0 - t * 2.9)) * 0.4;
      float shape = 1.0 - smoothstep(0.0, 1.0, abs(p.x) / (0.72 * (1.0 - p.y * 0.75) + 0.02));
      float f = shape * (1.25 - p.y * 1.25) * (0.45 + n * 1.25) * smoothstep(0.0, 0.07, p.y);
      f = smoothstep(0.24, 0.95, f) * uPow;
      vec3 c = mix(vec3(0.9, 0.16, 0.02), vec3(1.0, 0.55, 0.1), smoothstep(0.1, 0.55, f)); c = mix(c, vec3(1.0, 0.92, 0.62), smoothstep(0.55, 0.95, f));
      gl_FragColor = vec4(c * min(1.0, f * 1.9), f * 0.55);
    }`;
  const fireMat = () => new T.ShaderMaterial({ uniforms: { uTime: G.sunU.uTime, uSeed: { value: Math.random() * 40 }, uPow: { value: 1 } }, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: FIRE_FS, transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor });
  /* an iron basket on legs with a fire in it; turned to the camera each frame */
  G.Fire = class {
    constructor(world, p, k) {
      const g = (this.g = new T.Group()); g.position.copy(p);
      const iron = world.own(new T.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.6, metalness: 0.6 })), ember = world.own(new T.MeshBasicMaterial({ color: 0xff6a1e }));
      const add = (geo, m, y) => { const o = new T.Mesh(world.own(geo), m); o.position.y = y; o.castShadow = m === iron; g.add(o); return o; };
      add(new T.CylinderGeometry(0.42, 0.28, 0.42, 12, 1, true), iron, 0.95).material.side = T.DoubleSide; add(new T.CylinderGeometry(0.38, 0.38, 0.05, 12), ember, 1.04); add(new T.CylinderGeometry(0.05, 0.07, 0.95, 8), iron, 0.36); add(new T.CylinderGeometry(0.34, 0.38, 0.08, 12), iron, -0.02);
      const fg = world.own(new T.PlaneGeometry(1.15 * k, 1.9 * k)); fg.translate(0, 0.95 * k, 0); this.f = new T.Mesh(fg, world.own(fireMat())); this.f.position.y = 0.98; this.f.renderOrder = 3; g.add(this.f);
      world.scene.add(g); this.heat = { p: new T.Vector3(p.x, p.y + 1.1, p.z), r: 0.75 * k, h: 3.2 * k, a: 1 };
    }
    face(cam) { this.f.rotation.y = Math.atan2(cam.position.x - this.g.position.x, cam.position.z - this.g.position.z); }
  };

  /* Two jets of flame off the ski tails while boosting: crossed sheets, so they
     hold up from the chase camera and from the side. */
  G.makeJet = function (world) {
    const g = new T.Group(), ms = [];
    for (const x of [-0.14, 0.14]) for (const roll of [0.6, -0.6]) {
      const q = world.own(new T.PlaneGeometry(0.42, 1.5)); q.translate(0, 0.75, 0); q.rotateX(Math.PI / 2 - 0.12); q.rotateZ(roll);
      const m = world.own(fireMat()), o = new T.Mesh(q, m); o.position.set(x, 0.02, 0.72); o.frustumCulled = false; o.renderOrder = 3; g.add(o); ms.push([o, m]);
    }
    g.visible = false; g.userData.pow = (k) => ms.forEach(([o, m], i) => { m.uniforms.uPow.value = k; o.scale.z = 0.5 + 0.5 * k + 0.12 * Math.sin(G.sunU.uTime.value * 40 + i * 2); });
    world.scene.add(g); return g;
  };

  /* ---------------- smoke puffs (positions only; drawn in the shader) ---------------- */
  const MAXP = 26;
  G.Smoke = class {
    constructor() { this.l = []; this.d = 0; }
    add(x, y, z, vx, vy, vz, r, grow, life, dens, heat) { if (this.l.length >= MAXP) this.l.shift(); this.l.push({ p: new T.Vector3(x, y, z), v: new T.Vector3(vx, vy, vz), r, grow, life, t: 0, dens, heat: heat || 0, seed: Math.random() * 60 }); }
    update(dt, wind) {
      const w = wind || { x: 0, z: 0 };
      for (let i = this.l.length - 1; i >= 0; i--) {
        const q = this.l[i]; q.t += dt; if (q.t > q.life) { this.l.splice(i, 1); continue; }
        const k = Math.exp(-2.6 * dt); q.v.x = w.x * 0.35 + (q.v.x - w.x * 0.35) * k; q.v.z = w.z * 0.35 + (q.v.z - w.z * 0.35) * k; q.v.y = q.heat * 0.9 + (q.v.y - q.heat * 0.9) * k;
        q.p.addScaledVector(q.v, dt); q.r += q.grow * dt * Math.exp(-q.t * 1.3);
      }
    }
  };

  const NOISE = `float h3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }`;
  const VOL_FS = `
    #include <packing>
    varying vec2 vUv; uniform sampler2D uCol, uDepth, uS0, uS1, uS2; uniform mat4 uInv, uM0, uM1, uM2; uniform vec3 uCam, uSun, uSunCol, uAmb; uniform float uTime, uBeam, uFrame; uniform int uN; uniform vec4 uP[${MAXP}], uQ[${MAXP}];
    ${NOISE}
    float tap(sampler2D m, vec3 c, float b){ return step(c.z - b, unpackRGBAToDepth(texture2D(m, c.xy))); }
    float inside(vec3 c){ vec3 d = abs(c - 0.5); return step(max(d.x, max(d.y, d.z)), 0.49); }
    float lit(vec3 p){
      vec3 c = (uM0 * vec4(p, 1.0)).xyz; if (inside(c) > 0.5) return tap(uS0, c, 0.0005);
      c = (uM1 * vec4(p, 1.0)).xyz; if (inside(c) > 0.5) return tap(uS1, c, 0.0007);
      c = (uM2 * vec4(p, 1.0)).xyz; if (inside(c) > 0.5) return tap(uS2, c, 0.001);
      return 1.0;
    }
    float hg(float c, float g){ return (1.0 - g*g) / pow(1.0 + g*g - 2.0*g*c, 1.5); }
    void main(){
      float z = texture2D(uDepth, vUv).x; vec4 w = uInv * vec4(vec3(vUv, z) * 2.0 - 1.0, 1.0); w.xyz /= w.w;
      vec3 rd = w.xyz - uCam; float far = length(rd); rd /= far;
      float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy + uFrame * 5.588, vec2(0.06711056, 0.00583715)))), mu = dot(rd, uSun);
      /* Sunbeams: walk out along the view, and at each step ask the shadow maps
         whether the sun gets there. Ice crystals scatter mostly forward, so
         beams only show looking toward the light. */
      vec3 beam = vec3(0.0);
      if (uBeam > 0.0) {
        float end = min(far, 110.0), s = 0.0, ph = min(hg(mu, 0.72), 5.0) * 0.0021 + 0.0004; const int N = 22;
        for (int i = 0; i < N; i++) {
          float a = (float(i) + j) / float(N), t = end * a * a, dt = end * 2.0 * a / float(N); vec3 p = uCam + rd * t;
          s += (lit(p) * 1.45 - 0.45) * dt * (0.55 + 0.9 * n3(p * 0.16 + vec3(uTime * 0.12, 0.0, uTime * 0.05))) * exp(-t * 0.016);
        }
        /* snow is already near white: add the beam like light on film, not like arithmetic */
        beam = uSunCol * max(s, 0.0) * ph * uBeam * (1.0 - 0.6 * min(texture2D(uCol, vUv).rgb, 1.0));
      }
      /* Smoke: each puff is a ball of noise. Nearest first, so what is in front
         hides what is behind; light reaching a point is dimmed by however much
         of the ball lies between it and the sun. */
      float T = 1.0; vec3 L = vec3(0.0); float ph2 = 0.55 + min(hg(mu, 0.55), 2.2) * 0.45;
      for (int i = 0; i < ${MAXP}; i++) {
        if (i >= uN || T < 0.03) break;
        vec3 o = uCam - uP[i].xyz; float R = uP[i].w, b = dot(o, rd), c = dot(o, o) - R * R, q = b * b - c; if (q <= 0.0) continue; q = sqrt(q);
        float t0 = max(-b - q, 0.0), t1 = min(-b + q, far); if (t1 <= t0) continue;
        float st = (t1 - t0) / 5.0, vis = lit(uP[i].xyz + uSun * R * 0.4) * 0.8 + 0.2;
        for (int k = 0; k < 5; k++) {
          vec3 p = uCam + rd * (t0 + (float(k) + j) * st), e = (p - uP[i].xyz) / R; float r2 = dot(e, e);
          float n = n3(p * (1.7 / R + 1.2) + uQ[i].z - vec3(0.0, uTime * 0.7, 0.0)) * 0.6 + n3(p * (4.2 / R + 2.5) + uQ[i].z) * 0.4;
          float d = max(0.0, (1.0 - r2) * 1.5 - (1.0 - n) * 1.35) * uQ[i].x; if (d <= 0.001) continue;
          float es = dot(e, uSun), sd = (-es + sqrt(max(0.0, es * es + 1.0 - r2))) * R;
          vec3 sun = uSunCol * exp(-sd * uQ[i].x * mix(0.16, 0.55, uQ[i].y)) * vis * ph2, alb = mix(vec3(0.97, 0.98, 1.0), vec3(0.58, 0.56, 0.56), uQ[i].y);
          vec3 glow = vec3(1.0, 0.42, 0.1) * uQ[i].y * uQ[i].w * 1.1;
          float a = 1.0 - exp(-d * st); L += T * a * (alb * (sun * 0.8 + uAmb) * mix(1.12, 1.0, uQ[i].y) + glow); T *= 1.0 - a;
        }
      }
      gl_FragColor = vec4(L + beam * T, T);
    }`;
  const MIX_FS = `
    varying vec2 vUv; uniform sampler2D uCol, uDepth, uVel, uVol; uniform vec2 uPx; uniform mat4 uInv, uPrev; uniform vec3 uCam; uniform float uShut, uTime, uNear, uFar; uniform int uH; uniform vec4 uHeat[6], uHeat2[6];
    float lin(float z){ return uNear * uFar / (uFar - z * (uFar - uNear)); }
    float H(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float N(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(H(i),H(i+vec2(1,0)),f.x),mix(H(i+vec2(0,1)),H(i+vec2(1,1)),f.x),f.y); }
    void main(){
      vec2 uv = vUv; float z = texture2D(uDepth, uv).x, dl = lin(z);
      /* Heat haze: hot air has a lower index than cold, so what is seen through
         it wobbles. Only what is BEHIND the heat - depth decides. */
      vec2 off = vec2(0.0);
      for (int i = 0; i < 6; i++) {
        if (i >= uH) break; vec4 a = uHeat[i], b = uHeat2[i]; if (dl < a.z - 0.4) continue;
        vec2 d = (uv - a.xy) / b.xy; if (abs(d.x) > 1.6 || d.y < -0.2 || d.y > 1.1) continue;
        float m = exp(-d.x * d.x * 2.6) * smoothstep(-0.15, 0.12, d.y) * (1.0 - smoothstep(0.35, 1.05, d.y)) * a.w;
        vec2 q = vec2(d.x * 3.2, d.y * 5.5 - uTime * 2.6) + b.z;
        off += (vec2(N(q), N(q + 17.3)) - 0.5 + (vec2(N(q * 2.3), N(q * 2.3 + 5.1)) - 0.5) * 0.5) * m * b.x * 0.13;
      }
      { float l = length(off); off *= min(1.0, 0.007 / max(l, 1e-6)); if (texture2D(uVel, uv).b > 0.75) off = vec2(0.0); }
      if (dot(off, off) > 1e-9) { vec2 u2 = clamp(uv + off, uPx, 1.0 - uPx); if (texture2D(uVel, u2).b < 0.75) { uv = u2; z = texture2D(uDepth, uv).x; } }
      /* Motion blur, per object. Still things are blurred by how the camera
         moved; things that move on their own by how THEY moved; and the rider,
         whom the camera is panning with, stays sharp. */
      vec4 v = texture2D(uVel, uv); vec3 col = texture2D(uCol, uv).rgb;
      if (uShut > 0.0 && v.b < 0.75) {
        vec2 mv;
        if (v.b > 0.25) mv = v.rg; else { vec4 w = uInv * vec4(vec3(uv, z) * 2.0 - 1.0, 1.0); vec4 p = uPrev * vec4(w.xyz / w.w, 1.0); mv = uv - (p.xy / p.w * 0.5 + 0.5); }
        mv *= uShut; float l = length(mv); mv *= min(1.0, 0.035 / max(l, 1e-6));
        if (l > uPx.x) {
          float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5, ws = 1.0; vec3 s = col;
          for (int i = 0; i < 9; i++) {
            vec2 u = clamp(uv + mv * ((float(i) + 0.5 + j) / 9.0 - 0.5), uPx, 1.0 - uPx); float m = texture2D(uVel, u).b;
            float w = m > 0.75 ? 0.0 : 1.0; s += texture2D(uCol, u).rgb * w; ws += w;
          }
          col = s / ws;
        }
      }
      /* smoke and beams were drawn half size: average, but not across an edge */
      vec4 vol = vec4(0.0); float vw = 0.0;
      for (int i = 0; i < 9; i++) { vec2 u = vUv + vec2(float(i - (i / 3) * 3) - 1.0, float(i / 3) - 1.0) * uPx * 2.0; float w = 1.0 / (0.02 + abs(lin(texture2D(uDepth, u).x) - dl) / dl); vol += texture2D(uVol, u) * w; vw += w; }
      vol /= vw;
      /* the plume trails between the rider and the chase camera: thin it over the
         rider, who has to be readable at all times */
      if (v.b > 0.75) vol = mix(vol, vec4(vol.rgb * 0.25, 1.0), 0.75);
      col *= vol.a; col += vol.rgb;
      gl_FragColor = vec4(col + (H(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
    }`;

  /* ---------------- velocity of the things that move ----------------
     r,g: how far this point travelled across the screen since the last frame.
     b: 0.5 for a moving thing, 1 for the player. */
  const VEL_FS = `varying vec4 vNow, vWas; uniform sampler2D uDepth; uniform vec2 uPx; uniform float uId, uNear, uFar;
    float lin(float z){ return uNear * uFar / (uFar - z * (uFar - uNear)); }
    void main(){ float a = lin(texture2D(uDepth, gl_FragCoord.xy * uPx).x), b = lin(gl_FragCoord.z); if (b > a * 1.01 + 0.06) discard;
      gl_FragColor = vec4((vNow.xy / vNow.w - vWas.xy / vWas.w) * 0.5, uId, 1.0); }`;
  function velMat(skin, inst) {
    return new T.ShaderMaterial({
      skinning: skin, side: T.DoubleSide, uniforms: { uDepth: { value: null }, uPx: { value: new T.Vector2() }, uId: { value: 0.5 }, uNear: { value: 0.3 }, uFar: { value: 1 }, uPV: { value: new T.Matrix4() }, uVP: { value: new T.Matrix4() }, uPM: { value: new T.Matrix4() }, uStep: { value: 0 } },
      vertexShader: `#include <common>\n#include <skinning_pars_vertex>\nvarying vec4 vNow, vWas; uniform mat4 uPV, uVP, uPM; uniform float uStep;
        void main(){ vec3 transformed = position;
          #include <skinbase_vertex>
          #include <skinning_vertex>
          vec4 p = vec4(transformed, 1.0);
          ${inst ? 'p = instanceMatrix * p; vWas = uPV * vec4(p.xyz + normalize(instanceMatrix[2].xyz) * uStep, 1.0); p = vec4(p.xyz, 1.0);' : 'vWas = uPV * uPM * p; p = modelMatrix * p;'}
          vNow = uVP * p; gl_Position = vNow; }`, fragmentShader: VEL_FS,
    });
  }

  G.Post = class {
    constructor(renderer) {
      this.r = renderer; this.ok = G.canFloat(renderer); this.f = 0; this.prevVP = new T.Matrix4(); this.vp = new T.Matrix4(); this.inv = new T.Matrix4(); this.camWas = new T.Vector3(1e9, 0, 0); this.smoke = new G.Smoke();
      const m = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)'); this.calm = !!(m && m.matches);
      if (!this.ok) return;
      this.black = new T.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, T.RGBAFormat); this.black.needsUpdate = true;
      const v4 = (n) => Array.from({ length: n }, () => new T.Vector4()), S = (fs, u) => new T.ShaderMaterial({ vertexShader: G.fsVert, fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false });
      const m4 = () => ({ value: new T.Matrix4() }), tx = () => ({ value: null });
      this.vol = S(VOL_FS, { uCol: tx(), uDepth: tx(), uS0: tx(), uS1: tx(), uS2: tx(), uInv: { value: this.inv }, uM0: m4(), uM1: m4(), uM2: m4(), uCam: { value: new T.Vector3() }, uSun: G.sunU.uSun, uSunCol: { value: new T.Color() }, uAmb: { value: new T.Color() }, uTime: { value: 0 }, uBeam: { value: 0 }, uFrame: { value: 0 }, uN: { value: 0 }, uP: { value: v4(MAXP) }, uQ: { value: v4(MAXP) } });
      this.mix = S(MIX_FS, { uCol: tx(), uDepth: tx(), uVel: tx(), uVol: tx(), uPx: { value: new T.Vector2() }, uInv: { value: this.inv }, uPrev: { value: this.prevVP }, uCam: { value: new T.Vector3() }, uShut: { value: 0 }, uTime: { value: 0 }, uNear: { value: 0.3 }, uFar: { value: 1 }, uH: { value: 0 }, uHeat: { value: v4(6) }, uHeat2: { value: v4(6) } });
      this.vm = { plain: velMat(false, false), skin: velMat(true, false), inst: velMat(false, true) }; this.was = new WeakMap(); this.velCam = null;
    }
    resize() {
      if (!this.ok) return;
      const s = this.r.getDrawingBufferSize(new T.Vector2()), w = Math.max(2, s.x), h = Math.max(2, s.y); if (this.w === w && this.h === h) return; this.free(); this.w = w; this.h = h;
      const o = { minFilter: T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBAFormat, stencilBuffer: false };
      this.scene = new T.WebGLMultisampleRenderTarget(w, h, o); this.scene.samples = 4; this.scene.depthTexture = new T.DepthTexture(w, h, T.UnsignedIntType);
      const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2), hf = Object.assign({}, o, { type: T.HalfFloatType });
      this.vel = new T.WebGLRenderTarget(hw, hh, Object.assign({}, hf, { minFilter: T.NearestFilter, magFilter: T.NearestFilter })); this.volRT = new T.WebGLRenderTarget(hw, hh, Object.assign({}, hf, { depthBuffer: false }));
    }
    free() { if (this.scene) { this.scene.depthTexture.dispose(); this.scene.dispose(); this.vel.dispose(); this.volRT.dispose(); this.scene = null; this.w = 0; } }
    /* draw only `movers`, each with a material that writes how far it went */
    velocity(world, camera, movers) {
      const r = this.r, sc = world.scene, C = this.velCam || (this.velCam = new T.PerspectiveCamera()); C.copy(camera, false); C.matrixWorld.copy(camera.matrixWorld); C.layers.set(3); C.parent = null; C.matrixAutoUpdate = false;
      const put = [], bg = sc.background;
      for (const k in this.vm) { const u = this.vm[k].uniforms; u.uDepth.value = this.scene.depthTexture; u.uPx.value.set(1 / this.vel.width, 1 / this.vel.height); u.uNear.value = camera.near; u.uFar.value = camera.far; u.uPV.value.copy(this.prevVP); u.uVP.value.copy(this.vp); }
      for (const mv of movers) mv.obj.traverse((o) => {
        if (!o.isMesh || !o.material || Array.isArray(o.material) && !o.isSkinnedMesh || !o.visible) return;
        const inst = o.isInstancedMesh, mat = inst ? this.vm.inst : o.isSkinnedMesh ? this.vm.skin : this.vm.plain; put.push([o, o.material, o.onBeforeRender]);
        let w = this.was.get(o); if (!w) { w = o.matrixWorld.clone(); this.was.set(o, w); }
        o.layers.enable(3); o.material = mat;
        o.onBeforeRender = () => { const u = mat.uniforms; u.uPM.value.copy(w); u.uId.value = mv.id; u.uStep.value = mv.step || 0; mat.uniformsNeedUpdate = true; };
      });
      /* lights stay on this layer so three sees the same set of them in both
         passes; a changing count would rebuild every lit material each frame */
      if (this.litFor !== sc) { this.litFor = sc; sc.traverse((o) => { if (o.isLight) o.layers.enable(3); }); }
      const au = sc.autoUpdate, sa = r.shadowMap.autoUpdate, cc = r.getClearColor(new T.Color()).clone(), ca = r.getClearAlpha(); sc.autoUpdate = false; r.shadowMap.autoUpdate = false; sc.background = null; r.setClearColor(0x000000, 0);
      r.setRenderTarget(this.vel); r.clear(); if (put.length) r.render(sc, C);
      sc.autoUpdate = au; r.shadowMap.autoUpdate = sa; sc.background = bg; r.setClearColor(cc, ca);
      for (const [o, m, f] of put) { o.material = m; o.onBeforeRender = f; o.layers.disable(3); this.was.get(o).copy(o.matrixWorld); }
    }
    render(world, camera, dt, movers, heats) {
      const r = this.r; if (!this.scene) this.resize(); this.f++;
      r.setRenderTarget(this.scene); r.render(world.scene, camera);
      this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); this.inv.copy(this.vp).invert();
      const cp = _p.setFromMatrixPosition(camera.matrixWorld), jump = cp.distanceTo(this.camWas) > 4; if (jump) this.prevVP.copy(this.vp);
      this.velocity(world, camera, movers);
      /* smoke and beams */
      const V = this.vol.uniforms, sky = world.sky, L = world.cas.lights; V.uCol.value = this.scene.texture; V.uDepth.value = this.scene.depthTexture; V.uCam.value.copy(cp); V.uTime.value = world.skyU.time.value; V.uFrame.value = this.f % 8;
      L.forEach((l, i) => { V['uS' + i].value = l.shadow.map ? l.shadow.map.texture : this.black; V['uM' + i].value.copy(l.shadow.matrix); });
      V.uSunCol.value.set(sky.sun).multiplyScalar(Math.min(1, sky.sunI)); V.uAmb.value.set(sky.hemiSky).multiplyScalar(Math.min(0.8, sky.hemiI * 0.85)); if (sky.night) V.uAmb.value.addScalar(0.12);
      V.uBeam.value = sky.night ? 0 : Math.max(0.1, sky.glow) * (sky.timeKey === 'midday' ? 0.55 : 1.9);
      const P = this.smoke.l.map((q) => ({ q, d: q.p.distanceTo(cp) })).sort((a, b) => a.d - b.d); V.uN.value = P.length;
      P.forEach(({ q, d }, i) => { const k = q.t / q.life, fade = Math.min(1, q.t * 9) * (1 - k) * (1 - k) * G.smooth((d - q.r * 0.6 - 0.8) / 4.5); V.uP.value[i].set(q.p.x, q.p.y, q.p.z, q.r); V.uQ.value[i].set(q.dens * fade, q.heat, q.seed, Math.max(0, 1 - q.t * 3.5)); });
      G.fsPass(r, this.vol, this.volRT);
      /* combine */
      const M = this.mix.uniforms; M.uCol.value = this.scene.texture; M.uDepth.value = this.scene.depthTexture; M.uVel.value = this.vel.texture; M.uVol.value = this.volRT.texture; M.uPx.value.set(1 / this.w, 1 / this.h);
      M.uTime.value = V.uTime.value; M.uNear.value = camera.near; M.uFar.value = camera.far; let n = 0;
      if (!this.calm) for (const h of heats) {
        if (n >= 6) break; const v = _q.copy(h.p).applyMatrix4(camera.matrixWorldInverse), dist = -v.z; if (dist < 0.6 || dist > 90) continue;
        const f = camera.projectionMatrix.elements[5] * 0.5 / dist, a = _q.copy(h.p).project(camera);
        M.uHeat.value[n].set(a.x * 0.5 + 0.5, a.y * 0.5 + 0.5, dist, h.a); M.uHeat2.value[n].set(h.r * 2 * f / camera.aspect, h.h * f, h.r * 13.7, 0); n++;
      }
      M.uH.value = n;
      /* the shutter is a fixed length of time, so a slow machine does not smear more */
      M.uShut.value = this.calm || jump || !(dt > 0) ? 0 : Math.min(1, 0.0085 / dt);
      r.setRenderTarget(null); G.fsPass(r, this.mix, null);
      this.prevVP.copy(this.vp); this.camWas.copy(cp);
    }
  };
  const _p = new T.Vector3(), _q = new T.Vector3();
})();
