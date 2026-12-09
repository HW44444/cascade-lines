/* Par times, star goals and frame cost. Par is SIMULATED (G.parTime), so it
   recalibrates itself when physics changes - this checks it landed somewhere
   sane and that the stars are still reachable. */
module.exports = async (page) => {
  await page.goto('http://localhost:8765/'); await page.waitForTimeout(2400);
  const out = await page.evaluate(() => {
    G.Save.data.unlockAll = true;
    const g = G.game, rows = [];
    for (const [rid, rund] of [['meadows', 'vista-ridge'], ['timberline', 'west-leg'], ['bachelor', 'cirque-northwest']]) {
      const r = G.resortById(rid), d = r.runs.find((q) => q.id === rund);
      G.UI.resort = r; G.UI.hideScreens(); G.UI.hideOverlays();
      g.load(r, d, 'play'); g.mode = 'play'; g.sim.go();
      g.readInput = function () {}; g.raf = function () {};   /* raf, not frame - see CLAUDE.md */
      const st = 1 / 120; let t = 0;
      for (let i = 0; i < 120 * 300 && !g.sim.finished; i++) {
        G.autoInput(g.sim, 'par', g.inp); g.sim.step(st, g.inp); t += st;
        if (i % 2 === 0) g.rider.update(st * 2, g.sim, g.time += st * 2);
        g.sim.events.length = 0;
      }
      const gl = G.goals(r, d);
      rows.push({ run: rund, par: +gl.time.toFixed(1), took: +t.toFixed(1), finished: !!g.sim.finished,
        stars: G.stars(gl, g.sim.score, g.sim.finishTime || t) });
    }
    return rows;
  });
  out.forEach((r) => console.log(JSON.stringify(r)));
  const perf = await page.evaluate(() => {
    const g = G.game, st = 1 / 120, res = {};
    for (const on of [false, true]) {
      G.rag.on = on;
      for (let i = 0; i < 240; i++) { g.sim.step(st, g.inp); if (i % 2 === 0) g.rider.update(st * 2, g.sim, g.time += st * 2); }
      const t0 = performance.now();
      for (let i = 0; i < 600; i++) { g.sim.step(st, g.inp); if (i % 2 === 0) g.rider.update(st * 2, g.sim, g.time += st * 2); }
      res[on ? 'withBody' : 'poseOnly'] = +((performance.now() - t0) / 300).toFixed(3);
    }
    G.rag.on = true; return res;
  });
  console.log('ms per rider update: ' + JSON.stringify(perf));
};
