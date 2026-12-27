/* The game against real skiing.
 *
 *   node real.js            (no browser, no server, a second or two)
 *
 * bench.js says whether every run can be finished; this says whether the
 * skiing is true. It rides the sim on perfectly flat planes of known pitch, so
 * nothing in the terrain can blur an answer, and sets each result beside a
 * figure from outside the game.
 *
 * Not all of those figures are equally good, so each carries a grade:
 *   measured   taken on snow or in a wind tunnel, from a published study
 *   model      a published calculation nobody has checked on snow
 *   physics    follows from Newton; the game should match it closely
 * Study figures were read from abstracts and search extracts, not full papers.
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const G = {}, win = { G, addEventListener() {}, matchMedia: () => ({ matches: false }) };
const box = vm.createContext({ window: win, G, console, Math, performance, document: { addEventListener() {}, getElementById: () => null } });
for (const f of ['util', 'sim']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'), box);
const A = win.G, g = 9.81, D = Math.PI / 180, dt = 1 / 120;

/* a plane: deg down the run, and optionally powder; drop = a cliff at s 40 */
function plane(deg, o) {
  o = o || {}; const m = -Math.tan(deg * D);
  const run = { L: 1e5, finishS: 1e5, gates: [], orbs: [], kickers: [], rb: [], cb: [], ob: [], def: { elev: [6000, 6000] }, seed: 1,
    height: (s) => m * s - (o.drop && s > 40 ? o.drop : 0), featH: () => 0, kapAt: () => 0, hwAt: () => 1e4, psiAt: () => 0, lineX: () => 0,
    powAt: () => o.pow || 0, secAt: () => ({}) };
  return run;
}
const sim = (deg, v, o) => { const q = new A.Sim(plane(deg, o), (o && o.gear) || 'ski', { ghost: !(o && o.live) }); q.go(); q.s = 0; q.y = 0; q.v = v; q.safety = true; return q; };
const none = { x: 0, y: 0 };
const ride = (q, inp, T, fn) => { for (let t = 0; t < T; t += dt) { q.step(dt, typeof inp === 'function' ? inp(q, t) : Object.assign({}, none, inp)); q.events.length = 0; if (fn && fn(q, t) === false) break; } return q; };
/* radius of the path itself, not of the ski: v over how fast the travel turns */
function turn(v, x, deg, o) {
  const q = sim(deg || 0, v, o); let r = [], load = [], skid = [], p = null, v0 = 0, v1 = 0;
  ride(q, { x }, 1.3, (k, t) => { k.v = v; if (t > 0.8) { if (p != null) r.push(v / Math.max(1e-6, Math.abs(A.wrapPi(k.tv - p)) / dt)); load.push(k.gLoad); skid.push(k.skid); } p = k.tv; k.th -= 0; if (Math.abs(k.tv) > 1.4) { k.tv *= 0.01; k.th = k.tv + (k.th - k.tv); return false; } });
  const av = (a) => a.reduce((s, z) => s + z, 0) / Math.max(1, a.length);
  return { R: av(r), load: av(load), skid: av(skid) };
}
/* smallest input that gives a wanted radius at a wanted speed */
const inputFor = (v, R) => { for (let x = 0.05; x <= 1; x += 0.01) if (turn(v, x).R <= R) return x; return null; };

const rows = []; const add = (what, game, real, lo, hi, grade, unit) => rows.push({ what, game, real, ok: game == null ? 'NO' : game >= lo && game <= hi ? 'yes' : game < lo ? 'LOW' : 'HIGH', grade, unit });
const f1 = (n) => n == null ? 'cannot' : (+n).toFixed(Math.abs(n) < 1 ? 3 : 1);

/* 1 gliding */
{ const v0 = 20, z = sim(0, v0); z.step(dt, none); const dec = (v0 - z.v) / dt, air = 0.5 * z.rho() * 0.68 / 80 * v0 * v0;
  add('Ski friction on firm snow at 72 km/h', (dec - air) / g, '0.03 dry and hard, to 0.14 very wet', 0.025, 0.06, 'measured', ''); }
/* 2 terminal speed, against the closed form with the game's own shape */
for (const [d, y, c, n] of [[10, 0, 0.68, 'standing'], [20, -1, 0.42, 'tucked']]) {
  const q = sim(d, 20); ride(q, { y }, 90); const V = q.v / Math.cos(d * D);
  const mu = 0.04, want = Math.sqrt((g * (Math.sin(d * D) - mu * Math.cos(d * D)) * 2 * 80) / (q.rho() * c));
  add(`Top speed, ${d} deg slope, ${n}`, V * 3.6, (want * 3.6).toFixed(0) + ' from forces', want * 3.6 * 0.92, want * 3.6 * 1.08, 'physics', 'km/h'); }
/* 3 turns people have been measured making */
for (const [who, v, R] of [['Beginner', 5.5, 7.7], ['Intermediate', 11.5, 17.6]]) {
  const x = inputFor(v, R), t = x && turn(v, x);
  add(`${who} turn (${R} m at ${(v * 3.6).toFixed(0)} km/h): stick needed`, x, 'part input, skid allowed', 0.15, 0.85, 'measured', 'of 1');
  if (t) add(`${who} turn: load through the legs`, t.load, (Math.hypot(1, v * v / R / g)).toFixed(2) + ' from v2/R', Math.hypot(1, v * v / R / g) * 0.93, Math.hypot(1, v * v / R / g) * 1.07, 'physics', 'g'); }
/* 4 what the hardest turn costs */
for (const v of [10, 15, 20, 25]) { const t = turn(v, 1); add(`Hardest turn at ${v * 3.6} km/h: load`, t.load, 'racers average 1.7-2.0, outside-ski peaks 3.2', 1.2, 2.6, 'measured', 'g'); rows[rows.length - 1].note = `radius ${t.R.toFixed(1)} m, skid ${t.skid.toFixed(2)}`; }
/* 5 stopping */
{ const q = sim(15, 10); let T = 0; ride(q, { y: 1 }, 20, (k, t) => { T = t; return k.v > 1; }); const V0 = 10 / Math.cos(15 * D);
  add('Hockey stop from 36 km/h on 15 deg', (V0 - 1) / T, '7 (never checked on snow)', 5, 8.5, 'model', 'm/s2'); rows[rows.length - 1].note = `${(Math.hypot(q.s, q.x) / Math.cos(15 * D)).toFixed(1)} m, ${T.toFixed(1)} s`; }
/* 6 falling through the air and landing */
{ const q = sim(0, 12, { drop: 3 }); let a = 0; ride(q, {}, 9, (k) => { if (k.state === 'air') a = k.air; return !(a && k.state === 'ground'); });
  add('Airtime off a 3 m drop', a, Math.sqrt(6 / g).toFixed(2) + ' in a vacuum', Math.sqrt(6 / g) * 0.96, Math.sqrt(6 / g) * 1.08, 'physics', 's'); }
/* 7 what leaning back or forward changes, measured as the turn you get */
{ const q = turn(14, 0.6); const w = (f) => { const S = A.Sim.prototype.stepGround; A.Sim.prototype.stepGround = function (d, i) { if (this.com != null) { this.com = f; this.comV = 0; } S.call(this, d, i); }; const r = turn(14, 0.6); A.Sim.prototype.stepGround = S; return r; };
  const back = w(-0.6), fwd = w(0.25);
  add('Turn widens when sat back (50 km/h)', back.R / q.R, 'wider: coaching, no figure found', 1.12, 2, 'none', 'x'); rows[rows.length - 1].note = `centred ${q.R.toFixed(1)} m, back ${back.R.toFixed(1)} m, forward ${fwd.R.toFixed(1)} m`; }

const w = (s, n) => String(s).padEnd(n).slice(0, n);
console.log(w('test', 58) + w('game', 9) + w('unit', 6) + w('ok', 6) + w('grade', 10) + 'reference');
for (const r of rows) console.log(w(r.what, 58) + w(f1(r.game), 9) + w(r.unit, 6) + w(r.ok, 6) + w(r.grade, 10) + r.real + (r.note ? '   [' + r.note + ']' : ''));
const bad = rows.filter((r) => r.ok !== 'yes').length;
console.log(`${rows.length - bad} of ${rows.length} inside the real range`);
