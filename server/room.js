import { randomUUID } from 'node:crypto';
import { blastAt, linesOn, sweepRoll } from '../shared/blast.js';
import { CONFIG } from '../shared/config.js';
import { C2S, S2C, FLAG, REPLACED, STAGE } from '../shared/protocol.js';

const P = CONFIG.player;
const GUNS = CONFIG.weapons;
const DMG = CONFIG.doomDamage;
const ADS = CONFIG.ads;
const TIC_MS = 1000 / 35;

/** The weapon a player carries, with DOOM's numbers. */
const gunOf = (p) => GUNS[p.weapon] || GUNS.pistol;

/** 512 numbers of a byte each, as text: what a phone makes of somebody. */
const isPrint = (s) => typeof s === 'string' && /^[A-Za-z0-9+/]{683}=$/.test(s);
const numbers = (s) => new Int8Array(Uint8Array.from(Buffer.from(s, 'base64')).buffer);

/** How alike two people are, 1 for the same picture twice. */
function likeness(a, b) {
  const kind = a.whole && b.whole ? 'whole' : 'top';
  const [p, q] = [numbers(a[kind]), numbers(b[kind])];
  let [pq, pp, qq] = [0, 0, 0];
  for (let i = 0; i < p.length; i++) {
    pq += p[i] * q[i];
    pp += p[i] * p[i];
    qq += q[i] * q[i];
  }
  return pq / Math.sqrt(pp * qq || 1);
}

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

/** Which part of somebody it was, and how many times over that counts. */
const zoneOf = ({ z }) => ({
  zone: z === 'head' || z === 'legs' ? z : 'body',
  mult: z === 'head' ? V.headMultiplier : z === 'legs' ? V.legMultiplier : 1,
});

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
const PUNCH_GRACE_MS = 200;
/** Further than anything here flies, whatever a phone says. */
const MOST_M = 20;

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
    /** What each of them looks like, by key, for as long as there is anybody
     *  here: whoever comes back is known already. See the call, below. */
    this.signs = new Map();
    /** Whoever is going in without that, by key. */
    this.skipped = new Set();
    /** And what the people about who are not playing look like. */
    this.others = [];
    this.emptyAt = 0;
    /** Somebody has said to start with whoever there is. */
    this.pressed = false;
    this.startsAt = 0;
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
    if (!this.size && Date.now() > this.emptyAt + P.keepMs) this.forgetLooks();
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
      /** In the call, whom they are recording, and whether to wait for them. */
      calling: false,
      aim: 0,
      busy: false,
      hp: P.maxHp,
      alive: true,
      weapon: 'pistol',
      ammo: GUNS.pistol.mag,
      reloadingUntil: 0,
      nextShotAt: 0,
      nextPunchAt: 0,
      canRespawnAt: 0,
      invulnUntil: 0,
      kills: back ? back.kills : 0,
      deaths: back ? back.deaths : 0,
      /** Going in before this does not start the score again. */
      keptUntil: back ? back.until : 0,
      rtt: 80,
      heading: null,        // which way the phone points, in compass degrees
      tilt: null,           // and how far up, in degrees
    };
    this.players.set(id, p);
    this.bySlot.set(slot, p);
    if (this.signs.has(key)) {
      this.signs.set(p.key, this.signs.get(key));
      this.signs.delete(key);
    }
    if (this.skipped.delete(key)) this.skipped.add(p.key);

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
    if (this.signs.size || this.others.length) this.tellSigns();
    this.deal();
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
    p.calling = false;
    this.tellAmmo(p);
    this.broadcast({ t: S2C.PLAYER, player: this.pub(p) });
    this.deal();
  }

  /** Out of the match. Still in the room, so going back in is one press. */
  leave(p) {
    if (!p.playing && !p.calling) return;
    p.playing = false;
    p.calling = false;
    this.broadcast({ t: S2C.PLAYER, player: this.pub(p) });
    this.deal();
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
    if (!this.size) this.emptyAt = Date.now();
    this.deal();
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
      calling: p.calling,
      signed: this.signs.has(p.key),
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
      case C2S.CALL:
        this.call(p);
        break;
      case C2S.SIGN:
        this.sign(p, msg);
        break;
      case C2S.SKIP:
        this.skip(p, msg.of);
        break;
      case C2S.START:
        if (p.calling) { this.pressed = true; this.deal(); }
        break;
      case C2S.AGAIN:
        this.again(p);
        break;
      case C2S.BUSY:
        p.busy = !!msg.on;
        this.deal();
        break;
      case C2S.INPUT:
        if (Number.isFinite(msg.h)) p.heading = ((msg.h % 360) + 360) % 360;
        if (Number.isFinite(msg.u)) p.tilt = Math.max(-90, Math.min(90, msg.u));
        break;
      case C2S.FIRE:
        this.onFire(p, msg);
        break;
      case C2S.PUNCH:
        this.onPunch(p, msg);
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
   * A shot. `msg.v` says which player the shooter's camera had in the crosshair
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

    if (gun.flies) {
      this.goOff(p, gun, msg);
      return;
    }

    // The camera had nobody under the crosshair, or nobody who is playing.
    const target = this.struck(p, msg.v);
    if (!target) return;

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

    const { zone, mult } = zoneOf(msg);
    const hits = pelletsOnTarget(gun, (msg.d || 0) / 10, firstShot, !!msg.a);
    let raw = 0;
    for (let i = 0; i < hits; i++) raw += rollFor(gun);
    this.hurt(p, target, Math.max(1, Math.round(raw * mult)), { n: hits, zone });
  }

  /**
   * A fist. It has nothing to do with the gun, which may be empty or in the
   * middle of being loaded, and it has a clock of its own.
   */
  onPunch(p, msg) {
    const now = Date.now();
    if (!p.playing || !p.alive || now < p.nextPunchAt) return;
    const { punch } = CONFIG;
    const target = this.struck(p, msg.v);
    if (!target) return;
    if (!(msg.d > 0 && msg.d / 10 <= punch.rangeM)) {
      this.send(p, { t: S2C.NOHIT, why: 'arm' });
      return;
    }
    p.nextPunchAt = now + punch.tics * TIC_MS - PUNCH_GRACE_MS;
    const { zone, mult } = zoneOf(msg);
    this.hurt(p, target, Math.max(1, Math.round(rollFor(punch) * mult)), { zone, fist: true });
  }

  /** Whoever a shot was aimed at, if anything can be done to them: and if not,
   *  the one who fired is told why. */
  struck(p, id) {
    if (!id) return null;
    const target = this.rivals(p).find((o) => o.id === id);
    if (!target) return null;
    if (!target.alive) {
      this.send(p, { t: S2C.NOHIT, why: 'down' });
      return null;
    }
    if (Date.now() < target.invulnUntil) {
      this.send(p, { t: S2C.NOHIT, why: 'spawn' });
      return null;
    }
    return target;
  }

  /**
   * A shot that is on its way, and goes off when it gets there.
   *
   * It costs health then and not before, or on the phone of whoever fired it
   * somebody would fall with the rocket still half way across the room. Which
   * part of them it hit is not asked: there is no such thing as a rocket in
   * the leg.
   */
  goOff(p, gun, msg) {
    const target = this.struck(p, msg.v);
    const near = this.othersIn(p, msg);
    const fliesMs = (Math.min(MOST_M, Math.max(0, (msg.d || 0) / 10)) / gun.flies) * 1000;

    /** Once it is there, only whoever still can be, and by somebody still here. */
    const hurt = (o, dmg) => {
      const here = this.players.get(p.id) === p && p.playing && this.players.get(o.id) === o;
      if (!here || !o.playing || !o.alive || Date.now() < o.invulnUntil || dmg < 1) return;
      this.hurt(p, o, dmg, { boom: true });
    };

    setTimeout(() => {
      if (target) hurt(target, rollFor(gun) + (gun.blast ? gun.blast.damage : 0));
      if (gun.blast) for (const [o, metres] of near) hurt(o, blastAt(gun.blast, metres));
    }, fliesMs);

    if (!gun.sweep) return;
    setTimeout(() => {
      for (const [o, metres] of near) {
        let dmg = 0;
        for (let i = linesOn(gun.sweep, metres, CONFIG.bodyHalfWidthM); i > 0; i--) dmg += sweepRoll(gun.sweep);
        hurt(o, dmg);
      }
    }, fliesMs + gun.sweep.afterMs);
  }

  /** The others a phone says it gets to, and how far off each is. */
  othersIn(p, msg) {
    if (!Array.isArray(msg.o)) return [];
    const near = new Map();
    for (const it of msg.o.slice(0, P.maxPlayers)) {
      const [id, dm] = Array.isArray(it) ? it : [];
      const o = id !== msg.v && this.rivals(p).find((r) => r.id === id);
      if (o && Number.isFinite(dm)) near.set(o, Math.max(0, dm / 10));
    }
    return [...near];
  }

  /** Health off somebody, and everybody told who has to be. */
  hurt(p, target, dmg, { n = 1, zone = 'body', boom = false, fist = false }) {
    const now = Date.now();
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
      n,
      hp: Math.max(0, target.hp),
      zone,
      kill: target.hp <= 0,
      heading: p.heading,          // lets the victim see which way it came from
      ...(boom ? { boom } : {}),
      ...(fist ? { fist } : {}),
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

  // ------------------------------------------------------------- the call

  /**
   * Everybody is recorded by somebody else, before anybody is a target.
   *
   * A camera sees people and not names, and guessing whose is whose in the
   * middle of a match took a while and was wrong now and then. A look at each
   * of them first settles it. Each phone records one person, all of them at the
   * same time, and what it makes of them goes to the others.
   */
  call(p) {
    if (p.playing) return;
    p.calling = true;
    p.aim = 0;
    p.busy = false;
    this.broadcast({ t: S2C.PLAYER, player: this.pub(p) });
    this.deal();
  }

  /** Nothing more to do about them: recorded, or let in without it. */
  settled(p) {
    return this.signs.has(p.key) || this.skipped.has(p.key);
  }

  /**
   * Who records whom, and how far it has got. Worked out from scratch every
   * time something changes, so that somebody who comes late, or walks out, or
   * loses the line, leaves nobody waiting for them.
   */
  deal() {
    const here = [...this.players.values()].filter((p) => p.calling).sort((a, b) => a.slot - b.slot);
    if (!here.length) {
      this.pressed = false;
      this.count(false);
      return;
    }
    // It has started without them: straight in.
    if ([...this.players.values()].some((p) => p.playing)) {
      this.go(here);
      return;
    }

    for (const p of here) {
      const who = this.players.get(p.aim);
      if (!who?.calling || this.settled(who)) p.aim = 0;
    }
    // The next one along who has nobody on them. With everybody free that is a
    // ring, and with two of them it is each other.
    const taken = new Set(here.map((p) => p.aim));
    here.forEach((p, i) => {
      if (p.aim) return;
      const next = [...here.slice(i + 1), ...here.slice(0, i)].find((o) => !this.settled(o) && !taken.has(o.id));
      if (!next) return;
      p.aim = next.id;
      taken.add(next.id);
    });

    const alike = this.pressed ? null : this.alike(here);
    const late = !this.pressed && [...this.players.values()].some((p) => !p.calling);
    let stage = STAGE.COUNT;
    if (here.length < 2) stage = STAGE.WAIT;
    else if (here.some((p) => !this.settled(p))) stage = STAGE.SIGN;
    else if (here.some((p) => p.busy)) stage = STAGE.WAIT;
    else if (alike) stage = STAGE.ALIKE;
    else if (late) stage = STAGE.WAIT;
    this.count(stage === STAGE.COUNT);
    for (const p of here) {
      this.send(p, { t: S2C.CALL, stage, aim: p.aim, alike, in: stage === STAGE.COUNT ? this.startsAt - Date.now() : 0 });
    }
  }

  /** The clock runs, or it does not. Told to run twice, it does not go back. */
  count(on) {
    if (on === !!this.startsAt) return;
    clearTimeout(this.clock);
    this.startsAt = on ? Date.now() + CONFIG.call.countMs : 0;
    if (on) this.clock = setTimeout(() => this.go([...this.players.values()].filter((p) => p.calling)), CONFIG.call.countMs);
  }

  /** In they go. Each phone puts itself in the match, as always. */
  go(list) {
    this.count(false);
    this.pressed = false;
    for (const p of list) {
      p.calling = false;
      p.aim = 0;
      this.send(p, { t: S2C.CALL, stage: STAGE.GO, aim: 0, alike: null, in: 0 });
    }
  }

  /** The first two whom the phones would have trouble telling apart. */
  alike(here) {
    const known = here.filter((p) => this.signs.has(p.key));
    for (const [i, a] of known.entries()) {
      for (const b of known.slice(i + 1)) {
        if (likeness(this.signs.get(a.key), this.signs.get(b.key)) > CONFIG.call.alike) return [a.id, b.id];
      }
    }
    return null;
  }

  /** What one phone made of somebody, for all of them. */
  sign(p, msg) {
    const look = { whole: isPrint(msg.whole) ? msg.whole : '', top: isPrint(msg.top) ? msg.top : '' };
    if (!look.top || !(p.calling || p.playing)) return;
    if (!msg.of) {
      p.busy = false;
      this.others.push(look);
      if (this.others.length > CONFIG.call.others) this.others.shift();
    } else {
      const who = this.players.get(msg.of);
      // Whoever comes first. And nobody signs for themselves.
      if (!who || who === p || !(who.calling || who.playing) || this.signs.has(who.key)) return;
      this.signs.set(who.key, look);
      this.skipped.delete(who.key);
      if (this.signs.size > 4 * P.maxPlayers) this.signs.delete(this.signs.keys().next().value);
      this.broadcast({ t: S2C.PLAYER, player: this.pub(who) });
    }
    this.tellSigns();
    this.deal();
  }

  skip(p, of) {
    const who = this.players.get(of);
    if (!who || !p.calling || !who.calling) return;
    this.skipped.add(who.key);
    this.deal();
  }

  /** Somebody pointed at the wrong one, or has put a jacket on. */
  again(p) {
    if (!p.calling) return;
    this.forgetLooks();
    this.pressed = false;
    for (const o of this.players.values()) this.broadcast({ t: S2C.PLAYER, player: this.pub(o) });
    this.tellSigns();
    this.deal();
  }

  forgetLooks() {
    this.signs.clear();
    this.skipped.clear();
    this.others.length = 0;
  }

  tellSigns() {
    const signs = {};
    for (const p of this.players.values()) if (this.signs.has(p.key)) signs[p.id] = this.signs.get(p.key);
    this.broadcast({ t: S2C.SIGNS, signs, out: this.others });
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
      rows.push([p.id, p.hp, flags, p.kills, p.deaths, p.heading, p.tilt]);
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
