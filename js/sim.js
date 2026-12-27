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
  const FLAT_HOLD = 0.08;                   // share of full grip a flat, unweighted edge holds
  const EDGE_BITE = 0.35;                   // rad: edge angle by which the steel has fully bitten
  const VANE = 0.5;                         // 1/m: how hard a sliding ski swings back in line, per m/s
  const BRAKE_HOLD = 0.5;                   // share of full grip a set hockey-stop edge holds
  const BRAKE_ANG = 1.45;                   // rad: how far across the travel the skis are thrown to stop
  const HEEL_GRIP = 0.88;                   // a board's heel edge, against its toe edge
  const CDA_SIDE = 0.9;                     // m^2: the rider side-on, for a crosswind
  const BODY_MU = 0.5;                      // a rider sliding on their side
  const BUTTER_RATE = 4.2;                  // rad/s of pivot on a pressed ski end, slow and light
  const GRAB_I = { 1: 0.32, 2: 0.3, 3: 0.22, 4: 0.34 };   // share of inertia each grab pulls in
  const BAL_L = 1.0;                        // m: centre of mass above the rail, for the balance pendulum
  const BAL_FALL = 0.62;                    // rad of lean across the rail past which you are off it
  const PRESS_FALL = 0.72;                  // rad of press past which the nose or tail drops
  const RAIL_SMASH = 9;                     // m/s into a rail that the legs cannot take
  const IMPACT_G = 20;                      // g: landing-load scale (was 9.5 - a 5 m drop crashed)
  const IMPACT_BLOWN = 50;                  // g: a landing no legs survive, whatever else went right
  /* ---- staying on your feet --------------------------------------------
     On the snow the rider is an inverted pendulum both ways: over the front or
     the back of the skis, and across them. The legs can only push back as hard
     as the snow pushes up, times how far the pressure can move under the feet
     - so a light rider over a crest has nothing to recover with, and there is
     a lean past which no legs bring you back. HELP is balance help, on unless
     turned off: longer reach, quicker feet, softer shoves. */
  const HELP = { on: { reach: 0.62, slope: 0.2, edge: 12, shove: 0.65, hit: 0.55 }, off: { reach: 0.44, slope: 0.05, edge: 10, shove: 1, hit: 1 } };
  const COM_FALL = 0.85;                    // rad off balance past which you are down
  const COM_STICK = 0.22;                   // g the arms and hips add when you steer the right way out of it
  G.COM_FALL = COM_FALL; G.HELP = HELP;   // HELP is out here for test/balance.js to sweep
  G.BAL_FALL = BAL_FALL; G.PRESS_FALL = PRESS_FALL;   // shared with the HUD balance meter
  const KINK_LEN = 3;                       // m over which a kink bends (a park kink is rounded)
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
    const T = b.t + w[1];
    return { T, mu0: muAtT(T), grip: b.firm * (1 - w[0] * 0.26), fresh: w[0] };
  }
  /* Fastest about -3; slower colder (no meltwater film) and slower still
     toward freezing (the film turns to slush and sucks). */
  function muAtT(T) { const off = T + 3; return 0.0305 + 0.00028 * off * off * (T > -3 ? 2.2 : 1); }
  /* The air cools about 6.5 degrees a kilometre of height, and the snow with
     it: the top of Bachelor is a different wax from the bottom of Summit. */
  const LAPSE = 0.0065;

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
      this.help = !(G.Save && G.Save.data.balance === false);   /* balance help, on unless turned off */
      this.eff = this.ghost || !G.gearEff ? { speed: 0, grip: 0 } : G.gearEff();   /* par times are ridden on rentals */
      this.sidecut = SIDECUT[gear] || SIDECUT.ski;
      this.snow = snowFor((run && run.def) || {}, this.ghost);
      /* Park crews pack and salt the jumps and jib lines hard, so the snow
         there is firmer and a touch faster than the open mountain. */
      this.parkMu = run && run.def && run.def.park ? 0.94 : 1;
      if (run && run.def && run.def.park) this.snow.grip *= 1.06;
      /* real elevations, in feet in the data because that is how lift maps
         print them; density is worked out once for each end of the run */
      const ev = (run && run.def && run.def.elev) || [6000, 5000];
      this.rhoTop = rhoAt(ev[0] * 0.3048); this.rhoBot = rhoAt(ev[1] * 0.3048);
      this.eTop = ev[0] * 0.3048; this.eBot = ev[1] * 0.3048;
      this.skid = 0; this.gLoad = 1; this.nAcc = g;
      /* swing weight: a board is shorter than a pair of skis and comes round
         that bit more willingly */
      this.swing = this.gear === 'board' ? 0.94 : 1;
      /* and it pivots on a shorter, wider base, so a slow board comes round
         under the feet more easily than a pair of long skis */
      this.pivot = PIVOT * (this.gear === 'board' ? 1.25 : 1);
      this.inertia = 1; this.Iprev = 1; this.phase = 0; this.chatter = 0; this.impactG = 0; this.fore = 0;
      this.reset();
    }
    emit(type, data) { const e = data || {}; e.type = type; this.events.push(e); }
    reset() {
      const r = this.run;
      this.s = -9; this.x = 0; this.y = r.height(-9, 0); this.v = 0; this.th = 0; this.tv = 0; this.vy = 0;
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
      this.steady();
      this.sink = 0; this.pw = 0; this.penalty = 0; this.gateI = 0; this.gatesHit = 0; this.gatesMissed = 0; this.gateStreak = 0; this.bestStreak = 0;
      this.gates = this.run.gates || [];
      if (!this.ghost) for (const o of r.orbs) o.taken = false;
    }
    go() { if (this.state === 'ready') { this.state = 'ground'; this.v = 7.5; } }
    /* Upright, and with nothing remembered from before to be thrown by. */
    steady() { this.com = 0; this.comV = 0; this.tip = 0; this.tipV = 0; this.balA = null; this.balP = null; this.pushS = null; }

    /* ---- balance on the snow ----------------------------------------------
       com is how far the rider is ahead of (+) or behind (-) the point where
       they would stand still over their feet, tip the same to the right (+) or
       left. Balanced means square to the snow and leaned against the turn, so
       it is not being on a slope or in a carve that tips you: it is those
       changing faster than you can move. The snow drops away and you are in
       the back seat; the skis hit something slow and you go over the front;
       the edge lets go in mid-carve and you fall to the inside.
       push is what the skis themselves are gaining or losing, air left out
       because the wind acts on the body and not on the feet.
       Ghosts do not come here: par is a rider who never loses their balance. */
    balance(dt, ix, iy, push) {
      const H = this.help ? HELP.on : HELP.off, n = this.nAcc;
      const A = Math.atan(this.slope), P = Math.atan2(this.aLat || 0, Math.max(4, n));
      if (this.balA == null) { this.balA = A; this.balP = P; this.pushS = push; }
      /* only what outruns the rider counts */
      const past = (d, rate) => d - G.clamp(d, -rate * dt, rate * dt);
      this.com += past(A - this.balA, H.slope) * H.shove;
      this.tip -= past(P - this.balP, H.edge) * H.shove;
      this.balA = A; this.balP = P;
      this.pushS = G.damp(this.pushS, push, 3.5, dt);      /* a steady push is soon leaned into */
      /* tips buried by leaning too far forward in deep snow pull you further */
      const dive = this.pw * Math.max(0, this.com - 0.15) * 9;
      /* legs still folded from a landing have less to give */
      const legs = H.reach * (1 - 0.45 * this.landHard * Math.max(0, 1 - this.landT / 0.6));
      const hold = (a, v) => G.clamp(3 * n * a + 7 * v, -legs * n, legs * n);
      /* Leaning out of it: up when sat back, down when pitched forward, and
         steering toward the side you are falling to, which is how a bicycle
         stays up too. The wrong way does not make it worse, only no better. */
      const saveF = -iy * this.com < 0 ? -iy * COM_STICK * g : 0, saveS = ix * this.tip > 0 ? -ix * COM_STICK * g : 0;
      this.comV += (n * Math.sin(this.com) - hold(this.com, this.comV) + saveF + dive - (push - this.pushS) * H.shove) * dt;
      this.tipV += (n * Math.sin(this.tip) - hold(this.tip, this.tipV) + saveS) * dt;
      this.com += this.comV * dt; this.tip += this.tipV * dt;
      if (this.v < 4 || this.finished || this.inv > 0) {   /* slow enough to just put a foot down */
        this.com = G.clamp(this.com, -0.4, 0.4); this.tip = G.clamp(this.tip, -0.4, 0.4); return;
      }
      if (Math.abs(this.com) > COM_FALL) this.crash(this.com < 0 ? 'Too far back' : this.pw > 0.3 ? 'Tips dived' : 'Over the front');
      else if (Math.abs(this.tip) > COM_FALL) this.crash(this.tip * (this.aLat || 0) > 0 ? 'Fell to the inside' : 'Caught an edge');
    }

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
      /* ---- presses and butters --------------------------------------------
         Hold a grab key on the snow and up/down stops meaning tuck and brake
         and starts meaning nose and tail: weight onto one end of the ski.
         With only half the ski on the snow there is half the edge to hold
         with, and the end that is down ploughs. The other half is free to
         swing, so left/right now pivots the skis round on the pressed end. */
      const pressing = !!inp.grab && !this.finished;
      const pWant = pressing && Math.abs(iy) > 0.3 ? (iy < 0 ? -1 : 1) * Math.min(1, Math.abs(iy)) : 0;
      this.bPress = G.damp(this.bPress || 0, pWant, 8, dt);
      const bAmt = Math.abs(this.bPress), buttering = bAmt > 0.4;
      const braking = iy > 0.3 && !pressing, tuck = iy < -0.3 && !pressing;
      this.braking = braking; this.tuck = tuck;
      this.steer = G.damp(this.steer, buttering ? 0 : ix, 6.2, dt);   /* eases onto an edge instead of jumping onto it */
      const e = 0.6, s = this.s, x = this.x;
      const gs = (run.height(s + e, x) - run.height(s - e, x)) / (2 * e) / jac;
      const gx = (run.height(s, x + e) - run.height(s, x - e)) / (2 * e);
      this.gns = gs; this.gnx = gx;
      /* Two directions, not one. th is where the skis point; tv is where the
         rider is actually going. They agree while the edge holds and part
         company when it does not - and that gap is what a skid IS. Before
         this they were the same number, so a ski could never be pushed
         sideways and a "skid" was only a penalty with nothing moving. */
      if (this.v < 0.5 && !braking) this.tv = this.th;   /* nothing to point a velocity along */
      const ct = Math.cos(this.tv), st = Math.sin(this.tv);
      const m = gs * ct + gx * st;            /* grade along the way you are going */
      this.slope = m;
      const off = Math.max(0, Math.abs(x) - run.hwAt(s)), sc = run.secAt(s);
      const secN = Math.sqrt(1 + gs * gs + gx * gx), secM = Math.sqrt(1 + m * m);

      /* ---- how hard the snow is being pressed ---------------------------
         Everything the edges do is paid for out of the normal load, and that
         load is not simply the rider's weight: on a pitch only part of it
         bears on the snow, and following a curved surface needs more on top.
         So a gully compression hands you grip you did not have and a crest
         takes it away - which is why skis go light over a roll.
         v here is speed over the ground (horizontal), so the curvature term is
         v^2 times the second derivative of height along the path, and the
         whole of it is divided once by the surface's secant. That is exact for
         a body held to a surface; the old form divided by the secant cubed and
         understated every compression on a steep pitch. */
      const hHere = run.height(s, x);
      const curv = (run.height(s + e * ct, x + e * st) - 2 * hHere
                  + run.height(s - e * ct, x - e * st)) / (e * e);
      /* Capped: past about four g the snow gives, the legs give, and a rider
         is bottoming out rather than being pressed harder. Terrain sampled
         over half a metre can also report a sharper hollow than really exists. */
      this.nAcc = G.clamp((g + this.v * this.v * curv) / secN, 0, 4.4 * g);

      /* ---- fore and aft ---------------------------------------------------
         Pressure on the shovel is what makes a tip bite at the start of a
         turn. Get in the back seat and the tips come up: no good at all on a
         groomer, exactly what you want in deep snow, and where a steep pitch
         puts you whether you meant to go there or not. */
      const foreWant = G.clamp(-iy, 0, 1) * 0.55 - G.clamp(iy, 0, 1) * 0.5 - G.clamp(-m * 1.1, 0, 0.5);
      this.fore = G.damp(this.fore, foreWant, 4, dt);
      /* where the rider meant to stand, and where they have ended up */
      const back = Math.max(0, -this.fore) + Math.max(0, -this.com) * 0.9;
      const offF = Math.abs(this.com), over = Math.max(0, this.com), offS = Math.min(1, Math.abs(this.tip) / 0.6);

      /* Spinning on the snow: the pressed end is a pivot and the snow's
         friction is the brake on it, so a butter comes round easily when slow
         and when the skis are light - over a knuckle, off a roller - and
         grinds to a halt when they are loaded. */
      if (buttering && Math.abs(ix) > 0.25 && this.v > 1) {
        if (!this.bSpinning) { this.bSpinning = true; this.bSpin = 0; }
        const rate = ix * BUTTER_RATE * Math.max(0.25, 1 - this.v / 32) * G.clamp(g / Math.max(this.nAcc, 3), 0.5, 2);
        this.bodyYaw += rate * dt; this.bSpin += rate * dt;
      } else {
        const tgt = Math.round(this.bodyYaw / PI) * PI;
        this.bodyYaw += G.clamp((tgt - this.bodyYaw) * 7, -5, 5) * dt;
        if (this.bSpinning && !buttering) {
          this.bSpinning = false;
          const n180 = Math.floor(Math.abs(this.bSpin) / PI + 0.25);
          if (n180 > 0) this.addTrick((this.bPress < 0 ? 'Nose' : 'Tail') + ' Butter ' + n180 * 180, 130 * n180 + 90, false);
        }
        this.sw = Math.abs(Math.round(this.bodyYaw / PI)) % 2 === 1;
      }

      /* ---- the arc ------------------------------------------------------- */
      const edge = EDGE_MAX * Math.abs(this.steer);
      const dir = this.steer >= 0 ? 1 : -1;
      let Rc = Math.max(2.2, this.sidecut * Math.cos(edge));
      /* one pass of decamber: the arc tightens under its own load */
      Rc = Math.max(2.2, Rc / (1 + DECAMBER * Math.min(4, (this.v * this.v) / Rc / g)));
      /* The front of the ski is what starts a turn. Weight behind the boots and
         it only skims, so the arc opens out; the feet are ahead of you and
         there is no pivoting them either. */
      const seat = G.clamp(-this.com / 0.6, 0, 1);
      Rc *= 1 + 0.8 * seat;
      /* A flat ski has almost nothing to hold a sideways push with; it takes a
         few degrees of edge before the steel bites, and after that more edge
         changes the arc rather than the hold. So with no input a rider on a
         sidehill slips down it - which is the real reason skis drift back to
         the fall line, and why this no longer needs a made-up pull to do it. */
      const bite = Math.min(1, edge / EDGE_BITE);
      let hold = FLAT_HOLD + (1 - FLAT_HOLD) * bite;
      /* A hockey stop is a deliberately set edge with the skis thrown across. */
      if (braking) hold = Math.max(hold, BRAKE_HOLD);
      /* On a board one edge is the toes and the other the heels, and the heel
         edge has the shorter lever - calf and ankle against the highback
         rather than the whole foot - so it holds less. Regular stance, so a
         right turn is toeside; riding switch swaps them. */
      const heel = this.gear === 'board' && (dir > 0) === this.sw ? HEEL_GRIP : 1;
      /* Riding backwards the shovel is behind you and the tail is doing the
         steering, which it was not shaped to do. Ice takes the edges away. */
      const grip = EDGE_MU * (1 + this.eff.grip) * this.snow.grip * hold
                 * (1 - pwGrip(run.powAt(s))) * (1 - 0.32 * back) * (this.sw ? 0.84 : 1)
                 * (this.slip > 0 ? 0.25 : 1) * heel
                 * (1 - 0.3 * offS)                        /* weight on the wrong ski */
                 * (1 - 0.35 * Math.min(1, over / 0.6))    /* tails light: they wash out */
                 * (1 - 0.55 * bAmt)                       /* half a ski on the snow */
                 * (1 - 0.22 * Math.max(0, this.swLand || 0) / 0.7);   /* just came down backwards */
      if (this.swLand > 0) this.swLand -= dt;
      /* A hard edge near its limit does not let go cleanly: it bites, slips a
         little, bites again. That is chatter, and it is why ice feels like it
         is trying to shake the ski out from under you. */
      /* stick-slip runs at a fixed length along the snow, so its frequency
         climbs with speed: a buzz at race pace, a judder when slow */
      this.phase += dt * this.v * 1.85;
      const onEdge = this.skid > 0.02 && this.skid < 0.55 && this.v > 15 && this.snow.grip > 0.92 && run.powAt(s) < 0.15;
      this.chatter = G.damp(this.chatter, onEdge ? 1 : 0, 7, dt);
      const aGrip = grip * this.nAcc * (1 - 0.09 * this.chatter * (0.5 + 0.5 * Math.sin(this.phase)));

      /* ---- where the skis point ------------------------------------------
         An edged ski follows its own arc: it yaws at v/R whether or not the
         snow can supply the v^2/R that arc needs. If it cannot, the skis come
         round and the rider does not, and the slip angle opens. A ski sliding
         sideways is then pulled back in line with its travel the way a dart
         is, harder the faster it goes - so a skid settles at whatever angle
         those two agree on, and lets go when the rider eases off. */
      const beta = G.wrapPi(this.th - this.tv);
      let omega;
      if (braking) {
        /* Hockey stop: throw the skis nearly square to the travel and stand
           on the edge. Nothing here slows the rider directly - the edge below
           does, scraping away sideways velocity at full grip, which is all a
           real stop is. Square is the point: any less and the edge turns the
           rider instead of stopping them. Pick the side that the skis can get
           to without pointing back up the hill. */
        /* chosen once, at the start of the stop, and kept: flipping sides
           mid-stop swings the skis back through straight and lets go */
        let side = this.brakeSide || (this.steer < -0.1 ? -1 : 1);
        if (!this.brakeSide && Math.abs(this.tv + side * BRAKE_ANG) > 2.1) side = -side;
        this.brakeSide = side;
        omega = G.wrapPi(this.tv + side * BRAKE_ANG - this.th) * 9;
      } else {
        this.brakeSide = 0;
        /* The sidecut only steers as far as the edge is in the snow. A barely
           tipped ski rides on its base with the shovel and tail just touching,
           so its arc comes in with the bite; taking the whole of it from the
           first degree made a tenth of the stick a full carved turn. */
        omega = (dir * bite * this.v * Math.cos(beta)) / Rc;
        /* slow enough and nobody carves - they pivot the skis across and push */
        omega += dir * Math.abs(this.steer) * this.pivot * (1 - 0.6 * seat) * Math.max(0, 1 - this.v / 9);
        omega *= tuck ? 0.72 : 1;
        omega -= (VANE * this.v + 0.8) * (1 - 0.5 * Math.min(1, over / 0.6)) * beta;   /* it is the tails that keep a ski straight */
      }
      this.th += omega * dt; this.omegaG = omega;

      /* ---- what the snow does to the velocity -----------------------------
         The snow pushes along its own normal. Over flat ground none of that is
         horizontal; on a slope the horizontal part is what accelerates you,
         and it points down the full gradient - across the hill as well as
         down it. The old version only ever pushed along the skis. */
      const pushK = (this.nAcc / secN) * dt;
      let u = this.v * ct - gs * pushK, w = this.v * st - gx * pushK;
      /* A crosswind leans on the rider's side, and the edge has to hold that
         too: in a real blow you carve into it or get walked across the run. */
      const aw = this.windAcross() * dt;
      u -= st * aw; w += ct * aw;
      /* Then the edge. Whatever velocity is not along the ski it must take
         away, and it can only take aGrip*dt of it a step. When it manages, the
         velocity is turned, not slowed - a force square to the motion does no
         work, so the speed is kept. When it cannot, what is left slides, and
         the edge scraping sideways at full grip is the brake: a skid costs
         speed in proportion to how far the skis are across the travel, with
         no separate penalty needed. */
      const fx = Math.cos(this.th), fy = Math.sin(this.th);
      const along = u * fx + w * fy, lat = -u * fy + w * fx, cap = aGrip * dt;
      const vNow = Math.hypot(u, w);
      let lat2, spd;
      if (Math.abs(lat) <= cap) { lat2 = 0; spd = vNow; }
      else { lat2 = lat - Math.sign(lat) * cap; spd = Math.hypot(along, lat2); }
      this.gLoad = Math.hypot(Math.min(Math.abs(lat), cap) / dt, this.nAcc) / g;
      /* sideways force the edge is actually giving, positive to the right -
         what the rider has to lean against */
      this.aLat = G.damp(this.aLat || 0, (-Math.sign(lat) * Math.min(Math.abs(lat), cap)) / dt, 12, dt);
      if (spd > 1e-3) this.tv = lat2 ? Math.atan2(along * fy + lat2 * fx, along * fx - lat2 * fy) : this.th;
      this.v = spd;
      /* skid reads the slip angle itself: 0 tracking clean, 1 by about 25
         degrees across, which is a washed-out turn by anyone's measure */
      this.skid = this.v > 1 ? G.clamp(Math.abs(Math.sin(G.wrapPi(this.th - this.tv))) / 0.42, 0, 1) : 0;

      const pw = (this.pw = run.powAt(s));
      /* Deep snow holds a moving ski up. The lift is a planing force, so it
         goes as v^2 and you ride higher the faster you go - which is why the
         way out of trouble in powder is speed, and why stopping buries you. */
      const planing = 1 / (1 + (this.v * this.v) / 190) / (1 + 0.55 * back);
      this.sink = G.damp(this.sink, pw * 0.3 * planing, 6, dt);
      /* Friction against the snow, by how fast you are going over it: dry and
         grabby from a standstill, lowest once the ski has warmed a film under
         itself, creeping up again when that film gets thick enough to drag. */
      /* the snow's own temperature here, by height on the mountain */
      const eHere = this.eTop + (this.eBot - this.eTop) * G.clamp(s / Math.max(1, run.L), 0, 1);
      const mu0 = muAtT(this.snow.T + LAPSE * ((this.eTop + this.eBot) / 2 - eHere));
      /* new snow lying on a groomer is a few centimetres to push through */
      const mu = (mu0 * this.parkMu * (0.62 + 0.38 / (1 + this.v / 5)) + 0.0003 * this.v
                + this.sink * 0.065 + Math.min(off, 6) * 0.035
                + this.snow.fresh * (1 - pw) * 0.014 + bAmt * 0.018) * (1 - this.eff.speed * 0.85);
      /* Frontal area follows the actual shape, not a tuck flag: easing out of
         a tuck feeds in drag gradually, and a turn opens the rider up a bit. */
      const tuckAmt = G.clamp(-iy, 0, 1), brakeAmt = G.clamp(iy, 0, 1);
      const cda = G.lerp(CDA_UP, CDA_TUCK, tuckAmt) + (CDA_BRAKE - CDA_UP) * brakeAmt
                + 0.07 * Math.abs(this.steer) + (this.sw ? 0.05 : 0);
      /* v is speed over the ground; the air sees the speed along the slope,
         secM times more, and only the horizontal share of the drag slows v.
         Same for friction. On a 35 degree pitch that is a fifth more drag than
         the old flat-ground sum gave. */
      const vrel = this.v * secM - this.windAlong();
      let drag = ((0.5 * this.rho() * cda / MASS) * vrel * Math.abs(vrel)) / secM;
      if (sc.mog) drag += 0.004 * this.v * this.v;   /* bumps, not air */
      let a = 0;
      if (this.boosting) { a += 6; drag *= 0.8; }
      a -= (mu * this.nAcc) / secM + drag
         + 0.0004 * (1 - this.eff.grip * 1.6) * Math.abs(this.steer) * this.v * this.v;
      /* poling and skating: a push at low speed so mellow pitches still get moving */
      if (!braking && !this.finished && this.v < 15) a += (tuck ? 3.4 : 2.0) * (1 - this.v / 15);
      if (!this.ghost) {
        this.balance(dt, buttering ? 0 : ix, pressing ? 0 : iy, a + drag);
        if (this.state === 'crash') return;
      }
      this.v += a * dt; if (this.v < 0) this.v = 0;
      if (!braking && !this.finished && this.v < 2.4) this.v = Math.min(2.4, this.v + 3.5 * dt);

      const prevS = this.s, prevX = this.x;
      const cv = Math.cos(this.tv), sv = Math.sin(this.tv);
      const ds = (this.v * cv * dt) / jac;
      this.s += ds; this.x += this.v * sv * dt;
      /* travel never points back up the run; the skis may, a little, when
         they are thrown across to stop */
      const thLim = braking ? 2.2 : 1.6;
      this.th = G.clamp(this.th - k * ds, -thLim, thLim); this.tv = G.clamp(this.tv - k * ds, -1.6, 1.6);
      if (this.s > run.L - 14) { this.s = run.L - 14; this.v = 0; }
      if (this.gates.length) this.checkGates(prevS, prevX);

      if (jump && !this.finished) { this.charging = true; this.charge = Math.min(1, this.charge + dt * 1.7); }
      /* Winding a spin up BEFORE the lip is what buys a fast one, the way the
         stick deflection does in Steep. Leave it until you are in the air and
         you get a lazy rotation instead. */
      if (Math.abs(ix) > 0.25 && (this.charging || this.air < 0.12)) this.preSteer = G.clamp(this.preSteer + ix * dt, -0.42, 0.42);
      else this.preSteer = G.damp(this.preSteer, 0, 2.6, dt);
      const hN = run.height(this.s, this.x);
      const cs = Math.cos(this.tv), ss = Math.sin(this.tv);
      const mB = (hN - run.height(this.s - 2 * cs, this.x - 2 * ss)) / 2;
      const mA = (run.height(this.s + 1.2 * cs, this.x + 1.2 * ss) - hN) / 1.2;
      this.y = hN; this.vy = this.v * m;
      let launched = false;
      if (this.charging && !jump) {
        /* Legs push square to the snow they stand on, not straight up: on a
           pitch part of the pop goes down the hill. */
        const J = 4.7 + 4.9 * this.charge, gsN = this.gns, gxN = this.gnx;
        const sN = Math.sqrt(1 + gsN * gsN + gxN * gxN), vy0 = this.v * Math.max(mB, m);
        const uu = this.v * Math.cos(this.tv) - (J * gsN) / sN, ww = this.v * Math.sin(this.tv) - (J * gxN) / sN;
        this.v = Math.hypot(uu, ww); if (this.v > 1e-3) { const d = Math.atan2(ww, uu) - this.tv; this.tv += d; this.th += d; }
        this.vy = vy0 + J / sN; launched = true; this.emit('pop', { charge: this.charge });
        /* popped off a press: the flexed ski gives back what was loaded into
           it, and pitches you - off the nose, over the front */
        if (bAmt > 0.3) { this.vy += J * 0.35 * bAmt / sN; this.popPitch = (this.bPress < 0 ? -1.4 : 0.9) * bAmt; }
      } else if (this.v > 5 && (this.v * this.v * (mB - mA)) / 1.6 > g * (sc.mog && this.v < 22 && run.featH(this.s, this.x) < 0.05 ? 9 : 1.6)) {
        this.vy = this.v * mB;
        if (this.charging) { this.vy += (4.7 + 4.9 * this.charge) * 0.75; this.emit('pop', { charge: this.charge }); }
        launched = true;
      }
      if (launched) {
        /* The take-off curve pitches you: a transition that is still curling
           up as you leave it sends you away rotating nose-up, v times how fast
           the slope was changing. A kicky jump is one that does this a lot. */
        const hb1 = run.height(this.s - 1.5 * cs, this.x - 1.5 * ss), hb2 = run.height(this.s - 3 * cs, this.x - 3 * ss);
        const mBack = (hb1 - hb2) / 1.5, lipKick = run.featH(this.s, this.x) > 0.05 || run.featH(this.s - 2 * cs, this.x) > 0.05
          ? G.clamp((mB - mBack) * this.v * 0.3, -1.6, 1.6) : 0;
        const yawCarry = this.omegaG || 0;
        this.charging = false; this.charge = 0; this.toAir();
        /* leave the lip sat back and you rotate backwards off it */
        this.flipV = lipKick + (this.popPitch || 0) - this.com * 1.5; this.popPitch = 0;
        /* and whatever the skis were turning at comes off the lip with them */
        this.thSpin = yawCarry * 0.5;
      }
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
      const psi = this.run.psiAt(this.s) + this.tv;   /* the air meets the travel, not the skis */
      return W.v.x * Math.sin(psi) + W.v.z * Math.cos(psi);
    }

    /* Sideways push of the wind, as an acceleration to the rider's right:
       side-on area, still air for ghosts. */
    windAcross() {
      const W = G.Wind;
      if (this.ghost || !W || !W.v) return 0;
      const psi = this.run.psiAt(this.s) + this.tv;
      const wx = W.v.x * Math.cos(psi) + W.v.z * Math.sin(psi);
      return (0.5 * this.rho() * CDA_SIDE / MASS) * wx * Math.abs(wx);
    }

    /* The gradient of the snow along the way the rider is travelling. */
    slopeAt(s, x) {
      const e = 0.6, c = Math.cos(this.tv), sn = Math.sin(this.tv), run = this.run;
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
      this.com = G.damp(this.com, 0, 2.5, dt); this.tip = G.damp(this.tip, 0, 2.5, dt); this.comV = this.tipV = 0;
      const prevS = this.s, prevX = this.x;
      this.vy -= g * dt; this.y += this.vy * dt;
      /* Same air, same rider. A tucked grab is slipperier than a spread eagle,
         so holding one actually buys a little distance. */
      /* ...and upside down or sideways-on the body shows the air more of itself */
      const cdaAir = CDA_AIR * (this.grab > 0.3 ? 0.82 : 1) * (1 + 0.1 * Math.min(1, Math.abs(this.spinV) / 6)) * (1 + 0.25 * Math.abs(Math.sin(this.flip)));
      /* the turn carried off the lip, which the rider damps out with the upper body */
      if (this.thSpin) { this.th += this.thSpin * dt; this.thSpin *= Math.exp(-5 * dt); if (Math.abs(this.thSpin) < 0.01) this.thSpin = 0; }
      /* Drag acts along the whole velocity, falling as well as forward. It
         used to touch only the horizontal part, so a long drop fell as if in
         a vacuum. */
      const vrelA = this.v - this.windAlong(), Vair = Math.hypot(vrelA, this.vy);
      const kA = (0.5 * this.rho() * cdaAir / MASS) * Vair * (1 - this.eff.speed) * dt;
      this.v -= kA * vrelA; this.vy -= kA * this.vy;
      if (this.boosting && this.v < 38) this.v += 3 * dt;
      /* nothing to hold an edge against up here: a crosswind simply drifts
         the line, more the slower you are going */
      if (this.v > 2) this.tv += (this.windAcross() / this.v) * dt;
      const k = run.kapAt(this.s), jac = Math.max(0.35, 1 - k * this.x);
      const ds = (this.v * Math.cos(this.tv) * dt) / jac;
      this.s += ds; this.x += this.v * Math.sin(this.tv) * dt; this.th -= k * ds; this.tv -= k * ds;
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
      const tuckA = (this.tuckA = G.clamp(-iy, 0, 1));
      /* how much a grab pulls in depends on the grab: a Japan or a mute folds
         the rider up, a tail grab leaves the legs long behind */
      const Iwant = this.swing * (1 - (this.grab ? GRAB_I[this.grab] || 0.3 : 0) - 0.1 * tuckA);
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
      const run = this.run, e = 0.6, c = Math.cos(this.tv), sn = Math.sin(this.tv);
      const m = (run.height(this.s + e * c, this.x + e * sn) - run.height(this.s - e * c, this.x - e * sn)) / (2 * e);
      /* Speed into the snow along its real normal, cross-slope included: a
         sidehill landing is harder than its pitch along the travel suggests. */
      const lgs = (run.height(this.s + e, this.x) - run.height(this.s - e, this.x)) / (2 * e);
      const lgx = (run.height(this.s, this.x + e) - run.height(this.s, this.x - e)) / (2 * e);
      const secL = Math.sqrt(1 + lgs * lgs + lgx * lgx);
      const vn = (this.vy - this.v * (lgs * c + lgx * sn)) / secL;
      this.y = hN;
      /* The skis can be across the travel as well as the body round from square:
         take off mid-skid and you land mid-skid. Both count. */
      const yawRes = this.bodyYaw - Math.round(this.bodyYaw / PI) * PI;
      const yawErr = Math.abs(yawRes + G.wrapPi(this.th - this.tv));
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
      /* The legs are the stroke. Land in a tuck and they are already folded;
         land holding a grab and they are locked. Either way there is less
         travel left to stop in. */
      const stroke = (0.45 + deep * 0.55) * (1 - 0.32 * (this.tuckA || 0)) * (this.grab ? 0.8 : 1);
      this.impactG = (vn * vn) / (2 * stroke * g);
      /* Impact is scaled to what strong legs can take: the old 9.5 g scale
         crashed a 5 m drop onto a 12 degree slope (11 g), which skiers ride
         away from. At 20 g a landing starts to cost above ~8 g (a 4 m drop
         there), goes sketchy near 7-8 m and ends the run around 10 m. */
      const lYaw = Math.max(0, yawErr / yawLim - 0.42) * 1.5,
        lFlip = Math.max(0, flipErr / flipLim - 0.42) * 1.6,
        lRoll = Math.max(0, rollErr / rollLim - 0.38) * 1.5,
        lHit = Math.max(0, this.impactG / IMPACT_G - 0.42) * 1.5;
      const load = lYaw + lFlip + lRoll + lHit + Math.max(0, this.air - 1.5) * 0.22;
      if (!trivial) this.gmeter += load;
      const blown = yawErr > yawLim * 1.5 || flipErr > flipLim * 1.5 || rollErr > rollLim * 1.6 || this.impactG > IMPACT_BLOWN;
      if (!this.ghost && !trivial && (this.gmeter >= 1 || blown)) {
        this.gmeter = 0;
        /* Name the crash after what actually did it. The old fallback called
           every meter overflow "Too much to absorb", so a sloppy spin onto a
           soft landing blamed the impact. */
        const worst = Math.max(lYaw, lFlip, lRoll, lHit);
        this.crash(rollErr > rollLim * 1.6 || (lRoll > 0 && lRoll === worst) ? 'Caught an edge'
          : flipErr > flipLim * 1.5 || (lFlip > 0 && lFlip === worst) ? 'Over-rotated'
          : yawErr > yawLim * 1.5 || (lYaw > 0 && lYaw === worst) ? 'Landed sideways' : 'Too much to absorb'); return;
      }
      const sketchy = !trivial && (load > 0.12 || this.gmeter > 0.4);
      /* You land the way you were lying, still turning at whatever you were
         turning at. Short on a backflip is weight behind the skis, a rolled
         body is over to one side, and skis across the travel stop under you
         while the rest of you carries on. The meter above says whether it was
         survivable; this is having to actually survive it. */
      if (!this.ghost && !trivial) {
        const hit = (this.help ? HELP.on : HELP.off).hit, across = Math.sin(yawRes + G.wrapPi(this.th - this.tv));
        this.com = G.clamp(this.com - G.wrapPi(this.flip) * 0.8 * hit, -0.7, 0.7); this.comV = -G.clamp(this.flipV, -3, 3) * 0.35 * hit;
        this.tip = G.clamp(this.tip - this.roll * 0.6 * hit, -0.7, 0.7); this.tipV = -across * Math.min(3.2, this.v * 0.2) * hit;
      }
      this.balA = null;
      this.sw = Math.abs(Math.round(this.bodyYaw / PI)) % 2 === 1;
      if (this.sw && !this.takeSw && !trivial) this.swLand = 0.7;
      this.bodyYaw = this.sw ? PI : 0;
      /* Whatever the rotation was short of square does not vanish: it is now
         the angle between the skis and the travel, and the ground physics
         scrubs it out as a skid. So a clean landing costs nothing and a
         sloppy one costs speed in proportion, and the rider no longer snaps
         straight on touchdown. */
      if (!trivial) this.th = G.clamp(this.th + yawRes, -1.6, 1.6);
      if (!trivial) {
        this.scoreAir(sketchy);
        this.emit('land', { vn, sketchy, air: this.air });
        this.landT = 0; this.landHard = Math.min(1, Math.abs(vn) / 18);
        /* The speed across the snow survives; the speed into it does not. On a
           landing that matches the flight path there is barely any of the
           second, which is why a well-shaped landing gives the speed back and
           casing it onto the flat takes it away. */
        /* v is speed over the ground, so what survives is the along-slope
           speed brought back to horizontal: (v + vy*m)/(1+m^2). The old sum
           stopped at the along-slope speed and stored THAT as v, which on a
           landing matching the flight path handed back speed that was never
           there - sixteen per cent on a thirty degree landing, every time. */
        /* Take the normal part out of the full 3D velocity and keep the rest,
           cross-slope included, so a sidehill landing bends the line. */
        const kn = vn / secL;
        const uL = this.v * c + kn * lgs, wL = this.v * sn + kn * lgx;
        const vAlong = Math.hypot(uL, wL);
        if (vAlong > 1e-3) { const d = G.wrapPi(Math.atan2(wL, uL) - this.tv); this.tv += d; this.th += d; }
        this.v = Math.max(2, Math.min(vAlong, this.v * 1.18))
               * (sketchy ? 0.8 : 1 - Math.min(0.1, this.impactG * 0.006));
      }
      this.flip = 0; this.spin = 0; this.spinV = 0; this.flipV = 0; this.grab = 0; this.autoG = 0; this.thSpin = 0;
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
        const rm = run.railSlope(r, this.s), vrel = this.vy - this.v * rm;
        if (vrel > 1.6) continue;
        if (this.state === 'air' && Math.abs(G.wrapPi(this.flip)) > 0.9) { this.crash('Landed on the rail upside down'); return true; }
        /* ---- lock-on --------------------------------------------------------
           Rails run straight down the fall line of the run, so the angle the
           rider arrives at is just tv. Come in square to it and the skis
           catch the rail instead of sliding onto it. Drop onto it too hard and
           there is nothing to give: a rail is not a landing. */
        const alpha = G.wrapPi(this.tv);
        if (Math.abs(alpha) > 0.85 && this.v > 6) { this.crash('Hooked the rail'); return true; }
        if (vrel < -RAIL_SMASH) { this.crash('Too hard onto the rail'); return true; }
        const onDeg = this.state === 'air' ? Math.round(Math.abs(this.spin) / (PI / 2)) * 90 : 0;
        /* What does not run along the rail is lost into it or into the body. */
        const vAlong = this.v * Math.cos(alpha), vSide = this.v * Math.sin(alpha);
        const knock = Math.min(0.22, Math.abs(vrel) * 0.025);
        const off = this.x - r.x;
        /* The balance starts out disturbed by everything that was not lined
           up: off the centre of the rail, coming in at an angle, a spin that
           was not quite at a quarter turn, the jolt of the landing - and a
           270 on is a lot harder to stick than a 90. */
        const yawRes = Math.abs(this.spin) - onDeg * (PI / 180);
        const bal0 = G.clamp((off / r.tol) * 0.28, -0.4, 0.4);
        const balV0 = vSide * 0.25 + Math.sign(off || 1) * (Math.abs(vrel) * 0.06 + Math.abs(yawRes) * 0.9)
                    + (onDeg >= 270 ? 0.5 : onDeg >= 180 ? 0.25 : 0) * (this.rndSign());
        this.grind = { r, t: 0, pts: 0, onDeg, slideT: 0, pressT: 0, alignedT: 0, press: 0, lastPress: 1,
          bal: bal0, balV: balV0, off, pitch: 0, pitchV: 0, yawV: this.state === 'air' ? this.spinV * 0.35 : 0, mPrev: rm };
        this.v = Math.max(3, vAlong * (1 - knock)); this.steady();
        this.rail = r; this.state = 'grind'; this.y = top; this.flip = 0; this.flipV = 0; this.spinV = 0; this.grab = 0; this.charging = false; this.charge = 0;
        this.emit('grindStart', { metal: r.type !== 'box' }); return true;
      }
      return false;
    }
    rndSign() { this.rs = ((this.rs || 1) * 16807) % 2147483647; return this.rs & 1 ? 1 : -1; }

    stepGrind(dt, inp) {
      const run = this.run, gr = this.grind, r = gr.r; gr.t += dt;
      const m = run.railSlope(r, this.s);
      const sideOn = Math.abs(this.bodyYaw - Math.round(this.bodyYaw / PI) * PI) > PI / 4;
      /* Sliding friction on the rail, paid out of the load the rail carries
         (g cos of its pitch). Plastic box tops are grabbier than a steel rail,
         and turning sideways puts more base on it than a 50-50 does. Air drag
         still applies up here - it used to stop at the rail. */
      const muR = (r.type === 'box' ? 0.075 : 0.042) * (sideOn ? 1.35 : 1);
      let a = (-g * m) / (1 + m * m) - (muR * g) / Math.sqrt(1 + m * m); if (this.boosting && this.v < 36) a += 5;
      a -= (0.5 * this.rho() * CDA_UP / MASS) * this.v * this.v;
      /* turning on the rail drags: the base scrubs round against it */
      a -= Math.abs(gr.yawV) * 0.35;
      this.v += a * dt;

      /* ---- balance across the rail ----------------------------------------
         An inverted pendulum: the rider's centre of mass about a metre above
         a contact patch a few centimetres wide, falling over at g/L sin(phi)
         unless the legs keep putting the feet back under it. A box is wide
         enough to stand on and barely needs it; a round rail needs it all the
         time; a downrail more than a flat one. Going sideways spreads the
         contact along the base - which suits a board, whose stance is already
         across - and a ski in line with the rail is the narrow way to stand.
         The legs are a spring and a damper; turning the body round takes them
         off the job, and the turning itself shoves the balance the other way. */
      const wide = r.type === 'box' ? 0.45 : r.type === 'rainbow' ? 1.15 : 1;
      const stance = sideOn ? (this.gear === 'board' ? 0.55 : 0.75) : (this.gear === 'board' ? 0.95 : 0.85);
      const inst = (g / BAL_L) * wide * stance * (1 + Math.abs(m) * 0.8);
      const turning = Math.abs(inp.x) > 0.25;
      const kp = (inst * 1.7 + 5) * (turning ? 0.5 : 1), kd = 4.4 * (turning ? 0.6 : 1);
      /* the rail is not smooth, and a crosswind leans on you */
      const rough = (Math.sin(gr.t * 31 + this.s) * 0.6 + Math.sin(gr.t * 17.3) * 0.4) * this.v * 0.02 * (r.type === 'box' ? 0.4 : 1);
      const balA = inst * Math.sin(gr.bal) - kp * gr.bal - kd * gr.balV + rough + this.windAcross() * 0.35
                 - (turning ? inp.x * 1.4 : 0);
      gr.balV += balA * dt; gr.bal += gr.balV * dt;
      /* the body over the rail moves with the lean, and the start offset is
         worked back toward the middle */
      gr.off = G.damp(gr.off, 0, 3, dt);
      this.x = r.x + gr.off + gr.bal * 0.35;

      /* ---- fore and aft: presses ------------------------------------------
         A press is the same pendulum turned through ninety degrees: weight on
         the nose or tail of a ski only a little longer than the rider is
         tall. The stick sets how far to lean; gravity wants the lean to run
         away, more the further you go, and the legs hold it - until you push
         past where they can. A rainbow tips the rail under you at the top,
         which is a shove you have to ride through. */
      const pTgt = !sideOn && Math.abs(inp.y) > 0.3 ? inp.y * 0.36 : 0;
      const dm = (m - gr.mPrev) / Math.max(dt, 1e-4); gr.mPrev = m;
      const pA = 9.8 * 0.9 * Math.sin(gr.pitch) + 22 * (pTgt - gr.pitch) - 5.5 * gr.pitchV - dm * 0.6;
      gr.pitchV += pA * dt; gr.pitch += gr.pitchV * dt;
      gr.press = Math.abs(gr.pitch) > 0.12 ? (gr.pitch < 0 ? -1 : 1) : 0;

      const k = run.kapAt(this.s), jac = Math.max(0.35, 1 - k * this.x);
      this.s += (this.v * dt) / jac; this.th = G.damp(this.th, 0, 14, dt); this.tv = this.th;
      this.y = run.railTop(r, this.s); this.vy = this.v * m;

      /* ---- turning on the rail -------------------------------------------
         The stick spins the body up against the rail's friction; let go and
         friction brings it to rest on the nearest quarter turn. Whatever
         rotation is left when you leave goes with you. */
      const sr = 5.6, fr = r.type === 'box' ? 7 : 4.5;
      if (turning) gr.yawV = G.clamp(gr.yawV + inp.x * 16 * dt, -sr, sr);
      else {
        const tgt = Math.round(this.bodyYaw / (PI / 2)) * (PI / 2);
        gr.yawV = G.damp(gr.yawV, G.clamp((tgt - this.bodyYaw) * 9, -sr, sr), 12, dt);
      }
      if (turning) gr.yawV -= Math.sign(gr.yawV) * Math.min(Math.abs(gr.yawV), fr * 0.25 * dt);
      this.bodyYaw += gr.yawV * dt;
      /* winding up for the spin off, the way a run-in winds up for a kicker */
      if (this.charging && turning) this.preSteer = G.clamp(this.preSteer + inp.x * dt, -0.42, 0.42);

      const side = Math.abs(this.bodyYaw - Math.round(this.bodyYaw / PI) * PI) > PI / 4;
      gr.side = side;
      /* jibbing pays: a grind held, turned and pressed is worth standing up for */
      const hold = 1 + Math.min(gr.t, 3.5) * 0.15;
      gr.pts += 520 * (side ? 1.5 : gr.press ? 1.85 : 1) * hold * dt;
      if (side) gr.slideT += dt; else if (gr.press) { gr.pressT += dt; gr.lastPress = gr.press; } else gr.alignedT += dt;
      if (inp.jump) { this.charging = true; this.charge = Math.min(1, this.charge + dt * 2.2); }
      const release = this.charging && !inp.jump;

      /* ---- ways off ------------------------------------------------------- */
      if (Math.abs(gr.bal) > BAL_FALL) return this.endGrind(false, 'side');
      if (Math.abs(gr.pitch) > PRESS_FALL) return this.endGrind(false, 'press');
      if (this.v < 1.6) return this.endGrind(false, 'stall');
      /* A kink is a corner in the rail, and a corner a rider has to be pressed
         round: v^2 times the change in slope over the bend. Fast enough and
         the rail falls away faster than gravity can follow, and you are off. */
      if (r.kink && Math.abs(this.s - r.kinkS) < 0.6 && (this.v * this.v * Math.abs(r.kinkDm)) / KINK_LEN > g * 1.05 && !gr.kinked) {
        gr.kinked = true; this.vy = this.v * (m + r.kinkDm * 0.5) + 0.4;
        return this.endGrind(false, 'kink');
      }
      if (this.s >= r.s1 || release) this.endGrind(release);
    }
    endGrind(pop, why) {
      const gr = this.grind, r = gr.r, run = this.run, m = run.railSlope(r, Math.min(this.s, r.s1));
      const board = this.gear === 'board';
      let type;
      if (gr.slideT >= gr.alignedT && gr.slideT >= gr.pressT) type = board ? 'Boardslide' : 'Rail Slide';
      else if (gr.pressT > gr.alignedT) type = gr.lastPress < 0 ? 'Nose Press' : 'Tail Press';
      else type = '50-50';
      let name = (gr.onDeg >= 180 ? gr.onDeg + ' On ' : '') + type, pts = gr.pts + 170 + (gr.onDeg >= 180 ? gr.onDeg * 2.6 : 0);
      if (r.type === 'rainbow') { name = 'Rainbow ' + name; pts *= 1.32; }
      else if (r.kink) { name = 'Kinked ' + name; pts *= 1.25; }
      else if (r.type === 'rail') pts *= 1.12;
      /* fell off: still counts for what was held, but sketchy */
      const fell = why === 'side' || why === 'press' || why === 'stall';
      if (gr.t > 0.12) this.addTrick(name, pts, fell);
      this.state = 'air'; this.air = 0; this.spin = 0; this.flip = 0; this.flipV = 0; this.grabT = {}; this.grab = 0; this.autoG = 0; this.takeSw = this.sw;
      /* A press is a loaded ski: let it go into the pop and the flex gives it
         back, and it pitches you - off the nose the tail comes up and over,
         off the tail the nose lifts. */
      const flex = 1 + 0.4 * G.clamp(Math.abs(gr.pitch) / 0.42, 0, 1);
      if (why !== 'kink') this.vy = this.v * m + (pop ? (3.9 + 3.5 * this.charge) * flex : 0.5);
      if (pop && Math.abs(gr.pitch) > 0.1) this.flipV = (gr.pitch > 0 ? 1 : -1) * 1.3 * flex;
      /* A dropped press pitches you off over the end you dropped. */
      if (why === 'press') this.flipV = (gr.pitch > 0 ? 1 : -1) * 2.2;
      /* Lean leaves with you as sideways drift; slipping off the side
         puts you down next to the rail rather than on your face. */
      this.tv += G.clamp(gr.bal * 0.25, -0.35, 0.35); this.th = this.tv;
      if (why === 'side') { this.x += Math.sign(gr.bal) * 0.5; this.vy = Math.min(this.vy, 0); }
      /* The rotation on the rail comes off with you. With nothing held, the
         rider turns out of it to the nearest square stance on the same
         release rule a spin uses - which is how a slide comes back around
         to forwards, and how a 270 out happens. */
      this.spinV = gr.yawV; this.spinCap = Math.abs(this.preSteer) / 0.42; this.preSteer = 0;
      this.heldX = true; this.spinKeep = 0;
      this.charging = false; this.charge = 0; this.rail = null; this.grind = null;
      this.emit('grindEnd', { pop, why });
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
      else {
        /* A body sliding on snow has a friction coefficient around a half -
           far more than a ski, far less than the old flat 13 m/s^2 assumed. On
           anything steeper than about 25 degrees that loses to gravity, and a
           fallen rider keeps going down the hill, as they do. */
        this.y = hN;
        const e = 0.6, gs = (run.height(this.s + e, this.x) - run.height(this.s - e, this.x)) / (2 * e);
        const gx = (run.height(this.s, this.x + e) - run.height(this.s, this.x - e)) / (2 * e);
        const mC = gs * Math.cos(this.tv) + gx * Math.sin(this.tv), sec = Math.sqrt(1 + gs * gs + gx * gx);
        this.v = Math.max(0, this.v + ((-g * mC) / (sec * sec) - (BODY_MU * g) / sec) * dt);
      }
      const k = run.kapAt(this.s), jac = Math.max(0.35, 1 - k * this.x);
      const ds = (this.v * Math.cos(this.tv) * dt) / jac;
      this.s += ds; this.x += this.v * Math.sin(this.tv) * dt; this.th -= k * ds; this.tv -= k * ds;
      const lim = run.hwAt(this.s) + 7;
      if (Math.abs(this.x) > lim) { this.x = Math.sign(this.x) * lim; this.v *= 0.5; }
      if (this.s > run.L - 14) this.s = run.L - 14;
      if (this.crashT <= 0) this.respawn();
    }
    respawn() {
      const run = this.run, hwS = run.hwAt(this.s);
      let x = G.clamp(this.x, -hwS * 0.55, hwS * 0.55);
      if (run.secAt(this.s).trees === 'glade') x = run.lineX(this.s);
      this.steady();
      this.x = x; this.th = 0; this.tv = 0; this.v = 7; this.brakeSide = 0; this.thSpin = 0; this.bSpinning = false; this.bPress = 0; this.y = run.height(this.s, x); this.vy = 0;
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
