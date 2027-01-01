import { blastAt, sweepRoll } from '/shared/blast.js';
import { CONFIG } from '/shared/config.js';
import { NEWS } from '/shared/protocol.js';
import { HEALS, LADDER, SHUT_MS, UNEVEN, fan, hordeAt, nextOut, spoilsOf, weaponAt } from '/shared/hordes.js';
import { World } from './world.js';
import { DoomWeapon, DOOM_WEAPONS, DOOM_DEFAULT } from './doom-weapon.js';
import { FIST, LYING, TIC_MS, UNIT_M, chargeTics, noisesOf, shotsPerPull, soundsOf } from './arsenal.js';
import { Crosshair } from './crosshair.js';
import { Curtain } from './curtain.js';
import { drawAgain } from './ink.js';
import { keep, kept } from './saved.js';
import { Bolts } from './bolts.js';
import { Flow } from './flow.js';
import { Look } from './look.js';
import { Steps } from './steps.js';
import { Input } from './input.js';
import { Net } from './net.js';
import { Hud } from './hud.js';
import { CameraFeed } from './feed.js';
import { Sfx } from './audio.js';
import { PeopleTracker } from './people.js';
import { Who } from './who.js';
import { Scan } from './scan.js';
import { pickTarget, strangerAt, resolveHit, distanceOf, nearestOf } from './hitbox.js';
import { hitBody } from './body.js';
import { Blood } from './blood.js';
import { Loot } from './loot.js';
import { Monsters } from './monsters.js';
import { Portals } from './portal.js';
import { Puppets } from './puppets.js';
import { MenuRoom } from './room.js';
import { stage, view, onView } from './view.js';
import { Vector3 } from 'three';

/** Scratch: which way the shot is going. */
const SHOT_DIR = new Vector3();

const P = CONFIG.player;
const GUNS = CONFIG.weapons;
const V = CONFIG.vision;
const { punch: PUNCH } = CONFIG;

/** Half of DOOM's spread lands inside this much of it: a triangle's median. */
const HALF_OF_SPREAD = 0.293;

const DEG = 180 / Math.PI;
const TURN_TAU = 0.13;   // seconds of smoothing on the turn-rate estimate
/** Turning slower than this, the room is as good as still. Radians a second. */
const CALM_TURN = 0.12;
/**
 * No web page is told how hot the phone is. What it can tell is that the
 * pictures have stopped coming on time: fewer than this a second, for this
 * many counts on end, at two counts a second.
 */
const HOT_FPS = 54;
const HOT_COUNTS = 8;
/** Nobody is looking through the camera any more once the phone has been still,
 *  or in the menus, for this long: see `ease` in feed.js. */
const EASE_AFTER_MS = 20000;
/** Radians a second. Slower than this it is a hand that shakes, or a pocket. */
const IDLE_TURN = 0.35;
const ZERO_DRIFT = { dx: 0, dy: 0 };
// Keep tan() away from its asymptote; past this the reading is useless anyway.
const clampRad = (a) => Math.max(-1.22, Math.min(1.22, a));
/** How far off somebody is taken to be when the picture cannot say. */
const SOMEBODY_M = 2.5;
/** And a wall, for what goes off when it gets to one. No phone can see how far
 *  the wall is, and a room is about this big. */
const WALL_M = 7;
/** How long the key for the fist is good for, if the arm is still busy. */
const TAP_MS = 220;
const TOO_FAR_TO_PUNCH = 'Longe demais para o soco';
/** How far into the menus' room a gun is tried out. */
const TRIAL_M = 4.6;

const between = ([near, far]) => near + Math.random() * (far - near);
/** One roll of one of DOOM's tables. */
const rollOf = ({ unit, steps }) => unit * (1 + Math.floor(Math.random() * steps));

/** How far off a portal opens, in metres. */
const GATE_M = [5.6, 6.4];

/** What lies on the floor after a wave: DOOM's medikit. */
const MEDIKIT = 'doom/media0';
/** And the guns, all but the one you start with. */
const lying = (key) => `menu/${LYING[key]}`;
const SPOILS = [MEDIKIT, ...LADDER.slice(1).map(([, key]) => lying(key))];
/** So far apart, in metres, when there are two of them. */
const ASIDE_M = 0.55;

class Game {
  constructor() {
    this.world = new World(document.getElementById('gl'));
    this.sfx = new Sfx();
    this.feed = new CameraFeed(document.getElementById('feed'));
    this.look = new Look();
    this.input = new Input(this.look);
    this.net = new Net();
    this.hud = new Hud();
    this.weapon = new DoomWeapon(document.getElementById('gun2d'), this.sfx);
    this.crosshair = new Crosshair();
    this.bolts = new Bolts(this.sfx);
    // A plasma ball comes out from behind the gun that fired it.
    this.weapon.drawBehind = (ctx) => this.bolts.draw(ctx, {
      camera: this.world.camera,
      lens: this.lensPx() * this.weapon.dpr,
      now: this.last,
      muzzleY: this.weapon.muzzleY,
      mid: this.weapon.mid,
      tall: stage.h * this.weapon.dpr,
    });
    // The super shotgun's shells go in partway through its own animation,
    // and that is the moment the counter fills.
    this.weapon.onLoad = () => { this.ammo = this.gun.mag; };
    this.blood = new Blood(document.getElementById('blood'), this.world);
    /** Where the last shot at somebody went in, out in the room. */
    this.wound = new Vector3();
    this.steps = new Steps(this.look);
    /** Those of an invasion alone, and those of one with somebody else in it.
     *  `monsters` is whichever it is. */
    this.alone = new Monsters(this.world, this.sfx, this.steps);
    this.puppets = new Puppets(this.world, this.sfx, this.steps, this.alone);
    this.monsters = this.alone;
    this.portals = new Portals(this.world, this.sfx);
    this.loot = new Loot(this.world);
    this.curtain = new Curtain(document.getElementById('curtain'));
    this.room = new MenuRoom(document.getElementById('room'));

    /** 'pvp' against other phones, 'pve' against DOOM. */
    this.mode = 'pve';
    /** Together: where this phone stands, and which way the portal is. Null for
     *  an invasion alone, and for a duel. */
    this.squad = null;
    this.wave = 0;
    this.kills = 0;
    this.nextWaveAt = 0;
    /** The portal that is open, and what is still to come out of it. */
    this.gate = null;
    this.queue = [];
    /** What this wave is like: see hordes.js. And where the last one fell. */
    this.horde = null;
    this.fanOut = null;
    this.packAt = 0;
    this.fell = { x: 0, y: 0, z: -4 };
    /** The gun that was picked up, if it is not all here yet, and the one on
     *  its way into your hands, once what is in them is put away. */
    this.owed = null;
    this.trading = null;

    this.tracker = new PeopleTracker(this.feed.el);
    // The tracker records where we were aiming when it grabbed each frame, so
    // readAim() can throw away a reading we have since turned away from.
    this.tracker.getPose = () => ({ yaw: this.look.yaw, pitch: this.prevPitch });
    this.tracker.getDrift = (pose) => this.aimDrift(pose);
    this.who = new Who();
    this.tracker.onPeople = (people) => {
      const now = performance.now();
      if (this.looking) {
        this.record(now);
        return;
      }
      this.who.judge(people, this.net.rivals(), (body) => this.facing(body), (body) => this.placeOf(body), (body) => this.tallOf(body), now);
      this.recordLate(now);
    };
    this.tracker.printing = (now) => {
      if (this.looking) return this.looking.scan?.due(now) || false;
      return this.newcomer() ? this.scan.due(now) : this.who.due(this.tracker.people, now);
    };
    this.tracker.clothes = () => !this.looking && this.net.rivals().some((p) => !this.who.has(p.id));
    /** The camera on and nobody a target, while they are recorded: see `watch`. */
    this.looking = null;
    /** For whoever comes in once it has started. */
    this.scan = new Scan();
    this.world.onResize = () => {
      this.weapon.resize();
      this.blood.resize();
      this.curtain.resize();
    };

    this.hp = P.maxHp;
    this.alive = true;
    /** When the way back opens, on the frame clock. */
    this.backAt = 0;
    // DOOM's numbers for whichever weapon this player carries; the server
    // uses the same table, so prediction and authority cannot drift apart.
    this.gun = GUNS[pickedWeapon()] || GUNS.pistol;
    this.ammo = this.gun.mag;
    this.reloading = false;
    this.reloadEndsAt = 0;
    this.nextShotAt = 0;
    /** Shots still owed from this pull: the chaingun always fires two. */
    this.burst = 0;
    /** DOOM's player->refire: pulls since the trigger last came up. */
    this.refire = 0;
    this.wantReload = false;
    /** When the fist was asked for, or 0; and when the blow is due, or 0. */
    this.wantPunch = 0;
    this.blowAt = 0;
    this.lastHeadingAt = 0;
    /** In a match, as opposed to on any of the screens round one. */
    this.playing = false;
    /** In before the others, with this weapon in hand and nobody to hit with
     *  it: see `early`. And whether it is up yet. */
    this.waitingWith = null;
    this.waiting = false;
    this.paused = false;
    /** How long the frame clock has been stopped for, altogether. */
    this.held = 0;
    /** What the screens want behind them; see `behind`. */
    this.scenery = { weapon: null, cross: false, gate: null };
    /** The frame clock. Everything the gun does is timed on it. */
    this.last = 0;
    /** The frame before that one. */
    this.before = 0;

    /**
     * Aiming down sights.
     *
     * `want` is what the player asked for and `t` is how far the sights
     * have actually come up, 0 to 1. They are separate because the move
     * takes time: a toggle that magnified instantly would let you snap to
     * a target and back between two shots with no cost, and the cost is
     * the point.
     *
     * `zoomNow` is the magnification the camera is really giving, read
     * back from the track rather than assumed — the distance maths divides
     * by it, so a wrong number here poisons every hit the server resolves.
     */
    this.ads = { want: false, t: 0, zoom: 1, available: false };
    this.zoomNow = 1;

    /** What is under the crosshair right now, refreshed every frame. */
    this.aim = null;
    this.foe = null;
    this.aimAt = 0;
    /** When there was last somebody there and out of reach. */
    this.farAt = -Infinity;

    this.prevYaw = 0;
    this.prevPitch = 0;
    this.turnYaw = 0;
    this.turnPitch = 0;
    this.frames = 0;
    this.fpsAt = 0;
    this.fps = 0;
    /** When the camera was last of any use to somebody. */
    this.usedAt = 0;
    /** Counts on end that were short of pictures, and whether that is the heat. */
    this.late = 0;
    this.hot = false;

    /** What the match has to say to whatever is running it. */
    this.on = { over: () => {}, pause: () => {}, room: () => {}, trouble: () => {}, call: () => {}, gun: () => {}, squad: () => {}, resumed: () => {} };

    this._bind();
    this.world.renderer.setAnimationLoop((t) => this.frame(t));
  }

  /** There is a gun, and it fires: in a match, or while waiting for one. */
  get armed() {
    return this.playing || this.waiting;
  }

  /** The frame clock, now. */
  get now() {
    return performance.now() - this.held;
  }

  // ---------------------------------------------------------------- wiring

  _bind() {
    this.input.onReload = () => this.tryReload();
    this.input.onPunch = () => { this.wantPunch = this.now; };
    this.input.onAds = (on) => this.setAds(on);
    this.input.onSwapHand = () => this.setHand(this.weapon.hand === 'left' ? 'right' : 'left');
    this.input.onPause = () => this.pause();
    /** What is said of an invasion together: see NEWS in protocol.js. */
    this.happened = this._news();
    document.getElementById('down').addEventListener('click', () => {
      if (!this.alive && this.now >= this.backAt) this.net.sendRespawn();
    });

    const n = this.net.on;
    const nameOf = (id, name) => (id === this.net.id ? 'Você' : name);

    n.line = (up) => {
      // Whoever was on the board is not known to be there any more.
      if (!up) this.net.players.clear();
      this.on.room();
    };

    n.player = (p, was) => {
      this.countRivals();
      this.on.room();
      if (!this.playing || p.id === this.net.id) return;
      this.showMates();
      if (p.playing && !was?.playing) {
        this.hud.killfeed(`${p.name} entrou`);
        // It happens by itself, and sooner if somebody has been told.
        if (!this.squad && !p.signed && this.tracker.knows) this.hud.hint(`Mire em ${p.name} para gravar`, 5000);
      }
      else if (!p.playing && was?.playing) this.hud.killfeed(`${p.name} saiu`);
    };

    n.left = (id, gone) => {
      this.countRivals();
      this.on.room();
      if (!this.playing || !gone?.playing) return;
      this.hud.killfeed(`${gone.name} saiu`);
      this.showMates();
    };

    n.hit = (m) => {
      if (!this.playing) return;
      if (m.by === this.net.id) {
        this.crosshair.hit(this.last, m.kill ? 'kill' : m.zone === 'head' ? 'head' : '');
        this.sfx.play(m.kill ? 'kill' : m.zone === 'head' ? 'head' : 'hit');
        navigator.vibrate?.(m.kill ? [30, 40, 30] : 12);
        // P_SpawnBlood is for bullets and blades. A missile bursts instead.
        if (m.fist || !this.weapon.spec.projectile) this.spillBlood(m);
      }
      if (m.on === this.net.id) {
        this.hp = m.hp;
        if (m.boom) this.sfx.play('boom');
        if (m.fist) this.sfx.play('punch');
        this.stung(this.bearingFromHeading(m.heading), m.dmg);
      }
    };

    n.died = (m) => {
      if (!this.playing) return;
      // Your own is written across the whole screen: see `fall`.
      if (m.id === this.net.id) this.fall(m.killerName, m.respawnIn);
      else this.hud.killfeed(`${nameOf(m.by, m.killerName)} derrubou ${m.victimName}`, m.by === this.net.id);
    };

    n.spawn = (m) => {
      if (!this.playing || m.id !== this.net.id) return;
      this.hp = m.hp;
      this.rise();
    };

    n.ammo = (m) => {
      if (!this.playing) return;
      const serverReloading = m.reloadIn > 0;
      // The count in an echo is as old as the round trip. On a chaingun
      // two or three more rounds have gone since, so taking it at its word
      // made the number on screen climb back up in the middle of a burst.
      if (m.ammo < this.ammo || m.ammo >= this.gun.mag) this.ammo = m.ammo;
      if (serverReloading && !this.reloading) {
        this.startReloadAnim(m.reloadIn);
        return;
      }
      // Only clear a reload the server has actually finished. The AMMO echo
      // for the magazine's last shot arrives with reloadIn still 0, and
      // cancelling on that killed the reload the client had just started —
      // leaving a dead trigger until a second reload completed.
      if (!serverReloading && m.ammo >= this.gun.mag && this.reloading) {
        this.reloading = false;
        this.weapon.endReload();
      }
    };

    // The server discarded a shot. Say why — silence here reads as a bug.
    n.call = (m) => this.on.call(m);
    n.signs = (signs, others) => this.who.known(signs, others);

    n.nohit = (m) => {
      const why = {
        down: 'Já está no chão',
        spawn: 'Acabou de voltar: espere um instante',
        reloading: 'Recarregando',
        far: 'Longe demais para a motosserra',
        arm: TOO_FAR_TO_PUNCH,
      }[m.why];
      if (why && this.playing) this.hud.hint(why, 1200);
    };

    // A reconnect gives us a fresh life along with the old score. Adopt it, or
    // a player who dropped while down stays down forever.
    n.welcome = (m) => {
      // Everybody has a new number, and until then they were who they were: a
      // second duel with the same people starts out knowing them.
      this.who.forget();
      this.countRivals();
      this.on.room();
      if (!this.playing) return;
      this.hp = m.you.hp;
      if (this.squad) {
        this.monsters.clear();
        if (!m.you.alive) return;
      }
      this.ammo = this.gun.mag;
      this.reloading = false;
      this.rise();
    };

    n.squad = (m) => (this.playing ? this.squadSays(m) : this.on.squad(m));
    n.tick = ({ n: clock, m: rows, e: news }) => {
      if (!this.playing || !this.squad) return;
      for (const [what, ...rest] of news) this.happened[what]?.(...rest);
      this.monsters.heard(clock, rows);
    };
    n.over = (m) => {
      if (!this.playing || !this.squad) return;
      for (const p of this.net.players.values()) p.kills = m.kills[p.id] ?? p.kills;
      this.wave = Math.max(m.wave, this.wave);
      this.on.over(this.stop());
    };

    this.tracker.onError = (e) => (this.playing ? this.hud.hint(e, 5000) : this.on.trouble(e));

    onView(() => this.world.resize());
    document.addEventListener('visibilitychange', () => {
      this.mind();
      if (document.hidden) {
        // The monsters wait for somebody who has gone to look at something
        // else. People do not.
        if (this.mode === 'pve') this.pause();
        return;
      }
      this.world.resize();
      drawAgain();
      this.sfx.wake();
      if (this.armed) this.stayAwake();
    });
    // And if it takes a finger to have the sound back, the next one will do.
    for (const lifted of ['pointerup', 'click']) {
      document.addEventListener(lifted, () => this.sfx.wake(), { capture: true, passive: true });
    }
    // What the page drew does not always survive its being away. The one part
    // of it that says so is this canvas, and it speaks for the others and for
    // the reader, whose model was living in the same place.
    const { canvas } = this.world;
    canvas.addEventListener('webglcontextlost', () => this.tracker.restart());
    canvas.addEventListener('webglcontextrestored', drawAgain);
  }

  // ---------------------------------------------------------------- start

  /**
   * The camera and the sensors, which a phone only gives up to a finger.
   *
   * Call it from inside the tap: iOS grants motion access only when
   * requestPermission() runs in the gesture itself, before any await. Asked
   * once; from the second match on there is nothing left to ask.
   */
  async open() {
    this.sfx.unlock();
    const gyro = this.look.hasSensor || this.look.enableGyro();
    this.rouse(this.last, true);
    if (!this.feed.active) {
      if (!await this.feed.start()) throw new Error(this.feed.error || 'Não consegui abrir a câmera');
      const v = this.feed.el;
      if (!v.videoWidth) {
        await new Promise((done) => { v.addEventListener('loadedmetadata', done, { once: true }); });
      }
    }
    this.matchCamera();
    // What the camera will actually give, asked once the track is live.
    // The number the config asks for is a wish; phones cap zoom in very
    // different places, and everything downstream — the field of view, the
    // focal length, the button itself — has to use the real one.
    this.ads.zoom = this.feed.maxFactor(CONFIG.ads.zoom);
    this.ads.available = this.ads.zoom > 1.05;
    this.hud.setZoom(this.ads.zoom);
    this.turns = await gyro;
    document.body.classList.toggle('no-gyro', !this.turns);
  }

  /** Everything a match is made of. Asked for twice, it is there already. */
  async prepare({ mode, weapon }) {
    this.mode = mode;
    // Started here and collected at the bottom: the sounds of a weapon take
    // longer than its pictures, and nothing should wait long for them.
    const sounds = this.loadWeaponSfx(weapon);
    const wanted = [this.weapon.load(weapon), this.weapon.fetchFist(), this.blood.load()];
    const { projectile } = DOOM_WEAPONS[weapon];
    if (projectile) wanted.push(this.bolts.load(projectile.kind));
    if (mode === 'pve') wanted.push(this.puppets.load(), this.loot.load(SPOILS));
    else wanted.push(this.curtain.load());
    await Promise.all(wanted.map((w) => w.catch((e) => console.error(e))));
    await Promise.race([sounds, new Promise((done) => { setTimeout(done, 700); })]);
  }

  /** What an invasion needs and a duel does not, for as soon as it is known
   *  that it is going to be one. */
  summon() {
    this.puppets.load();
    this.loot.load(SPOILS);
  }

  /**
   * Into a match. The camera is open by now, and so is the line, if any.
   *
   * @param {{at: object, bearing: number}} [o.squad] where this phone stands in
   *   an invasion with somebody else in it: see `stand` in puppets.js
   */
  async play({ mode, weapon, squad = null }) {
    await this.prepare({ mode, weapon });
    this.early(null);
    this.squad = squad;
    this.monsters = squad ? this.puppets : this.alone;
    this.arm(weapon);

    this.hud.reset(mode);
    this.hud.show(true);
    this.playing = true;
    this.input.rest(true);
    this.stayAwake();

    if (mode === 'pve') {
      this.tracker.stop();
      this.beginInvasion();
      if (squad) this.joinSquad(weapon);
    } else {
      this.countRivals();
      this.tracker.afresh();
      this.tracker.start();
      this.mind();
      this.net.enter(weapon);
      this.hud.setScore(this.net.players, this.net.id);
    }
    this.teach();
  }

  /** This weapon, full, in the hands of somebody who is well. */
  arm(weapon) {
    this.late = 0;
    this.hot = false;
    this.hp = P.maxHp;
    this.alive = true;
    this.aim = null;
    this.foe = null;
    this.kills = 0;
    this.paused = false;
    this.wantPunch = 0;
    this.blowAt = 0;
    this.crosshair.reset();
    this.setHand(this.savedHand());
    this.wield(weapon);
  }

  /** This weapon from now on, and full. */
  wield(weapon) {
    const mag = (this.mode === 'pve' || this.net.kind === 'squad') && CONFIG.invasionMags[weapon];
    this.gun = mag ? { ...GUNS[weapon], mag } : GUNS[weapon];
    this.trading = null;
    this.ammo = this.gun.mag;
    this.reloading = false;
    this.wantReload = false;
    this.nextShotAt = 0;
    this.charging = null;
    this.burst = 0;
    this.refire = 0;
    // From across the room they would never be touched with a chainsaw.
    this.monsters.shy = !this.gun.melee;

    // Two controls do not apply to every weapon. A chainsaw has no
    // magazine and nothing to sight down, and a button that is present but
    // inert is worse than one that is not there: it reads as broken.
    document.body.classList.toggle('no-reload', !!(this.gun.infiniteAmmo || this.gun.selfLoading));
    document.body.classList.toggle('no-sights', !!DOOM_WEAPONS[weapon].noSights);
  }

  /** How to shoot, once, and only until they have. */
  teach() {
    if (this.taught) return;
    this.hud.hint(this.turns
      ? 'Toque em qualquer lugar para atirar'
      : 'Arraste para mirar e toque em Fogo', 8000);
  }

  /**
   * Whoever comes in first waits for the others with the gun in hand. It
   * fires, it loads and it sights, and none of it counts: nothing is told to
   * the server and nobody is looked for in the camera.
   *
   * @param {string|null} weapon or null, when there is something else to do
   */
  async early(weapon) {
    if (this.waitingWith === weapon) return;
    this.waitingWith = weapon;
    if (this.waiting) {
      this.waiting = false;
      this.input.setAiming(false);
      this.input.rest(false);
      this.bolts.clear();
      this.hud.hint('');
      this.hud.show(this.playing);
    }
    if (!weapon) return;
    await this.prepare({ mode: 'pvp', weapon });
    // Somebody has turned up in the meantime, or they have gone back out.
    if (this.waitingWith !== weapon) return;
    this.arm(weapon);
    this.hud.reset('pvp');
    this.hud.show(true);
    this.waiting = true;
    this.input.rest(true);
    this.teach();
  }

  /**
   * Out of it, with everything put away.
   *
   * @returns {object} how it went, for whoever is going to say so
   */
  stop() {
    const result = {
      squad: !!this.squad,
      mode: this.mode, wave: this.wave, kills: this.kills, weapon: this.weapon.key,
      meId: this.net.id, players: [...this.net.players.values()].filter((p) => p.playing).map((p) => ({ ...p })),
    };
    this.playing = false;
    this.paused = false;
    this.steps.stop();
    this.input.setAiming(false);
    this.input.rest(false);
    this.hud.stand();
    this.hud.show(false);
    this.curtain.clear();
    this.monsters.clear();
    this.portals.clear();
    this.loot.clear();
    this.gate = null;
    this.queue.length = 0;
    this.owed = null;
    this.trading = null;
    this.bolts.clear();
    this.blood.clear();
    this.blood.draw();
    this.weapon.lower(this.now);
    this.world.render();
    if (this.mode === 'pvp' || this.squad) this.net.leave();
    if (this.mode === 'pvp') this.tracker.rest(true);
    this.squad = null;
    this.wakeLock?.release?.().catch(() => { /* already gone */ });
    this.wakeLock = null;
    return result;
  }

  /**
   * The monsters stop for this. People do not, and are told so.
   *
   * @param {number} [by] whoever of the others it was that stopped them
   */
  pause(by = 0) {
    if (!this.playing || this.paused) return;
    this.paused = true;
    this.input.setAiming(false);
    this.input.rest(false);
    if (this.mode === 'pve') {
      this.stoppedAt = performance.now();
      this.steps.stop();
    } else this.mind();
    if (this.squad && !by) this.net.sendPause(true);
    this.on.pause(this.mode, by);
  }

  /** @param {boolean} [told] it was one of the others */
  resume(told = false) {
    if (!this.paused) return;
    if (this.squad && !told) this.net.sendPause(false);
    if (this.mode === 'pve') {
      this.held += performance.now() - this.stoppedAt;
      this.steps.start();
    }
    this.paused = false;
    this.input.rest(true);
    this.mind();
  }

  /**
   * The reader looks only while there is somebody to shoot at and a way to do
   * it. It is what heats the phone up, and a hot phone is a slow one. With
   * everybody else down there is nobody, until one of them gets up.
   */
  mind() {
    const rivals = this.net.rivals();
    const nobody = rivals.length > 0 && rivals.every((p) => p.alive === false);
    const still = !this.playing || this.mode !== 'pvp' || !this.alive || this.paused || nobody;
    this.tracker.rest(document.hidden || (this.looking ? !this.looking.scan : still));
  }

  /** Down, in the duel: the blood starts, and so does the clock. */
  fall(by, ms) {
    this.hp = 0;
    this.alive = false;
    // A shade longer than the server's own, which started counting first.
    this.backAt = this.now + ms + 80;
    this.mind();
    // Drop the sights. The button is covered while down, so leaving them up
    // would come back from it zoomed in.
    this.input.setAiming(false);
    this.curtain.fall(this.now, ms);
    this.hud.fall(by);
    this.sfx.play('die');
    navigator.vibrate?.([60, 50, 120]);
  }

  /** And up again, where you are. */
  rise() {
    if (this.alive) return;
    this.alive = true;
    this.mind();
    this.ammo = this.gun.mag;
    this.reloading = false;
    this.crosshair.reset();
    this.curtain.lift(this.now);
    this.hud.stand();
    this.sfx.play('spawn');
  }

  countRivals() {
    // Recording, two: whoever it is, and somebody who may be standing by them.
    this.tracker.expect(this.looking ? 2 : this.net.rivals().length);
  }

  // ---------------------------------------------------------- who is who

  /**
   * The camera on, the crosshair up and nobody a target. It is how people are
   * recorded before a duel, and somebody who is not playing in the middle of
   * one: see `call` in flow.js.
   *
   * @param {object|null} looking null for the end of it. `scan` is the
   *   recording there is to make, or null while there is none; `done` is told
   *   what came of it, and `each` is called on every frame. With `place` it is
   *   not somebody that is looked for but somewhere to put the portal.
   */
  watch(looking) {
    if (this.looking?.place) this.portals.remove(this.looking.place.gate);
    if (looking?.place) looking.place.gate = this.portals.open(-this.look.yaw, CONFIG.squad.gateM, true);
    this.looking = looking;
    this.aim = null;
    this.crosshair.reset();
    this.countRivals();
    this.mind();
    if (looking) this.stayAwake();
  }

  /** What it has just read, for whoever is being recorded. */
  record(now) {
    const { scan, done } = this.looking;
    if (!scan) return;
    const body = this.pointed();
    const made = scan.feed(body, body && this.tallOf(body), now);
    if (!made) return;
    this.crosshair.hit(this.last, 'kill');
    this.sfx.play('spawn');
    navigator.vibrate?.([30, 40, 30]);
    done(made);
  }

  /**
   * Whom the phone is pointed at, to be recorded. It is not a shot: beside
   * them will do, however far off they are, and with two of them there it is
   * the one nearer the middle.
   */
  pointed() {
    const t = this.tracker;
    if (!t.people.length || t.age() > t.maxAge()) return null;
    const { dx, dy } = this.aimDrift(t.poseAtRead);
    const [x, y] = [stage.w / 2 - dx, stage.h / 2 - dy];
    const off = ({ box }) => Math.abs(box.x + box.w / 2 - x);
    return t.people
      .filter(({ box }) => {
        const slack = box.h * CONFIG.call.slack;
        return x > box.x - slack && x < box.x + box.w + slack && y > box.y - slack && y < box.y + box.h + slack;
      })
      .sort((a, b) => off(a) - off(b))[0] || null;
  }

  /** The one player nobody has recorded, if there is just one of them. */
  newcomer() {
    if (!this.playing || !this.tracker.knows) return null;
    const list = this.net.rivals().filter((p) => !this.who.has(p.id));
    return list.length === 1 ? list[0] : null;
  }

  /**
   * Whoever came in once it had started is recorded by being aimed at. By then
   * everybody else is known, so somebody who is none of them, and is holding a
   * phone up, can only be the one who is not.
   */
  recordLate(now) {
    const late = this.newcomer();
    if (!late) return;
    const body = this.readAim()?.box;
    const them = body?.who === late.id && body.arms === 'up' ? body : null;
    const made = this.scan.feed(them, them && this.tallOf(them), now);
    if (made) this.signed(late.id, made);
  }

  /** It goes to everybody. How tall they are only means anything from here. */
  signed(of, made) {
    if (made.tall) this.who.measured(made.top, made.tall);
    this.net.sendSign(of, made);
  }

  async stayAwake() {
    try {
      this.wakeLock = await navigator.wakeLock?.request('screen');
    } catch {
      /* not supported, or not now */
    }
  }

  // ------------------------------------------------------------- the screens

  /**
   * What is behind the menus: the room, a weapon, and where to look.
   *
   * @param {string|null} weapon in hand, or null for none
   * @param {boolean} [cross] with the crosshair over it
   * @param {Function|null} [gate] where on the page a portal is standing
   * @param {Function|null} [above] how far down it whatever stands over the
   *   gun reaches, when there is something
   */
  async behind(weapon, { cross = false, gate = null, above = null } = {}) {
    this.scenery = { weapon, cross, gate, above };
    this.trial = null;
    this.bolts.clear();
    this.sfx.stop('burst');
    if (weapon) await this.bring(weapon);
    else this.weapon.lower(this.now);
  }

  /**
   * Have a weapon here, and up if it is wanted by the time its pictures are.
   * They take a moment, and in that moment the phone may have been turned to a
   * screen without one, or somebody may have gone on to the screen that has.
   */
  async bring(weapon) {
    const { projectile } = DOOM_WEAPONS[weapon];
    const wanted = [];
    if (this.weapon.asked !== weapon) wanted.push(this.weapon.load(weapon));
    if (projectile) wanted.push(this.bolts.load(projectile.kind));
    await Promise.all(wanted).catch((e) => console.error(e));
    if (this.playing || this.scenery.weapon !== weapon || this.weapon.key !== weapon) return;
    if (!this.weapon.up) this.weapon.raise(this.now);
  }

  /**
   * One shot at nothing: the menus' own click.
   *
   * It is heard to the end, pump, breech, shells and all, and the same every
   * time. The noise is not left to the gun on the screen: upright the first
   * screen has none, and the one that comes after may be putting it away or
   * bringing it up while this is still going.
   *
   * @param {string} key the weapon that was chosen, here yet or not
   * @param {boolean} [seen] and what comes out of it is to be seen, too
   */
  blank(key, seen = false) {
    const spec = DOOM_WEAPONS[key];
    navigator.vibrate?.(14);
    this.sfx.run(noisesOf(spec), 'click');
    this.trial = null;
    if (!this.weapon.up) return;
    this.weapon.fire(this.now, true, true);
    this.crosshair.kick(this.now);
    if (seen && spec.projectile) this.trial = { at: this.now + chargeTics(spec) * TIC_MS };
  }

  /** What the gun being tried out lets go of, once it is time to. */
  tryOut(now) {
    if (this.trial && now >= this.trial.at) {
      this.trial = null;
      // Half way between the end of the barrel and what is over it, which is
      // all of it that anybody can see: a place on the page, as a way to look
      // from the middle of the lens.
      const { weapon, world: { camera } } = this;
      const top = this.scenery.above?.() ?? view.y;
      const at = (top - view.y + weapon.muzzleY / weapon.dpr) / 2;
      SHOT_DIR.set(0, (view.eye - at) / this.lensPx(), -1).normalize().applyQuaternion(camera.quaternion);
      // Nothing is drawn in the room from here, so nothing else has.
      camera.updateMatrixWorld();
      this.launch(TRIAL_M, { dir: SHOT_DIR });
    }
    this.bolts.update(now);
  }

  /**
   * The sound bank for one weapon.
   *
   * DOOM gives each weapon its own report and its own handling noises. The
   * ones every weapon has go under a fixed name, so the gun can ask for its
   * shot without knowing which gun it is; the ones a state calls for by
   * name — a breech opening, shells going in — keep the file's.
   *
   * @param {boolean} [match] and everything else a match has to say
   */
  loadWeaponSfx(key, match = true) {
    const spec = DOOM_WEAPONS[key] || DOOM_WEAPONS.pistol;
    const own = {
      ...Object.fromEntries(soundsOf(spec).map((name) => [name, name])),
      shot: spec.sfx,
      ...(spec.missSfx ? { miss: spec.missSfx } : {}),
      ...(spec.idleSfx ? { idle: spec.idleSfx } : {}),
      ...(spec.upSfx ? { up: spec.upSfx } : {}),
      ...(spec.projectile ? { burst: spec.projectile.sfx } : {}),
    };
    if (!match) return this.sfx.loadDoom(own);
    return this.sfx.loadDoom({
      ...own,
      hurt: 'dsplpain',
      die: 'dspldeth',
      hit: 'dsoof',
      head: 'dsplpain',
      kill: 'dspldeth',
      spawn: 'dsitemup',
      punch: FIST.sfx,
      gun: 'dswpnup',
      // Somebody else's rocket, on whoever it was for.
      ...(this.mode === 'pve' ? Monsters.soundMap() : { boom: 'dsbarexp' }),
    });
  }

  setHand(hand) {
    const chosen = this.weapon.setHand(hand);
    document.body.classList.toggle('lefty', chosen === 'left');
    keep('hand', chosen);
  }

  savedHand() {
    return kept('hand') || this.weapon.hand;
  }

  /**
   * Screen-relative bearing of whoever shot you, from their compass heading.
   * They were facing you, so they stand on the opposite bearing from here.
   */
  bearingFromHeading(theirHeading) {
    const mine = this.look.heading;
    if (typeof theirHeading !== 'number' || typeof mine !== 'number') return undefined;
    const deg = ((theirHeading + 180 - mine + 540) % 360) - 180;
    return (deg * Math.PI) / 180;
  }

  // ---------------------------------------------------------------- actions

  /** The button. Taken as a request: the gun finishes what it is doing. */
  tryReload() {
    if (!this.alive || this.reloading || this.ammo >= this.gun.mag) return;
    if (this.gun.infiniteAmmo || this.gun.selfLoading) return;
    this.wantReload = true;
  }

  /**
   * Start a reload once the last shot has played out — the one that was
   * asked for, or the one an empty magazine asks for by itself.
   *
   * That second half is DOOM's. A_ReFire ends in P_CheckAmmo, which puts an
   * empty weapon away without being told. Waiting for another pull of a
   * trigger that cannot fire was a wasted press at the worst moment.
   */
  keepLoaded(now) {
    if (this.trading || this.reloading || !this.alive || now < this.nextShotAt) return;
    const { gun } = this;
    if (gun.infiniteAmmo || gun.selfLoading) return;
    if (!this.wantReload && this.ammo > 0) return;
    this.startReloadAnim(gun.reloadMs);
    if (this.playing) this.net.sendReload();
  }

  startReloadAnim(ms) {
    this.wantReload = false;
    this.burst = 0;
    this.reloading = true;
    this.reloadMs = ms;
    this.reloadEndsAt = this.last + ms;
    // One number for both: the gun is back up on the frame it can fire.
    this.weapon.startReload(this.last, ms);
  }

  /**
   * Whether a person is under the crosshair, and which part of them. Built
   * from the freshest tracker reading, which is never more than a couple of
   * hundred milliseconds old because detection runs continuously in a worker —
   * so pulling the trigger costs nothing to resolve.
   */
  readAim() {
    const t = this.tracker;
    this.turnedAwayDeg = null;
    if (!t.people.length || t.age() > t.maxAge()) return null;

    // Did we swing away from what the camera saw?
    const was = t.poseAtRead;
    if (was) {
      const dYaw = Math.abs(shortestAngle(was.yaw, this.look.yaw));
      const dPitch = Math.abs(this.prevPitch - was.pitch);
      const deg = (Math.max(dYaw, dPitch) * 180) / Math.PI;
      this.turnedAwayDeg = deg;
      if (deg > V.maxTurnDeg) return null;
    }

    // Test against where the body is NOW, not where it was when the camera
    // last looked. Shifting the aim point is exact rather than approximate:
    // the crosshair sits on the optical axis, so f*tan(delta) is the true
    // reprojection there.
    const d = this.aimDrift(t.poseAtRead);
    const x = stage.w / 2 - d.dx;
    const y = stage.h / 2 - d.dy;
    const hit = pickTarget(
      t.people.filter((body) => body.who !== null),
      x,
      y,
      !!this.aim,          // already locked on? then be slower to let go
    );
    // Somebody who is not playing is in the way, and not something to see
    // through: neither the player behind them nor the one just let go of is hit.
    const other = strangerAt(t.people, x, y);
    if (other && !(hit && hitBody(hit.box, x, y, 0) && nearestOf(hit.box, 1) < nearestOf(other, 1))) {
      if (this.aim && this.aim.box.track !== other.track) this.aim = null;
      return null;
    }
    if (!hit) return null;

    // `aim` is already on somebody: see reachSlack.
    const reach = V.reachM * Math.max(1, this.zoomNow) * (this.aim ? V.reachSlack : 1);
    if (nearestOf(hit.box, this.focalPx()) > reach) {
      this.farAt = performance.now();
      return null;
    }

    return {
      box: hit.box,
      zone: hit.zone,
      pose: t.poseAtRead,
      drift: d,
      distance: distanceOf(hit.box, this.focalPx()),
    };
  }

  /**
   * Everybody else a shot gets to, for the two that do not stop at one: who,
   * and how far off in metres, from where it goes off or from here.
   *
   * Only whoever it is well sure of. The one under the crosshair was aimed at
   * by somebody who can see who it is; these were not, and one of them may be
   * a child who walked in.
   */
  othersIn(aim) {
    const { gun, tracker: t } = this;
    if (!(gun.blast || gun.sweep) || t.age() > t.maxAge()) return [];
    if (this.turnedAwayDeg !== null && this.turnedAwayDeg > V.maxTurnDeg) return [];
    const f = this.focalPx();
    const others = t.people.filter((body) => (
      body.who !== null && body.who !== aim?.box.who && body.odds >= CONFIG.who.sureOfThem));
    if (gun.sweep) {
      const reach = V.reachM * Math.max(1, this.zoomNow);
      return others.map((body) => [body.who, nearestOf(body, f), body]).filter(([, far]) => far <= reach);
    }
    const at = aim && this.placeOf(aim.box);
    if (!at) return [];
    return others.flatMap((body) => {
      const place = this.placeOf(body);
      const far = place ? Math.hypot(place.x - at.x, place.z - at.z) - CONFIG.bodyHalfWidthM : Infinity;
      return far < gun.blast.reachM ? [[body.who, Math.max(0, far), body]] : [];
    });
  }

  /**
   * How far a fixed point in the room has slid across the screen since a
   * reading was captured, in CSS pixels.
   *
   * The detector's boxes live in the screen space of the frame they came
   * from, and that frame is up to a couple of hundred milliseconds old. The
   * phone kept turning in the meantime. Panning at a gentle 60 deg/s moves
   * everything about 50 px in 70 ms, which is four times the entire aim
   * tolerance — so the hit window does not shrink, it slides off the body.
   * That is the same mechanism behind "the box is huge" and "my shot missed".
   *
   * Signs verified against three.js by projecting a fixed world point before
   * and after a known rotation: +yaw moves a fixed point right on screen, and
   * the pitch here is positive looking DOWN, hence the minus.
   */
  aimDrift(pose) {
    const f = this.focalPx();
    if (!pose || !f) return ZERO_DRIFT;
    const dYaw = clampRad(shortestAngle(pose.yaw, this.look.yaw));
    const dPitch = clampRad(this.prevPitch - pose.pitch);
    return { dx: f * Math.tan(dYaw), dy: -f * Math.tan(dPitch) };
  }

  /**
   * Which way somebody in the picture faces, in compass degrees. Whoever is
   * square on to the camera looks back along the line it sees them on.
   */
  facing(body) {
    const ahead = this.look.headingAt(this.tracker.poseAtRead?.yaw ?? this.look.yaw);
    const f = this.focalPx();
    if (ahead === null || !f) return null;
    const aside = Math.atan((body.shoulderMid.x - stage.w / 2) / f) * DEG;
    return ahead + aside + 180 - body.turned;
  }

  /** Where somebody in the picture is, in metres from here as the room lies. */
  placeOf(body) {
    const f = this.focalPx();
    const far = f ? nearestOf(body, f) : 0;
    if (!(far > 0)) return null;
    const way = Math.atan((body.shoulderMid.x - stage.w / 2) / f) - (this.tracker.poseAtRead?.yaw ?? this.look.yaw);
    return { x: far * Math.sin(way), z: far * Math.cos(way) };
  }

  /**
   * How tall somebody in the picture is, in heights of this phone off the
   * ground, or null when it cannot be told.
   *
   * Somebody small and near is as large in a picture as somebody large and far.
   * But the phone knows how far it is tipped, and so how far down it is looking
   * at their feet: that is how far off they are, and the rest follows.
   */
  tallOf(body) {
    const f = this.focalPx();
    const tipped = this.tracker.poseAtRead?.pitch;
    if (!body.ends || !f || !this.turns || tipped === undefined) return null;
    const down = (y) => tipped + Math.atan((y - stage.h / 2) / f);
    const feet = down(body.ends.feet);
    if (feet < 0.13 || feet > 1.2) return null;
    return 1 - Math.tan(down(body.ends.top)) / Math.tan(feet);
  }

  /** Focal length of what is on screen, in CSS pixels. */
  lensPx() {
    return stage.h / 2 / Math.tan(this.world.fovRad / 2);
  }

  /** Could this weapon do anything about something that far away? */
  inReach(metres) {
    return !this.gun.melee || metres <= (this.gun.rangeM || CONFIG.meleeRangeM);
  }

  /**
   * A shot, resolved here because the target is not a person.
   *
   * Each pellet is its own bullet, which is what they are in DOOM: seven
   * calls to P_GunShot, each deviated on its own and each hitting whatever
   * is down its own line. It used to be one test at the crosshair and a
   * dice roll for how many pellets to count, so a shotgun fired between two
   * imps hit neither, and one fired into a crowd hit exactly one of them.
   *
   * `accurate` is `!player->refire`: the first shot of a pistol and the
   * first two of a chaingun go exactly where they are pointed, and holding
   * the trigger down opens them up.
   */
  shootMonsters(accurate) {
    const { gun } = this;
    const cam = this.world.camera;
    const table = gun.damage || CONFIG.doomDamage;
    const roll = () => rollOf(table);

    if (this.weapon.spec.projectile) {
      const m = this.foe;
      const far = m ? this.monsters.distanceTo(m, cam) : this.ahead();
      // Where it was going when it left, which is where the lines go out too.
      const dir = this.forward().clone();
      this.launch(far, {
        dir,
        onArrive: () => {
          const hits = m && m.state !== 'death' ? [[m, roll() + (gun.blast ? gun.blast.damage : 0)]] : [];
          if (gun.blast) {
            const at = m || dir.clone().multiplyScalar(far).add(cam.position);
            for (const [o, metres] of this.monsters.near(at, gun.blast.reachM)) {
              if (o !== m) hits.push([o, blastAt(gun.blast, metres)]);
            }
          }
          this.strike(hits);
        },
        onAfter: () => {
          const hits = [];
          for (const [o, lines] of this.monsters.swept(cam.position, dir, gun.sweep)) {
            let dmg = 0;
            for (let i = 0; i < lines; i++) dmg += sweepRoll(gun.sweep);
            hits.push([o, dmg]);
            this.bolts.spark(this.last, this.monsters.middleOf(o), cam.position);
          }
          this.strike(hits);
        },
      });
      return;
    }

    if (gun.melee && this.foe && !this.inReach(this.monsters.distanceTo(this.foe, cam))) {
      this.hud.hint('Longe demais para a motosserra', 1200);
      return;
    }

    const lens = this.lensPx();
    const cone = this.aimed ? CONFIG.ads.spreadMul : 1;
    const stray = (deg) => (deg && !accurate
      ? lens * Math.tan(((Math.random() - Math.random()) * deg * cone * Math.PI) / 180)
      : 0);

    /** What has already gone into each of them, so the dead stop bullets. */
    const taken = new Map();
    for (let i = 0; i < gun.pellets; i++) {
      const ox = stray(gun.spreadDeg);
      const oy = stray(gun.spreadUpDeg);
      const m = this.monsters.pick(cam, ox, oy, (o) => o.hp > (taken.get(o) || 0));
      if (!m) continue;
      taken.set(m, (taken.get(m) || 0) + roll());
      this.bleed(m, ox, oy, table);
    }
    this.strike([...taken]);
  }

  /**
   * The fist, for as long as it takes. Firing stops for it and goes on after:
   * a finger that never came off the trigger is still on it when the gun is
   * back up.
   *
   * It does not wait for the gun to be ready, because that is when it is
   * wanted. Loading goes on under it. Only something that is charging is let
   * go off first, or a shot would be lost to it.
   */
  keepPunching(now) {
    if (this.blowAt && now >= this.blowAt) {
      this.blowAt = 0;
      this.blow();
    }
    if (!this.wantPunch || this.charging) return;
    const { weapon } = this;
    if (this.alive && !weapon.fist.busy(now) && !['down', 'lower'].includes(weapon.mode)) {
      this.wantPunch = 0;
      this.burst = 0;
      this.blowAt = now + PUNCH.landsAt * TIC_MS;
      this.usedAt = now;
      weapon.punch(now);
      navigator.vibrate?.(14);
    } else if (now - this.wantPunch > TAP_MS) this.wantPunch = 0;
  }

  /** The arm is out, and whoever is there has it. */
  blow() {
    if (this.mode === 'pve') {
      const near = this.punchable();
      if (!near.length) return;
      this.punched = true;
      this.sfx.play('punch', { channel: 'fist' });
      let killed = false;
      for (const m of near) {
        this.bleed(m, 0, 0, PUNCH.damage);
        killed = this.monsters.punched(m, rollOf(PUNCH.damage), PUNCH.shove) || killed;
      }
      this.crosshair.hit(this.last, killed ? 'kill' : '');
      navigator.vibrate?.(killed ? [40, 40, 30] : 40);
      return;
    }
    const { aim } = this;
    if (this.waiting || !aim) return;
    if (aim.distance > PUNCH.rangeM) {
      this.hud.hint(TOO_FAR_TO_PUNCH, 1200);
      return;
    }
    // A_Punch: heard when there is somebody, and the server has the rest of it.
    this.sfx.play('punch', { channel: 'fist' });
    navigator.vibrate?.(40);
    this.outThere(stage.w / 2, stage.h / 2, aim.distance || SOMEBODY_M, this.wound);
    this.net.sendPunch(aim.box.who, aim.zone, aim.distance);
  }

  /** Every monster a punch would get to. */
  punchable() {
    return this.monsters.within(-this.look.yaw, PUNCH.shove);
  }

  /** Is there anything to hit with it? The key says so, and once so do we. */
  offerFist(now) {
    const near = this.alive && !this.weapon.fist.busy(now) && (this.mode === 'pve'
      ? this.punchable().length > 0
      : !!this.aim && this.aim.distance <= PUNCH.rangeM);
    this.hud.setPunch(near);
    if (!near || this.punched || this.mode !== 'pve') return;
    this.punched = true;
    this.hud.hint('Chegou perto? Empurre com o soco', 3600);
  }

  /** Damage to some of them, and everything that says it landed. */
  strike(hits) {
    if (!hits.length) return;
    let killed = false;
    for (const [m, dmg] of hits) killed = this.monsters.hurt(m, dmg) || killed;
    this.crosshair.hit(this.last, killed ? 'kill' : '');
    navigator.vibrate?.(killed ? [30, 40, 30] : 12);
  }

  /** The line the crosshair is on. */
  forward() {
    return SHOT_DIR.set(0, 0, -1).applyQuaternion(this.world.camera.quaternion);
  }

  /** How far a shot goes with nobody in the way, for one that goes off when it
   *  stops: to the floor, if that is where it is headed, or to a wall. None of
   *  the others stop at anything. */
  ahead() {
    if (!this.gun.blast && !this.gun.sweep) return 0;
    const { y } = this.forward();
    return Math.min(WALL_M, y < 0 ? this.world.camera.position.y / -y : Infinity);
  }

  /** Send whatever this gun fires on its way: see bolts.js. */
  launch(dist, { dir = this.forward(), onArrive, onAfter } = {}) {
    const { kind, unitsPerTic } = this.weapon.spec.projectile;
    this.bolts.fire({
      name: kind,
      at: this.last,
      dir,
      speed: unitsPerTic * UNIT_M * (1000 / TIC_MS),
      dist,
      onArrive,
      onAfter,
    });
  }

  /**
   * P_SpawnBlood, where this bullet went in.
   *
   * On the thing, at the point the shot was on — it used to come out of a
   * fixed metre off the floor, which on anything that flies was the empty
   * air underneath it.
   */
  bleed(m, ox, oy, table) {
    const on = this.monsters.onScreen(m, this.world.camera);
    if (!on) return;
    const within = (v, mid, half) => Math.max(mid - half, Math.min(mid + half, v));
    const x = within(stage.w / 2 + ox, on.x, on.halfW * 0.6);
    const y = within(stage.h / 2 + oy, on.y, on.halfH * 0.8);
    this.blood.spawn(this.outThere(x, y, on.depth), 1, table, 0.25);
  }

  /** The place in the room that is under a point of the screen, `depth` metres in. */
  outThere(x, y, depth, to = new Vector3()) {
    const k = depth / this.lensPx();
    return to.set((x - stage.w / 2) * k, (stage.h / 2 - y) * k, -depth)
      .applyMatrix4(this.world.camera.matrixWorld);
  }

  // ------------------------------------------------------------ invasion

  /**
   * Start the waves.
   *
   * Nothing talks to the server here. The monsters are local and so is the
   * damage: there is no second player to disagree with, and the whole
   * reason the duel is server-authoritative is that one of the phones
   * could be lying. Alone in a room there is nobody to lie to.
   */
  beginInvasion() {
    this.wave = 0;
    this.kills = 0;
    this.gate = null;
    this.queue.length = 0;
    this.monsters.clear();
    this.portals.clear();
    this.bolts.clear();
    this.loot.clear();
    this.horde = null;
    this.owed = null;
    this.monsters.onPlayerHit = (dmg, from) => {
      // Together it is the server that keeps count, and it is told.
      if (this.squad && this.alive) this.net.sendHurt(dmg, from.id || 0);
      this.takeHit(dmg, from);
    };
    this.monsters.onKill = ({ x, y, z }) => {
      this.kills++;
      this.fell = { x, y, z };
    };
    this.monsters.onThrow = () => this.duckLesson();
    this.monsters.shots.onDodge = () => { this.dodged = true; };
    this.steps.start();
    this.nextWaveAt = this.now + 1800;
    this.hud.setWave(1);
  }

  /** Into the same one as the others, from where this phone stands. */
  joinSquad(weapon) {
    const { at, bearing } = this.squad;
    this.monsters.stand(at, bearing);
    this.monsters.onClaim = (hits, fist) => this.net.sendClaim(hits, fist);
    this.net.enter(weapon);
    this.showMates();
  }

  /** Stopped, or going again, or back on a line that had dropped. */
  squadSays({ at, paused, wave, rest, open }) {
    if (!this.squad) return;
    this.monsters.stand(at, this.squad.bearing);
    this.wave = wave;
    this.hud.setWave(Math.max(1, wave));
    // Whatever was handed out in the meantime.
    const gun = weaponAt(rest ? wave + 1 : wave);
    if (![this.weapon.key, this.owed, this.trading].includes(gun)) {
      this.owed = gun;
      this.stock(gun);
    }
    if (open && !this.gate) this.openGate(wave);
    if (paused && !this.paused) this.pause(paused);
    else if (!paused && this.paused) {
      this.resume(true);
      this.on.resumed();
    }
  }

  /** What each piece of news does here: see NEWS in shared/protocol.js. */
  _news() {
    const mine = (id) => id === this.net.id;
    const who = (id) => this.net.players.get(id);
    return {
      [NEWS.WAVE]: (wave) => this.openGate(wave),
      [NEWS.SHUT]: () => {
        this.portals.close(this.gate);
        this.gate = null;
      },
      [NEWS.SAY]: (name, id) => { if (mine(id)) this.sfx.play(name); },
      [NEWS.THROW]: (m, id) => {
        this.monsters.threw(m, mine(id) ? null : who(id)?.at);
        if (mine(id)) this.duckLesson();
      },
      [NEWS.RUSH]: (m, id) => {
        if (!mine(id)) return;
        this.monsters.rushed(m);
        this.duckLesson();
      },
      [NEWS.KILL]: (m, id) => {
        this.monsters.fell(m);
        if (mine(id)) this.kills++;
      },
      [NEWS.LIFE]: (id, hp, m) => {
        const p = who(id);
        if (p) p.hp = hp;
        this.showMates();
        if (!mine(id)) return;
        // What got you in the air here has been felt already. Teeth have not.
        const lost = this.hp - hp;
        this.hp = hp;
        if (lost > 0) this.stung(this.wayTo(this.monsters.find(m)), lost);
      },
      [NEWS.DOWN]: (id) => {
        const p = who(id);
        if (p) p.alive = false;
        this.showMates();
        if (!mine(id)) this.hud.killfeed(`${p?.name} caiu`);
        else this.drop();
      },
      [NEWS.UP]: (id, hp) => {
        const p = who(id);
        if (p) Object.assign(p, { alive: true, hp });
        this.showMates();
        if (!mine(id)) {
          this.hud.killfeed(`${p?.name} voltou`);
          return;
        }
        this.hp = hp;
        this.rise();
      },
      [NEWS.LOOT]: (x, z) => {
        this.fell = { ...this.monsters.here(x / 100, z / 100), y: 0.6 };
        this.spoils(this.now);
      },
    };
  }

  /** The portal, where this phone said it goes. */
  openGate(wave) {
    this.wave = wave;
    this.hud.setWave(wave);
    this.stock(weaponAt(wave + 1));
    if (this.gate) this.portals.close(this.gate);
    this.gate = this.portals.open(this.squad.bearing, CONFIG.squad.gateM);
  }

  /** Down, with somebody else still up: they can have you back on your feet. */
  drop() {
    this.hp = 0;
    this.alive = false;
    this.input.setAiming(false);
    this.sfx.play('die');
    navigator.vibrate?.([60, 50, 120]);
    this.hud.drop(this.mates().filter((p) => p.alive).map((p) => p.name));
  }

  /** Whoever else is in it. */
  mates() {
    return this.net.rivals();
  }

  showMates() {
    if (this.squad) this.hud.setMates(this.mates());
  }

  /** Have a gun ready to be handed over, long before it is. */
  async stock(key) {
    if (key === this.weapon.key) return;
    const { projectile } = DOOM_WEAPONS[key];
    await Promise.all([
      this.weapon.fetch(key),
      projectile && this.bolts.load(projectile.kind),
      ...soundsOf(DOOM_WEAPONS[key]).map((file) => this.sfx.recording(file)),
    ]).catch((e) => console.error(e));
  }

  /**
   * That was the last of them. Something for your wounds, if there are any, and
   * the gun for the next one, if it is another.
   */
  spoils(now) {
    this.horde = null;
    const { gun: next, better, restMs } = spoilsOf(this.wave);
    this.nextWaveAt = now + restMs;
    const hurt = this.hp < P.maxHp;
    if (hurt && this.alive) this.loot.drop(MEDIKIT, this.fell, better ? -ASIDE_M : 0, () => this.heal());
    if (better) this.loot.drop(lying(next), this.fell, hurt ? ASIDE_M : 0, () => { this.owed = next; });
  }

  heal() {
    if (!this.alive) return;
    // Together it is the server that says how much you have.
    if (!this.squad) this.hp = Math.min(P.maxHp, this.hp + HEALS);
    this.sfx.play('spawn');
    this.hud.healed();
  }

  /** The gun in hand goes down, and it is the other one that comes up. */
  trade(key) {
    this.owed = null;
    this.trading = key;
    this.reloading = false;
    this.burst = 0;
    this.sfx.play('gun');
    this.weapon.lower(this.now);
    this.on.gun(key);
  }

  /**
   * One wave: a portal, in front of you, and everything in it on its way out.
   *
   * In front means where the phone is pointing when it opens, and near enough
   * to the middle that the whole of it can be seen. Something that turns up
   * at your back is never seen arriving; it is just suddenly there, and the
   * first you know of it is losing health.
   *
   * The minus is not a detail. `look.yaw` grows as you turn LEFT, which is
   * three.js, and a bearing in here grows to the RIGHT, which is a compass.
   */
  openWave(now) {
    this.wave++;
    this.hud.setWave(this.wave);
    this.horde = hordeAt(this.wave);
    this.monsters.haste = this.horde.haste;
    this.stock(this.owed || weaponAt(this.wave + 1));

    const stray = Math.max(0, this.halfSeen - 0.19) * 0.8;
    const bearing = -this.look.yaw + (Math.random() * 2 - 1) * stray;
    if (this.gate) this.portals.close(this.gate);
    this.gate = this.portals.open(bearing, between(GATE_M));

    this.fanOut = { bearing, aside: fan() };
    this.nextOut = now;
    this.shutAt = Infinity;
    this.callPack(now);
  }

  /** How far to each side of the middle there is something to see, in radians. */
  get halfSeen() {
    return Math.atan(Math.tan(this.world.fovRad / 2) * this.world.camera.aspect);
  }

  /** The next pack is on its way out. */
  callPack(now) {
    const { horde, fanOut } = this;
    this.queue.push(...horde.packs.shift().map((kind) => ({ kind, bearing: fanOut.bearing + fanOut.aside() })));
    this.packAt = now + horde.patienceMs;
  }

  updateInvasion(now, dt) {
    // The player does not move: they are standing in a room holding a
    // phone, so the origin of the world is where they are.
    this.portals.update(dt);
    this.monsters.update(dt, { x: 0, z: 0 });
    if (!this.alive && !this.squad) return;
    this.loot.update(dt);
    // With no signal it may never come, and then what you have is what you have.
    if (this.owed && this.weapon.has(this.owed)) this.trade(this.owed);
    // Who comes, and when, is the server's.
    if (this.squad) return;

    const { gate, queue, horde } = this;
    if (horde?.packs.length && !queue.length
      && (this.monsters.aliveCount <= horde.left || now >= this.packAt)) this.callPack(now);
    if (gate && queue.length && now >= this.nextOut && this.portals.ready(gate)) {
      const next = nextOut(queue, this.monsters.live);
      if (next) {
        this.monsters.emerge(next.kind, gate, next.bearing);
        this.nextOut = now + horde.outMs * between(UNEVEN);
        if (!queue.length && !horde.packs.length) this.shutAt = now + SHUT_MS;
      }
    }
    if (gate && now >= this.shutAt) {
      this.portals.close(gate);
      this.gate = null;
    }
    if (queue.length || this.monsters.aliveCount) return;
    if (horde) this.spoils(now);
    else if (now >= this.nextWaveAt && !this.loot.live.length && !this.trading) this.openWave(now);
  }

  /**
   * How to get out of the way, the first time there is something to get out of
   * the way of. Nobody expects a game on a phone to know that they moved. Not
   * said again to somebody who has already done it, nor by a phone that would
   * not notice.
   */
  duckLesson() {
    if (this.dodged || this.warned || !this.steps.works) return;
    this.warned = true;
    this.hud.hint('Desvie: dê um passo para o lado', 3600);
  }

  /** Which way something is from where you are facing. Its own angle is in the
   *  room, and the mark wants it relative to you. */
  wayTo(from) {
    return from ? shortestAngle(-this.look.yaw, Math.atan2(from.x, -from.z)) : undefined;
  }

  /** What being hit looks, sounds and feels like, whoever did it. */
  stung(bearing, dmg) {
    this.hud.tookDamage(dmg);
    if (bearing !== undefined) this.crosshair.hurt(this.last, bearing);
    this.sfx.play('hurt');
    navigator.vibrate?.(45);
  }

  /** Something out there landed one. */
  takeHit(dmg, from) {
    if (!this.alive) return;
    this.hp = Math.max(0, this.hp - dmg);
    this.stung(this.wayTo(from), dmg);
    if (this.hp > 0 || this.squad) return;
    this.alive = false;
    this.input.setAiming(false);
    this.sfx.play('die');
    navigator.vibrate?.([60, 50, 120]);
    this.overAt = this.now + 1100;
  }

  /**
   * P_SpawnBlood, where the shot went in.
   *
   * Which is where the crosshair was when it left, and not where it has got
   * to by the time the server has had its say: `tryFire` marked the place.
   *
   * Only the shooter sees it. DOOM draws blood on the thing you shot, and
   * the thing you shot is in somebody else's camera, not yours.
   */
  spillBlood(m) {
    // The weapon's damage table, not the number the server sent. Each puff
    // rolls its own, the way DOOM spawns one per bullet — see blood.js.
    this.blood.spawn(this.wound, Math.max(1, m.n || 1), (m.fist ? PUNCH : this.gun).damage || CONFIG.doomDamage);
  }

  /**
   * Raise or lower the sights.
   *
   * The camera is asked for magnification immediately; the animation that
   * follows is only how the weapon and the crosshair catch up. If the
   * camera has no zoom at all the rest still happens — the shot is still
   * steadier and the weapon still comes down out of the way — it just does
   * not magnify, and the HUD says so once rather than leaving a dead
   * button.
   */
  setAds(on) {
    // Some weapons have no sights at all. The button is hidden for them,
    // but the keyboard shortcut is not, and a chainsaw that magnified the
    // view on a key press would be a control nobody could find and nobody
    // would want.
    if (on && this.weapon.spec?.noSights) return;
    if (!this.alive && on) return;
    if (this.ads.want === on) return;
    this.ads.want = on;
    this.hud.setAds(on, this.ads.available);

    this.feed.setZoom(on ? this.ads.zoom : 1).then((got) => {
      this.zoomNow = got;
      this.world.setZoom(got);
    });
  }

  /**
   * Walk the sights toward where the player asked for them.
   *
   * Called every frame. The weapon and the crosshair follow `t`; the
   * distance maths follows the camera, read back rather than predicted,
   * because a lens that is still moving is not where the request said it
   * would be.
   */
  updateAds(dt) {
    const a = CONFIG.ads;
    const span = (this.ads.want ? a.enterMs : a.exitMs) / 1000;
    const step = span > 0 ? dt / span : 1;
    const target = this.ads.want ? 1 : 0;
    if (this.ads.t !== target) {
      this.ads.t += Math.sign(target - this.ads.t) * step;
      this.ads.t = Math.max(0, Math.min(1, this.ads.t));
      // Still moving: ask the camera where it really is.
      const got = this.feed.refreshZoom();
      if (Math.abs(got - this.zoomNow) > 0.01) {
        this.zoomNow = got;
        this.world.setZoom(got);
      }
    }
    this.weapon.setAds(this.ads.t);
  }

  /** True once the sights are up enough to count as aimed. */
  get aimed() {
    return this.ads.want && this.ads.t > 0.6;
  }

  /**
   * Camera focal length in CSS pixels.
   *
   * Everything the game knows about distance comes through here: a person's
   * height in pixels is only a distance once you know the focal length.
   *
   * Two things used to be wrong about it. The field of view was a second
   * hardcoded copy of the one in world.js, free to drift from it; and it
   * ignored magnification entirely. Zooming makes a body cover more pixels
   * without moving, so an uncorrected focal length would have reported
   * everyone as closer the moment the sights came up — and the server pays
   * shotgun damage by distance. Magnification multiplies the focal length
   * by exactly the same factor the body grew by, so the estimate comes out
   * unchanged, which is the whole point.
   */
  focalPx() {
    const v = this.feed.el;
    const long = Math.max(v.videoWidth || 0, v.videoHeight || 0);
    if (!long) return 0;
    const half = (this.world.cameraFovLong * Math.PI) / 360;
    return (long / (2 * Math.tan(half))) * this.tracker.scale * this.zoomNow;
  }

  /** The page's pixels in the gun's, and a little more on a big screen. */
  get dot() {
    return this.weapon.dpr * Math.max(1, Math.min(view.w, view.h) / 480);
  }

  drawCrosshair(now) {
    const { gun, weapon } = this;
    const spread = this.armed && gun.pellets > 1
      ? gun.spreadDeg * HALF_OF_SPREAD * (this.aimed ? CONFIG.ads.spreadMul : 1)
      : 0;
    this.crosshair.draw(weapon.ctx, {
      now,
      u: this.dot,
      cone: this.lensPx() * weapon.dpr * Math.tan((spread * Math.PI) / 180),
      ready: weapon.up,
      loading: this.charged(now) ?? this.loading(now),
      mid: weapon.mid,
    });
  }

  /** How near the shot is, for one that has to charge, or null. */
  charged(now) {
    if (!this.charging) return null;
    const { from, at } = this.charging;
    return Math.min(0.999, Math.max(0, (now - from) / (at - from)));
  }

  /** How far through loading the weapon is, 0 to 1; 1 when it is not. */
  loading(now) {
    if (!this.armed) return 1;
    const { gun } = this;
    let left = 0;
    if (this.reloading) left = (this.reloadEndsAt - now) / this.reloadMs;
    // The super shotgun loads inside its own shot.
    else if (gun.selfLoading) left = (this.nextShotAt - now) / (gun.fireTics * TIC_MS);
    return 1 - Math.max(0, Math.min(1, left));
  }

  tryFire(now) {
    const { gun } = this;
    if (!this.alive || this.reloading || !this.weapon.up) return;
    if (now < this.nextShotAt) return;
    const cost = gun.perShot || 1;
    if (!gun.infiniteAmmo && this.ammo < cost) {
      this.burst = 0;      // keepLoaded picks it up from here
      return;
    }

    // Came due since the last frame means the trigger never came up, and the
    // shot is timed from when it was DUE, not from when a frame noticed. A
    // screen redraws every sixteen milliseconds and the chaingun is owed one
    // every 114.3, so counting from the frame loses a little on every round
    // — and a lot on a phone that is struggling, which would quietly turn a
    // slow frame rate into a slow gun.
    const held = this.nextShotAt > this.before;
    const at = held ? this.nextShotAt : now;
    this.nextShotAt = at + gun.fireTics * TIC_MS;
    this.input.fired();
    if (!this.taught) {
      this.taught = true;
      this.hud.hint('');
    }

    if (this.burst > 0) {
      this.burst--;
    } else {
      this.burst = shotsPerPull(this.weapon.spec) - 1;
      this.refire = held ? this.refire + 1 : 0;
    }

    // The gun is told whether there is anything there to bite, because A_Saw
    // makes one noise in the air and another in somebody.
    this.weapon.fire(at, this.crosshair.locked);
    this.usedAt = now;
    const wait = chargeTics(this.weapon.spec) * TIC_MS;
    if (wait) this.charging = { from: at, at: at + wait };
    else this.loose(now);
  }

  /**
   * The shot itself: the moment the trigger goes, or, for one that charges,
   * when that is done and wherever it is pointed by then.
   */
  loose(now) {
    const { gun } = this;
    if (!gun.infiniteAmmo) this.ammo -= gun.perShot || 1;

    // What the camera had under the crosshair when the trigger went down.
    // Refreshed by the frame loop just above this call, and held for a
    // grace window so one missed detection does not kill the shot.
    //
    // This line went missing when the tracer and the blood were torn out —
    // they used it, the removal took it with them, and nothing noticed
    // because every one of my tests called weapon.fire() and net.sendFire()
    // directly instead of pressing the trigger. Every real shot threw
    // ReferenceError here: ammo came off the counter and then nothing
    // happened at all. No animation, no sound, no recoil, and no shot ever
    // reaching the server.
    const aim = this.aim;

    this.crosshair.kick(now);
    navigator.vibrate?.(14);

    if (this.mode === 'pve') {
      this.shootMonsters(gun.firstShotAccurate && this.refire === 0);
      return;
    }

    if (this.waiting) {
      if (this.weapon.spec.projectile) this.launch(this.ahead());
      return;
    }

    const others = this.othersIn(aim);
    if (aim) this.outThere(stage.w / 2, stage.h / 2, aim.distance || SOMEBODY_M, this.wound);
    else if (others.length) { /* it was for them */ }
    else if (performance.now() - this.farAt < V.aimGraceMs) {
      this.hud.hint(this.ads.available && !this.ads.want ? 'Longe demais: aproxime a mira' : 'Longe demais', 1200);
    } else if (this.net.rivals().length) {
      this.tracker.doubt();
      this.who.doubt();
    }
    else if (this.tracker.people.length) this.hud.hint('Ainda não tem mais ninguém no duelo', 1200);
    const far = aim ? aim.distance : this.ahead();
    if (this.weapon.spec.projectile) {
      const places = gun.sweep ? others.map(([, metres, body]) => this.whereIs(body, metres)) : [];
      this.launch(far, {
        onAfter: () => { for (const at of places) this.bolts.spark(this.last, at, this.world.camera.position); },
      });
    }
    // The server decides whether this claim costs anybody health.
    this.net.sendFire(aim ? aim.box.who : null, aim ? aim.zone : 'body', far, this.aimed, others);
  }

  /** The middle of somebody in the picture, as a place in the room. */
  whereIs(body, metres) {
    const d = this.aimDrift(this.tracker.poseAtRead);
    const y = body.ends ? (body.ends.top + body.ends.feet) / 2 : body.shoulderMid.y;
    return this.outThere(body.shoulderMid.x + d.dx, y + d.dy, metres);
  }

  // ---------------------------------------------------------------- frame

  /**
   * Put the monsters behind the same lens the room is arriving by.
   *
   * Asked on every frame, because the camera turns too: later than the phone
   * does, and without a word to anybody. An iPhone's page is already lying
   * down while the picture in it is still 1080x1920, and a match that kept the
   * shape it began with was wrong from the first turn to the end.
   */
  matchCamera() {
    const { videoWidth: w, videoHeight: h } = this.feed.el;
    const had = this.world.videoSize;
    if (w > 0 && h > 0 && (w !== had.w || h !== had.h)) {
      this.world.setVideoSize(w, h);
      this.feed.sharpen();
    }
  }

  frame(t) {
    // Stopped: what is on the screen is what was there when it stopped.
    if (this.paused && this.mode === 'pve') return;
    const nowMs = t - this.held;
    const dt = Math.max(0.001, Math.min(0.05, (nowMs - this.last) / 1000)) || 0.016;
    this.before = this.last;
    this.last = nowMs;

    this.matchCamera();
    if (this.waiting) this.matchFrame(nowMs, dt);
    else if (this.looking) this.watchFrame(nowMs, dt);
    else if (this.playing) this.matchFrame(nowMs, dt);
    else this.idle(nowMs);
  }

  /** The camera takes it easy while nobody is using it, and is back at once. */
  rouse(now, used) {
    if (used) this.usedAt = now;
    this.feed.ease(now - this.usedAt > EASE_AFTER_MS);
  }

  /** Between matches there is only what stands behind the screens. */
  idle(now) {
    this.onIdle?.(now);
    this.rouse(now, false);
    const gate = this.scenery.gate?.();
    // The page's pixels in the stage's, whose bottom is the same as the view's.
    this.room.draw(gate && { ...gate, x: gate.x - view.x, y: gate.y - view.y + stage.h - view.h });
    this.weapon.update(now);
    if (this.scenery.cross) this.drawCrosshair(now);
    this.weapon.show();
    this.tryOut(now);
  }

  /** One frame of recording somebody: where it points, and how far it has got. */
  watchFrame(nowMs, dt) {
    const { scan, place, each } = this.looking;
    this.turn(dt);
    this.rouse(nowMs, true);
    // From the pause there is one in hand. It comes back with the match.
    if (this.weapon.mode !== 'down') this.weapon.lower(nowMs);
    this.updateAds(dt);
    if (place) {
      if (!place.set) this.portals.move(place.gate, -this.look.yaw);
      this.portals.update(dt);
      this.world.render(nowMs);
    }
    this.crosshair.locked = !!scan && !!this.pointed();
    this.weapon.update(nowMs);
    if (scan || (place && !place.set)) this.crosshair.draw(this.weapon.ctx, {
      now: nowMs, u: this.dot, cone: 0, ready: true, loading: 1, mid: this.weapon.mid, record: scan ? scan.done : null,
    });
    this.weapon.show();
    each?.(nowMs);
  }

  /** Which way the phone points now, and how fast it is turning. */
  turn(dt) {
    this.look.update();
    const cam = this.world.camera;
    cam.quaternion.copy(this.look.quaternion);
    // Now, and not when the scene is drawn at the end: everything after this
    // asks what is under the crosshair, and was getting last frame's answer.
    cam.updateMatrixWorld();

    const yaw = this.look.yaw;
    const pitch = Math.asin(Math.max(-1, Math.min(1,
      -2 * (cam.quaternion.x * cam.quaternion.w - cam.quaternion.y * cam.quaternion.z))));
    const rawYaw = shortestAngle(this.prevYaw, yaw) / Math.max(dt, 0.001);
    const rawPitch = (pitch - this.prevPitch) / Math.max(dt, 0.001);
    this.prevYaw = yaw;
    this.prevPitch = pitch;
    const smooth = 1 - Math.exp(-dt / TURN_TAU);
    this.turnYaw += (rawYaw - this.turnYaw) * smooth;
    this.turnPitch += (rawPitch - this.turnPitch) * smooth;
  }

  /** One frame of a match. */
  matchFrame(nowMs, dt) {
    this.turn(dt);
    const cam = this.world.camera;

    // Detection is probabilistic: a body the camera had a moment ago can vanish
    // for a single read and come straight back. Zeroing the aim on that frame
    // makes the trigger dead at random, which is indistinguishable from the
    // game being broken. Hold the last good aim for a short grace window.
    const fresh = this.readAim();
    if (fresh) {
      this.aim = fresh;
      this.aimAt = nowMs;
    } else if (this.aim) {
      // The grace exists so a single missed read does not kill the trigger —
      // not so the aim can wander off the body and stay locked. Re-test the
      // held box against the reprojected crosshair every frame; drifting away
      // drops the lock immediately, while a body that merely blinked out of
      // one reading keeps it for the full window.
      const d = this.aimDrift(this.aim.pose);
      const still = resolveHit(
        this.aim.box,
        stage.w / 2 - d.dx,
        stage.h / 2 - d.dy,
        true,
      );
      if (!still || nowMs - this.aimAt > V.aimGraceMs) {
        this.aim = null;
      } else {
        this.aim.zone = still.zone;
        this.aim.drift = d;
      }
    }

    this.foe = this.mode === 'pve' && this.alive ? this.monsters.pick(cam) : null;
    this.crosshair.locked = this.foe
      ? this.inReach(this.monsters.distanceTo(this.foe, cam))
      : !!this.aim && this.inReach(this.aim.distance);

    // The weapon comes up when you do, and goes down when you go down. If there
    // is another one by the time it is down, that is the one that comes up.
    if (!this.alive) this.weapon.lower(nowMs);
    else if (this.weapon.mode === 'down') {
      const { trading } = this;
      if (trading) {
        this.weapon.take(trading);
        this.loadWeaponSfx(trading);
        this.wield(trading);
      }
      this.weapon.raise(nowMs);
    }

    if (this.reloading && nowMs >= this.reloadEndsAt) {
      this.reloading = false;
      this.ammo = this.gun.mag;
    }
    if (!this.alive) this.blowAt = 0;
    this.keepPunching(nowMs);
    if (this.charging && !this.alive) {
      // It goes down with whoever was holding it, and so does the whine.
      this.charging = null;
      this.sfx.stop('shot');
    } else if (this.charging && nowMs >= this.charging.at) {
      this.charging = null;
      this.loose(nowMs);
    }
    if (this.input.wantsToFire(nowMs + this.held) || this.burst > 0) this.tryFire(nowMs);
    this.keepLoaded(nowMs);
    this.offerFist(nowMs);

    if (this.mode === 'pve') this.updateInvasion(nowMs, dt);
    this.updateAds(dt);
    this.blood.update(dt);
    this.blood.draw();
    this.bolts.update(nowMs);
    this.weapon.update(nowMs, {
      trigger: this.input.firing && !this.reloading
        && (this.gun.infiniteAmmo || this.ammo >= (this.gun.perShot || 1)),
      turn: this.turnYaw,
    });
    if (this.alive) this.drawCrosshair(nowMs);
    this.weapon.show();
    this.hud.drainDamage(dt);
    this.curtain.update(nowMs);
    if (!this.alive && this.mode === 'pvp') this.hud.countDown(this.backAt - nowMs);

    if (nowMs - this.lastHeadingAt >= 1000 / CONFIG.net.inputHz) {
      this.lastHeadingAt = nowMs;
      if (this.waiting) this.rouse(nowMs, this.input.firing || this.ads.want || Math.hypot(this.turnYaw, this.turnPitch) > IDLE_TURN);
      else if (this.mode === 'pvp') {
        this.rouse(nowMs, true);
        this.mind();
        this.net.sendHeading(this.look.heading, -this.prevPitch * DEG);
        this.hud.setScore(this.net.players, this.net.id);
      } else if (this.squad) {
        this.net.sendLook((-this.look.yaw - this.monsters.turned) * DEG, this.halfSeen * DEG);
      }
    }

    this.hud.setLife(this.hp, P.maxHp);
    if (!this.gun.infiniteAmmo && !this.gun.selfLoading) {
      this.hud.setShots(this.ammo, this.gun.mag, this.loading(nowMs));
    }
    this.hud.updateTargets(
      this.tracker,
      this.aim,
      this.turnedAwayDeg !== null && this.turnedAwayDeg > V.maxTurnDeg,
      this.aimDrift(this.tracker.poseAtRead),
    );
    this.hud.updateDiag(this.tracker, this.aim, this.turnedAwayDeg ?? null);
    this.keepUp(nowMs);

    // Against people there is nothing in this layer: they are really there.
    if (this.mode === 'pve') {
      const calm = Math.hypot(this.turnYaw, this.turnPitch) < CALM_TURN && !this.monsters.coming;
      this.world.render(nowMs, calm || this.hot);
    }
    if (!this.alive && this.mode === 'pve' && !this.squad && nowMs >= this.overAt) this.on.over(this.stop());
  }

  /** Is this phone keeping up? Asked twice a second. */
  keepUp(now) {
    this.frames++;
    if (now - this.fpsAt < 500) return;
    this.fps = Math.round((this.frames * 1000) / (now - this.fpsAt));
    this.frames = 0;
    this.fpsAt = now;
    // Once is enough: it does not cool down in the middle of a match.
    this.late = this.fps < HOT_FPS ? this.late + 1 : 0;
    if (this.late >= HOT_COUNTS) this.hot = true;
    const duel = this.mode === 'pvp' && this.net.kind === 'duel';
    const wired = duel || !!this.squad;
    this.hud.setLink({
      online: !wired || this.net.online,
      ping: wired ? this.net.rtt : 0,
      fps: this.fps,
      scan: duel ? (this.tracker.running ? this.tracker.pace : -1) : null,
    });
  }
}

/**
 * Which weapon to load: an explicit ?gun= wins, then the saved choice, then
 * the default.
 *
 * The URL has to come first or a link that names a weapon quietly loads
 * whatever the phone picked last, which makes both testing and sharing a
 * link useless.
 */
export function pickedWeapon() {
  const asked = new URLSearchParams(location.search).get('gun');
  if (DOOM_WEAPONS[asked]) return asked;

  const saved = kept('gun');
  return DOOM_WEAPONS[saved] ? saved : DOOM_DEFAULT;
}

function shortestAngle(from, to) {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// ---------------------------------------------------------------- bootstrap

const game = new Game();
window.game = game;
game.flow = new Flow(game, pickedWeapon());
game.flow.start();
