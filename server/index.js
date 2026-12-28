import http from 'node:http';
import zlib from 'node:zlib';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from './room.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CLIENT = path.join(ROOT, 'client');
const SHARED = path.join(ROOT, 'shared');

const PORT = Number(process.env.PORT || 8080);
const USE_TLS = process.argv.includes('--lan') || process.argv.includes('--tls');
const MAX_PER_ROOM = 8;   // one marker pair per slot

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
  '.tflite': 'application/octet-stream',
  '.mjs': 'text/javascript; charset=utf-8',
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

function handler(req, res) {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, players: totalPlayers(), rooms: rooms.length }));
    return;
  }
  serveStatic(req, res);
}

// ---------------------------------------------------------------- server

let server;
if (USE_TLS) {
  const { default: selfsigned } = await import('selfsigned');
  const pems = selfsigned.generate([{ name: 'commonName', value: 'ar-duel.local' }], {
    days: 365,
    keySize: 2048,
    extensions: [
      {
        name: 'subjectAltName',
        altNames: [
          { type: 2, value: 'localhost' },
          { type: 7, ip: '127.0.0.1' },
          ...localIPs().map((ip) => ({ type: 7, ip })),
        ],
      },
    ],
  });
  server = https.createServer({ key: pems.private, cert: pems.cert }, handler);
} else {
  server = http.createServer(handler);
}

// ---------------------------------------------------------------- matchmaking

const rooms = [new Room('arena-1')];

function totalPlayers() {
  return rooms.reduce((n, r) => n + r.size, 0);
}

function pickRoom() {
  // Everybody lands in the fullest room that still has space, so two phones
  // opening the link at the same time always meet.
  let best = null;
  for (const r of rooms) {
    if (r.size >= MAX_PER_ROOM) continue;
    if (!best || r.size > best.size) best = r;
  }
  if (!best) {
    best = new Room('arena-' + (rooms.length + 1));
    rooms.push(best);
  }
  return best;
}

const wss = new WebSocketServer({ server, path: '/ws', perMessageDeflate: false });

wss.on('connection', (ws) => {
  const room = pickRoom();
  const player = room.add(ws);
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
    room.remove(player.id);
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

function localIPs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}

function log(...a) {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  console.log(`[${hh}:${mm}:${ss}]`, ...a);
}

server.listen(PORT, '0.0.0.0', () => {
  const scheme = USE_TLS ? 'https' : 'http';
  console.log('');
  console.log('  AR DUEL server');
  console.log(`  local   ${scheme}://localhost:${PORT}`);
  for (const ip of localIPs()) console.log(`  lan     ${scheme}://${ip}:${PORT}`);
  if (!USE_TLS) console.log('  note    phones need HTTPS for the camera: use npm run dev (tunnel) or npm run lan');
  console.log('');
});
