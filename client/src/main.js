import { CONFIG } from '/shared/config.js';
import { World } from './world.js';
import { DoomWeapon, DOOM_WEAPONS, DOOM_DEFAULT } from './doom-weapon.js';
import { Look } from './look.js';
import { Input } from './input.js';
import { Net } from './net.js';
import { Hud } from './hud.js';
import { CameraFeed } from './feed.js';
import { Sfx } from './audio.js';
import { PeopleTracker } from './people.js';
import { pickTarget, resolveHit, distanceOf } from './hitbox.js';
import { buildMenu } from './menu.js';
import { Blood } from './blood.js';
import { Monsters } from './monsters.js';
import { bodyHeight } from './body.js';
import { Vector3 } from 'three';

/** Scratch vectors for projecting a monster onto the screen. */
const MON_POINT = new Vector3();
const MON_FEET = new Vector3();

const P = CONFIG.player;
const W = CONFIG.weapon;
const GUNS = CONFIG.weapons;
/** DOOM's cadence is the length of the firing animation, in tics of 1/35 s. */
const TIC_MS = 1000 / 35;
const V = CONFIG.vision;

const TURN_TAU = 0.13;   // seconds of smoothing on the turn-rate estimate
const ZERO_DRIFT = { dx: 0, dy: 0 };
// Keep tan() away from its asymptote; past this the reading is useless anyway.
const clampRad = (a) => Math.max(-1.22, Math.min(1.22, a));

/**
 * How wide a wave's fan is, each side of where you are looking.
 *
 * Seventy degrees against a camera that sees about fifty across in
 * portrait: wide enough that the ones on the ends are off screen and have
 * to be found, narrow enough that none of them starts behind you.
 */
const FRONT_ARC = (70 * Math.PI) / 180;

/**
 * What a wave can draw from.
 *
 * `from` is the wave it unlocks on, and the weights are relative within
 * whatever is unlocked - so the zombie thins out on its own as the harder
 * things arrive, instead of needing a schedule of its own.
 *
 * `dist` is how far out it comes in. The flyers start further back
 * because the cacodemon holds station at three and a half metres, and one
 * that spawned at four would arrive already parked.
 */
const WAVE_TABLE = [
  { kind: 'zombie', from: 1, weight: 10, dist: [4.2, 6.5] },
  { kind: 'soul', from: 2, weight: 4, dist: [5.0, 7.5] },
  { kind: 'imp', from: 3, weight: 6, dist: [4.2, 6.5] },
  { kind: 'demon', from: 5, weight: 3, dist: [4.5, 7.0] },
  { kind: 'cacodemon', from: 6, weight: 2, dist: [7.0, 9.0] },
];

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
    this.blood = new Blood(document.getElementById('blood'));
    this.monsters = new Monsters(this.world, this.sfx);

    /** 'pvp' against another phone, 'pve' against DOOM. */
    this.mode = 'pvp';
    this.wave = 0;
    this.kills = 0;
    this.nextWaveAt = 0;

    this.tracker = new PeopleTracker(this.feed.el);
    // The tracker records where we were aiming when it grabbed each frame, so
    // readAim() can throw away a reading we have since turned away from.
    this.tracker.getPose = () => ({ yaw: this.look.yaw, pitch: this.prevPitch });
    this.world.onResize = () => { this.weapon.resize(); this.blood.resize(); };

    this.hp = P.maxHp;
    this.alive = true;
    this.deadBy = '';
    this.canRespawnAt = 0;
    // DOOM's numbers for whichever weapon this player carries; the server
    // uses the same table, so prediction and authority cannot drift apart.
    this.gun = GUNS[pickedWeapon()] || GUNS.pistol;
    this.ammo = this.gun.mag;
    this.reloading = false;
    this.reloadEndsAt = 0;
    this.nextShotAt = 0;
    this.lastHeadingAt = 0;
    this.running = false;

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
    this.aimAt = 0;

    this.prevYaw = 0;
    this.prevPitch = 0;
    this.turnYaw = 0;
    this.turnPitch = 0;
    this.frames = 0;
    this.fpsAt = 0;
    this.fps = 0;

    this._bind();
  }

  // ---------------------------------------------------------------- wiring

  _bind() {
    this.input.onReload = () => this.tryReload();
    this.input.onAds = (on) => this.setAds(on);
    this.input.onSwapHand = () => this.setHand(this.weapon.hand === 'left' ? 'right' : 'left');
    this.input.onRespawn = () => {
      if (this.alive || Date.now() < this.canRespawnAt) return;
      if (this.mode === 'pve') { this.reviveFromInvasion(); return; }
      this.net.sendRespawn();
    };

    const n = this.net.on;

    n.joined = (p) => {
      if (p.id !== this.net.id) this.hud.toast(p.name + ' entrou');
    };

    n.hit = (m) => {
      if (m.by === this.net.id) {
        this.hud.hitmarker(m.kill ? 'kill' : m.zone === 'head' ? 'head' : '');
        this.sfx.play(m.kill ? 'kill' : m.zone === 'head' ? 'head' : 'hit');
        navigator.vibrate?.(m.kill ? [30, 40, 30] : 12);
        this.spillBlood(m);
      }
      if (m.on === this.net.id) {
        this.hp = m.hp;
        this.hud.tookDamage(this.bearingFromHeading(m.heading), m.dmg);
        this.sfx.play('hurt');
        navigator.vibrate?.(45);
      }
    };

    n.died = (m) => {
      if (m.id === this.net.id) {
        this.alive = false;
        this.hp = 0;
        this.deadBy = m.killerName;
        this.canRespawnAt = m.canRespawnAt;
        // Drop the sights. The button is hidden while dead, so leaving them
        // up would come back from the respawn zoomed in, with no control on
        // screen to undo it.
        this.input.setAiming(false);
        this.sfx.play('die');
        navigator.vibrate?.([60, 50, 120]);
      }
      this.hud.killfeed(`${m.killerName} > ${m.victimName}`);
    };

    n.spawn = (m) => {
      if (m.id !== this.net.id) return;
      this.hp = m.hp;
      this.alive = true;
      this.ammo = this.gun.mag;
      this.reloading = false;
      this.sfx.play('spawn');
    };

    n.ammo = (m) => {
      this.ammo = m.ammo;
      const serverReloading = m.reloadingUntil > Date.now();
      if (serverReloading && !this.reloading) {
        this.startReloadAnim(m.reloadingUntil - Date.now());
        return;
      }
      // Only clear a reload the server has actually finished. The AMMO echo
      // for the magazine's last shot arrives with reloadingUntil still 0, and
      // cancelling on that killed the reload the client had just started —
      // leaving a dead trigger until a second reload completed.
      if (!serverReloading && m.ammo >= this.gun.mag) this.reloading = false;
    };

    // The server discarded a shot. Say why — silence here reads as a bug.
    n.nohit = (m) => {
      const why = {
        down: 'o outro esta caido',
        alone: 'nenhum adversario na partida',
        spawn: 'ele acabou de voltar',
        reloading: 'recarregando',
        far: 'longe demais: a motosserra so pega de perto',
      }[m.why];
      if (why) this.hud.toast(why, 1200);
    };

    // A reconnect gives us a fresh server identity and a fresh life. Adopt it,
    // or a player who dropped while dead keeps a disabled gun forever.
    n.welcome = (m) => {
      this.hp = m.you.hp;
      this.alive = true;
      this.deadBy = '';
      this.canRespawnAt = 0;
      this.ammo = this.gun.mag;
      this.reloading = false;
    };

    n.status = (s) => this.hud.toast(s);

    this.tracker.onError = (e) => this.hud.toast(e, 5000);

    const onResize = () => {
      this.world.resize();
    };
    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('orientationchange', () => setTimeout(onResize, 250), { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.world.resize();
    });
  }

  // ---------------------------------------------------------------- start

  /**
   * Enter the match with what the menu chose.
   *
   * The choice arrives as an argument rather than being read back out of
   * storage: the menu is the thing that knows, and going through
   * localStorage to ask it again would quietly lose the answer in private
   * mode, where the write is dropped and the read returns whatever was
   * there before.
   */
  async start(statusEl, choice = {}) {
    this.mode = choice.mode === 'pve' ? 'pve' : 'pvp';
    const weapon = DOOM_WEAPONS[choice.weapon] ? choice.weapon : pickedWeapon();
    this.gun = GUNS[weapon] || GUNS.pistol;
    this.ammo = this.gun.mag;
    this.sfx.unlock();

    // iOS only grants motion access when requestPermission() is called inside
    // the user gesture itself, before any await.
    const gyroPending = this.look.enableGyro();

    statusEl.textContent = 'abrindo a camera…';
    const camOk = await this.feed.start();
    if (!camOk) throw new Error(this.feed.error || 'sem camera');

    const v = this.feed.el;
    const apply = () => this.world.setVideoSize(v.videoWidth, v.videoHeight);
    if (v.videoWidth) {
      apply();
    } else {
      await new Promise((done) => {
        v.addEventListener('loadedmetadata', () => { apply(); done(); }, { once: true });
      });
    }

    statusEl.textContent = 'lendo os sensores…';
    const gyroOk = await gyroPending;

    statusEl.textContent = 'carregando a arma…';
    await this.weapon.load(weapon).catch((e) => console.error('weapon load failed', e));
    // Not awaited: three tiny sprites, and a shot in the first half second
    // that draws no blood is better than a start screen that waits.
    this.blood.load().catch((e) => console.error('blood load failed', e));

    if (this.mode === 'pve') {
      statusEl.textContent = 'acordando o que mora aqui…';
      await this.monsters.load().catch((e) => console.error('monsters load failed', e));
      this.monsters.onPlayerHit = (dmg, from) => this.takeHit(dmg, from);
      this.monsters.onKill = (m) => {
        this.kills++;
        this.hud.killfeed(m.spec.label + ' caiu');
      };
    }

    // The names stay the same; what comes out of them changes. Not awaited:
    // a gunshot that arrives a beat late is better than a start screen that
    // waits on ten files before the camera opens.
    this.loadWeaponSfx(weapon);

    // What the camera will actually give, asked once the track is live.
    // The number the config asks for is a wish; phones cap zoom in very
    // different places, and everything downstream — the field of view, the
    // focal length, the readout on screen — has to use the real one.
    this.ads.zoom = this.feed.maxFactor(CONFIG.ads.zoom);
    this.ads.available = this.ads.zoom > 1.05;

    if (this.mode === 'pvp') {
      // Only the duel needs to find a real person. Against monsters the
      // detector would burn a phone's battery looking for somebody who is
      // not there, and the camera is then only a backdrop.
      statusEl.textContent = 'ligando o leitor de marcadores…';
      this.tracker.start();
    }

    if (this.mode === 'pvp') {
      statusEl.textContent = 'entrando na partida…';
      this.net.setName(choice.name || '');
      this.net.setWeapon(weapon);
      this.net.connect();
    }

    // Two controls do not apply to every weapon. A chainsaw has no
    // magazine and nothing to sight down, and a button that is present but
    // inert is worse than one that is not there: it reads as broken.
    document.body.classList.toggle('no-ammo', !!this.gun.infiniteAmmo);
    document.body.classList.toggle('no-sights', !!DOOM_WEAPONS[weapon]?.noSights);

    document.getElementById('start').hidden = true;
    this.hud.show();
    if (this.mode === 'pve') this.beginInvasion();
    this.hud.setHealth(this.hp, P.maxHp);
    this.hud.setAmmo(this.ammo, this.gun.mag, false);

    if (!gyroOk) this.hud.toast('sem giroscopio: arraste na tela para mirar', 4200);

    let saved = null;
    try {
      saved = localStorage.getItem('ar-duel.hand');
    } catch {
      /* private mode */
    }
    if (saved === 'left') {
      this.weapon.setHand('left');
      document.body.classList.add('lefty');
    }

    this.requestWakeLock();
    this.running = true;
    this.last = performance.now();
    this.world.renderer.setAnimationLoop((t) => this.frame(t));
  }

  async requestWakeLock() {
    try {
      this.wakeLock = await navigator.wakeLock?.request('screen');
      document.addEventListener('visibilitychange', async () => {
        if (!document.hidden && !this.wakeLock) {
          this.wakeLock = await navigator.wakeLock?.request('screen').catch(() => null);
        }
      });
    } catch {
      /* not supported */
    }
  }

  /**
   * The sound bank for one weapon.
   *
   * Reloaded on every swap, because DOOM gives each weapon its own report
   * and its own handling noises, and the cues a firing sequence plays
   * partway through belong to that weapon alone — the super shotgun's
   * break-open, load and snap-shut have no meaning on a pistol. The names
   * the game asks for stay the same; what comes out of them changes.
   */
  loadWeaponSfx(key) {
    const spec = DOOM_WEAPONS[key] || DOOM_WEAPONS.pistol;
    return this.sfx.loadDoom({
      shot: spec.sfx,
      // The chainsaw's swing-and-miss. Registered under a fixed name so
      // the weapon can ask for it without knowing which gun it is.
      ...(spec.missSfx ? { miss: spec.missSfx } : {}),
      reload: spec.reloadSfx,
      ...Object.fromEntries((spec.cues || []).map(([, name]) => [name, name])),
      hurt: 'dsplpain',
      die: 'dspldeth',
      empty: 'dsnoway',
      hit: 'dsoof',
      head: 'dsplpain',
      kill: 'dspldeth',
      spawn: 'dsitemup',
      ...(this.mode === 'pve' ? Monsters.soundMap() : {}),
    });
  }

  setHand(hand) {
    const chosen = this.weapon.setHand(hand);
    document.body.classList.toggle('lefty', chosen === 'left');
    try {
      localStorage.setItem('ar-duel.hand', chosen);
    } catch {
      /* private mode */
    }
    this.hud.toast(chosen === 'left' ? 'arma na esquerda' : 'arma na direita', 1400);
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

  tryReload() {
    if (!this.alive || this.reloading || this.ammo >= this.gun.mag) return;
    this.startReloadAnim(this.gun.reloadMs);
    this.net.sendReload();
  }

  startReloadAnim(ms) {
    this.reloading = true;
    this.reloadEndsAt = performance.now() + ms;
    // The weapon owns its reload sound now: it is per weapon, and it fires
    // at the moment the animation starts rather than on a timer that had to
    // guess where the animation was.
    this.weapon.startReload(ms);
    this.hud.el.reloadBtn.style.setProperty('--reload-ms', ms + 'ms');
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
    const hit = pickTarget(
      t.people,
      window.innerWidth / 2 - d.dx,
      window.innerHeight / 2 - d.dy,
      !!this.aim,          // already locked on? then be slower to let go
    );
    if (!hit) return null;

    return {
      box: hit.box,
      zone: hit.zone,
      pose: t.poseAtRead,
      drift: d,
      distance: distanceOf(hit.box, this.focalPx()),
    };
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
   * A shot, resolved here because the target is not a person.
   *
   * Same weapon table the server shoots with in a duel: the same pellets,
   * the same spread cone against the thing's own width, the same damage
   * roll. Only the authority moves, and it moves because there is nobody
   * else in the room to keep honest.
   */
  shootMonster() {
    const m = this.monsters.pick(this.world.camera);
    if (!m) return;

    const dx = m.x - this.world.camera.position.x;
    const dz = m.z - this.world.camera.position.z;
    const dist = Math.hypot(dx, dz);

    const gun = this.gun;
    const table = gun.damage || CONFIG.doomDamage;
    const rollOne = () => table.unit * (1 + Math.floor(Math.random() * table.steps));

    let hits = 1;
    if (gun.pellets > 1) {
      const spread = gun.spreadDeg * (this.aimed ? CONFIG.ads.spreadMul : 1);
      const half = Math.atan2(m.spec.radius * (1.7 / 56), Math.max(0.6, dist)) * (180 / Math.PI);
      hits = 0;
      for (let i = 0; i < gun.pellets; i++) {
        const dev = (Math.random() - Math.random()) * spread;
        if (Math.abs(dev) <= half) hits++;
      }
      hits = Math.max(1, hits);
    }
    if (gun.melee && dist > (gun.rangeM || CONFIG.meleeRangeM)) {
      this.hud.toast('longe demais: a motosserra so pega de perto', 1200);
      return;
    }

    let dmg = 0;
    for (let i = 0; i < hits; i++) dmg += rollOne();
    const killed = this.monsters.hurt(m, dmg);

    this.hud.hitmarker(killed ? 'kill' : '');
    this.sfx.play(killed ? 'kill' : 'hit');
    navigator.vibrate?.(killed ? [30, 40, 30] : 12);
    this.spillMonsterBlood(m, hits, table);
  }

  /** Blood on the thing you shot, placed where it is standing on screen. */
  spillMonsterBlood(m, hits, table) {
    const cam = this.world.camera;
    const chest = MON_POINT.set(m.x, 1.0, m.z).project(cam);
    const feet = MON_FEET.set(m.x, 0, m.z).project(cam);
    const w = window.innerWidth;
    const h = window.innerHeight;
    const x = (chest.x * 0.5 + 0.5) * w;
    const y = (-chest.y * 0.5 + 0.5) * h;
    const floorY = (-feet.y * 0.5 + 0.5) * h;
    // Its height on screen, for the same scale rule the duel uses.
    const px = Math.max(40, Math.abs(floorY - y) * 2);
    this.blood.spawn(x, y, hits, table, px, floorY);
  }

  // ------------------------------------------------------------ invasion

  /**
   * Start the waves.
   *
   * Nothing talks to the server here. The monsters are local and so is the
   * damage: there is no second player to disagree with, and the whole
   * reason the duel is server-authoritative is that one of two phones
   * could be lying. Alone in a room there is nobody to lie to.
   */
  beginInvasion() {
    this.wave = 0;
    this.kills = 0;
    this.monsters.clear();
    // Only surfaces that were actually measured. None means floor only.
    this.monsters.setSurfaces([]);
    this.nextWaveAt = performance.now() + 2500;
    this.hud.toast('eles ja sabem que voce esta aqui', 3000);
  }

  /**
   * One wave, arriving in front of you.
   *
   * It used to be the full circle, evenly spread, and the comment here
   * argued that not being able to watch all of it at once was the point.
   * That is true of a monster that has already arrived and is walking at
   * you, and false of the moment one appears: something that materialises
   * at your back is never seen arriving, it is just suddenly there, and
   * the first you know of it is losing health.
   *
   * So the fan is anchored to where the phone is pointing when the wave
   * lands. It is still wider than the camera sees, so the ones at the
   * edges have to be found by turning - the difference is that they are
   * found in front.
   */
  spawnWave() {
    this.wave++;
    const n = Math.min(9, 1 + this.wave);
    const pool = WAVE_TABLE.filter((e) => this.wave >= e.from);
    const total = pool.reduce((sum, e) => sum + e.weight, 0);
    const face = this.look.yaw;

    for (let i = 0; i < n; i++) {
      let r = Math.random() * total;
      const entry = pool.find((e) => (r -= e.weight) < 0) || pool[0];
      // Cell centres rather than endpoints: spread endpoint to endpoint,
      // a wave of two puts one on each shoulder and nothing in front.
      const t = (i + 0.5) / n;
      const bearing = face + (t - 0.5) * 2 * FRONT_ARC
        + (Math.random() - 0.5) * 0.22;
      // Room scale, not map scale. The first version spawned them between
      // six and ten metres, and ten metres in a living room is through a
      // wall — that one arrives as a speck and reads as detached from the
      // place, while its neighbour at six looks the right size. Same
      // perspective maths either way; what was wrong was the distance.
      const [near, far] = entry.dist;
      this.monsters.spawn(entry.kind, bearing, near + Math.random() * (far - near));
    }
    this.hud.toast('ONDA ' + this.wave, 1800);
  }

  updateInvasion(nowMs, dt) {
    // The player does not move: they are standing in a room holding a
    // phone, so the origin of the world is where they are.
    this.monsters.update(dt, { x: 0, z: 0 });
    if (!this.alive) return;
    if (this.monsters.aliveCount === 0 && nowMs >= this.nextWaveAt) {
      this.spawnWave();
      this.nextWaveAt = nowMs + 99999;
    } else if (this.monsters.aliveCount > 0) {
      this.nextWaveAt = nowMs + 3000;
    }
  }

  /** Something out there landed one. */
  takeHit(dmg, from) {
    if (!this.alive) return;
    this.hp = Math.max(0, this.hp - dmg);
    this.hud.setHealth(this.hp, P.maxHp);
    // Which way it came from, so the arc on the HUD points at it. The
    // monster's bearing is its angle in the world; the arc wants it
    // relative to where you are facing.
    const bearing = from
      ? shortestAngle(this.look.yaw, Math.atan2(from.x, -from.z))
      : undefined;
    this.hud.tookDamage(bearing, dmg);
    this.sfx.play('hurt');
    navigator.vibrate?.(45);
    if (this.hp <= 0) {
      this.alive = false;
      this.deadBy = 'invasao';
      this.canRespawnAt = Date.now() + P.respawnLockMs;
      this.input.setAiming(false);
      this.sfx.play('die');
      navigator.vibrate?.([60, 50, 120]);
    }
  }

  /** Stand back up, and start the wave over. */
  reviveFromInvasion() {
    this.hp = P.maxHp;
    this.alive = true;
    this.ammo = this.gun.mag;
    this.reloading = false;
    this.hud.setHealth(this.hp, P.maxHp);
    this.hud.setAmmo(this.ammo, this.gun.mag, false);
    this.hud.setDead(false);
    this.monsters.clear();
    this.wave = Math.max(0, this.wave - 1);
    this.nextWaveAt = performance.now() + 2000;
    this.sfx.play('spawn');
  }

  /**
   * P_SpawnBlood, at the point on screen where the shot landed.
   *
   * It goes where the crosshair is, because that is where the hit test said
   * the body was — the same point the server was told about. The target's
   * height on screen sets the scale, so somebody across the room bleeds
   * small and somebody at arm's length bleeds big, with no distance term
   * involved.
   *
   * Only the shooter sees it. DOOM draws blood on the thing you shot, and
   * the thing you shot is in somebody else's camera, not yours.
   */
  spillBlood(m) {
    const body = this.aim?.box;
    const px = body ? bodyHeight(body) : window.innerHeight * 0.35;
    // Their feet, which is the floor the blood lands on.
    const floorY = body ? body.box.y + body.box.h : window.innerHeight;
    const n = Math.max(1, m.n || 1);
    // The weapon's damage table, not the number the server sent. Each puff
    // rolls its own, the way DOOM spawns one per bullet — see blood.js.
    this.blood.spawn(
      window.innerWidth / 2, window.innerHeight / 2,
      n, this.gun.damage || CONFIG.doomDamage, px, floorY,
    );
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
    this.hud.setAdsAmount(this.ads.t, this.zoomNow);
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

  tryFire(now) {
    if (!this.alive || this.reloading) return;
    if (now < this.nextShotAt) return;

    if (!this.gun.infiniteAmmo && this.ammo <= 0) {
      this.sfx.play('empty');
      this.nextShotAt = now + 260;
      this.tryReload();
      return;
    }

    this.nextShotAt = now + this.gun.fireTics * TIC_MS;
    if (!this.gun.infiniteAmmo) this.ammo--;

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

    // Whether anything was under the crosshair goes to the weapon too, not
    // only to the server: A_Saw plays a different sound when the chainsaw
    // bites air, and that difference is most of what swinging one feels
    // like.
    this.weapon.fire(!!aim);
    this.hud.crosshairKick();
    navigator.vibrate?.(14);

    if (this.mode === 'pve') {
      this.shootMonster();
      return;
    }

    // The server decides whether this claim costs anybody health.
    this.net.sendFire(!!aim, aim ? aim.zone : 'body', aim ? aim.distance : 0, this.aimed);
  }

  // ---------------------------------------------------------------- frame

  frame(nowMs) {
    const dt = Math.min(0.05, (nowMs - this.last) / 1000) || 0.016;
    this.last = nowMs;

    this.look.update();
    const cam = this.world.camera;
    cam.quaternion.copy(this.look.quaternion);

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
        window.innerWidth / 2 - d.dx,
        window.innerHeight / 2 - d.dy,
        true,
      );
      if (!still || nowMs - this.aimAt > V.aimGraceMs) {
        this.aim = null;
      } else {
        this.aim.zone = still.zone;
        this.aim.drift = d;
      }
    }

    if (this.input.wantsToFire()) this.tryFire(nowMs);
    if (this.reloading && nowMs >= this.reloadEndsAt) {
      this.reloading = false;
      this.ammo = this.gun.mag;
    }

    this.weapon.visible = this.alive;
    if (this.mode === 'pve') this.updateInvasion(nowMs, dt);
    this.updateAds(dt);
    this.blood.update(dt);
    this.blood.draw();
    this.weapon.update(dt, this.turnYaw, this.turnPitch, 0);
    this.hud.drainDamage(dt);

    if (nowMs - this.lastHeadingAt >= 1000 / CONFIG.net.inputHz) {
      this.lastHeadingAt = nowMs;
      if (typeof this.look.heading === 'number') this.net.sendHeading(this.look.heading);
    }

    this.hud.setHealth(this.hp, P.maxHp);
    this.hud.setAmmo(this.ammo, this.gun.mag, this.reloading);
    this.hud.onTarget(!!this.aim);
    this.hud.updateTargets(
      this.tracker,
      this.aim,
      this.turnedAwayDeg !== null && this.turnedAwayDeg > V.maxTurnDeg,
      this.aimDrift(this.tracker.poseAtRead),
    );
    this.hud.updateDiag(this.tracker, this.aim, this.turnedAwayDeg ?? null);
    this.hud.setDead(!this.alive, this.deadBy, Date.now() >= this.canRespawnAt);
    this.hud.setScoreboard(this.net.players, this.net.id);

    this.frames++;
    if (nowMs - this.fpsAt >= 500) {
      this.fps = Math.round((this.frames * 1000) / (nowMs - this.fpsAt));
      this.frames = 0;
      this.fpsAt = nowMs;
      this.hud.setStats(this.net.rtt, this.fps, this.tracker.rate);
    }

    // Cheap: the sampler itself is rate-limited, this only copies colours.
    this.world.relight(this.tracker.ambient);
    this.world.render();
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

  let saved = null;
  try {
    saved = localStorage.getItem('ar-duel.gun');
  } catch {
    /* private mode */
  }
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

const startStatus = document.getElementById('start-status');

let savedName = '';
try {
  savedName = localStorage.getItem('ar-duel.name') || '';
} catch {
  /* private mode */
}

buildMenu({
  initialWeapon: pickedWeapon(),
  initialName: savedName,
  onStart: async ({ name, weapon, mode }) => {
    const btn = document.getElementById('btn-start');
    btn.disabled = true;
    try {
      localStorage.setItem('ar-duel.name', name);
    } catch {
      /* private mode: the name holds for this round only */
    }
    try {
      await game.start(startStatus, { name, weapon, mode });
    } catch (err) {
      console.error(err);
      startStatus.textContent = 'falhou: ' + (err?.message || err);
      startStatus.classList.add('error');
      btn.disabled = false;
    }
  },
}).catch((err) => {
  // The menu cannot be drawn without the font. Say so in plain text rather
  // than leaving a screen of empty buttons that look like a broken page.
  console.error(err);
  startStatus.textContent = 'o menu nao carregou: ' + (err?.message || err);
  startStatus.classList.add('error');
});

if (!window.isSecureContext) {
  startStatus.textContent = 'abra por HTTPS: a camera e os sensores so funcionam em conexao segura.';
  startStatus.classList.add('error');
}
