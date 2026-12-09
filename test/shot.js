/* Cascade Lines — probe runner.
 *
 *   node shot.js ./bench.js
 *
 * A probe is a module exporting async (page, logs) => {...}. This starts the
 * server if it is not already up, opens real Chrome headless, runs the probe,
 * and prints anything the page complained about.
 *
 * Headless here is SwiftShader, so the game's own animation loop runs at a few
 * frames a second: step the sim by hand inside a probe rather than waiting on
 * requestAnimationFrame. See CLAUDE.md.
 *
 * PLAYWRIGHT and CHROME can be overridden by environment variable.
 */
const PW = process.env.PLAYWRIGHT || 'playwright';
const { chromium } = require(PW);
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const up = () => new Promise((r) => http.get('http://localhost:8765/', () => r(true)).on('error', () => r(false)));

(async () => {
  let srv;
  if (!(await up())) {
    srv = spawn('node', [path.join(__dirname, 'serve.js')], { stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 700));
  }
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || undefined,
    headless: true,
    args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
           '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  /* Sandboxes that cannot reach cdnjs can point THREE at a local copy of r128
     (npm i three@0.128.0, then THREE=node_modules/three/build/three.min.js). */
  if (process.env.THREE) {
    const body = require('fs').readFileSync(process.env.THREE);
    await page.route(/three\.min\.js$/, (r) => r.fulfill({ body, contentType: 'application/javascript' }));
  }
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text()); });
  page.on('response', (r) => { if (r.status() >= 400) logs.push('HTTP ' + r.status() + ' ' + r.url()); });
  page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n')));

  await require(path.resolve(process.argv[2]))(page, logs);

  console.log(logs.length ? logs.slice(0, 30).join('\n') : 'no console errors');
  await browser.close();
  if (srv) srv.kill();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
