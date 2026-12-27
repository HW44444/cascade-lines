/* Cascade Lines — the skier's body.
 *
 * A real human mesh (MakeHuman, CC0) in ski kit, skinned to the joint points
 * the rig already produces. rider.js never learns about it beyond "here are
 * this frame's joints": the pose, the physics and the IK are all unchanged, so
 * the plain primitive rider is still there to fall back on. */
(function () {
  'use strict';
  const G = window.G, T = window.THREE;
  if (!T || !G.SCAN_RIDER) return;
  const D = G.SCAN_RIDER;
  let GEO = null;
  function geometry() {
    if (GEO) return GEO;
    const q = new Uint16Array(G.b64(D.pos)), p = new Float32Array(q.length), uv = new Uint16Array(G.b64(D.uv));
    for (let i = 0; i < q.length; i++) p[i] = D.lo[i % 3] + (q[i] / 65535) * (D.hi[i % 3] - D.lo[i % 3]);
    GEO = new T.BufferGeometry();
    GEO.setAttribute('position', new T.BufferAttribute(p, 3)); GEO.setAttribute('normal', new T.BufferAttribute(new Int8Array(G.b64(D.nor)), 3, true));
    GEO.setAttribute('uv', new T.BufferAttribute(uv, 2, true));
    GEO.setAttribute('skinIndex', new T.BufferAttribute(new Uint8Array(G.b64(D.si)), 4)); GEO.setAttribute('skinWeight', new T.BufferAttribute(new Uint8Array(G.b64(D.sw)), 4, true));
    GEO.setIndex(new T.BufferAttribute(new Uint16Array(G.b64(D.idx)), 1)); D.groups.forEach((g) => GEO.addGroup(g[0], g[1], g[2]));
    return GEO;
  }
  const V = (a) => new T.Vector3(a[0], a[1], a[2]);
  const _x = new T.Vector3(), _y = new T.Vector3(), _z = new T.Vector3(), _h = new T.Vector3(), _a = new T.Vector3(), _b = new T.Vector3(), _r = new T.Vector3();
  /* a bone: starts at `a`, +Y runs down the limb, +X as near `ref` as it can be */
  function frame(m, a, dir, ref) {
    _y.copy(dir).normalize(); _x.copy(ref).addScaledVector(_y, -ref.dot(_y));
    if (_x.lengthSq() < 1e-8) _x.set(1, 0, 0).addScaledVector(_y, -_y.x); _x.normalize(); _z.crossVectors(_x, _y);
    return m.makeBasis(_x, _y, _z).setPosition(a);
  }
  const R = {}; for (const k in D.rest) R[k] = V(D.rest[k]);
  const fwd = new T.Vector3(0, 0, -1), side = new T.Vector3(1, 0, 0);

  /* ---------------- hardware ---------------- */
  /* A plank with a real outline: wide shovel, narrow waist, turned-up ends. */
  function plank(len, tip, waist, tail, thick, rise, twin) {
    const n = 40, pos = [], col = [], idx = [], st = (z, w, y, c, e) => {
      for (const [x, dy, k] of [[-1, 0, 1], [-0.86, thick, 1], [-0.16, thick * 1.12, 0], [0.16, thick * 1.12, 0], [0.86, thick, 1], [1, 0, 1]]) { pos.push(x * w * 0.5, y + dy, z); const q = k ? c : e; col.push(q, q, q); }
    };
    for (let i = 0; i <= n; i++) {
      const u = i / n, z = (u - 0.5) * len, a = Math.abs(u - 0.5) * 2, front = u < 0.5, end = front ? tip : tail;
      let w = waist + (end - waist) * Math.pow(Math.min(1, a / 0.82), 1.8);
      if (a > 0.82) w *= Math.sqrt(Math.max(0.012, 1 - Math.pow((a - 0.82) / 0.18, 2.2)));
      const lift = front || twin ? rise : rise * 0.25, y = a > 0.76 ? lift * Math.pow((a - 0.76) / 0.24, 1.7) : 0;
      st(z, w, y, 1, a > 0.2 && Math.floor(a * 14) % 5 ? 0.35 : 1);
    }
    for (let i = 0; i < n; i++) { for (let k = 0; k < 5; k++) { const p = i * 6 + k, q = p + 6; idx.push(p, p + 1, q + 1, p, q + 1, q); } const p = i * 6, q = p + 6; idx.push(p, q, q + 5, p, q + 5, p + 5); }
    let g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new T.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    g = g.toNonIndexed(); g.computeVertexNormals(); return g;
  }
  /* a box with its corners worn off */
  function pebble(w, h, d, p) {
    const g = new T.SphereGeometry(1, 20, 14), a = g.attributes.position, k = p || 4;
    for (let i = 0; i < a.count; i++) { const x = a.getX(i), y = a.getY(i), z = a.getZ(i), l = Math.pow(Math.pow(Math.abs(x), k) + Math.pow(Math.abs(y), k) + Math.pow(Math.abs(z), k), 1 / k); a.setXYZ(i, (x / l) * w * 0.5, (y / l) * h * 0.5, (z / l) * d * 0.5); }
    g.computeVertexNormals(); return g;
  }
  const at = (g, x, y, z, rx) => { if (rx) g.rotateX(rx); g.translate(x, y, z); return g; };
  function bootGeo() {
    const sh = [0.09, 0.1, 0.12], cu = [0.16, 0.18, 0.21], bk = [0.75, 0.77, 0.8];
    const parts = [{ g: at(pebble(0.115, 0.1, 0.31, 3.2), 0, -0.035, -0.02), color: sh }, { g: at(pebble(0.12, 0.02, 0.32, 6), 0, -0.08, -0.02), color: cu }];
    const c = new T.CylinderGeometry(0.052, 0.056, 0.13, 14); c.scale(1, 1, 1.12); parts.push({ g: at(c, 0, 0.05, 0.012, -0.16), color: cu });
    for (const [y, z] of [[-0.005, -0.09], [0.015, -0.055], [0.055, -0.058]]) parts.push({ g: at(new T.BoxGeometry(0.075, 0.014, 0.02), 0.022, y, z, -0.3), color: bk });
    return G.mergeGeos(parts);
  }
  const bindingGeo = () => G.mergeGeos([{ g: at(pebble(0.085, 0.045, 0.09, 4), 0, 0.045, -0.17), color: [0.13, 0.14, 0.16] }, { g: at(pebble(0.075, 0.06, 0.12, 4), 0, 0.05, 0.19), color: [0.13, 0.14, 0.16] }, { g: at(new T.BoxGeometry(0.03, 0.012, 0.06), 0, 0.082, 0.21), color: [0.8, 0.2, 0.1] }]);
  const strapGeo = () => G.mergeGeos([{ g: at(pebble(0.24, 0.03, 0.13, 5), 0, 0.035, 0), color: [0.12, 0.13, 0.15] }, { g: at(pebble(0.14, 0.17, 0.035, 4), 0, 0.12, 0.09), color: [0.18, 0.2, 0.23] }]);
  const poleGeo = () => { const s = new T.CylinderGeometry(0.006, 0.0095, 0.88, 8), g = new T.CylinderGeometry(0.0165, 0.014, 0.13, 10), b = new T.CylinderGeometry(0.044, 0.02, 0.012, 14); s.translate(0, 0.03, 0); g.translate(0, -0.47, 0); b.translate(0, 0.435, 0); return G.mergeGeos([{ g: s, color: [1, 1, 1] }, { g, color: [0.08, 0.08, 0.09] }, { g: b, color: [0.1, 0.1, 0.11] }]); };

  /* ---------------- cloth ----------------
     Scanned weave for the close-up, seams and panels drawn in the garment's own
     flat space, a dusting of snow, and a flutter that grows with airspeed. */
  function cloth(skin, color, kind) {
    const c = new T.Color(color), m = new T.MeshStandardMaterial({ color: c, roughness: 0.82, metalness: 0, skinning: true, side: T.DoubleSide, normalMap: G.TEX.fabricN, normalScale: new T.Vector2(0.55, 0.55) });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uWind = skin.uWind; sh.uniforms.uTime = G.sunU.uTime;
      sh.vertexShader = 'varying vec3 vRest; uniform float uWind; uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vRest = position;
        { float loose = ${kind === 'jacket' ? 'smoothstep(0.99, 0.80, position.y) + 0.6 * smoothstep(0.26, 0.4, abs(position.x))' : 'smoothstep(0.75, 0.2, position.y)'};
          float w = sin(uTime * 31.0 + position.y * 38.0 + position.x * 21.0) * 0.6 + sin(uTime * 47.0 - position.y * 61.0 + position.z * 30.0) * 0.4;
          transformed += normal * (w * 0.007 + 0.006) * uWind * loose; }`);
      sh.fragmentShader = 'varying vec3 vRest;\n' + `float kH(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7))) * 43758.5453); }
        float kN(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(mix(kH(i),kH(i+vec3(1,0,0)),f.x),mix(kH(i+vec3(0,1,0)),kH(i+vec3(1,1,0)),f.x),f.y),mix(mix(kH(i+vec3(0,0,1)),kH(i+vec3(1,0,1)),f.x),mix(kH(i+vec3(0,1,1)),kH(i+vec3(1,1,1)),f.x),f.y),f.z); }
        ` + sh.fragmentShader.replace('#include <color_fragment>', kind === 'jacket' ? `
          float ax = abs(vRest.x), yoke = smoothstep(1.35, 1.356, vRest.y + ax * 0.22) * (1.0 - smoothstep(0.30, 0.304, ax));
          diffuseColor.rgb *= mix(1.0, 0.62, yoke);
          float seam = smoothstep(0.005, 0.002, abs(vRest.y + ax * 0.22 - 1.352)) * step(ax, 0.302);
          if (vRest.z < 0.0) { seam = max(seam, smoothstep(0.007, 0.004, ax)); vec2 pk = vec2(ax - 0.115 + (vRest.y - 0.95) * 0.25, vRest.y - 0.95); seam = max(seam, smoothstep(0.005, 0.002, abs(pk.x)) * step(abs(pk.y), 0.07)); }
          seam = max(seam, smoothstep(0.003, 0.001, abs(vRest.y - 0.81)) * step(ax, 0.25));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.07, 0.08, 0.09), seam * 0.85);
          float snowy = smoothstep(0.62, 1.0, kN(vRest * 34.0) * 0.5 + kN(vRest * 95.0) * 0.5) * smoothstep(1.0, 0.8, vRest.y) * 0.5;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.95, 1.0), snowy);` : `
          float seam = smoothstep(0.0045, 0.0015, abs(vRest.z - 0.012)) * step(0.13, abs(vRest.x));
          diffuseColor.rgb *= 1.0 - 0.5 * seam;
          float gait = smoothstep(0.24, 0.235, vRest.y); diffuseColor.rgb *= 1.0 - 0.3 * gait;
          float snowy = smoothstep(0.62, 1.1, kN(vRest * 34.0) * 0.45 + kN(vRest * 90.0) * 0.35 + 0.5 * smoothstep(0.55, 0.06, vRest.y)) * 0.75;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.95, 1.0), snowy);`);
    };
    return m;
  }

  G.Skin = class {
    constructor(rider) {
      const L = rider.look, b = rider.body; this.r = rider; this.uWind = { value: 0 }; this.mats = []; this.shiny = [];
      const own = (m) => { this.mats.push(m); return m; }, shine = (o) => { const m = own(G.paint(o)); this.shiny.push(m); return m; };
      const std = (o) => own(new T.MeshStandardMaterial(Object.assign({ roughness: 0.6, metalness: 0 }, o)));
      const mats = [own(cloth(this, L.jacket, 'jacket')), own(cloth(this, L.pants, 'pants')), std({ color: 0x1b1f24, roughness: 0.75, skinning: true, normalMap: G.TEX.fabricN }), std({ map: G.TEX.skin, roughness: 0.55, skinning: true })];
      const mesh = (this.mesh = new T.SkinnedMesh(geometry(), mats));
      mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = true; mesh.userData.shared = true;
      /* rest frames: the pose the mesh was built in */
      this.bones = D.bones.map(() => { const o = new T.Bone(); o.matrixAutoUpdate = false; mesh.add(o); return o; });
      this.i = {}; D.bones.forEach((n, i) => (this.i[n] = i));
      const M = D.bones.map(() => new T.Matrix4()), hy = D.hipY;
      M[this.i.pelvis].makeTranslation(0, hy, 0); M[this.i.torso].makeTranslation(0, hy + 0.08, 0); M[this.i.head].makeTranslation(0, hy + 0.08 + 0.69, 0);
      for (const s of ['L', 'R']) {
        frame(M[this.i['thigh' + s]], R['hip' + s], _a.copy(R['knee' + s]).sub(R['hip' + s]), side); frame(M[this.i['shin' + s]], R['knee' + s], _a.copy(R['ank' + s]).sub(R['knee' + s]), side);
        const u = _b.copy(R['hand' + s]).sub(R['sh' + s]).normalize(); _h.crossVectors(u, fwd);
        frame(M[this.i['uarm' + s]], R['sh' + s], u, _h); _h.crossVectors(u, fwd); frame(M[this.i['farm' + s]], R['elb' + s], u, _h); _h.crossVectors(u, fwd); frame(M[this.i['hand' + s]], R['hand' + s], u, _h);
        M[this.i['foot' + s]].makeTranslation(R['ank' + s].x, R['ank' + s].y, R['ank' + s].z);
      }
      mesh.bind(new T.Skeleton(this.bones, M.map((m) => m.clone().invert())), new T.Matrix4());
      b.add(mesh);

      /* the primitive body stays posed but unseen */
      const hide = (o) => { if (o.isMesh) o.visible = false; };
      [rider.thigh, rider.shin, rider.uarm, rider.farm, rider.hand, rider.boots, rider.poles || []].forEach((l) => l.forEach(hide));
      [rider.pelvis, rider.torso, rider.headG].forEach((g) => g.children.forEach(hide)); [rider.hemG, rider.cuffW[0], rider.cuffW[1], rider.cuffA[0], rider.cuffA[1]].forEach((g) => (g.visible = false));
      rider.gearG.traverse(hide);
      const add = (p, g, m) => { const o = new T.Mesh(g, m); o.castShadow = o.receiveShadow = true; p.add(o); return o; };
      const lam = std({ vertexColors: true, roughness: 0.42 });
      const top = shine({ color: L.gear, flake: 1.3, mat: { vertexColors: true } });
      if (rider.skis) rider.skis.forEach((s) => { add(s, plank(1.78, 0.122, 0.082, 0.112, 0.016, 0.12), top); add(s, bindingGeo(), lam); });
      if (rider.board) { add(rider.board, plank(1.56, 0.296, 0.252, 0.296, 0.014, 0.075, true), top); for (const z of [-0.26, 0.26]) add(rider.board, strapGeo(), lam).position.z = z; }
      /* boots and poles follow the hidden originals */
      this.boots = rider.boots.map(() => add(b, bootGeo(), lam));
      if (rider.poles) { const pm = shine({ color: L.pole || '#8d99a6', flake: 0.8, mat: { vertexColors: true } }), pg = [poleGeo(), poleGeo()]; this.poles = rider.poles.map((p, i) => add(b, pg[i], pm)); }
      /* head: real size rather than the primitive rider's 1.3x, a touch over so it still reads small */
      const h = (this.head = new T.Group()); h.position.y = 0.69; h.scale.setScalar(1.08); rider.torso.add(h);
      const lens = shine({ color: 0xff7a1c, flake: 0, mat: { metalness: 0.95, roughness: 0.12, envMapIntensity: 1.3, side: T.DoubleSide } });
      const band = std({ color: 0x15191d, roughness: 0.8, side: T.DoubleSide });
      const shell = (rx, ry, rz, th) => { const g = new T.SphereGeometry(1, 32, 20, 0, Math.PI * 2, 0, th); g.scale(rx, ry, rz); return g; };
      if (L.hat === 'beanie') {
        const wool = std({ color: L.helmet, roughness: 1, normalMap: G.TEX.fabricN, normalScale: new T.Vector2(1.6, 1.6), side: T.DoubleSide });
        add(h, shell(0.108, 0.135, 0.13, Math.PI * 0.52), wool).position.set(0, 0.022, 0.004);
        const cuff = new T.TorusGeometry(1, 0.2, 10, 30); cuff.rotateX(Math.PI / 2); cuff.scale(0.1, 0.1, 0.122); add(h, cuff, wool).position.set(0, 0.03, 0.004);
        add(h, pebble(0.06, 0.06, 0.06, 2), std({ color: L.pom || '#ffffff', roughness: 1 })).position.set(0, 0.17, 0.01);
      } else {
        const hm = shine({ color: L.helmet, flake: 1.6, stripe: L.jacket, mat: { side: T.DoubleSide } });
        /* a dome whose lower edge is cut high over the brow and low at the ears */
        /* stops short of the far pole: three leaves out triangles there, which would
           saw-tooth the edge */
        const g = new T.SphereGeometry(1, 48, 24, 0, Math.PI * 2, 0, Math.PI * 0.9), p = g.attributes.position, low = (z) => G.lerp(0.665, 0.372, G.smooth((-z - 0.12) / 0.42)) * Math.PI;
        for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z) || 1e-6, th = (Math.acos(G.clamp(y, -1, 1)) / (Math.PI * 0.9)) * low(z / r); p.setXYZ(i, (x / r) * Math.sin(th) * 0.119, Math.cos(th) * 0.136, (z / r) * Math.sin(th) * 0.146); }
        g.computeVertexNormals(); add(h, g, hm).position.set(0, 0.012, 0.006);
        for (const s of [-1, 1]) add(h, pebble(0.035, 0.085, 0.075, 3), band).position.set(s * 0.098, -0.052, 0.012);
      }
      const visor = (r, y0, y1, w) => { const g = new T.CylinderGeometry(r, r, 1, 24, 4, true, Math.PI - w, w * 2), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const v = p.getY(i) + 0.5, bulge = 1 + 0.09 * Math.sin(v * Math.PI); p.setXYZ(i, p.getX(i) * bulge * 0.94, y0 + (y1 - y0) * v, p.getZ(i) * bulge * 1.12); } g.computeVertexNormals(); return g; };
      add(h, visor(0.103, -0.022, 0.06, 1.12), band).position.y = 0; add(h, visor(0.1075, -0.014, 0.052, 1.0), lens).position.y = 0;
      const strap = new T.CylinderGeometry(1, 1, 0.032, 28, 1, true, -2.05, 4.1); strap.scale(0.122, 1, 0.15); add(h, strap, band).position.set(0, 0.022, 0.006);
      /* a stand-up collar, zipped to the chin */
      const col = new T.CylinderGeometry(0.076, 0.1, 0.085, 28, 1, true); col.scale(1, 1, 1.02); add(rider.torso, col, std({ color: new T.Color(L.jacket).multiplyScalar(0.62), roughness: 0.82, side: T.DoubleSide, normalMap: G.TEX.fabricN })).position.set(0, 0.552, -0.012);
      if (L.pack) {
        const pm = std({ color: L.pack, roughness: 0.8, normalMap: G.TEX.fabricN });
        add(rider.torso, pebble(0.29, 0.42, 0.17, 3.5), pm).position.set(0, 0.25, 0.2); add(rider.torso, pebble(0.21, 0.18, 0.07, 3.5), pm).position.set(0, 0.17, 0.28);
        for (const s of [-1, 1]) { const g = pebble(0.045, 0.34, 0.02, 4); add(rider.torso, g, band).position.set(s * 0.1, 0.32, -0.152); }
      }
      this.tmp = new T.Matrix4(); this.tm = new T.Matrix4(); this.hr = [new T.Vector3(1, 0, 0), new T.Vector3(1, 0, 0)];
    }
    update(speed) {
      const r = this.r, S = r.S, B = this.bones, I = this.i, env = G.curEnv || null;
      for (const m of this.shiny) if (m.envMap !== env) { m.envMap = env; m.needsUpdate = true; }
      this.uWind.value = G.clamp((speed - 4) / 26, 0, 1);
      B[I.pelvis].matrix.copy(r.pelvis.matrix); B[I.torso].matrix.copy(r.pelvis.matrix).multiply(r.torso.matrix);
      this.tm.copy(B[I.torso].matrix); r.headG.updateMatrix(); this.head.quaternion.copy(r.headG.quaternion);
      B[I.head].matrix.compose(r.headG.position, r.headG.quaternion, _r.set(1.08, 1.08, 1.08)).premultiply(this.tm);
      const pr = _r.setFromMatrixColumn(r.pelvis.matrix, 0).clone(), tr = new T.Vector3().setFromMatrixColumn(this.tm, 0), tf = new T.Vector3().setFromMatrixColumn(this.tm, 2).negate();
      for (let i = 0; i < 2; i++) {
        const s = i ? 'R' : 'L';
        /* legs: the knee is a hinge, so the plane of the bend fixes the roll;
           a straight leg has no plane and borrows the hips' */
        const hip = S['hip' + s], kn = S['knee' + s], an = S['ank' + s];
        _a.copy(kn).sub(hip); _b.copy(an).sub(kn); _h.crossVectors(_b, _a).multiplyScalar(1 / 0.185).addScaledVector(pr, 0.25);
        const t = B[I['thigh' + s]].matrix, sn = B[I['shin' + s]].matrix; frame(t, hip, _a, _h); frame(sn, kn, _b, _h);
        const bt = r.boots[i], fm = B[I['foot' + s]].matrix; fm.compose(an, bt.quaternion, _one);
        this.boots[i].position.copy(bt.position); this.boots[i].quaternion.copy(bt.quaternion);
        /* arms: same hinge at the elbow; the hand is rolled so its grip lies
           along the pole, and the forearm shares out the twist between them */
        const sh = S['sh' + s], el = S['elb' + s], ha = S['hand' + s];
        _a.copy(el).sub(sh); _b.copy(ha).sub(el);
        const hinge = _h.crossVectors(_a, _b).multiplyScalar(1 / 0.087); hinge.addScaledVector(tr.clone().cross(tf), 0.25);
        const el3 = hinge.clone().normalize(); frame(B[I['uarm' + s]].matrix, sh, _a, el3);
        const pole = this.poles ? new T.Vector3(0, 1, 0).applyQuaternion(r.poles[i].quaternion) : new T.Vector3(0, -1, 0.25).applyQuaternion(r.torso.quaternion);
        /* at rest the thumb side faces forward: rest -Z is the way up the pole */
        const up = pole.negate(), hx = new T.Vector3().crossVectors(_b, up).normalize(), k = this.hr[i];
        if (hx.lengthSq() < 0.5) hx.copy(k); if (this.warm) hx.lerp(k, 0.5); k.copy(hx);
        const mid = el3.clone().add(hx); if (mid.lengthSq() < 0.05) mid.copy(el3);
        frame(B[I['farm' + s]].matrix, el, _b, mid); frame(B[I['hand' + s]].matrix, ha, _b, hx);
        if (this.poles) { const p = this.poles[i], q = r.poles[i]; p.position.copy(q.position); p.quaternion.copy(q.quaternion); p.scale.copy(q.scale); p.visible = r.poleOn !== false; }
      }
      this.warm = true;
      for (const o of B) o.matrixWorldNeedsUpdate = true;
    }
    dispose() { this.mats.forEach((m) => m.dispose()); this.mesh.skeleton.dispose(); }
  };
  const _one = new T.Vector3(1, 1, 1);
})();
