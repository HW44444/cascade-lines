/* Every run, ridden by the autopilot. The first thing to check after touching
   physics: they must all still finish, and the time delta tells you what you
   did. skid and gLoad say whether the rider is carving or washing out. */
module.exports = async (page) => {
  await page.goto('http://localhost:8765/'); await page.waitForTimeout(2200);
  const out = await page.evaluate(() => {
    const rows = [];
    for (const r of G.RESORTS) for (const d of r.runs) {
      const run = G.getRun(r, d);
      const sim = new G.Sim(run, 'ski', { ghost: true }), inp = {}, dt = 1 / 90;
      sim.go();
      let vmax = 0, vsum = 0, n = 0, air = 0, sk = 0, gl = 0;
      for (let i = 0; i < 90 * 600 && !sim.finished; i++) {
        G.autoInput(sim, 'par', inp); sim.step(dt, inp); sim.events.length = 0;
        if (sim.v > vmax) vmax = sim.v;
        vsum += sim.v; n++;
        if (sim.state === 'air') air += dt; else { sk += sim.skid; gl += sim.gLoad; }
      }
      rows.push({ id: r.id + '/' + d.id, t: +(sim.finished ? sim.finishTime : -1).toFixed(1),
        vmax: +vmax.toFixed(1), vavg: +(vsum / Math.max(1, n)).toFixed(1), air: +air.toFixed(1),
        skid: +(sk / Math.max(1, n)).toFixed(3), gl: +(gl / Math.max(1, n)).toFixed(2) });
    }
    return rows;
  });
  const bad = out.filter((r) => r.t < 0);
  console.log('runs ' + out.length + '   unfinished ' + bad.length + (bad.length ? ': ' + bad.map((r) => r.id).join(', ') : ''));
  console.log('vmax %s   mean vavg %s   mean skid %s   mean gLoad %s',
    Math.max(...out.map((r) => r.vmax)).toFixed(1),
    (out.reduce((a, r) => a + r.vavg, 0) / out.length).toFixed(1),
    (out.reduce((a, r) => a + r.skid, 0) / out.length).toFixed(3),
    (out.reduce((a, r) => a + r.gl, 0) / out.length).toFixed(2));
  require('fs').writeFileSync(require('path').join(__dirname, 'bench.json'), JSON.stringify(out));
  console.log('wrote bench.json — diff it against a saved copy to see what a change did');
};
