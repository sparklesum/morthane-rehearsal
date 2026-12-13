/* =====================================================================
   NEON DECK – SETUP PAGE SERVER
   Only reachable from this PC (127.0.0.1). Serves setup/index.html and
   a small API the page uses: /api/state (GET) and /api/<action> (POST).
   ===================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

function start(port, ctx) {
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    // Only pages on this PC may use the API (a website can't change your settings)
    const host = String(req.headers.host || '');
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) { res.writeHead(403); return res.end(); }
    if (req.method === 'GET' && (url === '/' || url === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(path.join(ctx.ROOT, 'setup', 'index.html')));
    }
    if (req.method === 'GET' && url === '/api/state') return json(200, ctx.state());
    // The couch hub (TV start screen)
    if (req.method === 'GET' && url === '/couch') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(path.join(ctx.ROOT, 'couch', 'index.html')));
    }
    if (req.method === 'GET' && url === '/api/couch') return json(200, ctx.couchState());
    if (req.method === 'GET' && url === '/api/library') return json(200, ctx.couch.scan());
    if (req.method === 'GET' && /^\/couch\/fonts\/[a-z0-9-]+\.woff2$/.test(url)) {
      res.writeHead(200, { 'Content-Type': 'font/woff2', 'Cache-Control': 'max-age=86400' });
      return fs.createReadStream(path.join(ctx.ROOT, 'couch', 'fonts', path.basename(url))).pipe(res);
    }
    if (req.method === 'GET' && (url === '/couch/snap' || url === '/couch/nowplaying')) {
      const f = url === '/couch/snap' ? ctx.snapFile((req.url.match(/[?&]h=(\d+)/) || [])[1]) : ctx.artFile();
      if (!f || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
      return fs.createReadStream(f).pipe(res);
    }
    if (req.method === 'GET' && url === '/couch/icon.svg') { res.writeHead(200, { 'Content-Type': 'image/svg+xml' }); return res.end(fs.readFileSync(path.join(ctx.ROOT, 'couch', 'icon.svg'))); }
    if (req.method === 'GET' && url === '/couch/wallpaper') {
      ctx.couch.wallpaper().then(f => {
        if (!f) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': /png$/i.test(f) ? 'image/png' : 'image/jpeg', 'Cache-Control': 'max-age=600' });
        fs.createReadStream(f).pipe(res);
      });
      return;
    }
    if (req.method === 'GET' && url === '/couch/img') {
      const p = decodeURIComponent((req.url.split('?p=')[1] || ''));
      if (!ctx.couch.inside(p) || !/\.(jpe?g|png|webp)$/i.test(p) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': /png$/i.test(p) ? 'image/png' : /webp$/i.test(p) ? 'image/webp' : 'image/jpeg', 'Cache-Control': 'max-age=3600' });
      return fs.createReadStream(p).pipe(res);
    }
    if (req.method === 'POST' && url.startsWith('/api/')) {
      const origin = String(req.headers.origin || '');
      if (origin && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) { res.writeHead(403); return res.end(); }
      let body = '';
      req.on('data', d => { body += d; if (body.length > 100000) req.destroy(); });
      req.on('end', async () => {
        let b = {}; try { b = body ? JSON.parse(body) : {}; } catch (e) {}
        try { json(200, await ctx.act(url.slice(5), b)); } catch (e) { json(500, { ok: false, msg: e.message }); }
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  server.on('error', e => console.error('setup server', e.message));
  server.listen(port, '127.0.0.1');
  return server;
}
module.exports = { start };
