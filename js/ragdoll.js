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
  const SEG = {
    pelvis: [null, 0.10, 0.15, 11],
    chest: ['pelvis', 0.17, 0.17, 20, [0, 0.10, 0], [0, -0.17, 0]],
    head: ['chest', 0.09, 0.11, 5, [0, 0.17, 0], [0, -0.09, 0]],

    thighL: ['pelvis', 0.19, 0.09, 7.5, [-0.09, -0.10, 0], [0, 0.19, 0]],
    shinL: ['thighL', 0.19, 0.07, 3.5, [0, -0.19, 0], [0, 0.19, 0]],
    footL: ['shinL', 0.06, 0.07, 1.2, [0, -0.19, 0], [0, 0.06, 0]],
    thighR: ['pelvis', 0.19, 0.09, 7.5, [0.09, -0.10, 0], [0, 0.19, 0]],
    shinR: ['thighR', 0.19, 0.07, 3.5, [0, -0.19, 0], [0, 0.19, 0]],
    footR: ['shinR', 0.06, 0.07, 1.2, [0, -0.19, 0], [0, 0.06, 0]],

    uarmL: ['chest', 0.14, 0.055, 2.2, [-0.19, 0.13, 0], [0, 0.14, 0]],
    farmL: ['uarmL', 0.14, 0.05, 1.6, [0, -0.14, 0], [0, 0.14, 0]],
    uarmR: ['chest', 0.14, 0.055, 2.2, [0.19, 0.13, 0], [0, 0.14, 0]],
    farmR: ['uarmR', 0.14, 0.05, 1.6, [0, -0.14, 0], [0, 0.14, 0]],
  };

  const NAMES = Object.keys(SEG);
  const _qp = new T.Quaternion(), _qc = new T.Quaternion(), _qr = new T.Quaternion();
  const _qe = new T.Quaternion(), _ax = new T.Vector3(), _tq = new T.Vector3();

  /* How hard each joint fights to reach its pose. The trunk is strong because a
     rider holds their core against everything; the further out a limb is the
     weaker it gets, so hands and feet trail and arms swing. Too strong
     everywhere and it is a puppet again; too weak and it is a corpse. */
  const MOTOR = {
    chest: [26, 3.2], head: [7, 1.0],
    thighL: [18, 2.3], shinL: [12, 1.6], footL: [8, 1.0],
    thighR: [18, 2.3], shinR: [12, 1.6], footR: [8, 1.0],
    uarmL: [4.2, 0.7], farmL: [2.4, 0.4],
    uarmR: [4.2, 0.7], farmR: [2.4, 0.4],
  };
  /* A PD controller will happily ask for a torque that throws a limb into
     orbit if the error is large or a frame runs long. Nothing may exceed this. */
  const TQMAX = 2.2;

  class Ragdoll {
    constructor(RAPIER, world) {
      this.R = RAPIER; this.w = world; this.b = {}; this.j = {}; this.ready = false;
    }

    build(origin) {
      const R = this.R, w = this.w;
      /* Place each segment where its anchors say it belongs before stepping
         anything, or the solver spends its first frames yanking a pile of
         overlapping capsules apart. */
      const at = {}; at.pelvis = [origin.x, origin.y, origin.z];
      for (const n of NAMES) {
        const S = SEG[n];
        if (!S[0]) continue;
        const pa = at[S[0]], ap = S[4], ac = S[5];
        at[n] = [pa[0] + ap[0] - ac[0], pa[1] + ap[1] - ac[1], pa[2] + ap[2] - ac[2]];
      }
      for (const n of NAMES) {
        const [par, hh, r, m, ap, ac] = SEG[n];
        const d = R.RigidBodyDesc.dynamic()
          .setTranslation(at[n][0], at[n][1], at[n][2])
          .setLinearDamping(0.12).setAngularDamping(3.5);
        const body = w.createRigidBody(d);
        const col = R.ColliderDesc.capsule(hh, r).setDensity(0).setMass(m)
          .setFriction(0.25).setRestitution(0)
          .setCollisionGroups(0x00010000);          /* the body never collides with itself */
        w.createCollider(col, body);
        this.b[n] = body;
        if (par) {
          const jd = R.JointData.spherical({ x: ap[0], y: ap[1], z: ap[2] }, { x: ac[0], y: ac[1], z: ac[2] });
          w.createImpulseJoint(jd, this.b[par], body, true);
          const [stiff, damp] = MOTOR[n];
          this.j[n] = { par, stiff, damp };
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
        _tq.copy(_ax).multiplyScalar(ang * j.stiff * gain);
        _tq.x -= (wc.x - wp.x) * j.damp * gain;
        _tq.y -= (wc.y - wp.y) * j.damp * gain;
        _tq.z -= (wc.z - wp.z) * j.damp * gain;
        _tq.multiplyScalar(h);
        const mag = _tq.length();
        if (!(mag === mag)) continue;                      /* a NaN here poisons the whole body */
        if (mag > TQMAX) _tq.multiplyScalar(TQMAX / mag);

        child.applyTorqueImpulse(_tq, true);
        par.applyTorqueImpulse({ x: -_tq.x, y: -_tq.y, z: -_tq.z }, true);
      }
    }

    dispose() {
      if (!this.ready) return;
      for (const n of NAMES) if (this.b[n]) this.w.removeRigidBody(this.b[n]);
      this.b = {}; this.j = {}; this.ready = false;
    }
  }

  G.Ragdoll = Ragdoll;
  G.RAGSEG = SEG;
})();
