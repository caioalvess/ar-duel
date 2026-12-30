import { C2S, S2C, FLAG, REPLACED } from '/shared/protocol.js';
import { keepOpen, keptOpen } from './saved.js';

// Networking. With the virtual arena gone there are no positions to send, no
// snapshots to interpolate and no lag compensation to do: the camera already
// knows where everyone is. What crosses the wire is health, ammo, score and
// hit claims — a few hundred bytes a second.

/** Seconds of silence before the player is told, and before it is given up. */
const QUIET = 3;
const GONE = 8;

export class Net {
  constructor() {
    this.ws = null;
    this.id = 0;
    this.connected = false;
    /** What gets this phone its score back when the line drops. */
    this.key = keptOpen('key');
    /** Seconds since the server last said anything. */
    this.silence = 0;
    this.name = '';
    /** Carried into the match, or '' while only in the room. */
    this.weapon = '';
    this.rtt = 0;
    /** Everybody in the room, you included, whether they are playing or not. */
    this.players = new Map();

    this.on = {
      welcome: () => {},
      player: () => {},
      left: () => {},
      hit: () => {},
      died: () => {},
      spawn: () => {},
      ammo: () => {},
      nohit: () => {},
      /** The line went down, or came back: true while there is one. */
      line: () => {},
    };
  }

  // ---------------------------------------------------------------- socket

  /** Into the room. Nobody can shoot you there; see `enter`. */
  connect() {
    if (this.ws) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws${this.key && `?k=${this.key}`}`);
    this.ws = ws;
    this._listen(ws);

    ws.onopen = () => {
      if (ws !== this.ws) return;
      this.connected = true;
      this._send({ t: C2S.JOIN, name: this.name });
      // The line dropped in the middle of a match, so this walks back into
      // it: with a fresh life, and with the score the key gets back.
      if (this.weapon) this._send({ t: C2S.ENTER, w: this.weapon });
      this.on.line(true);
    };

    ws.onmessage = (e) => {
      if (ws !== this.ws) return;
      this.silence = 0;
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      this._handle(m);
    };

    ws.onclose = (e) => {
      // Closed by us, and maybe opened again since: not this one's business.
      if (ws !== this.ws) return;
      // The same page is open twice. One of them has to be somebody new, or
      // they would go on throwing each other out.
      if (e.code === REPLACED) this.key = '';
      this._lost();
    };
  }

  /**
   * A line that is cut does not always say so. Out of the Wi-Fi it only goes
   * quiet, and a player whose shots do nothing has to be told why. The server
   * speaks ten times a second, so quiet means something.
   *
   * Counted in turns of this and not by the clock: a page that was put away
   * was not listening, and that says nothing about the line.
   */
  _listen(ws) {
    clearInterval(this._ear);
    this.silence = 0;
    this._ear = setInterval(() => {
      if (document.hidden || ++this.silence < GONE) return;
      this._lost();
      ws.close();
    }, 1000);
  }

  _lost() {
    clearInterval(this._ear);
    this.ws = null;
    this.connected = false;
    this.on.line(false);
    this._retry = setTimeout(() => this.connect(), 900);
  }

  /** Is anybody there? */
  get online() {
    return this.connected && this.silence < QUIET;
  }

  /** Out of the room. */
  close() {
    clearTimeout(this._retry);
    clearInterval(this._ear);
    const { ws } = this;
    this.ws = null;
    this.connected = false;
    this.weapon = '';
    this.id = 0;
    this.players.clear();
    ws?.close();
  }

  /** Everybody else who is in the match. */
  rivals() {
    return [...this.players.values()].filter((p) => p.playing && p.id !== this.id);
  }

  _send(obj) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  // ---------------------------------------------------------------- inbound

  _handle(m) {
    switch (m.t) {
      case S2C.WELCOME:
        this.id = m.id;
        this.key = m.key || '';
        keepOpen('key', this.key);
        this.players.clear();
        for (const p of m.players) this.players.set(p.id, p);
        this.players.set(m.you.id, m.you);
        this.on.welcome(m);
        break;

      case S2C.SNAPSHOT:
        for (const row of m.p) {
          const p = this.players.get(row[0]);
          if (!p) continue;
          p.hp = row[1];
          p.alive = (row[2] & FLAG.ALIVE) !== 0;
          p.playing = (row[2] & FLAG.PLAYING) !== 0;
          p.kills = row[3];
          p.deaths = row[4];
        }
        break;

      case S2C.PLAYER: {
        const was = this.players.get(m.player.id);
        this.players.set(m.player.id, m.player);
        this.on.player(m.player, was);
        break;
      }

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

  /** The name the player typed, or nothing — the server names you either way. */
  setName(name) {
    this.name = String(name || '').trim().slice(0, 14);
    if (this.connected) this._send({ t: C2S.JOIN, name: this.name });
  }

  /**
   * Into the match, with this weapon. You go in with what you chose and you
   * keep it: the server owns cadence and damage, and cannot read them off the
   * sprite the phone is drawing.
   */
  enter(weapon) {
    this.weapon = weapon;
    this._send({ t: C2S.ENTER, w: weapon });
  }

  /** Out of the match, and still in the room. */
  leave() {
    this.weapon = '';
    this._send({ t: C2S.LEAVE });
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
   * @param {number} [turned] which way that body was facing, in degrees. With
   *   three or more in the match it is how the server tells them apart.
   */
  sendFire(hit, zone, dist, aimed, turned) {
    const msg = { t: C2S.FIRE, hit: hit ? 1 : 0, z: zone, d: dist ? Math.round(dist * 10) : 0 };
    if (aimed) msg.a = 1;
    if (Number.isFinite(turned)) msg.f = Math.round(turned);
    this._send(msg);
  }

  sendReload() {
    this._send({ t: C2S.RELOAD });
  }

  sendRespawn() {
    this._send({ t: C2S.RESPAWN });
  }
}
