/* Cascade Lines — local server for the test harness.
 *
 * Serves the repo over HTTP, because the game fetches its own scripts and
 * Rapier as modules and file:// will not do that. Sends no-store: a cached
 * script during a debugging session is an afternoon lost to a bug you already
 * fixed. If a local three.js exists it is swapped in for the CDN one, so the
 * harness works without network access.
 */
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const CDN = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';
const localThree = [
  path.join(__dirname, 'node_modules/three/build/three.min.js'),
  path.join(root, 'node_modules/three/build/three.min.js'),
].find((p) => fs.existsSync(p));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

http.createServer((req, res) => {
  let u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/') u = '/index.html';
  if (u === '/three.min.js' && localThree) {
    res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' });
    return res.end(fs.readFileSync(localThree));
  }
  const f = path.join(root, u);
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end('not found'); }
  let body = fs.readFileSync(f);
  if (u === '/index.html' && localThree) {
    body = Buffer.from(body.toString().replace(CDN, '/three.min.js').replace(/<link[^>]*fonts[^>]*>/g, ''));
  }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(body);
}).listen(8765, () => console.log('serving ' + root + ' on http://localhost:8765'));
