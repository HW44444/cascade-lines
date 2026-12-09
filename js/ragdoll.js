/* Cascade Lines — the rider, as a body rather than a puppet.
 *
 * The old rider was posed: joint angles interpolated toward authored poses,
 * IK filling in the rest, nothing weighing anything. Every bit of life had to
 * be bolted on by hand, one spring at a time, which is why it kept almost
 * looking right.
 *
 * This is thirteen rigid bodies on joints, with motors that drive each joint
 * toward the pose rather than snapping it there. The pose becomes a thing the
 * body is TRYING to reach while gravity, momentum and its own mass argue with
 * it. Lag, follow-through, a leg trailing when you whip it round, the whole
 * body absorbing a landing - none of that is written here. It falls out.
 *
 * The ski state machine is untouched. Speed, carving, the trick grammar, par
 * times and star goals all still come from sim.js; this only decides where the
 * rider's limbs are while that happens. Swapping the body out should not move
 * a single run time.
 */
(function () {
  'use strict';
  const G = window.G, T = window.THREE;

  /* name: [parent, halfHeight, radius, massKg, anchorOnParent, anchorOnChild]
     Anchors are explicit because the body is not one chain hanging down: the
     spine runs UP from the pelvis and the arms come off the sides of the
     chest. Assuming everything hangs downward puts the head under the hips. */
  /* Half-lengths and anchors are the RIG's numbers, not new ones: thigh and
     shin 0.43, upper arm 0.30, forearm 0.29, hip sockets at +-0.10 and
     shoulders at +-0.21 x 0.45 above the pelvis. The body has to be the same
     skeleton the renderer already draws, or the feet miss the skis by the
     difference and blending between posed and physical means nothing.
     name: [parent, halfLength, radius, massKg, anchorOnParent, anchorOnChild]
     Anchors are explicit because the body is not one chain hanging down: the
     spine runs UP from the pelvis and the arms come off the sides of the
     chest. Assuming everything hangs downward puts the head under the hips. */
  const SEG = {
    pelvis: [null, 0.10, 0.15, 11],
    chest: ['pelvis', 0.225, 0.17, 20, [0, 0.08, 0], [0, -0.225, 0]],
    head: ['chest', 0.09, 0.11, 5, [0, 0.375, 0], [0, -0.09, 0]],

    thighL: ['pelvis', 0.215, 0.09, 7.5, [-0.10, -0.02, 0], [0, 0.215, 0]],
    shinL: ['thighL', 0.215, 0.07, 3.5, [0, -0.215, 0], [0, 0.215, 0]],
    footL: ['shinL', 0.06, 0.07, 1.2, [0, -0.215, 0], [0, 0.06, 0]],
    thighR: ['pelvis', 0.215, 0.09, 7.5, [0.10, -0.02, 0], [0, 0.215, 0]],
    shinR: ['thighR', 0.215, 0.07, 3.5, [0, -0.215, 0], [0, 0.215, 0]],
    footR: ['shinR', 0.06, 0.07, 1.2, [0, -0.215, 0], [0, 0.06, 0]],

    uarmL: ['chest', 0.15, 0.055, 2.2, [-0.21, 0.225, 0], [0, 0.15, 0]],
    farmL: ['uarmL', 0.145, 0.05, 1.6, [0, -0.15, 0], [0, 0.145, 0]],
    uarmR: ['chest', 0.15, 0.055, 2.2, [0.21, 0.225, 0], [0, 0.15, 0]],
    farmR: ['uarmR', 0.145, 0.05, 1.6, [0, -0.15, 0], [0, 0.145, 0]],
  };

  const NAMES = Object.keys(SEG);
  const _qp = new T.Quaternion(), _qc = new T.Quaternion(), _qr = new T.Quaternion();
  const _qs = new T.Quaternion(), _qp2 = new T.Quaternion(), _qp2b = new T.Quaternion(), _qa = new T.Quaternion(), _d = new T.Vector3(), _o = new T.Vector3();
  const YAX = new T.Vector3(0, 1, 0);
  const ZERO = { x: 0, y: 0, z: 0 };
  /* Which end of a capsule attaches to its parent. The limbs hang off their
     tops, but the spine runs UP from the pelvis, so the chest and head attach
     at their BOTTOMS. Getting this backwards drives the torso through the
     hips, which is exactly what it looked like. */
  const UP = {};
  /* [segment, from, to] - which two joint points a segment should lie between */
  const AIM = [
    ['chest', 'hip', 'sh'], ['head', 'sh', 'head'],
    ['thighL', 'hipL', 'kneeL'], ['shinL', 'kneeL', 'ankL'],
    ['thighR', 'hipR', 'kneeR'], ['shinR', 'kneeR', 'ankR'],
    ['uarmL', 'shL', 'elbL'], ['farmL', 'elbL', 'handL'],
    ['uarmR', 'shR', 'elbR'], ['farmR', 'elbR', 'handR'],
  ];
  /* [point, segment, local offset] - reading the body back out as the same
     joint points the IK rig produced, so nothing downstream has to change.
     The shoulders and hip sockets are included: they are anchor points on the
     chest and pelvis, and the renderer needs them from the same source as
     everything else or the arms hang off a shoulder that is not there. */
  const READ = [
    ['hip', 'pelvis', [0, -0.02, 0]], ['sh', 'chest', [0, 0.225, 0]],
    ['head', 'head', [0, 0, 0]],
    ['hipL', 'pelvis', [-0.10, -0.02, 0]], ['hipR', 'pelvis', [0.10, -0.02, 0]],
    ['shL', 'chest', [-0.21, 0.225, 0]], ['shR', 'chest', [0.21, 0.225, 0]],
    ['kneeL', 'thighL', [0, -0.215, 0]], ['ankL', 'shinL', [0, -0.215, 0]],
    ['kneeR', 'thighR', [0, -0.215, 0]], ['ankR', 'shinR', [0, -0.215, 0]],
    ['elbL', 'uarmL', [0, -0.15, 0]], ['handL', 'farmL', [0, -0.145, 0]],
    ['elbR', 'uarmR', [0, -0.15, 0]], ['handR', 'farmR', [0, -0.145, 0]],
    ['footL', 'footL', [0, -0.06, 0]], ['footR', 'footR', [0, -0.06, 0]],
  ];

  const _qe = new T.Quaternion(), _ax = new T.Vector3(), _tq = new T.Vector3(), _bn = new T.Vector3(), _dw = new T.Vector3(), _cm = new T.Vector3(), _grav = new T.Vector3(), _ct = new T.Vector3();

  /* How tightly a joint holds its pose, as a natural frequency in rad/s rather
     than a stiffness. Stiffness depends on how much limb hangs off the joint -
     the chest swings 33 kg, a forearm swings 1.6 - so hand-picking torques
     means 24 numbers that all have to be re-guessed whenever a mass changes.
     A frequency is the thing worth choosing: k and c come from it and the
     measured inertia. It is also the stable quantity, since explicit damping
     blows up past w ~ 1/h, which is why the arms were shaking the body apart.
     [frequency, damping ratio] */
  const ARM_W = 26;   /* rad/s: arm muscle tone, see below */
  const MOTOR = {
    /* The head is the steadiest thing on a good skier - eyes level, fixed on
       the line, whatever the legs are doing - and the trunk holds it there. A
       9 rad/s neck let it nod and roll a quarter of a metre off the pose. */
    chest: [16, 1.0], head: [22, 1.0],
    thighL: [15, 1.0], shinL: [16, 0.9], footL: [14, 0.9],
    thighR: [15, 1.0], shinR: [16, 0.9], footR: [14, 0.9],
    /* A skier's arms are not hanging: they hold the poles out in front, and
       the hands stay quiet while the legs turn underneath - that stillness is
       the single clearest sign of a good skier. At 15 rad/s and 0.8 damping
       the arms were tuned like a relaxed limb, and a one-g turn swung the
       hands half a metre and rang them back. Firm and critically damped. */
    uarmL: [ARM_W, 1.0], farmL: [ARM_W + 2, 1.0],
    uarmR: [ARM_W, 1.0], farmR: [ARM_W + 2, 1.0],
  };
  /* Cap on angular acceleration, not torque: a joint may be asked for a big
     correction, but never for one no muscle could produce. */
  const AMAX = 420;
  /* how much more than its own inertia a joint may claim authority over */
  const LEVER = 4;
  let GC = 1;        /* gravity compensation scale - tuning handle */
  for (const n in SEG) { const a = SEG[n][5]; UP[n] = !a || a[1] >= 0; }

  class Ragdoll {
    constructor(RAPIER, world) {
      this.R = RAPIER; this.w = world; this.b = {}; this.j = {}; this.dyn = {}; this.ready = false;
      this.gvec = new T.Vector3(0, -9.81, 0);   /* what the body feels, set per frame */
    }

    build(origin) {
      const R = this.R, w = this.w;
      /* Place each segment where its anchors say it belongs before stepping
         anything, or the solver spends its first frames yanking a pile of
         overlapping capsules apart. */
      const at = this.rest = {}; at.pelvis = [0, 0, 0];   /* local to the pelvis */
      for (const n of NAMES) {
        const S = SEG[n];
        if (!S[0]) continue;
        const pa = at[S[0]], ap = S[4], ac = S[5];
        at[n] = [pa[0] + ap[0] - ac[0], pa[1] + ap[1] - ac[1], pa[2] + ap[2] - ac[2]];
      }
      for (const n of NAMES) {
        const [par, hh, r, m, ap, ac] = SEG[n];
        const d = R.RigidBodyDesc.dynamic()
          .setTranslation(origin.x + at[n][0], origin.y + at[n][1], origin.z + at[n][2])
          /* No linear damping. The body lives in world space, so damping
             velocity means dragging on the whole rider's speed: at 22 m/s a
             coefficient of 0.12 pulls the arms back with a quarter of a g,
             for ever, and the faster you ski the further behind they trail.
             Air resistance relative to the SNOW is not what an arm feels.
             Angular damping stays small for the same reason - the joints are
             damped properly in drive(). */
          .setLinearDamping(0).setAngularDamping(0.4);
        const body = w.createRigidBody(d);
        const col = R.ColliderDesc.capsule(hh, r).setDensity(0).setMass(m)
          .setFriction(0.25).setRestitution(0)
          .setCollisionGroups(0x00010000);          /* the body never collides with itself */
        w.createCollider(col, body);
        this.b[n] = body;
        if (par) {
          const jd = R.JointData.spherical({ x: ap[0], y: ap[1], z: ap[2] }, { x: ac[0], y: ac[1], z: ac[2] });
          w.createImpulseJoint(jd, this.b[par], body, true);
          /* Stiffness is sized by the inertia the joint has to swing; damping
             has to be sized by the inertia the torque actually acts on, which
             is the segment's own, about its centre. Those differ by ~3x on a
             forearm, and sizing damping by the wrong one is what left the
             shins and forearms ringing. */
          /* Stiffness is sized by the inertia the joint has to swing. Damping
             is sized the same way, but then clamped by the segment's OWN
             inertia about its centre, because that is what the torque acts
             on: a damping impulse bigger than the momentum it would take to
             stop the limb overshoots, and overshoot is what rings. */
          const kids = []; (function walk(k) { kids.push(k);
            for (const q in SEG) if (SEG[q][0] === k) walk(q); })(n);
          let M = 0; for (const k of kids) M += SEG[k][3];
          /* A joint can only put torque on its own segment, so that segment's
             inertia is what both gains have to be built from: size the spring
             for the whole limb and the damper cannot keep up with it, which is
             exactly how a forearm ends up ringing at 3 Hz. Claiming a few times
             the segment's own inertia buys authority over the limb hanging off
             it and still leaves the damper able to answer; gravity
             compensation carries the static load, so the spring does not need
             to be strong enough to hold the arm up by itself. */
          const pi = body.principalInertia();
          const Ic = Math.max(1e-4, Math.max(pi.x, pi.y, pi.z));
          /* A capsule's inertia about its own length is far smaller than
             across it, so the same torque spins it that much harder. Scaling
             the twist by the ratio gives it the same response rate as the
             swing instead of the explosion it would get otherwise. */
          const tw = Math.min(1, Math.max(1e-4, Math.min(pi.x, pi.y, pi.z)) / Ic);
          const I = Math.min(this.distal(n), LEVER * Ic);
          const [wn, zeta] = MOTOR[n];
          this.j[n] = { par, ap, stiff: I * wn * wn, cap: I * AMAX, kids, M,
                        damp: 2 * zeta * I * wn, ic: 0.9 * Ic, tw };
        }
      }
      this.ready = true;
    }

    /* `pose` carries a target orientation per joint, as the child's rotation
       relative to its parent. `gain` scales every joint at once, so the body
       can go loose in the air and firm up again on the snow.

       This is a PD controller per joint, done by hand with torque impulses.
       Rapier's own joint motors are not exposed in this build, and writing it
       out is the better answer anyway: it is the same technique either way,
       and this way nothing depends on an API shape that moves between
       versions. Error as an axis-angle, damped by the relative spin, equal and
       opposite on the parent so the body does not push on thin air. */
    drive(pose, gain, dt) {
      if (!this.ready) return;
      const h = Math.min(dt || 1 / 120, 0.02);
      for (const n of NAMES) {
        const j = this.j[n], tgt = pose[n];
        if (!j || !tgt) continue;
        const child = this.b[n], par = this.b[j.par];
        _qp.copy(par.rotation()); _qc.copy(child.rotation());
        _qr.copy(_qp).invert().multiply(_qc);              /* where the joint is */
        _qe.copy(tgt).multiply(_qr.invert());              /* how far from where it should be */
        if (_qe.w < 0) { _qe.x = -_qe.x; _qe.y = -_qe.y; _qe.z = -_qe.z; _qe.w = -_qe.w; }
        const sn = Math.sqrt(Math.max(0, 1 - _qe.w * _qe.w));
        let ang = 2 * Math.atan2(sn, _qe.w);
        if (ang > Math.PI) ang -= 2 * Math.PI;
        if (sn > 1e-5) _ax.set(_qe.x / sn, _qe.y / sn, _qe.z / sn).applyQuaternion(_qp);
        else _ax.set(0, 0, 0);

        const wc = child.angvel(), wp = par.angvel();
        _dw.set(wc.x - wp.x, wc.y - wp.y, wc.z - wp.z);
        _tq.copy(_ax).multiplyScalar(ang * j.stiff * gain * h);
        _tq.addScaledVector(_dw, -Math.min(j.damp * gain * h, j.ic));

        /* Hold up the weight hanging off this joint directly, instead of
           making the spring do it by sagging until its error is big enough.
           Without this, a joint stiff enough to hold a pose needs more
           damping than it is allowed, and rings; with it the spring only ever
           has to answer for deviations, so it can be as soft as a real limb.
           Against APPARENT gravity, not the world's: in the air the whole
           rider is falling together and no joint is holding anything up, so
           compensating there would push the arms up by a full g - which is
           exactly what it was doing. */
        _cm.set(0, 0, 0);
        for (let k = 0; k < j.kids.length; k++) {
          const kb = this.b[j.kids[k]], kt = kb.translation(), km = SEG[j.kids[k]][3];
          _cm.x += kt.x * km; _cm.y += kt.y * km; _cm.z += kt.z * km;
        }
        _cm.multiplyScalar(1 / j.M);
        const pt = par.translation(), pq = par.rotation();
        _o.set(j.ap[0], j.ap[1], j.ap[2]).applyQuaternion(_qp);
        _cm.x -= pt.x + _o.x; _cm.y -= pt.y + _o.y; _cm.z -= pt.z + _o.z;
        _grav.copy(this.gvec).multiplyScalar(-j.M * GC);
        _tq.x += (_cm.y * _grav.z - _cm.z * _grav.y) * gain * h;
        _tq.y += (_cm.z * _grav.x - _cm.x * _grav.z) * gain * h;
        _tq.z += (_cm.x * _grav.y - _cm.y * _grav.x) * gain * h;
        /* Split off the twist about the limb's own axis. A capsule's inertia
           about its length is ~25x smaller than across it, so a torque sized
           for swinging a limb will spin it about its own axis hard enough to
           explode - and on a capsule that roll is invisible anyway. Keep a
           trace of it so sleeves and poles do not barrel-roll. */
        _bn.set(0, 1, 0).applyQuaternion(_qc);
        const tw2 = _tq.dot(_bn);
        _tq.addScaledVector(_bn, -tw2 * (1 - j.tw));

        const mag = _tq.length();
        if (!(mag === mag)) continue;                      /* a NaN here poisons the whole body */
        const cap = j.cap * h;
        if (mag > cap) _tq.multiplyScalar(cap / mag);

        child.applyTorqueImpulse(_tq, true);
        par.applyTorqueImpulse({ x: -_tq.x, y: -_tq.y, z: -_tq.z }, true);


      }
    }

    /* Inertia of this segment and everything hanging off it, about its own
       joint, measured from the rest pose. This is the number that decides what
       a joint's torque actually does, so the gains are built from it rather
       than guessed around it. */
    distal(name) {
      const self = SEG[name], par = SEG[name][0];
      /* joint position in the rest pose: parent's centre plus the anchor */
      const pc = this.rest[par], ap = self[4] || [0, 0, 0];
      const jx = pc[0] + ap[0], jy = pc[1] + ap[1], jz = pc[2] + ap[2];
      let I = 0;
      const walk = (n) => {
        const d = SEG[n], c = this.rest[n], m = d[3], hh = d[1], r = d[2];
        const dx = c[0] - jx, dy = c[1] - jy, dz = c[2] - jz;
        const L = 2 * hh + 2 * r;
        I += m * (dx * dx + dy * dy + dz * dz) + m * (3 * r * r + L * L) / 12;
        for (const k in SEG) if (SEG[k][0] === n) walk(k);
      };
      walk(name);
      return I;
    }

    /* Point the body at a pose given as world-space joint POSITIONS - the same
       ones the IK rig already produces. Each segment wants to lie along its own
       bone, so the target is the rotation taking the segment's axis onto that
       bone, expressed relative to its parent. Reusing the authored poses this
       way means every stance, grab and crash pose still drives the body; they
       just stop being obeyed exactly. */
    aim(pt, rootQ, out) {
      for (let i = 0; i < AIM.length; i++) {
        const [seg, from, to] = AIM[i];
        const body = this.b[seg]; if (!body) continue;
        _d.copy(pt[to]).sub(pt[from]);
        const par = SEG[seg][0];
        _qp2.copy(par === 'pelvis' ? rootQ : (out['_w' + par] || rootQ));
        if (_d.lengthSq() < 1e-8) { out[seg] = null; out['_w' + seg] = _qp2.clone(); continue; }
        _d.normalize();
        if (UP[seg]) _d.negate();                /* where local +Y should point */
        /* Swing only. Asking for a specific twist about the bone would mean
           inventing one, and the motors would then spend their strength
           rolling a capsule about its own axis where nothing is watching. */
        const r = body.rotation();
        _qa.set(r.x, r.y, r.z, r.w);
        _o.set(0, 1, 0).applyQuaternion(_qa);
        _qs.setFromUnitVectors(_o, _d).multiply(_qa);
        out['_w' + seg] = _qs.clone();
        out[seg] = _qp2.invert().multiply(_qs).clone();
      }
      return out;
    }

    /* Where the body actually ended up, as the same joint points the renderer
       already knows how to draw. */
    read(out) {
      for (let i = 0; i < READ.length; i++) {
        const [key, seg, off] = READ[i];
        const b = this.b[seg]; if (!b || !out[key]) continue;
        const t = b.translation(), q = b.rotation();
        _o.set(off[0], off[1], off[2]).applyQuaternion(_qs.set(q.x, q.y, q.z, q.w));
        out[key].set(t.x + _o.x, t.y + _o.y, t.z + _o.z);
      }
      return out;
    }

    /* Put every bone exactly on the posed skeleton and give it the rider's
       velocity. A body built at rest while the rider is already doing twenty
       metres a second spends a second being dragged into place, and a rider
       who is teleported - a respawn, a restart, the start of a run - drags it
       again, which looks like the limbs being torn off because very nearly
       that is what is happening. Cheaper to just put them where they belong. */
    snap(pt, rootQ, qmap, vel) {
      if (!this.ready) return;
      this._snap = true; this.vel = vel || ZERO;
      const save = this.dyn; this.dyn = {};
      this.sync(pt, rootQ, qmap, 0, 1 / 120);
      this.dyn = save; this._snap = false;
    }

    /* Which segments get a vote. Everything else is pinned to the posed
       skeleton each frame, so the physical part of the body can be widened one
       limb at a time instead of all at once - a kinematic segment is an
       immovable anchor for whatever hangs off it, which is exactly what you
       want while tuning. */
    setDyn(list) {
      const R = this.R;
      this.dyn = {};
      for (const n of list) this.dyn[n] = true;
      for (const n of NAMES) {
        const want = n === 'pelvis' ? false : !!this.dyn[n];
        const b = this.b[n]; if (!b) continue;
        b.setBodyType(want ? R.RigidBodyType.Dynamic : R.RigidBodyType.KinematicPositionBased, true);
        if (want) { b.setLinvel(ZERO, true); b.setAngvel(ZERO, true); }
      }
    }

    /* Hand it the posed skeleton as world-space joint points. Pinned segments
       are moved onto it outright; dynamic ones are given it as something to
       aim at and left to argue with gravity. qmap carries world orientations
       for segments the rig already knows the rotation of - the trunk and the
       boots - and may be omitted. */
    sync(pt, rootQ, qmap, gain, dt) {
      if (!this.ready) return;
      const tgt = this._t || (this._t = {});
      /* the pelvis is always the anchor: put it where the hips are */
      _o.set(0, -0.02, 0).applyQuaternion(rootQ);
      const cen = this._c || (this._c = {});
      (cen.pelvis || (cen.pelvis = new T.Vector3())).set(pt.hip.x - _o.x, pt.hip.y - _o.y, pt.hip.z - _o.z);
      if (this._snap) {
        this.b.pelvis.setTranslation(cen.pelvis, true);
        this.b.pelvis.setRotation(rootQ, true);
      } else {
        this.b.pelvis.setNextKinematicTranslation(cen.pelvis);
        this.b.pelvis.setNextKinematicRotation({ x: rootQ.x, y: rootQ.y, z: rootQ.z, w: rootQ.w });
      }

      for (let i = 0; i < AIM.length; i++) {
        const [seg, from, to] = AIM[i];
        const body = this.b[seg]; if (!body) continue;
        const par = SEG[seg][0];
        _d.copy(pt[to]).sub(pt[from]);
        if (_d.lengthSq() < 1e-8) { tgt[seg] = null; continue; }
        _d.normalize(); if (UP[seg]) _d.negate();
        _qp2b.copy(par === 'pelvis' ? rootQ : (tgt['_w' + par] || rootQ));
        if (this.dyn[seg]) {
          /* Take the parent's frame and swing it until it points down the
             bone. The pose only ever says which way a limb points, so the
             twist about that line has to come from somewhere; inheriting the
             parent's is what a shoulder does - turn your chest and your arm
             goes with it. Reading the twist off the limb's own current
             orientation instead, which is the obvious thing to do, quietly
             throws the information away: an arm hanging straight down points
             straight down no matter how far the body has spun, so the spring
             sees no error and the rider spins while their arms stay put. */
          _o.set(0, 1, 0).applyQuaternion(_qp2b);
          _qs.setFromUnitVectors(_o, _d).multiply(_qp2b);
        } else {
          /* Pinned. Where a rig orientation is on offer, use it: reconstructing
             one from two points leaves the twist about the bone undefined, and
             on the chest that twist is what decides where the shoulders are. */
          if (qmap && qmap[seg]) _qs.copy(qmap[seg]);
          else _qs.setFromUnitVectors(YAX, _d);
          /* Exactly where its own joint puts it: parent's centre, out along the
             anchor on the parent, back along the anchor on itself. Splitting
             the difference between two joint points instead leaves the chest
             several centimetres low, and the arms then hang off a shoulder
             that is not where the rig drew one. */
          const ap2 = SEG[seg][4], ac2 = SEG[seg][5];
          _o.set(ap2[0], ap2[1], ap2[2]).applyQuaternion(_qp2b);
          _ct.set(ac2[0], ac2[1], ac2[2]).applyQuaternion(_qs);
          const pc = cen[par] || cen.pelvis;
          (cen[seg] || (cen[seg] = new T.Vector3())).set(pc.x + _o.x - _ct.x, pc.y + _o.y - _ct.y, pc.z + _o.z - _ct.z);
          if (this._snap) {
            body.setTranslation(cen[seg], true); body.setRotation(_qs, true);
            body.setLinvel(this.vel, true); body.setAngvel(ZERO, true);
          } else {
            body.setNextKinematicTranslation(cen[seg]);
            body.setNextKinematicRotation({ x: _qs.x, y: _qs.y, z: _qs.z, w: _qs.w });
          }
        }
        if (this.dyn[seg]) {
          const bt = body.translation();
          (cen[seg] || (cen[seg] = new T.Vector3())).set(bt.x, bt.y, bt.z);
        }
        _qp2.copy(par === 'pelvis' ? rootQ : (tgt['_w' + par] || rootQ));
        tgt['_w' + seg] = (tgt['_w' + seg] || new T.Quaternion()).copy(_qs);
        tgt[seg] = this.dyn[seg]
          ? (tgt[seg] || new T.Quaternion()).copy(_qp2.invert().multiply(_qs))
          : null;
      }
      /* the boots are rigid, so the feet go exactly where the skis are */
      for (const sd of [0, 1]) {
        const n = sd ? 'footR' : 'footL', b = this.b[n];
        if (!b || this.dyn[n]) continue;
        const a = pt[sd ? 'ankR' : 'ankL'], q = (qmap && qmap[n]) || rootQ;
        _o.set(0, 0.06, 0).applyQuaternion(q);
        b.setNextKinematicTranslation({ x: a.x - _o.x, y: a.y - _o.y, z: a.z - _o.z });
        b.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
      }
      this.drive(tgt, gain, dt);
    }

    /* Pull a foot toward its ski. Not a hard constraint: the leg is allowed to
       be caught out by a landing, which is the whole point of having one. */
    foot(side, target, k) {
      const b = this.b[side === 0 ? 'footL' : 'footR'];
      const t = b.translation(), v = b.linvel();
      _d.set(target.x - t.x, target.y - t.y, target.z - t.z);
      b.applyImpulse({ x: (_d.x * k - v.x * 0.9) * 1.2, y: (_d.y * k - v.y * 0.9) * 1.2,
                       z: (_d.z * k - v.z * 0.9) * 1.2 }, true);
    }

    dispose() {
      if (!this.ready) return;
      for (const n of NAMES) if (this.b[n]) this.w.removeRigidBody(this.b[n]);
      this.b = {}; this.j = {}; this.ready = false;
    }
  }

  G.Ragdoll = Ragdoll;
  G.RAGSEG = SEG;
  G.RAGUP = UP;
  G.RAGREAD = READ;
  G.ragGC = (v) => { GC = v; };
})();
