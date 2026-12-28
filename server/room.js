import { CONFIG } from '../shared/config.js';
import { C2S, S2C, FLAG } from '../shared/protocol.js';

const P = CONFIG.player;
const W = CONFIG.weapon;
const GUNS = CONFIG.weapons;
const DMG = CONFIG.doomDamage;
const ADS = CONFIG.ads;
const TIC_MS = 1000 / 35;

/** The weapon a player carries, with DOOM's numbers. */
const gunOf = (p) => GUNS[p.weapon] || GUNS.pistol;

/**
 * One DOOM hitscan roll: 5 * (1 + random%3), so 5, 10 or 15.
 * This is `damage = 5*(P_Random()%3+1)` from P_GunShot, unchanged.
 */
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

const NAMES = ['Red', 'Blue', 'Green', 'Amber', 'Violet', 'Cyan', 'Rose', 'Lime'];
const HUES = [0, 210, 130, 38, 275, 185, 325, 95];

let nextId = 1;

/**
 * A match between people standing in the same real room.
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
    this.timer = setInterval(() => this.step(), TICK_MS);
    this.pingTimer = setInterval(() => this.sendPings(), 1000);
  }

  get size() {
    return this.players.size;
  }

  // ------------------------------------------------------------- lifecycle

  add(ws) {
    const id = nextId++;
    const slot = this.freeSlot();
    const p = {
      id,
      ws,
      slot,
      name: NAMES[slot % NAMES.length] + '-' + id,
      hue: HUES[slot % HUES.length],
      hp: P.maxHp,
      alive: true,
      weapon: 'pistol',
      ammo: GUNS.pistol.mag,
      reloadingUntil: 0,
      nextShotAt: 0,
      canRespawnAt: 0,
      invulnUntil: 0,
      kills: 0,
      deaths: 0,
      rtt: 80,
      heading: null,        // compass degrees, for the damage direction cue
    };
    this.players.set(id, p);
    this.bySlot.set(slot, p);

    this.send(p, {
      t: S2C.WELCOME,
      id,
      now: Date.now(),
      cfg: CONFIG,
      you: this.pub(p),
      players: [...this.players.values()].map((o) => this.pub(o)),
    });
    this.broadcast({ t: S2C.JOINED, player: this.pub(p) }, p.id);
    return p;
  }

  remove(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    if (this.bySlot.get(p.slot) === p) this.bySlot.delete(p.slot);
    this.broadcast({ t: S2C.LEFT, id });
  }

  /** Slots only pick the player's name and colour now. */
  freeSlot() {
    for (let i = 0; i < P.maxPlayers; i++) if (!this.bySlot.has(i)) return i;
    return 0;
  }

  pub(p) {
    return {
      id: p.id,
      name: p.name,
      hue: p.hue,
      slot: p.slot,
      hp: p.hp,
      kills: p.kills,
      deaths: p.deaths,
    };
  }

  // ------------------------------------------------------------- messages

  onMessage(p, msg) {
    switch (msg.t) {
      case C2S.JOIN: {
        if (GUNS[msg.w]) {
          p.weapon = msg.w;
          const gun = gunOf(p);
          p.ammo = gun.mag;
          this.send(p, { t: S2C.AMMO, ammo: p.ammo, reloadingUntil: p.reloadingUntil, mag: gun.mag });
        }
        const n = String(msg.name || '').trim().slice(0, 14);
        if (n) {
          p.name = n;
          this.broadcast({ t: S2C.JOINED, player: this.pub(p) });
        }
        break;
      }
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
   * Who just got shot.
   *
   * The camera can tell that a person is in the crosshair, but not which
   * person — faces and bodies are not labelled. With one opponent alive there
   * is nothing to decide. With more, we fall back on the compass: whoever is
   * facing back towards the shooter is the one most likely to be standing in
   * front of them.
   */
  pickVictim(shooter) {
    const alive = [];
    for (const o of this.players.values()) {
      if (o.id !== shooter.id && o.alive) alive.push(o);
    }
    if (alive.length <= 1) return alive[0] || null;
    if (typeof shooter.heading !== 'number') return alive[0];

    // The shooter looks along H; someone facing them looks along H + 180.
    const want = (shooter.heading + 180) % 360;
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
   * players are standing in a real room — so revival is on request, gated only
   * by a short lock so that dying still registers.
   */
  onRespawn(p) {
    const now = Date.now();
    if (p.alive || now < p.canRespawnAt) return;
    p.alive = true;
    p.hp = P.maxHp;
    p.ammo = gunOf(p).mag;
    p.reloadingUntil = 0;
    p.invulnUntil = now + 2000;   // a moment to get your bearings
    this.broadcast({ t: S2C.SPAWN, id: p.id, hp: p.hp });
  }

  onReload(p) {
    const now = Date.now();
    const gun = gunOf(p);
    if (gun.infiniteAmmo) return;
    if (!p.alive || p.ammo >= gun.mag || now < p.reloadingUntil) return;
    p.reloadingUntil = now + gun.reloadMs;
    this.send(p, { t: S2C.AMMO, ammo: p.ammo, reloadingUntil: p.reloadingUntil });
  }

  /**
   * A shot. `msg.hit` says the shooter's camera had a person in the crosshair
   * and `msg.z` which part of them. Everything that costs health is decided
   * here, not on the phone that claimed it.
   */
  onFire(p, msg) {
    const now = Date.now();
    if (!p.alive) return;
    if (now < p.reloadingUntil - RELOAD_GRACE_MS) {
      this.send(p, { t: S2C.NOHIT, why: 'reloading' });
      return;
    }
    const gun = gunOf(p);
    if (now < p.nextShotAt - fireGraceOf(gun)) return;
    // The chainsaw costs nothing to run, which is DOOM. What it costs is
    // having to be close enough to touch somebody.
    if (!gun.infiniteAmmo && p.ammo <= 0) {
      this.send(p, { t: S2C.AMMO, ammo: 0, reloadingUntil: p.reloadingUntil });
      return;
    }

    // DOOM had no cooldown as such: a weapon was busy until its firing
    // animation ran out, so the state table IS the cadence.
    const firstShot = now > p.nextShotAt + 400;
    p.nextShotAt = now + gun.fireTics * TIC_MS;
    if (!gun.infiniteAmmo) {
      p.ammo--;
      this.send(p, { t: S2C.AMMO, ammo: p.ammo, reloadingUntil: p.reloadingUntil });
    }

    if (!msg.hit) return;          // the camera had nobody under the crosshair

    const target = this.pickVictim(p);
    if (!target) {
      const downed = [...this.players.values()].some((o) => o.id !== p.id && !o.alive);
      this.send(p, { t: S2C.NOHIT, why: downed ? 'down' : 'alone' });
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
      target.canRespawnAt = now + P.respawnLockMs;
      target.ammo = gunOf(target).mag;
      target.reloadingUntil = 0;
      target.deaths++;
      p.kills++;
      this.broadcast({
        t: S2C.DIED,
        id: target.id,
        by: p.id,
        canRespawnAt: target.canRespawnAt,
        killerName: p.name,
        victimName: target.name,
      });
    }
  }

  // ------------------------------------------------------------- loop

  step() {
    const now = Date.now();

    for (const p of this.players.values()) {
      if (p.reloadingUntil && now >= p.reloadingUntil) {
        p.reloadingUntil = 0;
        p.ammo = gunOf(p).mag;
        this.send(p, { t: S2C.AMMO, ammo: p.ammo, reloadingUntil: 0 });
      }
    }

    const rows = [];
    for (const p of this.players.values()) {
      let flags = 0;
      if (p.alive) flags |= FLAG.ALIVE;
      if (p.reloadingUntil) flags |= FLAG.RELOADING;
      rows.push([p.id, p.hp, flags, p.kills]);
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
