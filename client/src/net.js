import { C2S, S2C, FLAG } from '/shared/protocol.js';

// Networking. With the virtual arena gone there are no positions to send, no
// snapshots to interpolate and no lag compensation to do: the camera already
// knows where everyone is. What crosses the wire is health, ammo, score and
// hit claims — a few hundred bytes a second.

export class Net {
  constructor() {
    this.ws = null;
    this.id = 0;
    this.you = null;          // your own public record, including marker ids
    this.connected = false;
    this.name = '';
    this.rtt = 0;
    this.players = new Map();
    this.closedByUs = false;

    this.on = {
      welcome: () => {},
      joined: () => {},
      left: () => {},
      hit: () => {},
      died: () => {},
      spawn: () => {},
      ammo: () => {},
      nohit: () => {},
      state: () => {},
      status: () => {},
    };
  }

  // ---------------------------------------------------------------- socket

  connect() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    this.closedByUs = false;
    this.ws = new WebSocket(`${proto}//${location.host}/ws`);

    this.ws.onopen = () => {
      this.connected = true;
      // The weapon travels with the join, because the server owns cadence
      // and damage and cannot read them off the sprite the phone is drawing.
      // Name and weapon ride in on JOIN, which is the only moment either
      // can be set: there is no mid-match path for one and no mid-match
      // path for the other. An empty name is left out entirely rather than
      // sent blank, so the server's own naming still runs.
      const join = { t: C2S.JOIN, w: this.weapon };
      if (this.name) join.name = this.name;
      this._send(join);
      this.on.status('conectado');
    };

    this.ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      this._handle(m);
    };

    this.ws.onclose = () => {
      this.connected = false;
      if (this.closedByUs) return;
      this.on.status('reconectando…');
      setTimeout(() => this.connect(), 900);
    };

    this.ws.onerror = () => this.on.status('erro de conexão');
  }

  close() {
    this.closedByUs = true;
    this.ws?.close();
  }

  _send(obj) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  // ---------------------------------------------------------------- inbound

  _handle(m) {
    switch (m.t) {
      case S2C.WELCOME:
        this.id = m.id;
        this.you = m.you;
        this.on.status('conectado');
        this.players.clear();
        for (const p of m.players) this.players.set(p.id, p);
        this.on.welcome(m);
        break;

      case S2C.SNAPSHOT:
        for (const row of m.p) {
          const p = this.players.get(row[0]);
          if (!p) continue;
          p.hp = row[1];
          p.alive = (row[2] & FLAG.ALIVE) !== 0;
          p.reloading = (row[2] & FLAG.RELOADING) !== 0;
          p.kills = row[3];
        }
        this.on.state(this.players);
        break;

      case S2C.JOINED:
        this.players.set(m.player.id, m.player);
        if (m.player.id === this.id) this.you = m.player;
        this.on.joined(m.player);
        break;

      case S2C.LEFT: {
        const gone = this.players.get(m.id);
        this.players.delete(m.id);
        this.on.left(m.id, gone);
        break;
      }

      case S2C.HIT: this.on.hit(m); break;
      case S2C.DIED: this.on.died(m); break;
      case S2C.SPAWN: this.on.spawn(m); break;
      case S2C.AMMO: this.on.ammo(m); break;
      case S2C.NOHIT: this.on.nohit(m); break;

      case S2C.PING:
        if (typeof m.rtt === 'number') this.rtt = Math.round(m.rtt);
        this._send({ t: C2S.PONG, c: m.s });
        break;
    }
  }

  // ---------------------------------------------------------------- outbound

  /** @param {string} weapon which one of CONFIG.weapons this player carries */
  /** The name the player typed, or nothing — the server names you either way. */
  setName(name) {
    this.name = String(name || '').trim().slice(0, 14);
  }

  setWeapon(weapon) {
    // Remembered until the socket opens; JOIN carries it. There is no
    // mid-match path — you go in with what you chose and you keep it.
    this.weapon = weapon;
  }

  /** Compass heading, so whoever you shoot can be told which way it came from. */
  sendHeading(deg) {
    this._send({ t: C2S.INPUT, h: Math.round(deg) });
  }

  /**
   * @param {number} [dist] metres to the target, so the server can work out
   *   how much of a shotgun's spread cone actually lands on them
   * @param {boolean} [aimed] the sights were up and settled when this went
   *   off. Claimed by the client and trusted, like the rest of what the
   *   phone reports about its own camera — the server cannot see through
   *   it. What it buys is a tighter cone, never a hit: the shot still has
   *   to land on a body the server agrees is there.
   */
  sendFire(hit, zone, dist, aimed) {
    const msg = { t: C2S.FIRE, hit: hit ? 1 : 0, z: zone, d: dist ? Math.round(dist * 10) : 0 };
    if (aimed) msg.a = 1;
    this._send(msg);
  }

  sendReload() {
    this._send({ t: C2S.RELOAD });
  }

  sendRespawn() {
    this._send({ t: C2S.RESPAWN });
  }

}
