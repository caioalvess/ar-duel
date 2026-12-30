// A phone only opens its camera on https, so playing over the Wi-Fi takes a
// certificate for an address that exists nowhere but in this house.
//
// local-ip.sh gives one away: 192-168-0-10.local-ip.sh is a real name that
// points at 192.168.0.10, with a certificate every phone already trusts. The
// key to it is public, on purpose. That is fine for a game with no login and
// nothing to steal, and it is why nothing else should be served with it.

const GIVES = 'https://local-ip.sh/';
const WAIT_MS = 6000;

async function get(file) {
  const res = await fetch(GIVES + file, { signal: AbortSignal.timeout(WAIT_MS) });
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  return res.text();
}

/**
 * What it takes to answer on https at these addresses, and what to call them.
 * With no internet it is one of our own, and the phone asks before opening it.
 */
export async function homeCert(ips) {
  try {
    const [cert, key] = await Promise.all([get('server.pem'), get('server.key')]);
    return { cert, key, trusted: true, name: (ip) => `${ip.replaceAll('.', '-')}.local-ip.sh` };
  } catch {
    const { default: selfsigned } = await import('selfsigned');
    const altNames = [{ type: 2, value: 'localhost' }, ...['127.0.0.1', ...ips].map((ip) => ({ type: 7, ip }))];
    const own = await selfsigned.generate([{ name: 'commonName', value: 'pxl-duel.local' }], {
      extensions: [{ name: 'subjectAltName', altNames }],
    });
    return { cert: own.cert, key: own.private, trusted: false, name: (ip) => ip };
  }
}
