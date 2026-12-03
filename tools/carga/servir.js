/**
 * tools/carga/servir.js — sirve el dist/ de la app para navegador.yml
 *   node servir.js [puerto=4602]       (antes: npm run build en la raíz)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PUERTO = parseInt(process.argv[2], 10) || 4602;
const DIST = path.join(__dirname, '..', '..', 'dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };

if (!fs.existsSync(path.join(DIST, 'index.html'))) { console.error('Falta dist/: ejecuta npm run build en la raíz.'); process.exit(1); }

http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.resolve(DIST, '.' + p);
  if (!f.startsWith(DIST)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404); return res.end('404'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(PUERTO, '127.0.0.1', () => console.log('✅ dist/ en http://127.0.0.1:' + PUERTO));
