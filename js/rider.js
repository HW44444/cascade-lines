/* Cascade Lines — skier / snowboarder model with a small IK rig and trick poses */
(function () {
  'use strict';
  const G = window.G, T = window.THREE;

  /* The physical rider. Rapier is 2 MB and most of a session never leaves the
     menu, so it is fetched on the first frame that actually wants a body and
     the rig carries on posing until it lands. Nothing waits on it. */
  let RAP = null, rapPending = false;
  function rapier() {
    if (RAP || rapPending) return RAP;
    rapPending = true;
    import('../vendor/rapier.js')
      .then((m) => m.init().then(() => { RAP = m; }))
      .catch((e) => { G.ragErr = String((e && e.message) || e); });
    return null;
  }
  /* Which segments are physical, and how much of their answer to take. Left on
     G so it can be turned down to nothing at runtime and compared. */
  /* The chest and head are pinned to the pose like the pelvis. Neither of
     their physical positions is ever drawn - the torso and head meshes come
     from the rig - so the only thing a free chest did was hang the arms off a
     trunk ten or twenty centimetres from the one on screen, and the arms
     visibly came loose from the body every turn. */
  /* Per-point share of the physics answer, on top of `blend`. A skier steers
     their hands through the edge change rather than letting them trail - a
     muscle doing that is feedforward, which a PD spring cannot be - so the arms
     take part of the body's answer: enough to carry weight and react to a
     landing, not enough to lag a metre behind a crossover. */
  G.ragBlendK = G.ragBlendK || { handL: 0.5, handR: 0.5, elbL: 0.6, elbR: 0.6 };
  G.rag = G.rag || { on: true, blend: 1, dyn: [
    'thighL', 'shinL', 'thighR', 'shinR',
    'uarmL', 'farmL', 'uarmR', 'farmR',
  ] };
  /* The feet stay pinned: a boot is rigid and the ski decides where it is, so
     the ankle is not a thing the body gets to have an opinion about. The
     pelvis is pinned for the same reason one level up - the run says where the
     rider is. Everything between them is free.
     The joint point each segment decides the position of: */
  const POINTOF = {
    chest: 'sh', head: 'head',
    thighL: 'kneeL', shinL: 'ankL', thighR: 'kneeR', shinR: 'ankR',
    uarmL: 'elbL', farmL: 'handL', uarmR: 'elbR', farmR: 'handR',
  };

  const Yax = new T.Vector3(0, 1, 0), ZAX = new T.Vector3(0, 0, 1);
  const PI = Math.PI, TAU = Math.PI * 2;
  const ACC_MAX = 3.5 * 9.81;
  const PLANT_T = 0.5;          /* s: one pole touch, flick to follow-through */   /* the most acceleration the body is ever told it feels */

  G.LOOKS = [
    { name: 'Patrol', jacket: '#e2341d', pants: '#16222c', helmet: '#f4f4f1', gear: '#ffc233' },
    { name: 'Glacier', jacket: '#1aa3d8', pants: '#0f2a3d', helmet: '#0f2a3d', gear: '#ff5b1f' },
    { name: 'Huckleberry', jacket: '#7442cf', pants: '#23262c', helmet: '#f0c02e', gear: '#22d3a5' },
    { name: 'Spruce', jacket: '#1f7a55', pants: '#3b2d21', helmet: '#e9e1d0', gear: '#e9e1d0' },
    { name: 'Alpenglow', jacket: '#ff7a9c', pants: '#2c304c', helmet: '#ffffff', gear: '#2c304c' },
  ];

  /* Pose targets. Hands are [x, y, z]; "face" hands are relative to the pelvis in the
     direction the chest faces, "body" hands are fixed points on the skis or board. */
  const P = (o) => Object.assign({ hipY: 0.74, hipZ: 0, tPitch: -0.36, tYaw: 0, tRoll: 0, head: 0, L: [-0.34, 0.62, -0.3], R: [0.34, 0.62, -0.3], body: false, gA: 0, gB: 0, gC: 0 }, o);
  const POSES = {
    ski: {
      /* Athletic stance: ankles and knees flexed, the trunk leaning forward at
         about the angle of the shins, hips centred over the feet, and the hands
         out in front and a little wide - where the skier can see them at the
         edge of their vision. Elbows bent near a right angle: hands about a
         third of a metre under the shoulders and forty centimetres ahead of
         them. The old targets sat 0.6 m below the shoulders, which on a 0.59 m
         arm is an arm hanging dead straight - a rag doll, not a skier. That shin-matches-back line is what coaches look
         for first; an upright chest over bent legs is a skier in the back seat. */
      ride: P({ hipY: 0.85, hipZ: 0.04, tPitch: -0.36, L: [-0.29, 0.93, -0.56], R: [0.29, 0.93, -0.56] }),
      /* A downhill tuck: back flat, hands together in front of the chin,
         elbows in, poles tucked under the arms pointing straight back. */
      tuck: P({ hipY: 0.5, tPitch: -1.02, L: [-0.1, 0.92, -0.68], R: [0.1, 0.92, -0.68] }),
      charge: P({ hipY: 0.45, tPitch: -0.72, L: [-0.3, 0.4, -0.2], R: [0.3, 0.4, -0.2] }),
      /* stopping: the chest stays facing down the hill while the skis go
         across (the counter-rotation does that), hands forward for balance */
      brake: P({ hipY: 0.72, tPitch: -0.3, L: [-0.3, 0.84, -0.4], R: [0.3, 0.84, -0.4] }),
      /* a straight air: arms relaxed out in front, not thrown up */
      air: P({ hipY: 0.6, tPitch: -0.3, L: [-0.48, 0.96, -0.44], R: [0.48, 0.96, -0.44] }),
      spin: P({ hipY: 0.5, tPitch: -0.5, L: [-0.2, 0.58, -0.26], R: [0.2, 0.58, -0.26] }),
      pop: P({ hipY: 0.87, tPitch: -0.08, L: [-0.34, 0.99, -0.06], R: [0.34, 0.99, -0.06] }),
      /* reaching forward into the landing keeps the weight over the feet;
         hands thrown back is how a landing ends on the tails */
      land: P({ hipY: 0.84, tPitch: -0.3, L: [-0.36, 0.94, -0.52], R: [0.36, 0.94, -0.52] }),
      grind: P({ hipY: 0.6, tPitch: -0.3, L: [-0.55, 0.72, 0], R: [0.55, 0.72, 0] }),
      cheer: P({ hipY: 0.8, tPitch: -0.05, L: [-0.3, 1.3, -0.05], R: [0.3, 1.3, -0.05] }),
      crash: P({ hipY: 0.42, tPitch: -0.9, L: [-0.55, 0.3, 0.2], R: [0.5, 0.75, -0.2] }),
      g1: P({ hipY: 0.42, tPitch: -0.9, tYaw: 0.45, L: [-0.52, 0.82, 0.1], R: [-0.24, 0.17, -0.32], body: true, gA: 0.3 }),
      g2: P({ hipY: 0.42, tPitch: -0.8, L: [-0.5, 0.86, -0.05], R: [0.27, 0.15, 0.0], body: true }),
      g3: P({ hipY: 0.46, tPitch: -0.15, tYaw: -0.7, L: [-0.45, 0.9, -0.2], R: [0.2, 0.24, 0.6], body: true, gB: 0.36 }),
      g4: P({ hipY: 0.42, tPitch: -0.5, tYaw: -0.55, L: [0.1, 0.18, 0.14], R: [0.52, 0.86, 0], body: true, gB: 0.2, gC: 0.5 }),
    },
    board: {
      /* Hands forward and apart. A skier carries them out in front where they
         can plant without reaching, and nothing says "standing on skis"
         rather than "skiing" faster than hands hanging by the hips. */
      ride: P({ hipY: 0.84, tPitch: -0.2, tYaw: 0.45, head: 0.8, L: [-0.5, 0.68, -0.34], R: [0.48, 0.66, -0.3] }),
      tuck: P({ hipY: 0.5, tPitch: -0.5, tYaw: 0.5, head: 0.8, L: [-0.3, 0.42, -0.2], R: [0.24, 0.42, -0.18] }),
      charge: P({ hipY: 0.44, tPitch: -0.5, tYaw: 0.4, head: 0.8, L: [-0.44, 0.46, -0.3], R: [0.44, 0.46, -0.3] }),
      brake: P({ hipY: 0.7, tPitch: 0.0, tYaw: 0.2, head: 0.7, L: [-0.54, 0.7, -0.26], R: [0.54, 0.68, -0.26] }),
      air: P({ hipY: 0.56, tPitch: -0.2, tYaw: 0.3, head: 0.7, L: [-0.54, 0.84, 0], R: [0.54, 0.8, 0] }),
      spin: P({ hipY: 0.48, tPitch: -0.36, tYaw: 0.2, head: 0.6, L: [-0.24, 0.56, -0.2], R: [0.24, 0.56, -0.2] }),
      pop: P({ hipY: 0.85, tPitch: -0.06, tYaw: 0.34, head: 0.6, L: [-0.38, 0.96, 0.04], R: [0.38, 0.94, 0.04] }),
      land: P({ hipY: 0.82, tPitch: -0.12, tYaw: 0.3, head: 0.55, L: [-0.56, 0.78, 0.06], R: [0.56, 0.76, 0.06] }),
      grind: P({ hipY: 0.58, tPitch: -0.2, tYaw: 0.2, head: 0.7, L: [-0.56, 0.74, 0], R: [0.56, 0.74, 0] }),
      cheer: P({ hipY: 0.78, tPitch: 0, tYaw: 0.7, head: 0.5, L: [-0.3, 1.28, -0.05], R: [0.3, 1.28, -0.05] }),
      crash: P({ hipY: 0.42, tPitch: -0.8, L: [-0.55, 0.3, 0.2], R: [0.5, 0.75, -0.2] }),
      g1: P({ hipY: 0.4, tPitch: -0.6, tYaw: 0.1, head: 0.7, L: [-0.2, 0.85, -0.45], R: [0.2, 0.12, 0.09], body: true, gA: 0.26 }),
      g2: P({ hipY: 0.42, tPitch: 0.05, tYaw: 0.3, head: 0.8, L: [-0.21, 0.12, -0.09], R: [0.25, 0.9, 0.4], body: true, gA: -0.36 }),
      g3: P({ hipY: 0.42, tPitch: -0.3, tYaw: -0.3, head: 0.9, L: [0.0, 0.85, -0.5], R: [0.02, 0.2, 0.68], body: true, gB: 0.32 }),
      g4: P({ hipY: 0.42, tPitch: -0.5, tYaw: 0.6, head: 0.6, L: [0.02, 0.2, -0.68], R: [0.1, 0.85, 0.5], body: true, gB: -0.32 }),
    },
  };
  const NUMKEYS = ['hipY', 'hipZ', 'tPitch', 'tYaw', 'tRoll', 'head', 'gA', 'gB', 'gC'];

  function ik(a, c, l1, l2, hint, out) {
    const d0 = a.distanceTo(c), d = G.clamp(d0, Math.abs(l1 - l2) + 0.01, l1 + l2 - 0.005);
    const ax = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - ax * ax));
    const dir = _v1.copy(c).sub(a); if (d0 > 1e-5) dir.multiplyScalar(1 / d0); else dir.set(0, -1, 0);
    const bend = _v2.copy(hint).addScaledVector(dir, -hint.dot(dir));
    if (bend.lengthSq() < 1e-6) bend.set(0, 0, -1); bend.normalize();
    out.copy(a).addScaledVector(dir, ax).addScaledVector(bend, h);
    return d0 > l1 + l2 ? _v3.copy(a).addScaledVector(dir, l1 + l2) : c;
  }
  const _v1 = new T.Vector3(), _v2 = new T.Vector3(), _v3 = new T.Vector3(), _v4 = new T.Vector3(), _v5 = new T.Vector3();
  function place(mesh, a, b) {
    const len = a.distanceTo(b);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.scale.set(1, Math.max(0.01, len), 1);
    mesh.quaternion.setFromUnitVectors(Yax, _v4.copy(b).sub(a).normalize());
  }

  /* A piece of loose cloth - a hem, a cuff - as two angles on a spring.
     Nothing is simulated per vertex; a hem only ever reads as one swinging
     panel anyway, and at eight of these per rider it has to stay cheap. The
     spring is what sells it: the cloth arrives late and overshoots, which is
     the whole difference between fabric and a painted-on trouser. */
  class Flap {
    constructor(stiff, damp, gain, lim) {
      this.x = 0; this.z = 0; this.vx = 0; this.vz = 0;
      this.stiff = stiff; this.damp = damp; this.gain = gain; this.lim = lim;
    }
    /* ax, az: what the cloth is being pushed by, in the body's own frame. */
    step(dt, ax, az) {
      const tx = G.clamp(ax * this.gain, -this.lim, this.lim);
      const tz = G.clamp(az * this.gain, -this.lim, this.lim);
      const h = Math.min(dt, 0.033);                       /* a long frame must not blow it up */
      this.vx += (tx - this.x) * this.stiff * h;
      this.vz += (tz - this.z) * this.stiff * h;
      const k = Math.exp(-this.damp * h);
      this.vx *= k; this.vz *= k;
      this.x += this.vx * h; this.z += this.vz * h;
    }
    applyTo(o, bx, bz) { o.rotation.x = bx + this.x; o.rotation.z = bz + this.z; }
  }

  /* A weight on a string, integrated Verlet.
     The Flap above is a spring on an ANGLE: the panel stays straight and
     pivots at the top, which is a plank, not a trouser. This hangs a point off
     the limb and lets gravity, drag and the limb's own motion decide where it
     goes. Swing, lag and settle all come out of that for free rather than
     being dialled in, and a leg whipping round drags the cloth behind it the
     way it should. */
  class Hang {
    constructor(len, drag, damp) {
      this.p = new T.Vector3(); this.o = new T.Vector3();
      this.len = len; this.drag = drag; this.damp = damp; this.live = false;
    }
    step(dt, anchor, wind) {
      const h = Math.min(dt, 0.033);
      if (!this.live) { this.p.copy(anchor); this.p.y -= this.len; this.o.copy(this.p); this.live = true; }
      /* carry the velocity, bled off a little */
      _hv.copy(this.p).sub(this.o).multiplyScalar(this.damp);
      this.o.copy(this.p);
      this.p.add(_hv);
      /* gravity, and the air pushing on a wide piece of cloth */
      this.p.y -= 9.81 * h * h;
      this.p.addScaledVector(wind, this.drag * h * h);
      /* it is still attached at the top */
      _hd.copy(this.p).sub(anchor);
      const d = _hd.length();
      if (d > 1e-5) this.p.copy(anchor).addScaledVector(_hd, this.len / d);
      else { this.p.copy(anchor); this.p.y -= this.len; }
      return this.p;
    }
    /* Which way the cloth points. A cuff is sewn to the limb, so it mostly
       follows it and only leans part of the way toward where the physics wants
       to put it - free-hanging it reads as a tube that has come off the wrist.
       `w` is how loose the garment is. */
    dirFrom(anchor, limbDir, w, out) {
      out.copy(this.p).sub(anchor);
      const d = out.length();
      if (d < 1e-5) return out.copy(limbDir);
      out.multiplyScalar(1 / d).sub(limbDir).multiplyScalar(w).add(limbDir);
      return out.normalize();
    }
  }

  class Rider {
    constructor(gear, look, opts) {
      this.gear = gear; this.look = look || G.LOOKS[0]; this.opts = opts || {};
      this.root = new T.Group(); this.tilt = new T.Group(); this.spinG = new T.Group(); this.body = new T.Group();
      this.root.add(this.tilt); this.tilt.add(this.spinG); this.spinG.add(this.body);
      this.spinG.position.y = 0.85; this.body.position.y = -0.85;
      this.spinG.rotation.order = 'YXZ';
      this.n = new T.Vector3(0, 1, 0); this.lean = 0; this.leanV = 0; this.brakeYaw = 0; this.pitchBack = 0;
      this.airing = false; this.reland = 0; this.relandD = 0; this.relandQ = new T.Quaternion();
      this.spot = 0; this.twist = 0; this.prep = 0;
      this.lag = 0; this.lagV = 0; this.prevSteer = 0; this.sink = 0; this.sinkV = 0;
      this.hipLat = 0; this.counter = 0; this.headLook = 0; this.plant = 0; this.plantSide = 1; this.lastSteer = 0; this.bob = 0;
      this.plantT = -1; this.poleSwing = 0; this.hvL = new T.Vector3(); this.hvR = new T.Vector3();
      this.crashRot = new T.Vector3(); this.crashVel = new T.Vector3();
      this.pose = {}; NUMKEYS.forEach((k) => (this.pose[k] = POSES[gear].ride[k]));
      this.handL = new T.Vector3(-0.34, 0.62, -0.3); this.handR = new T.Vector3(0.34, 0.62, -0.3);
      /* Three copies of one skeleton: S as the rig poses it (body space), W the
         same lifted into the world for the physics, R2 what came back. */
      this.S = {}; this.W = {}; this.R2 = {};
      for (const [k] of (G.RAGREAD || [])) { this.S[k] = new T.Vector3(); this.W[k] = new T.Vector3(); this.R2[k] = new T.Vector3(); }
      this.qmap = { chest: new T.Quaternion(), head: new T.Quaternion(), footL: new T.Quaternion(), footR: new T.Quaternion() };
      /* the same, one frame back, so substeps can walk between them */
      this.W0 = {}; this.Wi = {}; for (const [k] of (G.RAGREAD || [])) { this.W0[k] = new T.Vector3(); this.Wi[k] = new T.Vector3(); }
      this.qi = { chest: new T.Quaternion(), head: new T.Quaternion(), footL: new T.Quaternion(), footR: new T.Quaternion() };
      this.q0 = { chest: new T.Quaternion(), head: new T.Quaternion(), footL: new T.Quaternion(), footR: new T.Quaternion(), root: new T.Quaternion() };
      this.warm = false;
      this.pacc = 0; this.rag = null; this.pw = null; this.take = [];
      this.acc = new T.Vector3(); this.pPrev = null; this.vPrev = null; this.susp = 0; this.suspV = 0;
      this.mats = [];
      this.build();
    }
    mat(color) { const m = new T.MeshLambertMaterial({ color }); this.mats.push(m); return m; }
    build() {
      const L = this.look, b = this.body, gear = this.gear;
      const jacket = this.mat(L.jacket), pants = this.mat(L.pants), helmet = this.mat(L.helmet), gearM = this.mat(L.gear), dark = this.mat('#15191d'), skin = this.mat('#e8b796');
      const add = (parent, geo, m) => { const o = new T.Mesh(geo, m); o.castShadow = true; parent.add(o); return o; };
      const cyl = (r1, r2) => new T.CylinderGeometry(r1, r2, 1, 8);
      /* gear */
      this.gearG = new T.Group(); b.add(this.gearG);
      if (gear === 'ski') {
        this.skis = [];
        for (const sx of [-1, 1]) {
          const sg = new T.Group(); sg.position.set(sx * 0.14, 0.02, 0); this.gearG.add(sg);
          add(sg, new T.BoxGeometry(0.095, 0.022, 1.62), gearM);
          const tip = add(sg, new T.BoxGeometry(0.09, 0.02, 0.2), gearM); tip.position.set(0, 0.035, -0.89); tip.rotation.x = 0.42;
          const tail = add(sg, new T.BoxGeometry(0.09, 0.02, 0.12), gearM); tail.position.set(0, 0.02, 0.85); tail.rotation.x = -0.3;
          add(sg, new T.BoxGeometry(0.1, 0.05, 0.3), dark).position.set(0, 0.035, 0.02);
          this.skis.push(sg);
        }
        this.poles = [];
        const poleM = this.mat(L.pole || '#15191d');
        for (let i = 0; i < 2; i++) { const p = add(b, new T.CylinderGeometry(0.012, 0.012, 1, 5), poleM); this.poles.push(p); }
      } else {
        this.board = new T.Group(); this.board.position.y = 0.02; this.gearG.add(this.board);
        add(this.board, new T.BoxGeometry(0.28, 0.026, 1.22), gearM);
        for (const sz of [-1, 1]) {
          const e = add(this.board, new T.CylinderGeometry(0.14, 0.14, 0.026, 12, 1, false, 0, PI), gearM);
          e.position.set(0, 0.012, sz * 0.61); e.rotation.y = sz < 0 ? PI / 2 : -PI / 2; e.rotation.x = sz * 0.0;
          add(this.board, new T.BoxGeometry(0.26, 0.05, 0.12), dark).position.set(0, 0.04, sz * 0.26);
        }
        add(this.board, new T.BoxGeometry(0.06, 0.03, 0.9), this.mat(L.jacket)).position.set(0, 0.003, 0);
      }
      this.boots = [add(b, new T.BoxGeometry(0.12, 0.15, 0.28), dark), add(b, new T.BoxGeometry(0.12, 0.15, 0.28), dark)];
      /* legs + arms */
      this.thigh = [add(b, cyl(0.142, 0.15), pants), add(b, cyl(0.142, 0.15), pants)];
      this.shin = [add(b, cyl(0.15, 0.163), pants), add(b, cyl(0.15, 0.163), pants)];
      this.uarm = [add(b, cyl(0.112, 0.112), jacket), add(b, cyl(0.112, 0.112), jacket)];
      this.farm = [add(b, cyl(0.112, 0.092), jacket), add(b, cyl(0.112, 0.092), jacket)];
      this.hand = [add(b, new T.SphereGeometry(0.062, 8, 6), dark), add(b, new T.SphereGeometry(0.062, 8, 6), dark)];
      /* pelvis + torso + head */
      this.pelvis = new T.Group(); b.add(this.pelvis);
      add(this.pelvis, new T.BoxGeometry(0.36, 0.22, 0.26), pants).position.y = 0.02;
      this.torso = new T.Group(); this.torso.position.y = 0.08; this.pelvis.add(this.torso);
      const chest = add(this.torso, new T.CylinderGeometry(0.235, 0.275, 0.6, 8), jacket); chest.position.y = 0.24; chest.scale.set(1.1, 1, 0.84);
      if (L.pack) {
        const pk = add(this.torso, new T.BoxGeometry(0.26, 0.34, 0.15), this.mat(L.pack)); pk.position.set(0, 0.28, 0.17);
        add(this.torso, new T.BoxGeometry(0.2, 0.05, 0.04), dark).position.set(0, 0.36, 0.25);
      }
      const sh = add(this.torso, new T.SphereGeometry(0.245, 10, 6), jacket); sh.position.y = 0.47; sh.scale.set(1.18, 0.56, 0.86);
      add(this.torso, new T.BoxGeometry(0.27, 0.36, 0.15), gearM).position.set(0, 0.3, 0.17);
      this.headG = new T.Group(); this.headG.position.y = 0.69; this.headG.scale.set(1.3, 1.3, 1.3); this.torso.add(this.headG);
      add(this.headG, new T.SphereGeometry(0.108, 10, 8), skin);
      if (L.hat === 'beanie') {
        const bn = add(this.headG, new T.SphereGeometry(0.122, 12, 8, 0, PI * 2, 0, PI * 0.58), helmet); bn.position.y = 0.022;
        add(this.headG, new T.CylinderGeometry(0.124, 0.124, 0.038, 12), helmet).position.y = 0.026;
        add(this.headG, new T.SphereGeometry(0.042, 8, 6), this.mat(L.pom || '#ffffff')).position.y = 0.14;
      } else {
        const hel = add(this.headG, new T.SphereGeometry(0.128, 12, 8, 0, PI * 2, 0, PI * 0.62), helmet); hel.position.y = 0.012;
      }
      const gog = add(this.headG, new T.BoxGeometry(0.2, 0.075, 0.08), this.mat('#ff8a2b')); gog.position.set(0, 0.012, -0.085);
      add(this.headG, new T.BoxGeometry(0.235, 0.05, 0.2), dark).position.set(0, 0.012, 0.0);
      /* The loose edges. Everything above is the body; these are the parts
         that arrive a moment after it. */
      this.hemG = new T.Group(); this.hemG.position.y = 0.055; this.torso.add(this.hemG);
      const hem = add(this.hemG, new T.CylinderGeometry(0.272, 0.3, 0.16, 8), jacket);
      hem.position.y = -0.075; hem.scale.set(1.1, 1, 0.84);
      this.cuffW = [];                                  /* wrists */
      this.cuffA = [];                                  /* ankles */
      for (let i = 0; i < 2; i++) {
        const g = new T.Group(); b.add(g);
        add(g, new T.CylinderGeometry(0.112, 0.122, 0.085, 8), jacket).position.y = -0.03;
        this.cuffW.push(g);
        const h2 = new T.Group(); b.add(h2);
        add(h2, new T.CylinderGeometry(0.163, 0.188, 0.2, 8), pants).position.y = -0.086;
        this.cuffA.push(h2);
      }
      this.flapH = new Flap(42, 9.5, 0.03, 0.2);
      this.hangW = [new Hang(0.1, 1.5, 0.86), new Hang(0.1, 1.5, 0.86)];
      this.hangA = [new Hang(0.21, 2.6, 0.88), new Hang(0.21, 2.6, 0.88)];
      this.aw = new T.Vector3();                        /* apparent wind, body frame */
      if (G.Skin && G.scanOK && !this.opts.plain) this.skin = new G.Skin(this);
      if (this.opts.label) this.makeLabel(this.opts.label);
    }
    dispose() {
      if (this.pw) { try { this.pw.free(); } catch (e) { /* already gone */ } this.pw = null; this.rag = null; }
      this.root.traverse((o) => { if (o.geometry && !o.userData.shared) o.geometry.dispose(); });
      if (this.skin) this.skin.dispose();
      this.mats.forEach((m) => m.dispose());
      if (this.label) { this.label.material.dispose(); this.labelTex.dispose(); }
      if (this.root.parent) this.root.parent.remove(this.root);
    }

    /* drive the model from the simulation */
    /* A name over the head, so you can tell who just blew past you. */
    makeLabel(text) {
      const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
      const c = cv.getContext('2d');
      c.font = '700 34px ui-sans-serif, system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineWidth = 7; c.strokeStyle = 'rgba(14,28,37,.75)'; c.strokeText(text, 128, 34);
      c.fillStyle = '#fff'; c.fillText(text, 128, 34);
      const tex = new T.CanvasTexture(cv); tex.anisotropy = 2;
      const sp = new T.Sprite(new T.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: true }));
      sp.scale.set(2.6, 0.65, 1); sp.position.y = 2.25; sp.renderOrder = 20;
      this.root.add(sp); this.label = sp; this.labelTex = tex;
    }
    update(dt, sim, time) {
      const run = sim.run, gear = this.gear, st = sim.state, board = gear === 'board';
      run.toWorld(sim.s, sim.x, sim.y, this.root.position);
      this.root.position.y -= (sim.sink || 0) * 0.78;      /* knee deep in the soft stuff */
      /* What the ground is doing to the rider, measured once here rather than
         guessed from the sim: the legs need it to work as suspension and the
         body needs it to know how much gravity its joints are holding. */
      /* A jump of metres in one frame is a respawn or a restart, not motion:
         differencing across it reads as forty g, and that went straight into
         the body as gravity and threw the arms a metre. Start the measurement
         over instead. */
      if (this.pPrev && this.pPrev.distanceTo(this.root.position) > 3) { this.vPrev = null; this.acc.set(0, 0, 0); }
      else if (this.pPrev && dt > 1e-4) {
        _v8.set(0, (this.root.position.y - this.pPrev.y) / dt, 0);
        _v8.x = (this.root.position.x - this.pPrev.x) / dt;
        _v8.z = (this.root.position.z - this.pPrev.z) / dt;
        if (this.vPrev) this.acc.lerp(_v9.copy(_v8).sub(this.vPrev).divideScalar(dt), 0.3);
        (this.vPrev || (this.vPrev = new T.Vector3())).copy(_v8);
        /* and nothing a body can feel is past a few g - terrain sampled frame
           to frame can report far more than a real surface delivers */
        const am = this.acc.length(); if (am > ACC_MAX) this.acc.multiplyScalar(ACC_MAX / am);
      }
      (this.pPrev || (this.pPrev = new T.Vector3())).copy(this.root.position);

      const psi = run.psiAt(sim.s), heading = psi + sim.th;
      /* surface normal the rider stands on */
      const tx = Math.sin(psi), tz = -Math.cos(psi), rx = Math.cos(psi), rz = Math.sin(psi);
      const tn = _v5;
      if (st === 'air') tn.set(-sim.gns * tx * 0.3, 1, -sim.gns * tz * 0.3);
      else if (st === 'grind') { const m = run.railSlope(sim.rail, sim.s); tn.set(-m * tx, 1, -m * tz); }
      else tn.set(-sim.gns * tx - sim.gnx * rx, 1, -sim.gns * tz - sim.gnx * rz);
      tn.normalize();
      const nk = st === 'air' ? 2.5 : 14;
      this.n.x = G.damp(this.n.x, tn.x, nk, dt); this.n.y = G.damp(this.n.y, tn.y, nk, dt); this.n.z = G.damp(this.n.z, tn.z, nk, dt); this.n.normalize();
      _qa.setFromUnitVectors(Yax, this.n); _qb.setFromAxisAngle(Yax, -heading);
      this.root.quaternion.copy(_qa).multiply(_qb);

      const spd = G.clamp(sim.v / 22, 0, 1);
      const ground = st === 'ground';
      const braking = ground && sim.braking && sim.v > 2.5;
      /* a light spring, so edge changes roll through the body instead of snapping */
      /* Lean is what balances the turn, not where the stick is: a rider tips
         in until gravity and the sideways force the edge gives add up through
         the feet, which is atan(a_lat / load). A carve at two g lays them over;
         the same input washing out on ice leaves them upright, because the
         edge is not giving anything to lean on. A little of the input leads
         it, the way a rider commits before the ski bites. */
      let leanT = st === 'grind' && sim.grind ? -sim.grind.bal : ground ? G.clamp(-Math.atan2(sim.aLat || 0, Math.max(4, sim.nAcc || 9.8)) - sim.steer * 0.08, -0.74, 0.74) : 0;   /* the rig rolls the skis with the body, so past the old limit they read as crossed */
      /* A hockey stop is all angulation. The edge stops the rider with the
         force across the skis, so the balance answer says lean ~35 degrees into
         the hill - but a skier gets that edge from knees and hips pushed in
         while the upper body stays stacked over the downhill ski. Taking the
         whole lean as inclination read from the chase camera as a rider
         falling back into the slope. */
      if (braking) leanT *= 0.55;
      this.leanV += ((leanT - this.lean) * 150 - this.leanV * 23) * dt;
      this.lean += this.leanV * dt;
      this.hipLat = G.damp(this.hipLat, ground ? -sim.steer * 0.1 * (0.4 + spd) : 0, 7, dt);
      /* Angulation against inclination. Slow and in short turns a good skier
         keeps the shoulders near level and gets the edge from the hips and
         knees; at speed in a long turn the whole body inclines. So the share of
         the lean the upper body takes back out falls with speed. */
      const comp = braking ? 0.95 : ground ? 0.88 - 0.28 * spd : st === 'grind' ? 0.6 : 0.5;
      /* Counter-rotation. The legs turn under a quiet upper body that keeps
         facing down the hill - the fall line, eased toward where the rider is
         actually going - so through a turn the chest is turned to the outside
         of it. In a stop the skis go across and the chest stays with the
         travel. Worked out from the slope and the skis, not from the stick. */
      let counterT = 0;
      if (ground) {
        if (board) counterT = sim.steer * (0.3 + 0.3 * spd);
        else {
          const tvv = sim.tv != null ? sim.tv : sim.th;
          const fl = Math.hypot(sim.gns || 0, sim.gnx || 0) > 0.04 ? Math.atan2(-(sim.gnx || 0), -(sim.gns || 0)) : tvv;
          /* Mostly toward where the rider is going, with only a little pull
             toward the fall line. Turned all the way down the hill - as a
             slalom racer is - it reads from behind as a skier with their arms
             pointing off the side of the run, and in ordinary skiing the
             separation is a fraction of that. */
          /* In a hockey stop the chest turns toward the fall line, but only
             about 50 degrees: at the old 72 the arms read from the chase
             camera as reaching off the side of the run. */
          const face = braking ? G.wrapPi(fl) * 0.5 + tvv * 0.5 : G.wrapPi(fl) * 0.3 + tvv * 0.7, lim = braking ? 0.9 : 0.35;
          counterT = -G.clamp(G.wrapPi(face - sim.th) * (braking ? 0.95 : 0.6), -lim, lim);
        }
      }
      this.counter = G.damp(this.counter, counterT, 6, dt);
      /* the eyes go a little further into the turn than the chest */
      this.headLook = G.damp(this.headLook, ground ? -sim.steer * (board ? 0.55 : 0.22) : 0, 5, dt);
      /* Pole plant. It is a touch, not a swing: at the end of a turn the wrist
         flicks the tip forward, the pole touches beside the new inside ski,
         and the hand keeps travelling forward past it while the tip stays
         where it was put. The hand itself barely moves. */
      const sgn = sim.steer > 0.22 ? 1 : sim.steer < -0.22 ? -1 : 0;
      if (gear === 'ski' && ground && sgn !== 0 && sgn !== this.lastSteer && sim.v > 5) { this.plantT = 0; this.plantSide = sgn; }
      if (sgn !== 0) this.lastSteer = sgn;
      if (this.plantT >= 0) { this.plantT += dt; if (this.plantT > PLANT_T || !ground) this.plantT = -1; }
      const pp = this.plantT >= 0 ? this.plantT / PLANT_T : -1;
      this.plant = pp >= 0 ? Math.sin(PI * pp) : 0;
      this.poleSwing = pp < 0 ? 0 : pp < 0.3 ? Math.sin((pp / 0.3) * PI / 2) : 1 - G.smooth((pp - 0.3) / 0.7);
      this.bob += dt * (3.2 + spd * 7);
      const bDir = sim.steer < -0.1 ? -1 : 1;
      /* The skis are really across the travel in a stop now (sim.th), so the
         body no longer fakes it with a twist of its own. */
      this.brakeYaw = G.damp(this.brakeYaw, 0, 9, dt);
      this.pitchBack = G.damp(this.pitchBack, braking ? 0.06 : 0, 8, dt);
      /* Off balance: the trunk goes where the weight has gone and the arms come
         up and out to fetch it back. Followed, not copied, so a shove reads as
         a body being thrown and not a value changing. */
      this.offF = G.damp(this.offF || 0, ground ? sim.com || 0 : 0, 11, dt); this.offS = G.damp(this.offS || 0, ground ? sim.tip || 0 : 0, 11, dt);
      this.flail = G.damp(this.flail || 0, ground ? G.smooth(G.clamp((Math.hypot(this.offF, this.offS) - 0.14) / 0.45, 0, 1)) : 0, 9, dt);
      this.tilt.rotation.set(0, 0, G.clamp(this.lean - this.offS * 0.55, -0.95, 0.95));
      this.tilt.position.x = this.hipLat;

      if (st === 'crash') {
        this.crashRot.addScaledVector(this.crashVel, dt); this.crashVel.multiplyScalar(1 - 1.2 * dt);
        this.spinG.rotation.set(this.crashRot.x, this.crashRot.y, this.crashRot.z);
        this.airing = false; this.reland = 0; this.relandD = 0;
      } else if (st === 'air') {
        this.crashRot.set(0, 0, 0);
        if (!this.airing) {
          this.airing = true;
          _eu.set(0, -(sim.bodyYaw + this.brakeYaw), 0);
          this.spinG.quaternion.setFromEuler(_eu);
        }
        /* Turn about the axis the rider is actually turning on. Stacking a flip angle and a spin
           angle as separate Euler terms makes the two fight each other as the flip passes vertical;
           one rotation about the combined axis is what a cork, a rodeo and a misty really are. */
        const wx = sim.flipV, wy = -sim.spinV, len = Math.hypot(wx, wy);
        if (len > 1e-4) {
          _ax.set(wx / len, wy / len, 0);
          _qc.setFromAxisAngle(_ax, len * dt);
          this.spinG.quaternion.multiply(_qc);
        }
        /* A cork leaves the body rolled over, which is the whole point of one -
           but once the sticks are released the rider is looking for the landing,
           so the roll comes off on the same ramp the spin does: barely at the
           apex, firmly as the snow arrives. Without this you can touch down
           lying on your side and the sim, which only counts spin and flip, calls
           it clean. */
        if (sim.recov > 0) {
          /* Unwind the cork, leaving the flip and the spin exactly as they are. */
          levelOut(this.spinG.quaternion, 1 - Math.exp(-(1.4 + 9 * sim.recov) * dt));
        }
      } else {
        this.crashRot.set(0, 0, 0);
        /* presses follow the sim's actual pitch, on a rail or buttering on the snow */
        const press = st === 'grind' && sim.grind ? sim.grind.pitch * 0.75 : ground ? (sim.bPress || 0) * 0.3 : 0;
        _eu.set(sim.flip + press, -(sim.bodyYaw + this.brakeYaw), this.pitchBack * ((sim.brakeSide || bDir) >= 0 ? 1 : -1));
        _qc.setFromEuler(_eu);
        if (this.airing) {
          /* Touchdown. Remember how the body is lying and give it a real moment
             to come up - the further over it is, the longer it takes. The old
             per-frame slerp covered most of the angle in three frames, which is
             what read as a fall and then a pop. */
          this.airing = false;
          this.relandQ.copy(this.spinG.quaternion);
          this.relandD = 0.2 + 0.22 * G.clamp(this.relandQ.angleTo(_qc) / 2.4, 0, 1);
          this.reland = this.relandD;
        }
        if (this.reland > 0) {
          this.reland -= dt;
          const k = G.smooth(1 - Math.max(0, this.reland) / this.relandD);
          this.spinG.quaternion.copy(this.relandQ).slerp(_qc, k);
          /* A slerp takes the shortest arc through orientation space, which can
             swing the body's lean back OUT on the way to square. Pull it along
             its own path instead, about the long axis, so the flip and the spin
             are untouched. */
          levelOut(this.spinG.quaternion, k);
        } else this.spinG.quaternion.copy(_qc);
      }
      /* Hand it back, so a landing can be judged on it. */
      sim.roll = rollOf(this.spinG.quaternion);
      this.root.visible = sim.inv > 0 ? Math.floor(time * 14) % 2 === 0 : true;

      /* How long until the snow comes back up: a rider reaches for a landing well before it
         arrives, and that reach is most of what makes an air read as controlled. */
      let prep = 0, rot = 0;
      if (st === 'air') {
        rot = Math.max(Math.abs(sim.spinV), Math.abs(sim.flipV));
        const hAbove = Math.max(0, sim.y - run.height(sim.s, sim.x));
        const tLand = (sim.vy + Math.sqrt(Math.max(0, sim.vy * sim.vy + 19.62 * hAbove))) / 9.81;
        prep = G.clamp(1 - tLand / 0.44, 0, 1) * G.clamp(sim.air / 0.26, 0, 1);
      }
      this.prep = G.damp(this.prep, prep, 15, dt);
      /* the head stays with the landing while the body comes round, and the chest leads the turn */
      this.spot = G.damp(this.spot, st === 'air' ? G.clamp(-sim.spinV * 0.17, -0.8, 0.8) : 0, st === 'air' ? 7 : 11, dt);
      this.twist = G.damp(this.twist, st === 'air' ? G.clamp(sim.spinV * 0.075, -0.32, 0.32) : 0, 8, dt);

      /* choose a pose */
      const set = POSES[gear];
      let key = 'ride';
      if (st === 'crash') key = 'crash';
      else if (sim.finished && sim.v < 1.5 && st === 'ground') key = 'cheer';
      else if (st === 'air') key = sim.grab ? 'g' + sim.grab : this.prep > 0.5 ? 'land' : sim.air < 0.22 && rot < 2.2 ? 'pop' : rot > 2.5 ? 'spin' : sim.air > 0.12 ? 'air' : 'ride';
      else if (st === 'grind') key = 'grind';
      else if (sim.charging) key = 'charge';
      else if (braking) key = 'brake';
      else if (sim.tuck && sim.v > 4) key = 'tuck';
      const tgt = set[key], pose = this.pose, k = key.charAt(0) === 'g' && key !== 'grind' ? 16 : (key === 'crash' ? 7 : 9);
      for (const n of NUMKEYS) pose[n] = G.damp(pose[n], tgt[n], k, dt);
      let hipY = pose.hipY;
      if (ground && sim.landT < 0.35) hipY -= 0.26 * sim.landHard * (1 - sim.landT / 0.35);
      if (ground && sim.charging) hipY -= 0.06 * sim.charge;
      /* Low over the skis at speed, tall when cruising, and riding the
         flex/extend spring through every turn. */
      /* Legs as suspension. A roller throws the feet up long before it should
         reach the head, and a rider whose hips track the snow exactly is the
         clearest tell that nobody is really standing there. Letting the hips
         lag what the ground does to the feet folds the legs instead, which is
         both what happens and what it looks like. */
      {
        /* A sprung mass, not a number scaled off the bump. Written as the gap
           between hips and feet, the gap is driven by what the ground does to
           the feet and damped against ITS OWN rate - so a steady descent moves
           hips and feet together and only a real jolt opens the gap. Feeding
           acceleration straight to position instead makes the head jolt harder
           than the feet, since the faster the shake the bigger the correction,
           which is a suspension wired backwards. */
        const h2 = Math.min(dt, 0.028), K = 150, C = 2 * 0.92 * Math.sqrt(K);
        this.suspV += (-K * this.susp - C * this.suspV - (ground ? this.acc.y : 0)) * h2;
        this.susp += this.suspV * h2;
        if (!ground) { this.susp = G.damp(this.susp, 0, 8, dt); }
        this.susp = G.clamp(this.susp, -0.17, 0.09);
      }
      if (ground) hipY += Math.sin(this.bob) * 0.012 * (0.3 + spd) + this.sink - spd * 0.075 + this.susp;
      else if (st === 'air') hipY += this.prep * 0.05;
      hipY = Math.max(0.36, hipY);

      /* pelvis, torso, head */
      const pelYaw = board ? -PI / 2 : 0;
      this.pelvis.position.set(0, hipY - Math.abs(this.offF) * 0.12, pose.hipZ - this.offF * 0.42);   /* -z is forward */
      /* Separation: the hips come round part of the way the chest does, and
         the waist takes the rest. */
      const hipShare = ground && !board ? 0.35 : 0;
      this.pelvis.rotation.set(0, pelYaw + this.counter * hipShare, 0);
      /* Follow-through. A rider is not one rigid piece: the skis change
         direction first, the hips follow, and the shoulders arrive last and
         slightly past where they were going. Driven off how fast the edge is
         changing, on a spring so it overshoots and settles rather than
         tracking. This is most of what reads as weight. */
      {
        const ds = ((sim.steer || 0) - this.prevSteer) / Math.max(dt, 1e-4);
        this.prevSteer = sim.steer || 0;
        this.lagV += (G.clamp(-ds * 0.035, -0.5, 0.5) - this.lag) * 46 * Math.min(dt, 0.033);
        this.lagV *= Math.exp(-7.5 * Math.min(dt, 0.033));
        this.lag += this.lagV * Math.min(dt, 0.033);
        /* Flexion and extension, which is the rhythm of actual skiing. You
           sink through the belly of a turn as the ski loads up, and you come
           back up to release the edge. Sprung and lightly damped on purpose:
           coming off a hard edge the hip rises PAST standing before it settles,
           and that rebound is the extension. A skier who stays at one height is
           a skier in a permanent squat. */
        const h2 = Math.min(dt, 0.033);
        this.sinkV += (-0.15 * Math.abs(sim.steer || 0) - this.sink) * 52 * h2;
        this.sinkV *= Math.exp(-4.1 * h2);
        this.sink += this.sinkV * h2;
      }
      this.torso.rotation.set(pose.tPitch - this.offF * 0.75, pose.tYaw + (ground ? this.counter * (1 - hipShare) : 0) + this.twist + (ground ? this.lag : 0),
        pose.tRoll - this.lean * comp, 'YXZ');
      /* Eyes level and looking ahead: the neck takes out the pitch and roll
         the trunk did not, so the horizon stays flat. */
      this.headG.rotation.set(-pose.tPitch * 0.78, pose.head + (ground ? this.headLook : 0) + this.spot, -this.lean * (1 - comp) * 0.9, 'YXZ');
      this.pelvis.updateMatrix(); this.torso.updateMatrix();

      /* gear tweaks while grabbing */
      let footL, footR;
      if (board) {
        this.board.rotation.set(pose.gB, 0, pose.gA + this.lean * 0.5);
        this.board.updateMatrix();
        footL = _f1.set(0, 0.1, -0.26).applyMatrix4(this.board.matrix); footR = _f2.set(0, 0.1, 0.26).applyMatrix4(this.board.matrix);
        this.boots[0].position.copy(footL); this.boots[1].position.copy(footR);
        this.boots[0].quaternion.copy(this.board.quaternion); this.boots[1].quaternion.copy(this.board.quaternion);
        this.boots[0].rotateY(PI / 2 - 0.25); this.boots[1].rotateY(PI / 2 + 0.1);
      } else {
        /* The body is tilted into the turn as a whole, and the skis are tipped
           further than the body by the knees and hips - but only so far. Taking
           the lean twice over put them on a 76 degree edge at full lean, past
           anything a World Cup racer reaches; this tops out near 60. */
        const lg = ground ? this.lean : 0, edge = lg * 0.4;
        /* Long leg, short leg. Tilting the whole stance about the middle would
           sink the inside ski into the snow and lift the outside one, so each
           foot is put back on the snow: the outside leg extends, the inside one
           folds up under the hips. And the inside ski runs a little ahead,
           which falls out of the hips turning into the turn. */
        const tl = Math.tan(G.clamp(lg, -0.85, 0.85)), dyL = G.clamp(0.14 * tl, -0.15, 0.15), dyR = -dyL;
        const lead = -Math.abs(Math.sin(lg)) * 0.13, dzL = lg > 0 ? lead : 0, dzR = lg < 0 ? lead : 0;
        this.skis[0].rotation.set(pose.gB, -pose.gA, edge, 'YXZ'); this.skis[1].rotation.set(pose.gB + pose.gC, pose.gA, edge, 'YXZ');
        this.skis[0].position.set(-0.14, 0.02 + dyL, dzL);
        this.skis[1].position.set(0.14, 0.02 + pose.gC * 0.2 + dyR, dzR);
        footL = _f1.set(-0.14, 0.12 + dyL, 0.02 + dzL); footR = _f2.set(0.14, 0.12 + pose.gC * 0.2 + dyR, 0.02 + dzR);
        this.boots[0].position.copy(footL); this.boots[1].position.copy(footR);
        this.boots[0].quaternion.copy(this.skis[0].quaternion); this.boots[1].quaternion.copy(this.skis[1].quaternion);
      }
      /* ---- the posed skeleton ------------------------------------------
         Everything below used to compute a joint and draw it in the same
         breath. It is gathered first now, because the body gets a say in it
         between the two: the rig proposes a skeleton, the physics argues, and
         only then does anything get drawn. Same points either way, so the
         meshes, cloth and cuffs below never learn which one they got. */
      const S = this.S;
      /* Knees driven into the hill. The hint is which way the knee is allowed to
         break, and pointing it at the inside of the turn is the difference
         between a skier bent at the knees and one on edge. */
      const kneeIn = ground ? sim.steer * (0.35 + 0.55 * spd) : 0;
      const hint = _h1.set(kneeIn, 0.25, -1).applyAxisAngle(Yax, pelYaw);
      for (let i = 0; i < 2; i++) {
        const hip = _a.set(i ? 0.1 : -0.1, -0.02, 0).applyMatrix4(this.pelvis.matrix);
        const foot = i ? footR : footL;
        _c.copy(foot); _c.y += 0.06;
        const end = ik(hip, _c, 0.43, 0.43, hint, _k);
        (i ? S.hipR : S.hipL).copy(hip);
        (i ? S.kneeR : S.kneeL).copy(_k);
        (i ? S.ankR : S.ankL).copy(end);
      }
      const hl = this.handTarget(tgt.L, tgt.body, pelYaw, hipY, _t1), hr = this.handTarget(tgt.R, tgt.body, pelYaw, hipY, _t2);
      if (ground && !board && !braking && Math.abs(this.lean) > 0.05) {
        /* Keep the inside hand up and forward. Dropping it drops the inside
           shoulder and the skier falls in; every coach says it. */
        const h = this.lean > 0 ? hl : hr, a = Math.min(1, Math.abs(this.lean) / 0.6);
        h.z -= 0.1 * a; h.y += 0.05 * a;
      }
      /* That cue is for a carve. In a stop the uphill hand is not an inside
         hand to keep up; lifting it on top of the chest twist threw that arm
         up and out to the side. */
      if (gear === 'ski' && this.plant > 0 && ground) {
        const h = this.plantSide > 0 ? hr : hl;
        h.z -= this.plant * 0.09; h.y -= this.plant * 0.04; h.x += this.plantSide * this.plant * 0.04;
      }
      /* The hands belong to the upper body. They were authored against the
         hips, so when the chest counter-rotated and stayed level through a
         turn the hands did not: every turn dropped the inside hand and lifted
         the outside one by a fifth of a metre against the shoulders, which is
         most of what read as flailing. Carry them round and level with the
         chest. Grabs hold the skis, so those stay where they are. */
      if (!tgt.body) {
        /* Exactly: from the chest as the pose authored it into the chest as
           it actually is. An approximate roll about a level axis was not
           good enough - the trunk leans forward, so its roll turns about a
           tilted axis, and through a forty degree lean the mismatch pushed the
           inside hand thirty centimetres out to the side. */
        _eh.set(0, pelYaw, 0, 'YXZ'); _qh2.setFromEuler(_eh);
        _mA.compose(this.pelvis.position, _qh2, _one);
        _eh.set(pose.tPitch, pose.tYaw, pose.tRoll, 'YXZ'); _qh2.setFromEuler(_eh);
        _mB.compose(this.torso.position, _qh2, _one);
        _mA.multiply(_mB).invert();
        _mB.copy(this.pelvis.matrix).multiply(this.torso.matrix).multiply(_mA);
        hl.applyMatrix4(_mB); hr.applyMatrix4(_mB);
        if (this.flail > 0.01) {
          const f = this.flail, up = this.offS * 0.5;   /* the arm on the high side reaches further */
          hl.x -= 0.2 * f; hr.x += 0.2 * f; hl.y += f * (0.2 + up); hr.y += f * (0.2 - up);
        }
      }
      /* Followed on a critically damped spring rather than an exponential
         chase: a jump in the target then starts the hand moving smoothly
         instead of at full speed in a single frame. */
      const hw = key === 'crash' ? 7 : key.charAt(0) === 'g' ? 22 : 15;
      springTo(this.handL, this.hvL, hl, hw, dt); springTo(this.handR, this.hvR, hr, hw, dt);
      const eh = _h1.set(0, -1, 0.5).applyAxisAngle(Yax, pelYaw + pose.tYaw);
      for (let i = 0; i < 2; i++) {
        const sh = _a.set(i ? 0.21 : -0.21, 0.45, 0).applyMatrix4(this.torso.matrix).applyMatrix4(this.pelvis.matrix);
        const end = ik(sh, i ? this.handR : this.handL, 0.3, 0.29, eh, _k);
        (i ? S.shR : S.shL).copy(sh);
        (i ? S.elbR : S.elbL).copy(_k);
        (i ? S.handR : S.handL).copy(end);
      }
      S.hip.set(0, -0.02, 0).applyMatrix4(this.pelvis.matrix);
      S.sh.set(0, 0.45, 0).applyMatrix4(this.torso.matrix).applyMatrix4(this.pelvis.matrix);
      S.head.set(0, 0.69, 0).applyMatrix4(this.torso.matrix).applyMatrix4(this.pelvis.matrix);
      S.footL.copy(footL); S.footR.copy(footR);

      this.poseKey = key;
      this.physical(dt);

      /* ---- and now draw whatever the two of them agreed on --------------- */
      /* What the air is doing to the cloth, in the rider's own frame. Mostly
         this is their own speed - bomb a run on a still day and the kit streams
         just as hard as standing in a gale - but a crosswind pushes it sideways
         and falling fast lifts it. */
      {
        const W = G.Wind; if (W) W.step(time);
        const sh2 = Math.sin(heading), ch = Math.cos(heading);
        const along = W ? W.v.x * sh2 + W.v.z * ch : 0;
        const cross = W ? W.v.x * ch - W.v.z * sh2 : 0;
        const ax = -(sim.v - along) - (sim.vy || 0) * 0.3, az = cross;
        this.flapH.step(dt, ax * 0.85, az * 0.85);
        this.flapH.applyTo(this.hemG, 0, 0);
        /* the same air, in world space, for the hanging pieces */
        _hw.set(Math.sin(heading) * ax + ch * az, -(sim.vy || 0) * 0.25, ch * ax - Math.sin(heading) * az);
      }
      for (let i = 0; i < 2; i++) {
        const hip = i ? S.hipR : S.hipL, knee = i ? S.kneeR : S.kneeL, end = i ? S.ankR : S.ankL;
        place(this.thigh[i], hip, knee); place(this.shin[i], knee, end);
        /* the trouser stacked over the boot, hanging a beat behind the leg */
        const ca = this.cuffA[i];
        ca.position.copy(end);
        this.hangA[i].step(dt, end, _hw);
        _hp.copy(end).sub(knee).normalize();                    /* on down the leg */
        ca.quaternion.setFromUnitVectors(Yax, this.hangA[i].dirFrom(end, _hp, 0.5, _v5).negate());
      }
      for (let i = 0; i < 2; i++) {
        const sh = i ? S.shR : S.shL, elb = i ? S.elbR : S.elbL, end = i ? S.handR : S.handL;
        place(this.uarm[i], sh, elb); place(this.farm[i], elb, end); this.hand[i].position.copy(end);
        const cw = this.cuffW[i];
        cw.position.copy(end);
        this.hangW[i].step(dt, end, _hw);
        _hp.copy(end).sub(elb).normalize();
        cw.quaternion.setFromUnitVectors(Yax, this.hangW[i].dirFrom(end, _hp, 0.3, _v5).negate());
        if (this.poles) {
          const p = this.poles[i], showPole = key !== 'crash';
          p.visible = showPole && !this.skin; this.poleOn = showPole;
          /* Carried with the tips back and a little out, the shafts at about
             the angle of the slope; in a tuck, tucked under the arms and
             pointing straight back. */
          let back = key === 'tuck' ? 1.3 : key === 'air' || key === 'spin' || key === 'cheer' || key === 'pop' || key === 'land' ? 0.55 : key.charAt(0) === 'g' ? 0.9 : 0.78;
          const planting = this.poleSwing > 0 && ((i === 1) === (this.plantSide > 0));
          if (planting) back -= this.poleSwing * 1.15;
          _c.set((i ? 0.17 : -0.17) * (key === 'tuck' ? 0.15 : 1) + (planting ? (i ? 0.16 : -0.16) * this.poleSwing : 0),
            -Math.cos(back) * 1.05, Math.sin(back) * 1.05).add(end);
          place(p, end, _c);
        }
      }
      if (this.skin) this.skin.update(sim.state === 'crash' ? 6 : Math.hypot(sim.v || 0, sim.vy || 0));
    }

    physInit() {
      if (this.rag || !rapier()) return;
      this.pw = new RAP.World({ x: 0, y: -9.81, z: 0 });
      this.pw.timestep = 1 / 120;
      this.rag = new G.Ragdoll(RAP, this.pw);
      this.body.updateWorldMatrix(true, false);
      _mw.copy(this.body.matrixWorld);
      const o0 = this.root.position;
      _mw.elements[12] -= o0.x; _mw.elements[13] -= o0.y; _mw.elements[14] -= o0.z;
      this.rag.build(_v6.copy(this.S.hip).applyMatrix4(_mw));
      const dyn = (G.rag && G.rag.dyn) || [];
      this.rag.setDyn(dyn); this.warm = false;
      this.take = dyn.map((n) => POINTOF[n]).filter((k) => k && this.S[k]);
      this.pacc = 0;
    }

    /* Let the body argue with the pose. The rig works in its own space, which
       has already been spun and tilted; the physics works in the world, and
       that is deliberate - a rider who spins really does throw their arms out,
       and borrowing the world's frame means that comes free instead of being
       written by hand. The points go up, the body answers, the answer comes
       back down, and only the segments that were given a vote are taken. */
    physical(dt) {
      const cfg = G.rag;
      if (!cfg || !cfg.on) return;
      if (!this.rag) { this.physInit(); if (!this.rag) return; }
      const S = this.S, W = this.W;
      this.body.updateWorldMatrix(true, false);
      /* The body runs in a frame that travels with the rider but does not turn
         with them. Running it in the world instead means the trunk is a
         kinematic body teleporting twenty centimetres a step, and no joint
         solver holds a dynamic arm onto that - the shoulders were pulling
         apart by a sixth of a metre at speed, and worse the faster you went.
         Here the trunk barely moves, so the joints stay shut; the frame still
         does not rotate, so a spin is a real rotation and throws the arms out
         on its own rather than by some hand-written force. The one thing a
         travelling frame owes you is its own acceleration, and that is just
         gravity by another name - see gvec below. */
      _mw.copy(this.body.matrixWorld);
      const o = this.root.position;
      _mw.elements[12] -= o.x; _mw.elements[13] -= o.y; _mw.elements[14] -= o.z;
      const M = _mw;
      for (const k in W) W[k].copy(S[k]).applyMatrix4(M);

      _qh.setFromRotationMatrix(M);
      _qr.copy(_qh).multiply(this.pelvis.quaternion);          /* pelvis, in the world */
      _qt.copy(_qr).multiply(this.torso.quaternion);
      this.qmap.chest.copy(_qt);
      this.qmap.head.copy(_qt).multiply(this.headG.quaternion);
      this.qmap.footL.copy(_qh).multiply(this.boots[0].quaternion);
      this.qmap.footR.copy(_qh).multiply(this.boots[1].quaternion);

      /* What the rider actually feels. A skier standing on snow feels a full
         g and their muscles hold their arms up against it; the same skier off
         a lip feels nothing at all, and their arms float. Measured up in
         update(), where the legs use it too. */
      this.rag.gvec.set(-this.acc.x, -9.81 - this.acc.y, -this.acc.z);
      /* and the bodies themselves fall at that rate, not the world's */
      this.pw.gravity = this.rag.gvec;

      /* Fixed steps, like the sim. A physics step that takes the frame time is
         a physics step whose stiffness depends on the frame rate. */
      this.pacc += Math.min(dt, 0.1);
      const h = 1 / 120;
      let n = 0; while (this.pacc >= h * (n + 1) && n < 4) n++;
      this.pacc -= n * h; if (this.pacc > h) this.pacc = 0;
      if (!n) return;
      /* Walk the trunk from where it was to where it is, one substep at a
         time. Handing every substep the same destination makes a kinematic
         body lurch and then stand still - Rapier reads its velocity from how
         far it moved - and at twenty metres a second that square wave tears
         the arms off. */
      const W0 = this.W0, q0 = this.q0, Wi = this.Wi, qi = this.qi;
      /* A jump in the hips means the rider was moved rather than skied there:
         start of a run, a respawn, a restart. Walk the body to a place it was
         never at and the joints tear. */
      if (!this.warm || W.hip.distanceTo(W0.hip) > 1.2) {
        this.rag.snap(W, _qr, this.qmap, null);
        for (const key in W0) W0[key].copy(W[key]);
        for (const key in qi) q0[key].copy(this.qmap[key]);
        q0.root.copy(_qr); this.warm = true; this.dev = 0;
        return;
      }
      for (let k = 1; k <= n; k++) {
        const u = k / n;
        {
          for (const key in Wi) Wi[key].copy(W0[key]).lerp(W[key], u);
          for (const key in qi) qi[key].copy(q0[key]).slerp(this.qmap[key], u);
          _qw.copy(q0.root).slerp(_qr, u);
          this.rag.sync(Wi, _qw, qi, 1, h);
        }
        this.pw.step();
      }
      for (const key in W0) W0[key].copy(W[key]);
      for (const key in qi) q0[key].copy(this.qmap[key]);
      q0.root.copy(_qr); this.warm = true;

      this.rag.read(this.R2);
      _mi.copy(M).invert();
      const b = cfg.blend;
      let dev = 0;
      for (let i = 0; i < this.take.length; i++) {
        const k = this.take[i];
        _v6.copy(this.R2[k]).applyMatrix4(_mi);
        const d = _v6.distanceTo(S[k]);
        if (d > dev) { dev = d; (this.devv || (this.devv = new T.Vector3())).copy(_v6).sub(S[k]); this.devk = k; }
        S[k].lerp(_v6, b * (G.ragBlendK[k] != null ? G.ragBlendK[k] : 1));
      }
      /* how far the body ended up from what the rig asked for - the number to
         watch when deciding whether a limb is alive or merely loose */
      this.dev = dev;
    }

    handTarget(h, bodySpace, pelYaw, hipY, out) {
      if (bodySpace && h[1] < 0.45) return out.set(h[0], h[1], h[2]);
      out.set(h[0], 0, h[2]).applyAxisAngle(Yax, pelYaw + this.pose.tYaw * 0.6);
      out.y = h[1] + (hipY - 0.74) * 0.9 + (bodySpace ? 0.0 : 0);
      out.z += this.pose.hipZ;
      return out;
    }
    startCrash(rnd) {
      this.crashVel.set((rnd() - 0.3) * 9, (rnd() - 0.5) * 8, (rnd() - 0.5) * 7);
    }
  }
  const _qa = new T.Quaternion(), _qb = new T.Quaternion(), _qc = new T.Quaternion();
  const _qh = new T.Quaternion(), _qr = new T.Quaternion(), _qt = new T.Quaternion(), _qw = new T.Quaternion();
  const _mw = new T.Matrix4();
  const _v6 = new T.Vector3(), _v7 = new T.Vector3(), _v8 = new T.Vector3(), _v9 = new T.Vector3(), _mi = new T.Matrix4();
  const _ax = new T.Vector3(), _eu = new T.Euler(0, 0, 0, 'YXZ');
  const _rt = new T.Vector3(), _qz = new T.Quaternion();
  const _hv = new T.Vector3(), _hd = new T.Vector3(), _hw = new T.Vector3(), _hp = new T.Vector3();
  const _fw = new T.Vector3(), _tr = new T.Vector3(), _cr = new T.Vector3();

  /* How far the body is tipped onto its side, in the frame spinG lives in -
     which its parent has already tilted onto the slope, so this is roll
     relative to the SNOW, not the horizon.

     It is the y of the body's own right axis, and that is the whole of it. No
     singularity anywhere, and nothing to do with how much flip or spin has been
     banked. A pure flip leaves the right axis alone however far round it goes,
     so upside down at the top of one reads as zero roll, which is what it is. A
     pure spin keeps it in the horizontal plane, also zero. Only a cork tips it,
     and that is exactly the lean worth taking out.

     Everything I tried before this was some flavour of measuring against a
     reference that stops meaning anything partway through a rotation - world up
     goes to 180 when inverted, a YXZ decomposition blows up at pitch 90, and
     comparing against the orientation the sim intended goes unstable when the
     two are half a turn apart. */
  function rollOf(q) {
    _rt.set(1, 0, 0).applyQuaternion(q);
    return Math.asin(G.clamp(_rt.y, -1, 1));
  }

  /* Take a fraction k of that lean back out, about the body's own long axis, so
     the flip and the spin are left exactly as they are.

     Rolling by minus the measured angle is NOT the way to do it: inverted, that
     drives the lean the wrong way and deepens it. What is wanted is to bring
     the body's right axis back into the horizontal, and there are two ways to
     do that - right side up and upside down - so take whichever is nearer. For
     an inverted rider that is the one that keeps him inverted, which is the
     whole point: levelling out is not the same as standing up. */
  function levelOut(q, k) {
    _fw.set(0, 0, 1).applyQuaternion(q);
    _tr.crossVectors(Yax, _fw);
    if (_tr.lengthSq() < 1e-4) return;          /* pointing straight up or down: no roll to speak of */
    _tr.normalize();
    _rt.set(1, 0, 0).applyQuaternion(q);
    if (_rt.dot(_tr) < 0) _tr.negate();         /* the nearer of the two */
    _cr.crossVectors(_rt, _tr);
    const ang = Math.atan2(_cr.dot(_fw), G.clamp(_rt.dot(_tr), -1, 1));
    if (Math.abs(ang) < 1e-5) return;
    _qz.setFromAxisAngle(_fw, ang * k);
    q.premultiply(_qz);
  }
  /* critically damped spring toward a target: x'' = w^2 (t - x) - 2 w x' */
  function springTo(x, v, tg, w, dt) {
    const h = Math.min(dt, 0.033), n = h > 0.017 ? 2 : 1, s = h / n;
    for (let i = 0; i < n; i++) {
      v.x += (w * w * (tg.x - x.x) - 2 * w * v.x) * s; v.y += (w * w * (tg.y - x.y) - 2 * w * v.y) * s; v.z += (w * w * (tg.z - x.z) - 2 * w * v.z) * s;
      x.x += v.x * s; x.y += v.y * s; x.z += v.z * s;
    }
  }
  const _eh = new T.Euler(0, 0, 0, 'YXZ'), _qh2 = new T.Quaternion(), _mA = new T.Matrix4(), _mB = new T.Matrix4(), _one = new T.Vector3(1, 1, 1);
  const _f1 = new T.Vector3(), _f2 = new T.Vector3(), _a = new T.Vector3(), _c = new T.Vector3(), _k = new T.Vector3(), _h1 = new T.Vector3(), _t1 = new T.Vector3(), _t2 = new T.Vector3();
  G.Rider = Rider;
})();
