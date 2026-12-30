import { randomUUID } from 'node:crypto';
import { CONFIG } from '../shared/config.js';
import { C2S, S2C, FLAG, REPLACED } from '../shared/protocol.js';

const P = CONFIG.player;
const GUNS = CONFIG.weapons;
const DMG = CONFIG.doomDamage;
const ADS = CONFIG.ads;
const TIC_MS = 1000 / 35;

/** The weapon a player carries, with DOOM's numbers. */
const gunOf = (p) => GUNS[p.weapon] || GUNS.pistol;

/**
 * One projectile's worth of damage, on whichever table this weapon rolls.
 *
 * DOOM does not use one formula. A bullet is `5 * (rnd%3 + 1)`, the plasma
 * ball is `5 * (rnd%8 + 1)` and the chainsaw is `2 * (rnd%10 + 1)` — weak
 * per bite and very fast. Flattening them to one table would throw away
 * most of what separates the arsenal, so the weapon brings its own and the
 * bullet is only the default.
 */
const rollFor = (gun) => {
  const d = gun.damage || DMG;
  return d.unit * (1 + Math.floor(Math.random() * d.steps));
};

/**
 * How many pellets of a spread actually land.
 *
 * DOOM deviates each bullet by `(P_Random()-P_Random())` scaled to the
 * weapon's spread, which is a triangular distribution centred on the aim.
 * A pellet hits if its deviation falls inside the angle the target subtends
 * — so a shotgun is devastating up close, where the body is wider than the
 * cone, and thins out with distance exactly as it does in DOOM.
 */
function pelletsOnTarget(gun, distM, firstShot, aimed) {
  if (gun.pellets === 1 && firstShot && gun.firstShotAccurate) return 1;
  const dist = Math.max(0.6, distM || 6);
  const halfAngle = Math.atan2(CONFIG.bodyHalfWidthM, dist) * (180 / Math.PI);
  // A tighter cone while aimed, not a guaranteed hit: the super shotgun
  // aimed still throws twenty pellets over five degrees, which is a wall of
  // lead rather than a rifle.
  const spread = gun.spreadDeg * (aimed ? ADS.spreadMul : 1);
  let hits = 0;
  for (let i = 0; i < gun.pellets; i++) {
    const dev = (Math.random() - Math.random()) * spread;
    if (Math.abs(dev) <= halfAngle) hits++;
  }
  // A shot the camera said was on target never misses entirely; DOOM's
  // pellets could all miss, but here the hit test already agreed there was
  // a body under the crosshair and swallowing that reads as a broken game.
  return Math.max(1, hits);
}
const V = CONFIG.vision;
const TICK_MS = 1000 / CONFIG.tickRate;

// The client predicts both of these locally; the server must not be stricter
// than the network jitter between them, or it eats legitimate shots.
const fireGraceOf = (gun) => Math.max(40, gun.fireTics * TIC_MS * 0.45);
const RELOAD_GRACE_MS = 120;

/** For whoever goes in without typing one. The number is the seat they took. */
const nameFor = (slot) => `Jogador ${slot + 1}`;

let nextId = 1;

/**
 * A match between people standing in the same real room.
 *
 * Up to eight of them, who come and go: the match has no start of its own,
 * it is whoever is in it at the time. Turning up puts you in the ROOM, where
 * the others see your name; going in puts you in the MATCH, and nothing here
 * can touch you before that.
 *
 * There are no positions here. The server cannot know where anyone physically
 * is, and it does not need to: the shooter's phone sees a person in the
 * crosshair, and the server's job is to decide whether that claim is allowed —
 * living target, ammo in the magazine, fire rate respected — and to own health
 * and score.
 */
export class Room {
  constructor(name = 'arena') {
    this.name = name;
    this.players = new Map();
    this.bySlot = new Map();
    /** The scores of whoever lost the line in the middle of a match, by key. */
    this.away = new Map();
    this.timer = setInterval(() => this.step(), TICK_MS);
    this.pingTimer = setInterval(() => this.sendPings(), 1000);
  }

  get size() {
    return this.players.size;
  }

  // ------------------------------------------------------------- lifecycle

  /** @param {string} [key] the one this phone was given last time */
  add(ws, key) {
    const back = this.takeBack(key);
    const id = nextId++;
    const slot = back && !this.bySlot.has(back.slot) ? back.slot : this.freeSlot();
    const p = {
      id,
      key: randomUUID(),
      ws,
      slot,
      name: nameFor(slot),
      /** In the match, and not only in the room. */
      playing: false,
      hp: P.maxHp,
      alive: true,
      weapon: 'pistol',
      ammo: GUNS.pistol.mag,
      reloadingUntil: 0,
      nextShotAt: 0,
      canRespawnAt: 0,
      invulnUntil: 0,
      kills: back ? back.kills : 0,
      deaths: back ? back.deaths : 0,
      /** Going in before this does not start the score again. */
      keptUntil: back ? back.until : 0,
      rtt: 80,
      heading: null,        // compass degrees, for the damage direction cue
    };
    this.players.set(id, p);
    this.bySlot.set(slot, p);

    this.send(p, {
      t: S2C.WELCOME,
      id,
      key: p.key,
      now: Date.now(),
      cfg: CONFIG,
      you: this.pub(p),
      players: [...this.players.values()].map((o) => this.pub(o)),
    });
    this.broadcast({ t: S2C.PLAYER, player: this.pub(p) }, p.id);
    return p;
  }

  /** Is there a place here for whoever holds this key? */
  knows(key) {
    return this.holds(key) || (this.away.has(key) && this.size < P.maxPlayers);
  }

  /** The player with this key, if they are still here as far as we can tell. */
  holds(key) {
    for (const p of this.players.values()) if (p.key === key) return p;
    return null;
  }

  /**
   * The score somebody left behind when their line dropped.
   *
   * A line that is cut is only missed when it fails to answer, up to sixteen
   * seconds later. A phone is back long before that, and until then there
   * would be two of it in the match: one of them is nobody, and takes shots
   * that were meant for the other.
   */
  takeBack(key) {
    const now = Date.now();
    for (const [k, score] of this.away) if (now >= score.until) this.away.delete(k);
    if (!key) return null;
    const ghost = this.holds(key);
    if (ghost) {
      this.remove(ghost.id);
      ghost.ws.close(REPLACED);
    }
    const score = this.away.get(key) || null;
    this.away.delete(key);
    return score;
  }

  /**
   * Into the match, with a clean sheet: full health, a full magazine, no
   * score, and the same moment of grace that coming back from the dead gives.
   * Whoever is back from a line that dropped gets all of it but the score,
   * which is the one they had.
   */
  enter(p, weapon) {
    const now = Date.now();
    p.weapon = GUNS[weapon] ? weapon : 'pistol';
    p.ammo = gunOf(p).mag;
    p.reloadingUntil = 0;
    p.nextShotAt = 0;
    p.hp = P.maxHp;
    p.alive = true;
    if (now >= p.keptUntil) {
      p.kills = 0;
      p.deaths = 0;
    }
    p.keptUntil = 0;
    p.invulnUntil = now + P.graceMs;
    p.playing = true;
    this.tellAmmo(p);
    this.broadcast({ t: S2C.PLAYER, player: this.pub(p) });
  }

  /** Out of the match. Still in the room, so going back in is one press. */
  leave(p) {
    if (!p.playing) return;
    p.playing = false;
    this.broadcast({ t: S2C.PLAYER, player: this.pub(p) });
  }

  /** @returns {boolean} whether they were still here */
  remove(id) {
    const p = this.players.get(id);
    if (!p) return false;
    this.players.delete(id);
    if (this.bySlot.get(p.slot) === p) this.bySlot.delete(p.slot);
    const until = p.playing ? Date.now() + P.keepMs : p.keptUntil;
    if (until > Date.now()) this.away.set(p.key, { slot: p.slot, kills: p.kills, deaths: p.deaths, until });
    this.broadcast({ t: S2C.LEFT, id });
    return true;
  }

  /** The lowest seat nobody is in. It only decides what you are called. */
  freeSlot() {
    for (let i = 0; i < P.maxPlayers; i++) if (!this.bySlot.has(i)) return i;
    return 0;
  }

  pub(p) {
    return {
      id: p.id,
      name: p.name,
      slot: p.slot,
      playing: p.playing,
      hp: p.hp,
      kills: p.kills,
      deaths: p.deaths,
    };
  }

  // ------------------------------------------------------------- messages

  onMessage(p, msg) {
    switch (msg.t) {
      case C2S.JOIN: {
        const name = String(msg.name || '').trim().slice(0, 14) || nameFor(p.slot);
        if (name !== p.name) {
          p.name = name;
          this.broadcast({ t: S2C.PLAYER, player: this.pub(p) });
        }
        break;
      }
      case C2S.ENTER:
        this.enter(p, msg.w);
        break;
      case C2S.LEAVE:
        this.leave(p);
        break;
      case C2S.INPUT:
        if (Number.isFinite(msg.h)) p.heading = ((msg.h % 360) + 360) % 360;
        break;
      case C2S.FIRE:
        this.onFire(p, msg);
        break;
      case C2S.RELOAD:
        this.onReload(p);
        break;
      case C2S.RESPAWN:
        this.onRespawn(p);
        break;
      case C2S.PONG: {
        const rtt = Date.now() - (msg.c || 0);
        if (rtt >= 0 && rtt < 2000) p.rtt = p.rtt * 0.7 + rtt * 0.3;
        break;
      }
    }
  }

  /**
   * What is in the magazine, and how long until it is full again. How long
   * and not until when: a phone's clock can be minutes away from this one.
   */
  tellAmmo(p, ammo = p.ammo) {
    this.send(p, { t: S2C.AMMO, ammo, reloadIn: Math.max(0, p.reloadingUntil - Date.now()) });
  }

  /** Everybody else in the match, standing or not. */
  rivals(p) {
    return [...this.players.values()].filter((o) => o.id !== p.id && o.playing);
  }

  /**
   * Who just got shot.
   *
   * The camera can tell that a person is in the crosshair, but not which
   * person — faces and bodies are not labelled. With one opponent standing
   * there is nothing to decide. With more, the compass decides: a phone is
   * held in front of whoever is holding it, so the way a phone points is the
   * way its player is facing, and the camera that fired saw which way the
   * body in front of it was facing.
   *
   * `turned` is that, in degrees: 0 for square on to the shooter, 180 for the
   * back. It used to be taken as 0 always, which was right for somebody
   * shooting back and wrong for everybody else — with three in the room, hit
   * the one with their back to you and it was the one facing you who fell.
   */
  pickVictim(shooter, turned = 0) {
    const alive = this.rivals(shooter).filter((o) => o.alive);
    if (alive.length <= 1) return alive[0] || null;
    if (typeof shooter.heading !== 'number') return alive[0];

    // The shooter looks along H; someone facing them looks along H + 180.
    const want = (((shooter.heading + 180 - turned) % 360) + 360) % 360;
    let best = alive[0];
    let bestOff = Infinity;
    for (const o of alive) {
      if (typeof o.heading !== 'number') continue;
      const off = Math.abs(((o.heading - want + 540) % 360) - 180);
      if (off < bestOff) {
        bestOff = off;
        best = o;
      }
    }
    return best;
  }

  /**
   * Come back where you are. There is no spawn point to send anyone to — the
   * players are standing in a real room — so the time is served on the spot,
   * and it takes a touch to end it.
   */
  onRespawn(p) {
    const now = Date.now();
    if (!p.playing || p.alive || now < p.canRespawnAt) return;
    p.alive = true;
    p.hp = P.maxHp;
    p.ammo = gunOf(p).mag;
    p.reloadingUntil = 0;
    p.invulnUntil = now + P.graceMs;
    this.broadcast({ t: S2C.SPAWN, id: p.id, hp: p.hp });
  }

  /**
   * A reload whose time is up is over, whether or not the loop has come
   * round to notice.
   *
   * The loop runs ten times a second, so left to it the magazine filled up
   * to a tenth of a second late — and a player holding the trigger fires on
   * the very first millisecond. That shot found an empty gun and was thrown
   * away, after every single reload.
   */
  settleReload(p, now, grace = 0) {
    if (!p.reloadingUntil || now < p.reloadingUntil - grace) return false;
    p.reloadingUntil = 0;
    p.ammo = gunOf(p).mag;
    return true;
  }

  onReload(p) {
    const now = Date.now();
    const gun = gunOf(p);
    if (gun.infiniteAmmo || gun.selfLoading) return;
    if (!p.playing || !p.alive || p.ammo >= gun.mag || now < p.reloadingUntil) return;
    p.reloadingUntil = now + gun.reloadMs;
    this.tellAmmo(p);
  }

  /**
   * A shot. `msg.hit` says the shooter's camera had a person in the crosshair
   * and `msg.z` which part of them. Everything that costs health is decided
   * here, not on the phone that claimed it.
   */
  onFire(p, msg) {
    const now = Date.now();
    if (!p.playing || !p.alive) return;
    this.settleReload(p, now, RELOAD_GRACE_MS);
    if (p.reloadingUntil) {
      this.send(p, { t: S2C.NOHIT, why: 'reloading' });
      return;
    }
    const gun = gunOf(p);
    if (now < p.nextShotAt - fireGraceOf(gun)) return;
    // The chainsaw costs nothing to run, which is DOOM. What it costs is
    // having to be close enough to touch somebody. And the super shotgun
    // has always reloaded by the time its cadence lets it fire again.
    const counts = !gun.infiniteAmmo && !gun.selfLoading;
    if (counts && p.ammo <= 0) {
      this.tellAmmo(p, 0);
      return;
    }

    // DOOM had no cooldown as such: a weapon was busy until its firing
    // animation ran out, so the state table IS the cadence.
    const firstShot = now > p.nextShotAt + 400;
    p.nextShotAt = now + gun.fireTics * TIC_MS;
    if (counts) {
      p.ammo--;
      this.tellAmmo(p);
    }

    if (!msg.hit) return;          // the camera had nobody under the crosshair

    const target = this.pickVictim(p, Number.isFinite(msg.f) ? msg.f : 0);
    if (!target) {
      this.send(p, { t: S2C.NOHIT, why: this.rivals(p).length ? 'down' : 'alone' });
      return;
    }
    if (now < target.invulnUntil) {
      this.send(p, { t: S2C.NOHIT, why: 'spawn' });
      return;
    }

    // A melee weapon only reaches as far as it reaches. Checked here and
    // not on the phone for the same reason everything else is: the phone
    // is the thing that would benefit from lying about it.
    if (gun.melee) {
      const dist = (msg.d || 0) / 10;
      if (!dist || dist > (gun.rangeM || CONFIG.meleeRangeM)) {
        this.send(p, { t: S2C.NOHIT, why: 'far' });
        return;
      }
    }

    const zone = msg.z === 'head' ? 'head' : msg.z === 'legs' ? 'legs' : 'body';
    const mult = zone === 'head' ? V.headMultiplier : zone === 'legs' ? V.legMultiplier : 1;
    const hits = pelletsOnTarget(gun, (msg.d || 0) / 10, firstShot, !!msg.a);
    let raw = 0;
    for (let i = 0; i < hits; i++) raw += rollFor(gun);
    const dmg = Math.max(1, Math.round(raw * mult));
    target.hp -= dmg;

    const payload = {
      t: S2C.HIT,
      by: p.id,
      on: target.id,
      dmg,
      // How many projectiles actually landed. DOOM spawns one puff of blood
      // per bullet, so the shooter's screen needs the count and not just
      // the sum — a shotgun that connects with six pellets should look like
      // six, not like one big hit.
      n: hits,
      hp: Math.max(0, target.hp),
      zone,
      kill: target.hp <= 0,
      heading: p.heading,          // lets the victim see which way it came from
    };
    this.send(p, payload);
    this.send(target, payload);

    if (target.hp <= 0) {
      target.alive = false;
      target.hp = 0;
      target.canRespawnAt = now + P.respawnMs;
      target.ammo = gunOf(target).mag;
      target.reloadingUntil = 0;
      target.deaths++;
      p.kills++;
      this.broadcast({
        t: S2C.DIED,
        id: target.id,
        by: p.id,
        // How long, and not until when: a phone's clock and this one agree
        // about how long five seconds is and about nothing else.
        respawnIn: P.respawnMs,
        killerName: p.name,
        victimName: target.name,
      });
    }
  }

  // ------------------------------------------------------------- loop

  step() {
    const now = Date.now();

    for (const p of this.players.values()) {
      if (this.settleReload(p, now)) {
        this.tellAmmo(p);
      }
    }

    const rows = [];
    for (const p of this.players.values()) {
      let flags = 0;
      if (p.alive) flags |= FLAG.ALIVE;
      if (p.reloadingUntil) flags |= FLAG.RELOADING;
      if (p.playing) flags |= FLAG.PLAYING;
      rows.push([p.id, p.hp, flags, p.kills, p.deaths]);
    }
    if (rows.length) this.broadcast({ t: S2C.SNAPSHOT, now, p: rows });
  }

  sendPings() {
    const now = Date.now();
    for (const p of this.players.values()) {
      this.send(p, { t: S2C.PING, s: now, rtt: Math.round(p.rtt) });
    }
  }

  // ------------------------------------------------------------- transport

  send(p, obj) {
    if (!p.ws || p.ws.readyState !== 1) return;
    p.ws.send(JSON.stringify(obj));
  }

  broadcast(obj, exceptId = 0) {
    const data = JSON.stringify(obj);
    for (const p of this.players.values()) {
      if (p.id === exceptId || !p.ws || p.ws.readyState !== 1) continue;
      p.ws.send(data);
    }
  }
}
