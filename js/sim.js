/* Cascade Lines — rider physics, tricks, grinds, combo scoring and boost.
   The simulation works in run coordinates: s = distance down the run, x = offset
   to the rider's right of the centreline, y = height. No rendering in here. */
(function () {
  'use strict';
  const G = window.G;
  const g = 9.81, PI = Math.PI, TAU = PI * 2;
  const CHAIN = (G.CHAIN = 6);   // seconds on the snow before a combo banks
  /* ---- carving ---------------------------------------------------------
     A ski tipped on edge at angle phi cuts an arc of radius R0*cos(phi), where
     R0 is the sidecut radius ground into it. Yaw rate is then v/R, so at a
     given edge angle a faster skier sweeps the SAME arc more quickly - the
     opposite of what this used to do, where turning got lazier the faster you
     went. What actually limits a fast turn is grip: the edge can only hold so
     much sideways before it lets go, and v^2/R grows with speed until it does.
     EDGE_MU is how many g of side force a good edge holds on firm snow. Real
     skiers manage one to two; a racer on race snow more. It is set at the top
     of that range because these runs are narrower than a real trail, and a
     model that is honest about its shape can still pick its constants. */
  const SIDECUT = { ski: 17, board: 11 };   // metres, a mid-radius all-mountain shape
  const EDGE_MAX = 1.15;                    // rad: how far full input tips the ski (66 deg)
  const EDGE_MU = 2.05;                     // g of lateral grip at full edge on firm snow
  const DECAMBER = 0.17;                    // a loaded ski bends, tightening its own arc
  const SKID_BRAKE = 0.42;                  // how hard a washing edge scrubs
  const PIVOT = 1.9;                        // rad/s of flat-ski pivot, only when slow
  const SPIN = 6.5;   // rad/s while a spin key is held (about 372 deg/s)
  const FLIP = 9.5;   // rad/s while a flip key is held

  /* ---- air -------------------------------------------------------------
     Drag is 0.5*rho*Cd*A*v^2, and on a mountain neither rho nor A is a
     constant. Density falls about 12 per cent by two thousand metres, which is
     where these runs are, so the same tuck is quicker up top than it would be
     at sea level. Area is whatever shape the rider is at the time, which is
     not a switch between tucked and not. */
  const MASS = 80;                 // kg, rider and gear
  const CDA_TUCK = 0.42, CDA_UP = 0.68, CDA_BRAKE = 1.1, CDA_AIR = 0.62;
  const rhoAt = (m) => 1.225 * Math.exp(-m / 8400);

  /* ---- what the snow is like today ------------------------------------
     Snow speed is not a constant and not monotonic in temperature. Very cold
     snow is SLOW: the crystals stay sharp and no meltwater film forms under
     the ski. Snow near freezing is slow too, for the opposite reason - the
     film turns to slush and sucks. In between, around -3, is where skis run
     fastest, which is why wax comes in temperature bands. Overnight cold also
     sets the surface hard, so the edges bite better at dawn than they do on
     an afternoon that has been in the sun. */
  const SNOWT = {
    dawn: { t: -8, firm: 1.08 }, midday: { t: -1, firm: 0.94 },
    dusk: { t: -4, firm: 1.05 }, night: { t: -11, firm: 1.12 },
  };
  const SNOWWX = {
    clear: [0, 0], light: [0.18, -1], medium: [0.4, -2], heavy: [0.7, -3], blizzard: [1, -4],
  };
  function snowFor(def, ghost) {
    /* par is set in reference conditions, the way it is set on rental gear:
       choosing dusk should change how the run feels, not move the goalposts */
    const sky = ghost || !G.skyFor ? { timeKey: 'midday', wxKey: 'clear' } : G.skyFor(def);
    const b = SNOWT[sky.timeKey] || SNOWT.midday, w = SNOWWX[sky.wxKey] || SNOWWX.clear;
    const T = b.t + w[1], off = T + 3;
    return {
      mu0: 0.0305 + 0.00028 * off * off * (T > -3 ? 2.2 : 1),
      grip: b.firm * (1 - w[0] * 0.26),
      fresh: w[0],
    };
  }

  /* Loose snow has nothing for an edge to bite: grip falls away as it deepens. */
  const pwGrip = (pw) => Math.min(0.55, pw * 0.5);

  const GRABS = (G.GRABS = {
    ski: { 1: 'Mute', 2: 'Safety', 3: 'Tail', 4: 'Japan' },
    board: { 1: 'Indy', 2: 'Melon', 3: 'Tail', 4: 'Nose' },
  });
  const SPINPTS = [0, 100, 300, 600, 1000, 1500, 2100, 2800, 3600, 4500];
  const FLIPPTS = [0, 600, 1500, 2700, 4200];

  /* Trick naming, scoring and combo banking, shared by both ways of riding. */
  G.Trick = {
    chainMult(sim) { return Math.min(5, 1 + 0.5 * (sim.chain.n - 1)); },
    scoreAir(sim, sketchy) {
      const n180 = Math.floor(Math.abs(sim.spin) / PI + 0.4), nf = Math.round(Math.abs(sim.flip) / TAU), back = sim.flip > 0;
      const grabs = Object.keys(sim.grabT).filter((k) => sim.grabT[k] > 0.18), gn = GRABS[sim.gear];
      let pts = 0, name = '';
      if (nf > 0) pts += FLIPPTS[Math.min(nf, 4)];
      if (n180 > 0) pts += SPINPTS[Math.min(n180, 9)];
      if (nf > 0 && n180 > 0) {
        name = nf > 1 ? (nf === 2 ? 'Double' : 'Triple') + ' Cork ' + (n180 * 180 + nf * 360) : (back ? 'Rodeo ' : 'Misty ') + n180 * 180;
        pts *= 1.3;
      } else if (nf > 0) name = (nf === 2 ? 'Double ' : nf >= 3 ? 'Triple ' : '') + (back ? 'Backflip' : 'Frontflip');
      else if (n180 > 0) name = String(n180 * 180);
      if (grabs.length) {
        let gp = 0; grabs.forEach((k) => { gp += 150 + Math.min(sim.grabT[k], 1.5) * 420; });
        name += (name ? ' ' : '') + grabs.map((k) => gn[k]).join(' + ');
        pts = (pts + gp) * (n180 > 0 || nf > 0 ? 1.15 : 1);
      }
      if (!name) { if (sim.air < 0.9) return; name = sim.air > 1.7 ? 'Big Air' : 'Air'; pts = sim.air * 70; }
      else pts += sim.air * 80;
      if (sim.takeSw) { name = 'Switch ' + name; pts *= 1.15; }
      G.Trick.add(sim, name, pts, sketchy);
    },
    add(sim, name, pts, sketchy) {
      const rep = sim.counts[name] || 0; sim.counts[name] = rep + 1;
      const p = Math.max(10, Math.round((pts * [1, 0.75, 0.5, 0.35][Math.min(rep, 3)] * (sketchy ? 0.5 : 1)) / 10) * 10);
      const ch = sim.chain; ch.pts += p; ch.n++; ch.timer = CHAIN; ch.last = name;
      sim.boost = Math.min(1, sim.boost + Math.min(0.34, p / 2200)); sim.tricks++;
      if (!sim.bestTrick || p > sim.bestTrick.pts) sim.bestTrick = { name, pts: p };
      sim.emit('trick', { name, pts: p, sketchy, n: ch.n, mult: G.Trick.chainMult(sim), total: ch.pts, rep });
    },
    bank(sim) {
      const ch = sim.chain; if (!ch.n) return;
      const mult = G.Trick.chainMult(sim), gain = Math.round(ch.pts * mult);
      sim.score += gain; if (ch.n > sim.bestChain) sim.bestChain = ch.n;
      sim.emit('bank', { gain, n: ch.n, mult });
      sim.chain = { pts: 0, n: 0, timer: 0, last: '' };
    },
  };

  class Sim {
    constructor(run, gear, opts) {
      this.run = run; this.gear = gear || 'ski'; this.ghost = !!(opts && opts.ghost); this.events = [];
      this.safety = !this.ghost && !(G.Save && G.Save.data.safety === false);   /* trick safety, on unless turned off */
      this.eff = this.ghost || !G.gearEff ? { speed: 0, grip: 0 } : G.gearEff();   /* par times are ridden on rentals */
      this.sidecut = SIDECUT[gear] || SIDECUT.ski;
      this.snow = snowFor((run && run.def) || {}, this.ghost);
      /* real elevations, in feet in the data because that is how lift maps
         print them; density is worked out once for each end of the run */
      const ev = (run && run.def && run.def.elev) || [6000, 5000];
      this.rhoTop = rhoAt(ev[0] * 0.3048); this.rhoBot = rhoAt(ev[1] * 0.3048);
      this.skid = 0; this.gLoad = 1; this.nAcc = g;
      /* swing weight: a board is shorter than a pair of skis and comes round
         that bit more willingly */
      this.swing = this.gear === 'board' ? 0.94 : 1;
      this.inertia = 1; this.Iprev = 1; this.phase = 0; this.chatter = 0; this.impactG = 0; this.fore = 0;
      this.reset();
    }
    emit(type, data) { const e = data || {}; e.type = type; this.events.push(e); }
    reset() {
      const r = this.run;
      this.s = -9; this.x = 0; this.y = r.height(-9, 0); this.v = 0; this.th = 0; this.vy = 0;
      this.state = 'ready'; this.bodyYaw = 0; this.spin = 0; this.flip = 0; this.spinV = 0; this.flipV = 0; this.flipDir = 1; this.sw = false;
      this.air = 0; this.t = 0; this.score = 0; this.boost = 0.5; this.boosting = false; this.charge = 0; this.charging = false;
      this.preSteer = 0; this.spinCap = 0; this.gmeter = 0; this.noHeight = 0;
      this.heldX = false; this.spinTgt = 0; this.spinKeep = 0;
      this.item = 0; this.rocket = 0; this.magnet = 0; this.shield = 0; this.blind = 0; this.slip = 0;
      this.recov = 0; this.roll = 0;   /* roll is emergent in the renderer, which writes it back */
      this.hazards = []; this.boxes = null;
      this.grab = 0; this.autoG = 0; this.grabT = {}; this.rail = null; this.grind = null; this.crashT = 0; this.inv = 0; this.counts = {};
      this.chain = { pts: 0, n: 0, timer: 0, last: '' };
      this.finished = false; this.finishTime = 0; this.maxV = 0; this.airTotal = 0; this.tricks = 0; this.crashes = 0; this.bestChain = 0; this.bestTrick = null;
      this.steer = 0; this.braking = false; this.tuck = false; this.slope = 0; this.gns = 0; this.gnx = 0; this.takeSw = false; this.clear = 0; this.landT = 9; this.landHard = 0;
      this.sink = 0; this.pw = 0; this.penalty = 0; this.gateI = 0; this.gatesHit = 0; this.gatesMissed = 0; this.gateStreak = 0; this.bestStreak = 0;
      this.gates = this.run.gates || [];
      if (!this.ghost) for (const o of r.orbs) o.taken = false;
    }
    go() { if (this.state === 'ready') { this.state = 'ground'; this.v = 7.5; } }
    chainMult() { return G.Trick.chainMult(this); }

    step(dt, inp) {
      if (this.state === 'ready') { this.y = this.run.height(this.s, this.x); return; }
      if (!this.finished) this.t += dt;
      if (this.inv > 0) this.inv -= dt;
      this.landT += dt;
      const st = this.state;
      this.boosting = !!inp.boost && this.boost > 0.01 && st !== 'crash' && !this.finished;
      if (this.boosting) this.boost = Math.max(0, this.boost - 0.27 * dt); else this.boost = Math.min(1, this.boost + 0.012 * dt);
      if (st === 'ground') this.stepGround(dt, inp);
      else if (st === 'air') this.stepAir(dt, inp);
      else if (st === 'grind') this.stepGrind(dt, inp);
      else this.stepCrash(dt);
      if (this.state !== 'crash' && !this.ghost) { this.pickups(); this.collide(); }
      if (!this.finished && this.s >= this.run.finishS) { this.finished = true; this.finishTime = this.t + this.penalty; this.emit('finish'); }
      if (this.finished && this.chain.n && this.state === 'ground') this.bank();
      if (this.v > this.maxV) this.maxV = this.v;
      if (this.gmeter > 0) this.gmeter = Math.max(0, this.gmeter - dt * 0.34);   /* the legs recover */
      if (this.rocket > 0) { this.rocket -= dt; this.v += 26 * dt; }
      if (this.magnet > 0) this.magnet -= dt;
      if (this.blind > 0) this.blind -= dt;
    }

    stepGround(dt, inp) {
      const run = this.run;
      let ix = inp.x, iy = inp.y, jump = inp.jump;
      if (this.finished) { ix = G.clamp(-this.x * 0.04 - this.th * 2.2, -1, 1); iy = this.s > run.finishS + 10 ? 1 : 0; jump = false; }
      const k = run.kapAt(this.s), jac = Math.max(0.35, 1 - k * this.x);
      const braking = iy > 0.3, tuck = iy < -0.3;
      this.braking = braking; this.tuck = tuck;
      this.steer = G.damp(this.steer, ix, 6.2, dt);   /* eases onto an edge instead of jumping onto it */
      const e = 0.6, s = this.s, x = this.x;
      const gs = (run.height(s + e, x) - run.height(s - e, x)) / (2 * e) / jac;
      const gx = (run.height(s, x + e) - run.height(s, x - e)) / (2 * e);
      const c = Math.cos(this.th), sn = Math.sin(this.th);
      const m = gs * c + gx * sn;
      this.slope = m; this.gns = gs; this.gnx = gx;
      /* skis seek the fall line, more so when slow or on a banked wall */
      const gmag = Math.hypot(gs, gx);
      if (gmag > 0.02) {
        const pull = (gmag * 3.0) / (this.v * 0.15 + 1);
        this.th += G.wrapPi(Math.atan2(-gx, -gs) - this.th) * Math.min(1, pull * dt) * (Math.abs(ix) > 0.2 ? 0.35 : 1);
      }
      let a = (-g * m) / (1 + m * m);
      const off = Math.max(0, Math.abs(x) - run.hwAt(s)), sc = run.secAt(s);

      /* ---- how hard the snow is being pressed ---------------------------
         Everything the edges do is paid for out of the normal load, and that
         load is not simply the rider's weight: on a pitch only cos(slope) of
         it bears on the snow, and following a curved surface needs v^2*kappa
         more on top. So a gully compression hands you grip you did not have
         and a crest takes it away - which is why skis go light over a roll. */
      const cosT = 1 / Math.sqrt(1 + m * m);
      const cs0 = Math.cos(this.th), ss0 = Math.sin(this.th);
      const hHere = run.height(s, x);
      const curv = (run.height(s + e * cs0, x + e * ss0) - 2 * hHere
                  + run.height(s - e * cs0, x - e * ss0)) / (e * e);
      const kTerr = curv / Math.pow(1 + m * m, 1.5);
      /* Capped: past about four g the snow gives, the legs give, and a rider
         is bottoming out rather than being pressed harder. Terrain sampled
         over half a metre can also report a sharper hollow than really exists. */
      this.nAcc = G.clamp(g * cosT + this.v * this.v * kTerr, 0, 4.4 * g);

      /* ---- the arc ------------------------------------------------------- */
      /* ---- fore and aft ---------------------------------------------------
         Pressure on the shovel is what makes a tip bite at the start of a
         turn. Get in the back seat and the tips come up: no good at all on a
         groomer, exactly what you want in deep snow, and where a steep pitch
         puts you whether you meant to go there or not. */
      const foreWant = G.clamp(-iy, 0, 1) * 0.55 - G.clamp(iy, 0, 1) * 0.5 - G.clamp(-m * 1.1, 0, 0.5);
      this.fore = G.damp(this.fore, foreWant, 4, dt);
      const back = Math.max(0, -this.fore);

      const edge = EDGE_MAX * Math.abs(this.steer);
      const dir = this.steer >= 0 ? 1 : -1;
      let Rc = Math.max(2.2, this.sidecut * Math.cos(edge));
      /* one pass of decamber: the arc tightens under its own load */
      Rc = Math.max(2.2, Rc / (1 + DECAMBER * Math.min(4, (this.v * this.v) / Rc / g)));
      const aNeed = Math.abs(this.steer) < 0.02 ? 0 : (this.v * this.v) / Rc;
      /* Riding backwards the shovel is behind you and the tail is doing the
         steering, which it was not shaped to do. */
      const grip = EDGE_MU * (1 + this.eff.grip) * this.snow.grip
                 * (1 - pwGrip(run.powAt(s))) * (1 - 0.32 * back) * (this.sw ? 0.84 : 1);
      const aGrip = grip * this.nAcc;
      /* A hard edge near its limit does not let go cleanly: it bites, slips a
         little, bites again. That is chatter, and it is why ice feels like it
         is trying to shake the ski out from under you. */
      this.phase += dt;
      const onEdge = this.skid > 0.02 && this.skid < 0.55 && this.v > 15 && this.snow.grip > 0.92 && run.powAt(s) < 0.15;
      this.chatter = G.damp(this.chatter, onEdge ? 1 : 0, 7, dt);
      const aTurn = Math.min(aNeed, aGrip) * (1 - 0.09 * this.chatter * (0.5 + 0.5 * Math.sin(this.phase * 44)));
      this.skid = aNeed > 1e-3 ? G.clamp(1 - aGrip / aNeed, 0, 1) : 0;
      this.gLoad = Math.hypot(aTurn, this.nAcc) / g;
      let omega = this.v > 0.5 ? (aTurn / this.v) * dir : 0;
      /* slow enough and nobody carves - they pivot the skis across and push */
      omega += dir * Math.abs(this.steer) * PIVOT * Math.max(0, 1 - this.v / 9);
      this.th += omega * (braking ? 1.25 : 1) * (tuck ? 0.72 : 1) * dt;
      const pw = (this.pw = run.powAt(s));
      /* Deep snow holds a moving ski up. The lift is a planing force, so it
         goes as v^2 and you ride higher the faster you go - which is why the
         way out of trouble in powder is speed, and why stopping buries you. */
      const planing = 1 / (1 + (this.v * this.v) / 190) / (1 + 0.55 * back);
      this.sink = G.damp(this.sink, pw * 0.3 * planing, 6, dt);
      /* Friction against the snow, by how fast you are going over it: dry and
         grabby from a standstill, lowest once the ski has warmed a film under
         itself, creeping up again when that film gets thick enough to drag. */
      const mu = (this.snow.mu0 * (0.62 + 0.38 / (1 + this.v / 5)) + 0.0003 * this.v
                + this.sink * 0.065 + Math.min(off, 6) * 0.035) * (1 - this.eff.speed * 0.85);
      /* Frontal area follows the actual shape, not a tuck flag: easing out of
         a tuck feeds in drag gradually, and a turn opens the rider up a bit. */
      const tuckAmt = G.clamp(-iy, 0, 1), brakeAmt = G.clamp(iy, 0, 1);
      const cda = G.lerp(CDA_UP, CDA_TUCK, tuckAmt) + (CDA_BRAKE - CDA_UP) * brakeAmt
                + 0.07 * Math.abs(this.steer) + (this.sw ? 0.05 : 0);
      const vrel = this.v - this.windAlong();
      let drag = (0.5 * this.rho() * cda / MASS) * vrel * Math.abs(vrel);
      if (sc.mog) drag += 0.004 * this.v * this.v;   /* bumps, not air */
      if (braking) a -= 6 + 0.14 * this.v;
      if (this.boosting) { a += 6; drag *= 0.8; }
      /* A carved ski gives up very little; a skidding one is a brake, which is
         the whole reason carving is fast. Scrub follows the skid, not the
         steering input, so a clean high-edge turn costs almost nothing and a
         washed one bleeds speed hard. */
      a -= mu * this.nAcc + drag
         + SKID_BRAKE * this.skid * aGrip
         + 0.0004 * (1 - this.eff.grip * 1.6) * Math.abs(this.steer) * this.v * this.v;
      /* poling and skating: a push at low speed so mellow pitches still get moving */
      if (!braking && !this.finished && this.v < 15) a += (tuck ? 3.4 : 2.0) * (1 - this.v / 15);
      this.v += a * dt; if (this.v < 0) this.v = 0;
      if (!braking && !this.finished && this.v < 2.4) this.v = Math.min(2.4, this.v + 3.5 * dt);

      const prevS = this.s, prevX = this.x;
      const ds = (this.v * c * dt) / jac;
      this.s += ds; this.x += this.v * sn * dt; this.th = G.clamp(this.th - k * ds, -1.6, 1.6);
      if (this.s > run.L - 14) { this.s = run.L - 14; this.v = 0; }
      if (this.gates.length) this.checkGates(prevS, prevX);

      if (jump && !this.finished) { this.charging = true; this.charge = Math.min(1, this.charge + dt * 1.7); }
      /* Winding a spin up BEFORE the lip is what buys a fast one, the way the
         stick deflection does in Steep. Leave it until you are in the air and
         you get a lazy rotation instead. */
      if (Math.abs(ix) > 0.25 && (this.charging || this.air < 0.12)) this.preSteer = G.clamp(this.preSteer + ix * dt, -0.42, 0.42);
      else this.preSteer = G.damp(this.preSteer, 0, 2.6, dt);
      const hN = run.height(this.s, this.x);
      const cs = Math.cos(this.th), ss = Math.sin(this.th);
      const mB = (hN - run.height(this.s - 2 * cs, this.x - 2 * ss)) / 2;
      const mA = (run.height(this.s + 1.2 * cs, this.x + 1.2 * ss) - hN) / 1.2;
      this.y = hN; this.vy = this.v * m;
      let launched = false;
      if (this.charging && !jump) {
        this.vy = this.v * Math.max(mB, m) + 4.7 + 4.9 * this.charge; launched = true; this.emit('pop', { charge: this.charge });
      } else if (this.v > 5 && (this.v * this.v * (mB - mA)) / 1.6 > g * (sc.mog && this.v < 22 && run.featH(this.s, this.x) < 0.05 ? 9 : 1.6)) {
        this.vy = this.v * mB;
        if (this.charging) { this.vy += (4.7 + 4.9 * this.charge) * 0.75; this.emit('pop', { charge: this.charge }); }
        launched = true;
      }
      if (launched) { this.charging = false; this.charge = 0; this.toAir(); }
      if (this.chain.n > 0) { this.chain.timer -= dt; if (this.chain.timer <= 0) this.bank(); }
      if (this.state !== 'air' || launched) this.railCheck();
    }

    toAir() {
      this.state = 'air'; this.air = 0; this.spin = 0; this.flip = 0; this.spinV = 0; this.flipV = 0;
      this.grab = 0; this.autoG = 0; this.grabT = {}; this.takeSw = this.sw;
      this.spinCap = Math.abs(this.preSteer) / 0.42;   /* 0 to 1, latched for this air */
      this.heldX = false; this.spinTgt = this.bodyYaw; this.spinKeep = 0;
      this.preSteer = 0;
      this.emit('takeoff');
    }

    /* Air density where the rider is now - thinner at the top of the run. */
    rho() {
      const f = G.clamp(this.s / Math.max(1, this.run.L), 0, 1);
      return this.rhoTop + (this.rhoBot - this.rhoTop) * f;
    }

    /* The wind's component along the way the rider is pointing, so a headwind
       holds them up and a tailwind pushes. Ghosts ride in still air, the same
       way they ride on rentals: a par time should not depend on the breeze. */
    windAlong() {
      const W = G.Wind;
      if (this.ghost || !W || !W.v) return 0;
      const psi = this.run.psiAt(this.s) + this.th;
      return W.v.x * Math.sin(psi) + W.v.z * Math.cos(psi);
    }

    /* The gradient of the snow along the way the rider is travelling. */
    slopeAt(s, x) {
      const e = 0.6, c = Math.cos(this.th), sn = Math.sin(this.th), run = this.run;
      return (run.height(s + e * c, x + e * sn) - run.height(s - e * c, x - e * sn)) / (2 * e);
    }

    /* Roughly how long until the snow. The ground is falling away underneath at
       v*slope, which on anything steep is most of the answer - measure against
       flat ground and a long skimming air reads as about to land the whole way
       down. */
    timeToLand() {
      const h = Math.max(0, this.y - this.run.height(this.s, this.x));
      const vrel = this.vy - this.v * this.slopeAt(this.s, this.x);
      return (vrel + Math.sqrt(Math.max(0, vrel * vrel + 2 * g * h))) / g;
    }

    stepAir(dt, inp) {
      const run = this.run;
      this.air += dt; this.airTotal += dt;
      this.sink = G.damp(this.sink, 0, 9, dt);
      const prevS = this.s, prevX = this.x;
      this.vy -= g * dt; this.y += this.vy * dt;
      /* Same air, same rider. A tucked grab is slipperier than a spread eagle,
         so holding one actually buys a little distance. */
      const cdaAir = CDA_AIR * (this.grab > 0.3 ? 0.82 : 1) * (1 + 0.1 * Math.min(1, Math.abs(this.spinV) / 6));
      const vrelA = this.v - this.windAlong();
      this.v -= (0.5 * this.rho() * cdaAir / MASS) * vrelA * Math.abs(vrelA) * (1 - this.eff.speed) * dt;
      if (this.boosting && this.v < 38) this.v += 3 * dt;
      const k = run.kapAt(this.s), jac = Math.max(0.35, 1 - k * this.x);
      const ds = (this.v * Math.cos(this.th) * dt) / jac;
      this.s += ds; this.x += this.v * Math.sin(this.th) * dt; this.th -= k * ds;
      if (this.s > run.L - 14) { this.s = run.L - 14; this.v = 0; }

      let ix = this.finished ? 0 : inp.x, iy = this.finished ? 0 : inp.y;
      const sr = SPIN * (this.gear === 'board' ? 1.06 : 1);
      const tLand = this.timeToLand();

      /* Trick safety, on by default: below a certain height the game simply
         will not start a rotation for you, rather than let you commit to one
         you cannot finish. Turn it off for more rope close to the ground. */
      if (this.safety && !this.spin && !this.flip && tLand < 0.42 && (ix || iy)) {
        ix = 0; iy = 0;
        if (this.air > 0.06 && this.noHeight <= 0) { this.noHeight = 1.2; this.emit('noheight'); }
      }
      if (this.noHeight > 0) this.noHeight -= dt;

      /* Rotation authority: weak at the apex, firm as the ground comes up. A
         released spin keeps most of its momentum up high and is only hauled
         round to a landing once there is a landing to haul it round to. */
      /* ---- how big the rider is ------------------------------------------
         Angular momentum is conserved up here: there is nothing to push
         against, so pulling in spins you faster and opening up slows you
         down. It is the skater pulling their arms in, and it is why a
         grabbed spin comes round quicker than the same spin held open -
         and why letting go of a grab late is how you stop one. */
      const tuckA = G.clamp(-iy, 0, 1);
      const Iwant = this.swing * (1 - 0.3 * (this.grab ? 1 : 0) - 0.1 * tuckA);
      this.inertia = G.damp(this.inertia, Iwant, 9, dt);
      if (this.Iprev > 0.05) {
        const k = this.Iprev / this.inertia;
        this.spinV *= k; this.flipV *= k; this.spinKeep *= k;
      }
      this.Iprev = this.inertia;
      /* and the air does resist a rotation, a spread one more than a tucked */
      this.spinKeep *= Math.exp(-0.13 * this.inertia * this.rho() * dt);

      const auth = G.clamp(1 - tLand / 1.12, 0, 1);
      /* No input means the rider is trying to find the landing: the renderer
         unwinds the roll on this same authority, since roll is its business. */
      this.recov = Math.abs(ix) > 0.25 || Math.abs(iy) > 0.25 ? 0 : auth;

      if (Math.abs(ix) > 0.25) {
        /* The cap latched at takeoff sets how hard this one goes round. */
        const rate = sr * (0.52 + 0.48 * this.spinCap) / this.inertia;
        const tgt = ix * rate;
        this.heldX = true;
        /* Winding a rotation up is quick; killing the one you have and sending
           it back the other way is not. There is a body's worth of angular
           momentum in it, and nothing in the air to push against. */
        const fighting = this.spinV !== 0 && tgt * this.spinV < 0;
        this.spinV = G.damp(this.spinV, tgt, fighting ? 2.8 : 11, dt);
      } else {
        /* Let go and the rotation CARRIES ON, at the rate it was already
           turning, round to the next clean landing - and then stops. It should
           look like the key is still down until the body comes square, because
           that is what a rider does: you do not stop a 360 at 340 and twitch
           the last twenty degrees in.

           The old version ramped its authority with how close the ground was,
           so almost nothing happened at the apex and the whole correction
           arrived in the last fifth of a second. That is the flick. */
        if (this.heldX) {
          /* The moment of release. Pick where this rotation is going to finish,
             ONCE, and commit to it. Recomputing the target every frame never
             settles: the body arrives a few degrees past square, those few
             degrees count as "still turning", so it picks the NEXT half-turn
             and goes round again, for ever. */
          this.heldX = false;
          const d = Math.abs(this.spinV) > 1.2 ? (this.spinV > 0 ? 1 : -1) : 0;
          this.spinTgt = d
            ? (d > 0 ? Math.ceil(this.bodyYaw / PI - 1e-3) : Math.floor(this.bodyYaw / PI + 1e-3)) * PI
            : Math.round(this.bodyYaw / PI) * PI;
          this.spinKeep = Math.max(Math.abs(this.spinV), sr * 0.42);
        }
        /* hold the rate you had all the way round, easing only over the last
           stretch so it arrives square rather than sailing past */
        const err = this.spinTgt - this.bodyYaw;
        const want = (err >= 0 ? 1 : -1) * Math.min(this.spinKeep, Math.abs(err) * 6.5);
        this.spinV = G.damp(this.spinV, want, 11, dt);
      }

      if (Math.abs(iy) > 0.25) {
        const rate = FLIP * (0.7 + 0.3 * this.spinCap) / this.inertia;
        const tgt = iy * rate, fighting = this.flipV !== 0 && tgt * this.flipV < 0;
        this.flipV = G.damp(this.flipV, tgt, fighting ? 3.0 : 11, dt); this.flipDir = iy > 0 ? 1 : -1;
      } else {
        /* Let go of the flip and it takes the SHORTEST way to the nearest whole
           rotation - it never carries on round to find one. It used to: past
           roughly 63 degrees of error it kept going in the direction it was
           already turning, which is an extra flip nobody asked for. The rate is
           the same either way, so coming back the short way looks no different
           from going on. */
        let err = Math.round(this.flip / TAU) * TAU - this.flip;
        /* Dead upside down the two ways round are equal; take the one it is
           already turning, or it dithers between them frame to frame. */
        if (Math.abs(Math.abs(err) - PI) < 0.3 && this.flipV) err = (this.flipV > 0 ? 1 : -1) * Math.abs(err);
        /* No momentum carry on this axis, unlike the spin: the moment the key
           is up the rider is heading back to upright and nowhere else. Carrying
           the rotation on at the apex is how a release at 141 degrees used to
           add another 242 before it settled. The damp keeps the rate change
           smooth, so it does not snap into reverse. */
        this.flipV = G.damp(this.flipV, G.clamp(err * 7, -FLIP, FLIP), 10, dt);
      }
      const dy = this.spinV * dt;
      this.bodyYaw += dy; this.spin += dy; this.flip += this.flipV * dt;

      const gk = this.finished ? 0 : inp.grab;
      if (gk && this.air > 0.1) {
        let g = gk;
        if (g < 0) g = this.autoG || (this.autoG = this.fitGrab());    /* E: whatever suits the trick */
        this.grab = g; this.grabT[g] = (this.grabT[g] || 0) + dt;
      } else { this.grab = 0; if (!gk) this.autoG = 0; }

      if (this.gates.length) this.checkGates(prevS, prevX);
      const hN = run.height(this.s, this.x);
      this.clear = this.y - hN;
      if (this.railCheck()) return;
      if (this.y <= hN) this.land(hN);
    }

    /* Pressing E reaches for a grab that suits the rotation you are in the middle of. */
    fitGrab() {
      const sp = Math.abs(this.spinV), fl = this.flipV, r = Math.random();
      if (fl > 2.2) return r < 0.72 ? 4 : 1;        /* front flip: over the nose */
      if (fl < -2.2) return r < 0.72 ? 3 : 2;       /* back flip: tail, or a safety */
      if (sp > 4.5) return r < 0.62 ? 1 : 2;        /* big spin: mute or melon */
      return 1 + ((r * 4) | 0);
    }
    land(hN) {
      const run = this.run, e = 0.6, c = Math.cos(this.th), sn = Math.sin(this.th);
      const m = (run.height(this.s + e * c, this.x + e * sn) - run.height(this.s - e * c, this.x - e * sn)) / (2 * e);
      const vn = (this.vy - this.v * m) / Math.sqrt(1 + m * m);
      this.y = hN;
      const yawErr = Math.abs(this.bodyYaw - Math.round(this.bodyYaw / PI) * PI);
      const flipErr = Math.abs(G.wrapPi(this.flip));
      const trivial = this.air < 0.28 && Math.abs(this.spin) < 0.5 && Math.abs(this.flip) < 0.5;
      const deep = this.run.powAt(this.s);                      /* knee-deep snow absorbs a bad landing */

      /* Landings are not graded pass or fail. Each one puts load into a meter
         that bleeds off over a few seconds, so one ugly touchdown is survivable
         and three in a row are not - which is how a bad run actually ends. */
      /* Pitch is tighter than yaw: landing a touch sideways is recoverable and
         looks it, landing nose-down does not. */
      const yawLim = 0.95 + deep * 0.5, flipLim = 0.72 + deep * 0.4, vnLim = -30 - deep * 14;
      const rollErr = Math.abs(this.roll), rollLim = 0.8 + deep * 0.35;
      /* What a landing costs is not how far you fell but how much speed has to
         be got rid of SIDEWAYS INTO the snow, and over what distance. Stopping
         vn in a stroke of s takes vn^2/2s, so the load goes as the square: half
         again the speed is more than twice the landing. It also says why the
         same drop onto a steep landing is nothing and onto the flat is a lot,
         and why knee-deep snow forgives so much - it lengthens the stroke. */
      const stroke = 0.45 + deep * 0.55;
      this.impactG = (vn * vn) / (2 * stroke * g);
      const load = Math.max(0, yawErr / yawLim - 0.42) * 1.5
        + Math.max(0, flipErr / flipLim - 0.42) * 1.6
        + Math.max(0, rollErr / rollLim - 0.38) * 1.5
        + Math.max(0, this.impactG / 9.5 - 0.42) * 1.5
        + Math.max(0, this.air - 1.5) * 0.22;
      if (!trivial) this.gmeter += load;
      const blown = yawErr > yawLim * 1.5 || flipErr > flipLim * 1.5 || rollErr > rollLim * 1.6 || this.impactG > 26;
      if (!this.ghost && !trivial && (this.gmeter >= 1 || blown)) {
        this.gmeter = 0;
        this.crash(rollErr > rollLim * 0.9 ? 'Caught an edge'
          : flipErr > flipLim * 0.8 ? 'Over-rotated'
          : yawErr > yawLim * 0.8 ? 'Landed sideways' : 'Too much to absorb'); return;
      }
      const sketchy = !trivial && (load > 0.12 || this.gmeter > 0.4);
      this.sw = Math.abs(Math.round(this.bodyYaw / PI)) % 2 === 1;
      this.bodyYaw = this.sw ? PI : 0;
      if (!trivial) {
        this.scoreAir(sketchy);
        this.emit('land', { vn, sketchy, air: this.air });
        this.landT = 0; this.landHard = Math.min(1, Math.abs(vn) / 18);
        /* The speed across the snow survives; the speed into it does not. On a
           landing that matches the flight path there is barely any of the
           second, which is why a well-shaped landing gives the speed back and
           casing it onto the flat takes it away. */
        const vAlong = (this.v + this.vy * m) / Math.sqrt(1 + m * m);
        this.v = Math.max(2, Math.min(vAlong, this.v * 1.18))
               * (sketchy ? 0.8 : 1 - Math.min(0.1, this.impactG * 0.006));
      }
      this.flip = 0; this.spin = 0; this.spinV = 0; this.flipV = 0; this.grab = 0; this.autoG = 0;
      this.state = 'ground'; this.vy = this.v * m; this.charging = false; this.charge = 0;
    }

    scoreAir(sketchy) { G.Trick.scoreAir(this, sketchy); }
    addTrick(name, pts, sketchy) { G.Trick.add(this, name, pts, sketchy); }
    bank() { G.Trick.bank(this); }
    railCheck() {
      if (this.finished) return false;
      const run = this.run, list = run.rb[Math.floor((this.s + G.S0) / 40)];
      if (!list) return false;
      for (let i = 0; i < list.length; i++) {
        const r = list[i];
        if (this.s < r.s0 - 0.7 || this.s > r.s1 - 1.5) continue;
        if (Math.abs(this.x - r.x) > r.tol) continue;
        const top = run.railTop(r, this.s), dy = this.y - top;
        if (dy > 1.0 || dy < -0.5) continue;
        if (this.vy - this.v * run.railSlope(r, this.s) > 1.6) continue;
        if (this.state === 'air' && Math.abs(G.wrapPi(this.flip)) > 0.9) { this.crash('Landed on the rail upside down'); return true; }
        const onDeg = this.state === 'air' ? Math.round(Math.abs(this.spin) / (PI / 2)) * 90 : 0;
        this.grind = { r, t: 0, pts: 0, onDeg, slideT: 0, pressT: 0, alignedT: 0, press: 0, lastPress: 1 };
        this.rail = r; this.state = 'grind'; this.y = top; this.flip = 0; this.flipV = 0; this.spinV = 0; this.grab = 0; this.charging = false; this.charge = 0;
        this.emit('grindStart'); return true;
      }
      return false;
    }

    stepGrind(dt, inp) {
      const run = this.run, gr = this.grind, r = gr.r; gr.t += dt;
      const m = run.railSlope(r, this.s);
      let a = (-g * m) / (1 + m * m) - 0.05 * g; if (this.boosting && this.v < 36) a += 5;
      this.v = Math.max(4, this.v + a * dt);
      const k = run.kapAt(this.s), jac = Math.max(0.35, 1 - k * this.x);
      this.s += (this.v * dt) / jac; this.x = G.damp(this.x, r.x, 22, dt); this.th = G.damp(this.th, 0, 14, dt);
      this.y = run.railTop(r, this.s); this.vy = this.v * m;
      const sr = 5.6;
      if (Math.abs(inp.x) > 0.25) this.bodyYaw += inp.x * sr * dt;
      else { const tgt = Math.round(this.bodyYaw / (PI / 2)) * (PI / 2); this.bodyYaw += G.clamp((tgt - this.bodyYaw) * 10, -sr, sr) * dt; }
      const side = Math.abs(this.bodyYaw - Math.round(this.bodyYaw / PI) * PI) > PI / 4;
      gr.press = !side && Math.abs(inp.y) > 0.3 ? (inp.y < 0 ? -1 : 1) : 0;
      gr.side = side;
      /* jibbing pays: a grind held, turned and pressed is worth standing up for */
      const hold = 1 + Math.min(gr.t, 3.5) * 0.15;
      gr.pts += 520 * (side ? 1.5 : gr.press ? 1.85 : 1) * hold * dt;
      if (side) gr.slideT += dt; else if (gr.press) { gr.pressT += dt; gr.lastPress = gr.press; } else gr.alignedT += dt;
      if (inp.jump) { this.charging = true; this.charge = Math.min(1, this.charge + dt * 2.2); }
      const release = this.charging && !inp.jump;
      if (this.s >= r.s1 || release) this.endGrind(release);
    }
    endGrind(pop) {
      const gr = this.grind, r = gr.r, run = this.run, m = run.railSlope(r, Math.min(this.s, r.s1));
      const board = this.gear === 'board';
      let type;
      if (gr.slideT >= gr.alignedT && gr.slideT >= gr.pressT) type = board ? 'Boardslide' : 'Rail Slide';
      else if (gr.pressT > gr.alignedT) type = gr.lastPress < 0 ? 'Nose Press' : 'Tail Press';
      else type = '50-50';
      let name = (gr.onDeg >= 180 ? gr.onDeg + ' On ' : '') + type, pts = gr.pts + 170 + (gr.onDeg >= 180 ? gr.onDeg * 2.6 : 0);
      if (r.type === 'rainbow') { name = 'Rainbow ' + name; pts *= 1.32; }
      else if (r.type === 'rail') pts *= 1.12;
      if (gr.t > 0.12) this.addTrick(name, pts, false);
      this.state = 'air'; this.air = 0; this.spin = 0; this.flip = 0; this.spinV = 0; this.flipV = 0; this.grabT = {}; this.grab = 0; this.autoG = 0; this.takeSw = false;
      this.vy = this.v * m + (pop ? 3.9 + 3.5 * this.charge : 0.5);
      this.charging = false; this.charge = 0; this.rail = null; this.grind = null;
      this.emit('grindEnd', { pop });
    }

    crash(why, hold) {
      if (this.ghost || this.state === 'crash') return;
      if (this.shield > 0) { this.shield = 0; this.gmeter = 0; this.emit('blocked', { why }); return; }
      if (this.chain.n) this.emit('lost', { pts: this.chain.pts });
      this.chain = { pts: 0, n: 0, timer: 0, last: '' };
      this.state = 'crash'; this.crashT = hold || 1.5; this.crashes++; this.ko = !!hold; this.boost = Math.max(0, this.boost - 0.08); this.v *= 0.6;
      this.rail = null; this.grind = null; this.charging = false; this.charge = 0; this.grab = 0; this.gmeter = 0; this.preSteer = 0;
      this.rocket = 0; this.magnet = 0; this.blind = 0; this.slip = 0;
      this.emit('crash', { why, ko: !!hold });
    }
    stepCrash(dt) {
      const run = this.run; this.crashT -= dt;
      const hN = run.height(this.s, this.x);
      if (this.y > hN + 0.05) { this.vy -= g * dt; this.y += this.vy * dt; if (this.y < hN) this.y = hN; }
      else { this.y = hN; this.v = Math.max(0, this.v - 13 * dt); }
      const k = run.kapAt(this.s), jac = Math.max(0.35, 1 - k * this.x);
      const ds = (this.v * Math.cos(this.th) * dt) / jac;
      this.s += ds; this.x += this.v * Math.sin(this.th) * dt; this.th -= k * ds;
      const lim = run.hwAt(this.s) + 7;
      if (Math.abs(this.x) > lim) { this.x = Math.sign(this.x) * lim; this.v *= 0.5; }
      if (this.s > run.L - 14) this.s = run.L - 14;
      if (this.crashT <= 0) this.respawn();
    }
    respawn() {
      const run = this.run, hwS = run.hwAt(this.s);
      let x = G.clamp(this.x, -hwS * 0.55, hwS * 0.55);
      if (run.secAt(this.s).trees === 'glade') x = run.lineX(this.s);
      this.x = x; this.th = 0; this.v = 7; this.y = run.height(this.s, x); this.vy = 0;
      this.state = 'ground'; this.bodyYaw = 0; this.sw = false; this.flip = 0; this.spin = 0; this.inv = 1.8;
      this.emit('respawn');
    }

    checkGates(prevS, prevX) {
      while (this.gateI < this.gates.length && this.gates[this.gateI].s <= this.s) {
        const g = this.gates[this.gateI++];
        const t = G.clamp((g.s - prevS) / Math.max(1e-6, this.s - prevS), 0, 1);
        const xAt = prevX + (this.x - prevX) * t;
        const inside = Math.abs(xAt - g.x) <= g.half + 0.9 && this.state !== 'crash';
        if (inside) {
          this.gatesHit++; this.gateStreak++;
          if (this.gateStreak > this.bestStreak) this.bestStreak = this.gateStreak;
          this.score += 60 + Math.min(140, this.gateStreak * 10);
          this.boost = Math.min(1, this.boost + 0.035);
          this.emit('gate', { ok: true, n: this.gatesHit, streak: this.gateStreak, total: this.gates.length });
        } else {
          this.gatesMissed++; this.gateStreak = 0; this.penalty += 1.0;
          this.emit('gate', { ok: false, n: this.gatesHit, total: this.gates.length });
        }
      }
    }

    collide() {
      if (this.inv > 0) return;
      const run = this.run, b = Math.floor((this.s + G.S0) / 12);
      for (let q = b - 1; q <= b + 1; q++) {
        const list = run.cb[q]; if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const c = list[i], ds = this.s - c.s, dx = this.x - c.x, rr = c.r + 0.3;
          if (ds * ds + dx * dx < rr * rr && this.y < c.top) {
            if (c.kill) this.crash('Knocked out', 2.9); else this.crash('Hit a ' + c.kind);
            return;
          }
        }
      }
      if (Math.abs(this.x) > run.hwAt(this.s) + 8.5) this.crash('Out of bounds');
    }
    pickups() {
      const run = this.run, b = Math.floor((this.s + G.S0) / 40);
      for (let q = b - 1; q <= b + 1; q++) {
        const list = run.ob[q]; if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const o = list[i]; if (o.taken) continue;
          const reach = this.magnet > 0 ? 20 : 2.6, up = this.magnet > 0 ? 20 : o.air ? 3.4 : 2.4;
          if (Math.abs(this.s - o.s) < reach && Math.abs(this.x - o.x) < reach && Math.abs(this.y + 0.9 - o.y) < up) {
            o.taken = true; this.boost = Math.min(1, this.boost + 0.15); this.score += 50; this.emit('orb');
          }
        }
      }
      this.partyBits();
    }

    /* Power-up boxes and anything dropped on the hill. Party mode only. */
    partyBits() {
      if (this.boxes && !this.item) {
        for (const bx of this.boxes) {
          if (bx.taken) continue;
          if (Math.abs(this.s - bx.s) < 3.2 && Math.abs(this.x - bx.x) < 3.2 && Math.abs(this.y + 0.9 - bx.y) < 3.2) {
            bx.taken = 1; this.emit('box', { s: bx.s, x: bx.x }); break;
          }
        }
      }
      for (let i = this.hazards.length - 1; i >= 0; i--) {
        const hz = this.hazards[i];
        if ((hz.life -= 0.016) <= 0) { this.hazards.splice(i, 1); continue; }
        if (hz.own || this.state !== 'ground') continue;
        if (Math.abs(this.s - hz.s) < 4 && Math.abs(this.x - hz.x) < 4) {
          this.hazards.splice(i, 1);
          if (this.shield > 0) { this.shield = 0; this.emit('blocked', { why: 'Ice patch' }); }
          else { this.slip = 1.4; this.emit('slip'); }
        }
      }
      /* Ice does not knock you down, it takes your edges away for a moment. */
      if (this.slip > 0) { this.slip -= 0.016; this.th += Math.sin(this.t * 15) * 0.85 * 0.016; }
    }
  }
  G.Sim = Sim;

  /* Simple autopilot: 'par' sets the time goal, 'attract' rides behind the title screen. */
  G.autoInput = function (sim, mode, out) {
    const run = sim.run;
    out.x = 0; out.y = 0; out.jump = false; out.boost = false; out.grab = 0;
    if (sim.state === 'ground') {
      let tx = run.secAt(sim.s).trees === 'glade' ? run.lineX(sim.s + 18) : 0;
      if (run.gates.length) {                       /* a racer rides the gates, not the fall line */
        for (let i = 0; i < run.gates.length; i++) if (run.gates[i].s > sim.s + 4) { tx = run.gates[i].x; break; }
      }
      if (mode === 'attract') {
        for (const k of run.kickers) if (!k.ride && k.s0 > sim.s + 4 && k.s0 < sim.s + 80) { tx = k.x; break; }
        if (sim.v > 21) out.y = 0.5;
      }
      out.x = G.clamp((tx - sim.x) * 0.09 - sim.th * 2.0, -1, 1);
      if (mode === 'par' && Math.abs(out.x) < 0.35) out.y = -1;
    } else if (sim.state === 'air' && mode === 'attract') {
      if (sim.clear > 1.8 || sim.vy > 1) { out.x = Math.floor(sim.s / 170) % 2 ? 1 : -1; if (sim.air > 0.3) out.grab = 1 + (Math.floor(sim.s / 90) % 4); }
    }
    return out;
  };
  G.parTime = function (run) {
    const sim = new Sim(run, 'ski', { ghost: true }), inp = {}, dt = 1 / 90;
    sim.go();
    for (let n = 0; n < 90 * 600 && !sim.finished; n++) { G.autoInput(sim, 'par', inp); sim.step(dt, inp); sim.events.length = 0; }
    return sim.finished ? sim.finishTime : 600;
  };
})();
