import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import qrcode from 'qrcode-terminal';

// One command to get the game onto a phone: boot the server, open a public
// HTTPS tunnel (phones refuse camera and motion sensors over plain HTTP) and
// print a QR code plus a link you can paste into WhatsApp.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = process.env.PORT || '8080';
const CF = path.join(HERE, 'bin', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');

const children = [];
function bye() {
  for (const c of children) {
    try {
      c.kill();
    } catch {
      /* already gone */
    }
  }
}
process.on('SIGINT', () => {
  bye();
  process.exit(0);
});
process.on('exit', bye);

// ------------------------------------------------------------------ server

const server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
  cwd: ROOT,
  stdio: 'inherit',
  env: { ...process.env, PORT },
});
children.push(server);
server.on('exit', (code) => {
  console.error('server exited with code', code);
  bye();
  process.exit(code ?? 1);
});

// ------------------------------------------------------------------ tunnel

if (!fs.existsSync(CF)) {
  console.log('');
  console.log('  cloudflared not found at', CF);
  console.log('  running local only — use "npm run lan" for HTTPS on your network.');
} else {
  setTimeout(startTunnel, 600);
}

function startTunnel() {
  const cf = spawn(CF, [
    'tunnel',
    '--no-autoupdate',
    '--url', `http://localhost:${PORT}`,
  ], { cwd: ROOT });
  children.push(cf);

  let announced = false;
  const scan = (chunk) => {
    const text = chunk.toString();
    const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (m && !announced) {
      announced = true;
      announce(m[0]);
    }
    if (/ERR|error/i.test(text) && !announced) process.stdout.write(text);
  };
  cf.stdout.on('data', scan);
  cf.stderr.on('data', scan);

  cf.on('exit', (code) => {
    if (!announced) console.error('cloudflared exited early (code ' + code + ')');
  });
}

function announce(url) {
  console.log('');
  console.log('  ------------------------------------------------------------');
  console.log('   PXL DUEL is live at:');
  console.log('');
  console.log('   ' + url);
  console.log('');
  qrcode.generate(url, { small: true }, (qr) => {
    console.log(qr.split('\n').map((l) => '   ' + l).join('\n'));
    console.log('   Scan it, or send the link over WhatsApp. Open it on two');
    console.log('   phones and you are in the same arena automatically.');
    console.log('  ------------------------------------------------------------');
    console.log('');
  });
}
