import http from 'node:http';
import zlib from 'node:zlib';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import qrcode from 'qrcode-terminal';
import { Room } from './room.js';
import { Squad } from './squad.js';
import { homeCert } from './cert.js';
import { CONFIG } from '../shared/config.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CLIENT = path.join(ROOT, 'client');
const SHARED = path.join(ROOT, 'shared');

const PORT = Number(process.env.PORT || 8080);
const USE_TLS = process.argv.includes('--lan') || process.argv.includes('--tls');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.tflite': 'application/octet-stream',
};

// The vision runtime is 13 MB of WebAssembly and the model another 4.4 MB.
// Uncompressed that is a painful first load on a phone; gzipped it is about
// 7 MB total, and the browser caches it after the first run.
const COMPRESSIBLE = /\.(js|mjs|css|html|json|svg|txt|wasm|tflite|webmanifest)$/i;

// ---------------------------------------------------------------- static files

function resolveFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  if (clean.includes('\0')) return null;

  let base = CLIENT;
  let rel = clean;
  if (clean.startsWith('/shared/')) {
    base = SHARED;
    rel = clean.slice('/shared'.length);
  }
  if (rel === '/' || rel === '') rel = '/index.html';

  const full = path.join(base, rel);
  if (!full.startsWith(base)) return null; // path traversal
  return full;
}

function serveStatic(req, res) {
  const file = resolveFile(req.url);
  if (!file) {
    res.writeHead(400).end('bad path');
    return;
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('404');
      return;
    }
    // no-cache + ETag: the phone revalidates every reload but only re-downloads
    // what actually changed, so iterating stays instant without re-sending three.js.
    const etag = '"' + st.size.toString(36) + '-' + st.mtimeMs.toString(36) + '"';
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' }).end();
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const wantsGzip = /gzip/.test(req.headers['accept-encoding'] || '')
      && COMPRESSIBLE.test(file)
      && st.size > 1024;

    if (wantsGzip) {
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Encoding': 'gzip',
        'Cache-Control': 'no-cache',
        Vary: 'Accept-Encoding',
        ETag: etag,
      });
      fs.createReadStream(file).pipe(zlib.createGzip({ level: 6 })).pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
      ETag: etag,
    });
    fs.createReadStream(file).pipe(res);
  });
}

/**
 * The code the other phones point at, as rows of ones and zeroes.
 *
 * Drawn by the page, in the page's own ink. The address it holds is the one
 * the page was opened by and not one worked out here: behind a tunnel this
 * process has no idea what it is called from outside.
 */
const require = createRequire(import.meta.url);
const QRCode = require('qrcode-terminal/vendor/QRCode');
const { M } = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');

function qrRows(text) {
  const qr = new QRCode(-1, M);
  qr.addData(text);
  qr.make();
  return qr.modules.map((row) => row.map((on) => (on ? '1' : '0')).join(''));
}

function serveQr(req, res) {
  const text = new URL(req.url, 'http://x').searchParams.get('t') || '';
  // Longer than any address this game can have, and the encoder gives up
  // rather loudly past what a code can hold.
  if (!text || text.length > 200) {
    res.writeHead(400).end('bad text');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=3600' });
  res.end(JSON.stringify(qrRows(text)));
}

function handler(req, res) {
  if (req.url.startsWith('/qr?')) {
    serveQr(req, res);
    return;
  }
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, players: totalPlayers(), rooms: everywhere().length }));
    return;
  }
  serveStatic(req, res);
}

// ---------------------------------------------------------------- server

const home = USE_TLS ? await homeCert(localIPs()) : null;
const server = home ? https.createServer({ key: home.key, cert: home.cert }, handler) : http.createServer(handler);

// ---------------------------------------------------------------- matchmaking

/** Against each other, and against the monsters. Whoever came for one never
 *  lands in the other. */
const halls = { duel: [new Room('arena-1')], squad: [] };
const build = { duel: (n) => new Room(`arena-${n}`), squad: (n) => new Squad(`squad-${n}`) };
let built = 1;

const everywhere = () => [...halls.duel, ...halls.squad];

function totalPlayers() {
  return everywhere().reduce((n, r) => n + r.size, 0);
}

function pickRoom(kind) {
  // Everybody lands in the fullest room that still has space, so two phones
  // opening the link at the same time always meet.
  let best = null;
  for (const r of halls[kind]) {
    if (r.size >= r.seats) continue;
    if (!best || r.size > best.size) best = r;
  }
  if (!best) {
    best = build[kind](++built);
    halls[kind].push(best);
  }
  return best;
}

const wss = new WebSocketServer({ server, path: '/ws', perMessageDeflate: false });

wss.on('connection', (ws, req) => {
  // Whoever was cut off goes back to the people they were playing with.
  const asked = new URL(req.url, 'http://x').searchParams;
  const key = asked.get('k') || '';
  const kind = asked.get('m') === 'squad' ? 'squad' : 'duel';
  const room = halls[kind].find((r) => key && r.knows(key)) || pickRoom(kind);
  const player = room.add(ws, key);
  ws.isAlive = true;

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (msg && typeof msg.t === 'string') room.onMessage(player, msg);
  });

  ws.on('pong', () => {
    ws.isAlive = true;
  });
  ws.on('error', () => ws.terminate());
  ws.on('close', () => {
    if (!room.remove(player.id)) return;
    log(`- ${player.name} left ${room.name} (${totalPlayers()} online)`);
  });

  log(`+ ${player.name} joined ${room.name} (${totalPlayers()} online)`);
});

// Drop sockets that died without a close frame (phone sleeping, tunnel dropping).
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 8000);

// ---------------------------------------------------------------- boot

/** The Wi-Fi first: it is the one the phones are on. */
function localIPs() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push({ ip: ni.address, wifi: /wi-?fi|wlan|wlp|^en0$/i.test(name) });
    }
  }
  return out.sort((a, b) => b.wifi - a.wifi).map((o) => o.ip);
}

function log(...a) {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  console.log(`[${hh}:${mm}:${ss}]`, ...a);
}

server.listen(PORT, '0.0.0.0', () => {
  const scheme = home ? 'https' : 'http';
  const links = localIPs().map((ip) => `${scheme}://${home ? home.name(ip) : ip}:${PORT}`);
  console.log('');
  console.log('  PXL DUEL server');
  console.log(`  local   ${scheme}://localhost:${PORT}`);
  for (const link of links) console.log('  lan     ' + link);
  if (!home) console.log('  note    phones need HTTPS for the camera: use npm run dev (tunnel) or npm run lan');
  console.log('');
  if (!home || !links.length) return;
  if (!home.trusted) console.log('  note    no internet, so the phone will ask before opening it: go on anyway');
  qrcode.generate(links[0], { small: true }, (qr) => {
    console.log(qr.split('\n').map((l) => '  ' + l).join('\n'));
    console.log('  Scan it with every phone on this Wi-Fi: ' + links[0]);
    console.log('');
  });
});
