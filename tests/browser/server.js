// Testovací server pro test v prohlížeči: obsluhuje složku web/ a na /exec běží skutečný backend nad modelem Sheetu.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { makeBackend } = require('../mocks.js');

const WEB = path.join(__dirname, '..', '..', 'web');
const backend = makeBackend({ clock: { now: Date.now() } }); // čas serveru = skutečný čas, aby seděl odpočet v prohlížeči
backend.setup();
backend.call('listAdd', { list: 'znacka_vlna', value: 'Drops' });
backend.call('listAdd', { list: 'znacka_vlna', value: 'Alize' });
backend.token = null;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/exec') {
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return; }
    if (req.method === 'GET') { res.writeHead(200, Object.assign({ 'Content-Type': 'text/plain' }, CORS)); res.end(backend.doGet()); return; }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let out;
      try { out = backend.raw(JSON.parse(body)); } catch (e) { out = { ok: false, error: String(e.message || e) }; }
      res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, CORS));
      res.end(JSON.stringify(out));
    });
    return;
  }
  if (url.pathname === '/__advance') { backend.clock.now += Number(url.searchParams.get('ms') || 0); res.writeHead(200, CORS); res.end('ok'); return; }
  if (url.pathname === '/__setcell') {   // test: přepíše buňku ve Sheetu (list, řádek, název sloupce, hodnota)
    const sh = backend.sheet(url.searchParams.get('name'));
    const hdr = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    const col = hdr.indexOf(url.searchParams.get('header')) + 1;
    if (!col) { res.writeHead(400, CORS); res.end('sloupec nenalezen'); return; }
    sh.getRange(Number(url.searchParams.get('row')), col).setValue(url.searchParams.get('value'));
    res.writeHead(200, CORS); res.end('ok'); return;
  }
  if (url.pathname === '/__table') {
    const t = backend.sheet(url.searchParams.get('name')).table();
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, CORS)); res.end(JSON.stringify(t)); return;
  }
  let file = url.pathname === '/' ? '/index.html' : url.pathname;
  file = path.join(WEB, path.normalize(file).replace(/^(\.\.[\/\\])+/, ''));
  if (!file.startsWith(WEB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('nenalezeno'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});

server.listen(0, '127.0.0.1', () => { console.log('PORT ' + server.address().port); });
