/* How often riders lose their balance, and why. Every run, ridden live rather
   than as a ghost, by four kinds of rider: 'calm' is the par autopilot, which
   never reaches to save itself; 'keen' cranks full turns from edge to edge;
   'saves' does the same but steers out of trouble the way a player should;
   'park' is the title-screen autopilot, which jumps and spins. Each with
   balance help on and off. Help on should almost never put a calm rider down;
   help off should, but not on every pitch. */
/* TUNE='{"off":{"edge":7}}' tries other numbers without editing the sim. */
module.exports = async (page) => {
  await page.goto('http://localhost:8765/'); await page.waitForTimeout(2200);
  const out = await page.evaluate((tune) => {
    const G = window.G; for (const k in tune) Object.assign(G.HELP[k], tune[k]);
    const res = {}; G.game.raf = () => {};
    for (const help of [true, false]) for (const who of ['calm', 'keen', 'saves', 'park']) {
      const R = { km: 0, falls: {}, n: 0, other: 0, off: 0, tot: 0, maxC: 0, maxT: 0, offC: 0, worst: {} };
      for (const r of G.RESORTS) for (const d of r.runs) {
        const run = G.getRun(r, d), sim = new G.Sim(run, 'ski'), inp = {}, dt = 1 / 90; sim.help = help; sim.go();
        for (let i = 0; i < 90 * 240 && !sim.finished; i++) {
          G.autoInput(sim, who === 'park' ? 'attract' : 'par', inp);
          if ((who === 'keen' || who === 'saves') && sim.state === 'ground') { inp.y = sim.v > 20 ? 1 : 0; if (Math.abs(sim.x) < run.hwAt(sim.s) * 0.5) inp.x = Math.floor(i / 100) % 2 ? 1 : -1; }
          if (who === 'saves' && sim.state === 'ground') { if (Math.abs(sim.com) > 0.12) inp.y = sim.com < 0 ? -1 : 1; if (Math.abs(sim.tip) > 0.12) inp.x = Math.sign(sim.tip); }
          sim.step(dt, inp);
          if (sim.state === 'ground') { R.tot++; const c = Math.abs(sim.com), t = Math.abs(sim.tip); if (Math.max(c, t) > 0.25) R.off++; if (c > 0.2) R.offC++; R.maxC = Math.max(R.maxC, c); R.maxT = Math.max(R.maxT, t); }
          for (const e of sim.events) if (e.type === 'crash') {
            if (/Too far back|Tips dived|Over the front|inside|Caught/.test(e.why)) { R.falls[e.why] = (R.falls[e.why] || 0) + 1; R.n++; R.worst[d.id] = (R.worst[d.id] || 0) + 1; } else R.other++;
          }
          sim.events.length = 0;
        }
        R.km += sim.s / 1000;
      }
      R.worst = Object.entries(R.worst).sort((a, b) => b[1] - a[1]).slice(0, 4).map((e) => e.join(' ')).join(', ');
      res[(help ? 'help on   ' : 'help off  ') + who] = R;
    }
    return res;
  }, JSON.parse(process.env.TUNE || '{}'));
  for (const k in out) { const r = out[k]; console.log(k.padEnd(16), 'falls/km', (r.n / r.km).toFixed(2), ' over', r.km.toFixed(0), 'km  off balance', (100 * r.off / r.tot).toFixed(1) + '%', ' fore/aft>0.2', (100 * r.offC / r.tot).toFixed(1) + '%', ' max fore/aft', r.maxC.toFixed(2), 'side', r.maxT.toFixed(2), ' other crashes', r.other, JSON.stringify(r.falls), r.worst); }
};
