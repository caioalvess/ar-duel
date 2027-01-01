import { C2S, S2C, FLAG, REPLACED } from '/shared/protocol.js';
import { keepOpen, keptOpen } from './saved.js';
import { unpack } from './scan.js';

// Networking. With the virtual arena gone there are no positions to send, no
// snapshots to interpolate and no lag compensation to do: the camera already
// knows where everyone is. What crosses the wire is health, ammo, score and
// hit claims — a few hundred bytes a second.

/** Seconds of silence before the player is told, and before it is given up. */
const QUIET = 3;
const GONE = 8;

/** Where the key to a place in the room is kept, for each kind of room. */
const KEYS = { duel: 'key', squad: 'squad-key' };

export class Net {
  constructor() {
    this.ws = null;
    this.id = 0;
    this.connected = false;
    /** Which kind of room: against each other, or together. */
    this.kind = 'duel';
    /** What gets this phone its score back when the line drops. */
    this.key = '';
    /** Seconds since the server last said anything. */
    this.silence = 0;
    this.name = '';
    /** Carried into the match, or '' while only in the room. */
    this.weapon = '';
    /** In the call: see `deal` in server/room.js. */
    this.calling = false;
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
      /** How the call is going, and what everybody looks like. */
      call: () => {},
      signs: () => {},
      /** Together: where everybody has got to, what the monsters are up to, and
       *  how it went. */
      squad: () => {},
      tick: () => {},
      over: () => {},
      /** The line went down, or came back: true while there is one. */
      line: () => {},
    };
  }

  // ---------------------------------------------------------------- socket

  /** Into the room. Nobody can shoot you there; see `enter`. */
  connect(kind = this.kind) {
    if (this.ws) return;
    this.kind = kind;
    this.key ||= keptOpen(KEYS[kind]);
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws?m=${kind}${this.key && `&k=${this.key}`}`);
    this.ws = ws;
    this._listen(ws);

    ws.onopen = () => {
      if (ws !== this.ws) return;
      this.connected = true;
      this._send({ t: C2S.JOIN, name: this.name });
      // The line dropped in the middle of a match, so this walks back into
      // it: with a fresh life, and with the score the key gets back.
      if (this.weapon) this._send({ t: C2S.ENTER, w: this.weapon });
      else if (this.calling) this._send({ t: C2S.CALL });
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
      if (e.code === REPLACED) {
        this.key = '';
        keepOpen(KEYS[this.kind], '');
      }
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
    this.calling = false;
    this.id = 0;
    this.key = '';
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
        keepOpen(KEYS[this.kind], this.key);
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
          p.heading = row[5];
          p.tilt = row[6];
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
      case S2C.CALL: this.on.call(m); break;
      case S2C.SQUAD: this.on.squad(m); break;
      case S2C.TICK: this.on.tick(m); break;
      case S2C.OVER: this.on.over(m); break;

      case S2C.SIGNS: {
        const read = (s) => ({ whole: unpack(s.whole), top: unpack(s.top), mark: s.top });
        const signs = new Map();
        // Nobody is in their own camera, so nobody looks like you.
        for (const [id, s] of Object.entries(m.signs)) if (Number(id) !== this.id) signs.set(Number(id), read(s));
        this.on.signs(signs, m.out.map(read));
        break;
      }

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
    this.calling = false;
    this._send({ t: C2S.ENTER, w: weapon });
  }

  /** Out of the match or of the call, and still in the room. */
  leave() {
    this.weapon = '';
    this.calling = false;
    this._send({ t: C2S.LEAVE });
  }

  /** The camera is on: ready to be recorded, and to record. */
  call() {
    this.calling = true;
    this._send({ t: C2S.CALL });
  }

  /** @param {number} of who it is, or 0 for somebody who is not playing */
  sendSign(of, { whole, top }) {
    this._send({ t: C2S.SIGN, of, whole, top });
  }

  /** That one goes in without being recorded. */
  sendSkip(of) {
    this._send({ t: C2S.SKIP, of });
  }

  /** With whoever there is. */
  sendStart() {
    this._send({ t: C2S.START });
  }

  /** Everybody to be recorded again. */
  sendAgain() {
    this._send({ t: C2S.AGAIN });
  }

  /** Recording somebody who is not playing: wait for me, or do not any more. */
  sendBusy(on) {
    this._send({ t: C2S.BUSY, on });
  }

  /**
   * Which way the camera points: along the compass, if there is one, and how
   * far up. Whoever you shoot is told which way it came from, and it is how
   * the others' phones tell you from somebody who is not playing.
   */
  sendHeading(deg, tilt) {
    const msg = { t: C2S.INPUT, u: Math.round(tilt) };
    if (typeof deg === 'number') msg.h = Math.round(deg);
    this._send(msg);
  }

  /**
   * @param {number|null} who the player who was under the crosshair, if one was
   * @param {number} [dist] metres to the target, so the server can work out
   *   how much of a shotgun's spread cone actually lands on them
   * @param {boolean} [aimed] the sights were up and settled when this went
   *   off. Claimed by the client and trusted, like the rest of what the
   *   phone reports about its own camera — the server cannot see through
   *   it. What it buys is a tighter cone, never a hit: the shot still has
   *   to land on a body the server agrees is there.
   * @param {[number, number][]} [others] who else it gets to, and how far off
   *   in metres, for the two that do not stop at one
   */
  sendFire(who, zone, dist, aimed, others = []) {
    const msg = { t: C2S.FIRE, z: zone, d: dist ? Math.round(dist * 10) : 0 };
    if (who !== null) msg.v = who;
    if (aimed) msg.a = 1;
    if (others.length) msg.o = others.map(([id, metres]) => [id, Math.round(metres * 10)]);
    this._send(msg);
  }

  /** Somebody within reach of a fist, once it is out there. */
  sendPunch(who, zone, dist) {
    this._send({ t: C2S.PUNCH, v: who, z: zone, d: Math.round(dist * 10) });
  }

  // ------------------------------------------------------------ together

  /** The portal has its place. */
  sendMark() {
    this._send({ t: C2S.MARK });
  }

  /** @param {number} deg which way, in the room they share @param {number} half
   *    how far to each side of that this phone sees */
  sendLook(deg, half) {
    this._send({ t: C2S.INPUT, h: Math.round(deg), v: Math.round(half) });
  }

  /** @param {[number, number][]} hits which monsters, and how much each */
  sendClaim(hits, fist) {
    this._send({ t: C2S.CLAIM, m: hits, ...(fist && { f: 1 }) });
  }

  /** @param {number} m the monster that threw itself, or 0 */
  sendHurt(d, m) {
    this._send({ t: C2S.HURT, d, m });
  }

  sendPause(on) {
    this._send({ t: C2S.PAUSE, on });
  }

  sendReload() {
    this._send({ t: C2S.RELOAD });
  }

  sendRespawn() {
    this._send({ t: C2S.RESPAWN });
  }
}
