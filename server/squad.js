import { randomUUID } from 'node:crypto';
import { placeAt } from '../shared/brains.js';
import { CONFIG } from '../shared/config.js';
import { HEALS, LOOT_S, SHUT_MS, UNEVEN, fan, hordeAt, nextOut, spoilsOf } from '../shared/hordes.js';
import { C2S, NEWS, REPLACED, S2C, STAGE } from '../shared/protocol.js';
import { Den } from './den.js';
import { Hall, nameFor } from './hall.js';

const P = CONFIG.player;
const { squad: SQUAD, punch: PUNCH } = CONFIG;
const TICK_MS = 1000 / SQUAD.tickRate;
const DEG = Math.PI / 180;

/** The middle of a portal, off the floor, and how long before anything can come
 *  through: see client/src/portal.js. */
const GATE_Y = 1.16;
const OPENS_MS = 525;
/** What is sent for lasts longer than any gun does, whatever a phone says. */
const MOST_DAMAGE = 2000;
/** All of you down, and a moment to see it. */
const OVER_MS = 1100;
/** The last one standing has only lost the line. They may be back. */
const LOST_MS = 8000;

/**
 * An invasion with somebody else.
 *
 * There is one lot of monsters and it lives here: whoever shoots one, it is
 * shot for everybody. The middle of the room is the portal, and everybody is
 * taken to stand so far from it and so far round it: see `squad` in config.js.
 * Each phone turns that until the portal is where that phone was pointed when
 * it was asked for one. So there is nothing to measure, they all see it in the
 * same place of the same wall, and each sees the monsters from their own side.
 *
 * The phones are believed about what they hit and what hit them. They are on the
 * same side, and there is nobody here to cheat.
 */
export class Squad extends Hall {
  constructor(name) {
    super(name, SQUAD.maxPlayers);
    /** Whoever lost the line in the middle of one, by key. */
    this.away = new Map();
    this.den = new Den();
    this.den.onPlayerHit = (dmg, m) => this.hurt(m.prey, dmg, m);
    this.den.onKill = (m, by) => this.killed(m, by);
    this.startsAt = 0;
    this.last = Date.now();
    this.reset();
    this.timer = setInterval(() => this.step(), TICK_MS);
  }

  /** Nothing going on. */
  reset() {
    this.on = false;
    /** The player who stopped it for everybody, or 0. */
    this.paused = 0;
    /** Its own clock, which stops when it does. */
    this.clock = 0;
    this.wave = 0;
    this.horde = null;
    this.open = false;
    this.queue = [];
    this.overAt = 0;
    this.nextWaveAt = Infinity;
    this.fell = { x: 0, z: 2 };
    this.due = [];
    this.den.clear();
    this.den.news.length = 0;
  }

  stop() {
    clearInterval(this.timer);
    clearInterval(this.pingTimer);
    clearTimeout(this.counting);
  }

  // ------------------------------------------------------------- lifecycle

  add(ws, key) {
    const ghost = key && this.holds(key);
    if (ghost) {
      this.remove(ghost.id);
      ghost.ws.close(REPLACED);
    }
    const back = this.away.get(key);
    this.away.delete(key);
    // Whoever was in it is not coming back for it.
    if (this.on && !this.fighters.length && !back) this.reset();

    const slot = back && !this.bySlot.has(back.slot) ? back.slot : this.freeSlot();
    const h = ((this.seats - 1) / 2 - slot) * SQUAD.apartDeg * DEG;
    const p = {
      id: this.nextId(),
      key: randomUUID(),
      ws,
      slot,
      name: nameFor(slot),
      rtt: 80,
      /** The camera is on; and the portal has its place in it. */
      calling: false,
      marked: false,
      playing: false,
      hp: back ? back.hp : P.maxHp,
      alive: back ? back.alive : true,
      kills: back ? back.kills : 0,
      /** Back from a line that dropped, and into the same life. */
      kept: !!back,
      // Which way the portal is from them, and where that puts them: the first
      // on the left of the second, as they are told.
      h,
      ...placeAt(h + Math.PI, SQUAD.gateM),
      yaw: null,
      half: 20,
      lull: 0,
    };
    this.players.set(p.id, p);
    this.bySlot.set(slot, p);
    this.send(p, {
      t: S2C.WELCOME, id: p.id, key: p.key, now: Date.now(), you: this.pub(p), players: [...this.players.values()].map((o) => this.pub(o)),
    });
    this.broadcast({ t: S2C.PLAYER, player: this.pub(p) }, p.id);
    this.settle();
    return p;
  }

  knows(key) {
    for (const [k, was] of this.away) if (Date.now() >= was.until) this.away.delete(k);
    return !!this.holds(key) || (this.away.has(key) && this.size < this.seats);
  }

  /** @returns {boolean} whether they were still here */
  remove(id) {
    const p = this.players.get(id);
    if (!p) return false;
    this.players.delete(id);
    if (this.bySlot.get(p.slot) === p) this.bySlot.delete(p.slot);
    if (p.playing) {
      this.away.set(p.key, { slot: p.slot, hp: p.hp, alive: p.alive, kills: p.kills, until: Date.now() + P.keepMs });
      this.gone(p, LOST_MS);
    }
    this.broadcast({ t: S2C.LEFT, id });
    this.settle();
    return true;
  }

  /** Out of it, and still here. */
  leave(p) {
    const was = p.playing;
    p.playing = false;
    p.calling = false;
    p.marked = false;
    if (was) this.gone(p, OVER_MS);
    if (!this.fighters.length) this.away.clear();
    if (was && !this.fighters.length) this.reset();
    this.broadcast({ t: S2C.PLAYER, player: this.pub(p) });
    this.settle();
  }

  /** One fewer. What was after them is after somebody else. */
  gone(p, ms) {
    if (this.paused === p.id) this.hold(0);
    this.pass(p);
    if (this.fighters.length && !this.standing.length) this.overAt ||= this.clock + ms;
  }

  pub(p) {
    return {
      id: p.id, name: p.name, slot: p.slot, calling: p.calling, marked: p.marked, playing: p.playing, hp: p.hp, alive: p.alive, kills: p.kills, at: { x: p.x, z: p.z },
    };
  }

  /** Everybody who is in it, and of those whoever is on their feet. */
  get fighters() {
    return [...this.players.values()].filter((p) => p.playing);
  }

  get standing() {
    return this.fighters.filter((p) => p.alive);
  }

  // ------------------------------------------------------------- messages

  onMessage(p, msg) {
    switch (msg.t) {
      case C2S.JOIN:
        if (this.rename(p, msg.name)) this.broadcast({ t: S2C.PLAYER, player: this.pub(p) });
        break;
      case C2S.CALL:
        if (p.playing || p.calling) break;
        p.calling = true;
        this.broadcast({ t: S2C.PLAYER, player: this.pub(p) });
        this.settle();
        break;
      case C2S.MARK:
        if (!p.calling || p.marked) break;
        p.marked = true;
        this.broadcast({ t: S2C.PLAYER, player: this.pub(p) });
        this.settle();
        break;
      case C2S.ENTER:
        this.enter(p);
        break;
      case C2S.LEAVE:
        this.leave(p);
        break;
      case C2S.INPUT:
        if (Number.isFinite(msg.h)) p.yaw = msg.h;
        if (Number.isFinite(msg.v)) p.half = Math.max(5, Math.min(90, msg.v));
        break;
      case C2S.CLAIM:
        this.claim(p, msg);
        break;
      case C2S.HURT:
        this.struck(p, msg);
        break;
      case C2S.PAUSE:
        this.pause(p, !!msg.on);
        break;
      case C2S.PONG:
        this.heardBack(p, msg.c);
        break;
    }
  }

  // ------------------------------------------------------- before it starts

  /**
   * How far it has got: all of them with the camera on, all of them with a place
   * for the portal, and then three, two, one. Worked out from scratch every time
   * something changes, so that nobody is waited for who is not there.
   */
  settle() {
    const all = [...this.players.values()];
    const here = all.filter((p) => p.calling);
    if (this.on) {
      // It has started without them, and as soon as they are ready they are in.
      for (const p of here) this.tell(p, p.marked ? STAGE.GO : STAGE.MARK);
      return;
    }
    let stage = STAGE.COUNT;
    if (here.length < 2 || here.length < all.length) stage = STAGE.WAIT;
    else if (here.some((p) => !p.marked)) stage = STAGE.MARK;
    // Whoever comes next has to be told where it goes, and so have you.
    if (stage === STAGE.WAIT) for (const p of all) p.marked = false;
    this.count(stage === STAGE.COUNT);
    for (const p of here) this.tell(p, stage);
  }

  tell(p, stage) {
    this.send(p, {
      t: S2C.SQUAD,
      stage,
      in: stage === STAGE.COUNT ? this.startsAt - Date.now() : 0,
      at: { h: p.h, x: p.x, z: p.z },
      paused: this.paused,
      // For whoever comes in half way: what it has come to.
      wave: this.wave,
      rest: !this.horde,
      open: this.open,
    });
  }

  /** The clock runs, or it does not. Told to run twice, it does not go back. */
  count(on) {
    if (on === !!this.startsAt) return;
    clearTimeout(this.counting);
    this.startsAt = on ? Date.now() + SQUAD.countMs : 0;
    if (on) this.counting = setTimeout(() => this.begin(), SQUAD.countMs);
  }

  begin() {
    this.count(false);
    this.reset();
    this.away.clear();
    this.on = true;
    this.enterBy = Date.now() + SQUAD.enterMs;
    for (const p of this.players.values()) p.kills = 0;
    this.settle();
  }

  /** In, with a life of their own: or with the one they had. */
  enter(p) {
    if (!this.on) {
      this.send(p, this.result());
      return;
    }
    if (!p.kept) {
      p.hp = P.maxHp;
      p.alive = true;
    }
    p.kept = false;
    p.calling = false;
    p.playing = true;
    p.lull = 0;
    if (p.alive) this.overAt = 0;
    this.broadcast({ t: S2C.PLAYER, player: this.pub(p) });
    this.tell(p, STAGE.GO);
  }

  // ------------------------------------------------------------- the clock

  step() {
    const now = Date.now();
    const dt = Math.min(0.12, (now - this.last) / 1000);
    this.last = now;
    if (!this.on || this.paused || !this.fighters.length) return;
    if (this.nextWaveAt === Infinity && !this.wave) {
      // Not until all of them have it on the screen.
      if ([...this.players.values()].some((p) => p.calling) && now < this.enterBy) return;
      this.nextWaveAt = this.clock + SQUAD.firstWaveMs;
    }
    this.clock += dt * 1000;
    for (const p of this.fighters) p.lull -= dt;
    this.den.update(dt / 2);
    this.den.update(dt / 2);
    this.direct(this.clock);
    if (!this.on) return;
    this.broadcast({ t: S2C.TICK, n: Math.round(this.clock), m: this.den.rows, e: this.den.news });
    this.den.news = [];
  }

  /** What `updateInvasion` in client/src/main.js does for somebody alone. */
  direct(t) {
    const { den, queue, horde } = this;
    this.due = this.due.filter((d) => d.at > t || void d.does());
    if (this.overAt && t >= this.overAt) {
      this.finish();
      return;
    }
    if (!this.standing.length) return;
    if (horde?.packs.length && !queue.length && (den.aliveCount <= horde.left || t >= this.packAt)) this.callPack(t);
    if (this.open && queue.length && t >= this.nextOutAt) {
      const next = nextOut(queue, den.live, this.crowd);
      if (next) {
        const prey = this.whoseTurn();
        den.emerge(next.kind, { x: 0, y: GATE_Y, z: 0, bearing: prey.h, dist: SQUAD.gateM }, prey.h + this.aside(), prey);
        this.nextOutAt = t + horde.outMs * (UNEVEN[0] + Math.random() * (UNEVEN[1] - UNEVEN[0]));
        if (!queue.length && !horde.packs.length) this.shutAt = t + SHUT_MS;
      }
    }
    if (this.open && t >= this.shutAt) this.shut();
    if (queue.length || den.aliveCount) return;
    if (horde) this.spoils(t);
    else if (t >= this.nextWaveAt) this.openWave(t);
  }

  openWave(t) {
    this.wave++;
    this.crowd = this.fighters.length;
    this.horde = hordeAt(this.wave, this.crowd);
    this.den.haste = this.horde.haste;
    this.aside = fan();
    this.shut();
    this.open = true;
    this.den.news.push([NEWS.WAVE, this.wave]);
    this.nextOutAt = t + OPENS_MS;
    this.shutAt = Infinity;
    this.callPack(t);
  }

  shut() {
    if (this.open) this.den.news.push([NEWS.SHUT]);
    this.open = false;
  }

  callPack(t) {
    this.queue.push(...this.horde.packs.shift().map((kind) => ({ kind })));
    this.packAt = t + this.horde.patienceMs;
  }

  /** Whoever has the fewest after them. */
  whoseTurn(but) {
    const after = (p) => this.den.live.filter((m) => m.prey === p && m.state !== 'death').length + Math.random() * 0.5;
    const some = this.standing.filter((p) => p !== but).map((p) => [after(p), p]).sort((a, b) => a[0] - b[0]);
    return some.length ? some[0][1] : null;
  }

  /** What was after somebody who is not up any more goes for the others. */
  pass(p) {
    for (const m of this.den.live) {
      if (m.prey !== p) continue;
      const next = this.whoseTurn(p);
      if (next) this.den.turnOn(m, next, next.h + this.aside());
    }
  }

  // ------------------------------------------------------------- the fight

  claim(p, { m: list, f: fist }) {
    if (!this.on || this.paused || !p.playing || !Array.isArray(list)) return;
    for (const it of list.slice(0, 32)) {
      const [id, dmg] = Array.isArray(it) ? it : [];
      const m = this.den.find(id);
      if (!m || !(dmg > 0)) continue;
      const amount = Math.min(MOST_DAMAGE, dmg);
      if (fist) this.den.punched(m, amount, PUNCH.shove, p);
      else this.den.hurt(m, amount, p);
    }
  }

  /** Something that was in the air got them: their phone is the one that knows. */
  struck(p, { d, m: id }) {
    if (!this.on || this.paused || !(d > 0)) return;
    const m = id ? this.den.find(id) : null;
    if (m?.state === 'rush') this.den.turnBack(m);
    this.hurt(p, Math.min(P.maxHp, Math.round(d)), m);
  }

  hurt(p, dmg, m) {
    if (!p.playing || !p.alive) return;
    p.hp = Math.max(0, p.hp - dmg);
    this.den.news.push([NEWS.LIFE, p.id, p.hp, m ? m.id : 0]);
    if (p.hp > 0) return;
    p.alive = false;
    this.den.news.push([NEWS.DOWN, p.id]);
    this.pass(p);
    if (!this.standing.length) this.overAt = this.clock + OVER_MS;
  }

  killed(m, by) {
    if (by) by.kills++;
    this.fell = { x: m.x, z: m.z };
    this.den.news.push([NEWS.KILL, m.id, by ? by.id : 0]);
  }

  /** That was the last of them. Whoever went down is up again, and whoever is
   *  hurt has something for it once it has got to them. */
  spoils(t) {
    this.horde = null;
    this.nextWaveAt = t + spoilsOf(this.wave).restMs;
    this.den.news.push([NEWS.LOOT, Math.round(this.fell.x * 100), Math.round(this.fell.z * 100)]);
    for (const p of this.fighters) {
      if (!p.alive) {
        p.alive = true;
        p.hp = SQUAD.backWith;
        this.den.news.push([NEWS.UP, p.id, p.hp]);
      } else if (p.hp < P.maxHp) {
        this.due.push({
          at: t + (LOOT_S.lies + LOOT_S.comes) * 1000,
          does: () => {
            if (!p.alive || !p.playing) return;
            p.hp = Math.min(P.maxHp, p.hp + HEALS);
            this.den.news.push([NEWS.LIFE, p.id, p.hp, 0]);
          },
        });
      }
    }
  }

  // ------------------------------------------------------- stopping it

  /** For everybody or for nobody. Whoever stopped it, any of them can go on. */
  pause(p, on) {
    if (!this.on || !p.playing || on === !!this.paused) return;
    this.hold(on ? p.id : 0);
  }

  hold(by) {
    this.paused = by;
    for (const o of this.fighters) this.tell(o, STAGE.GO);
  }

  result() {
    return { t: S2C.OVER, wave: this.wave, kills: Object.fromEntries([...this.players.values()].map((p) => [p.id, p.kills])) };
  }

  finish() {
    const said = this.result();
    for (const p of this.fighters) {
      this.send(p, said);
      p.playing = false;
      p.marked = false;
    }
    this.away.clear();
    const { wave } = this;
    this.reset();
    this.wave = wave;
    for (const p of this.players.values()) this.broadcast({ t: S2C.PLAYER, player: this.pub(p) });
    this.settle();
  }
}
