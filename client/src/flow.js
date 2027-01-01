// What follows what.
//
//   home ─ Invasão ─ Solo ─ match ─ how it went
//        │         └ Cooperativo ─ the room ─ where the portal goes ─ match
//        └ Duelo ─ the room, with everybody who has turned up ─ who is who
//                  └ weapon ┘                        ranking ─ match ─┘
//
// Nobody types a name to shoot monsters, and nobody picks a mode twice. Nor a
// weapon for the invasion, which starts everybody with the pistol and hands
// out the rest: see hordes.js. The camera is asked for by the last button
// before a match and not sooner, so backing out costs nothing; and it is not
// until there is a room that anybody else is talked to.

import { CONFIG } from '/shared/config.js';
import { weaponAt } from '/shared/hordes.js';
import { STAGE } from '/shared/protocol.js';
import { DOOM_WEAPONS } from './arsenal.js';
import { offerFullScreen } from './fullscreen.js';
import { picture } from './ink.js';
import { ranked } from './hud.js';
import { keep, kept } from './saved.js';
import { Scan } from './scan.js';
import { Screens } from './screens.js';
import { onView, view } from './view.js';

/**
 * How long the first screen stays once a mode has been shot: the white, the
 * way back out of it, and a moment to have seen it. `struck` in styles.css is
 * the first two.
 */
const SHOT_MS = 480;
/** The longest anybody waits at the door for the reader of people. */
const READER_MS = 25000;
/** And for the part of it that tells them apart, before doing without. */
const KNOWS_MS = 8000;
/** Where there was only a trigger there are buttons all of a sudden. This long
 *  after that, a finger on one of them was still shooting. */
const STRAY_MS = 700;

/** What the first screen shoots with, whatever is carried in a duel. */
const HOME_GUN = 'pistol';

/** What the link in a room's code says, for each kind of room. */
const LINKS = { duel: 'duelo', squad: 'coop' };

/** What of the photograph has to stay in sight, upright and lying down. */
const FOCUS = { tall: { x: 0.2, y: 0.56 }, wide: { x: 0.56, y: 0.66 } };

/** After the next picture is up, for work that would have held it back. */
const shown = () => new Promise((done) => { requestAnimationFrame(() => setTimeout(done)); });
const after = (ms) => new Promise((done) => { setTimeout(done, ms); });

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export class Flow {
  constructor(game, weapon) {
    this.game = game;
    const screens = new Screens();
    this.screens = screens;
    this.weapon = weapon;
    /** What stands over a gun that is being chosen. */
    this.above = () => this.screens.above();
    this.mode = 'pve';
    /** Which kind of room, once there is one: see KEYS in net.js. */
    this.kind = 'duel';
    this.codes = {};
    /** Where the portal goes, while that is being asked: `{ set, bearing }`. */
    this.spot = null;
    /** How the call is going, as last heard, and when that was. */
    this.told = null;
    this.toldAt = 0;
    /** Whom this phone is recording: a player, 0 for somebody who is not
     *  playing, or null. */
    this.whom = null;
    this.whomAt = 0;
    /** When the gun they were waiting with was last put away. */
    this.armedAt = -Infinity;

    const { on } = this.screens;
    on.mark = (which) => this.pick(which);
    on.place = () => this.place();
    on.move = () => this.unplace();
    on.back = () => this.back();
    on.weapon = (key) => this.setWeapon(key, true);
    on.gunsDone = () => this.lobby();
    on.name = (name) => this.setName(name);
    on.swap = () => this.guns();
    on.enter = () => { this.setName(this.screens.name); this.play('lobby-go'); };
    on.resume = () => { this.screens.show(null); this.game.resume(); };
    on.leave = () => this.leave();
    on.again = () => this.play('end-again');
    on.changeGun = () => this.guns();
    on.out = () => this.home();
    const meant = (fn) => () => { if (performance.now() - this.armedAt > STRAY_MS) fn(); };
    on.skip = meant(() => this.skip());
    on.start = () => game.net.sendStart();
    on.record = meant(() => game.net.sendAgain());
    on.guest = meant(() => this.guest());

    game.on.pause = (mode, by) => this.paused(mode, by);
    game.on.resumed = () => screens.show(null);
    game.on.squad = (m) => this.mustered(m);
    game.on.over = (result) => this.over(result);
    game.on.room = () => this.roomChanged();
    game.on.trouble = (text) => this.screens.trouble(text);
    game.on.call = (m) => this.called(m);
    game.on.gun = (key) => this.screens.award(key);
    game.onIdle = (now) => this.screens.update(now);
  }

  async start() {
    const { game, screens } = this;
    screens.setWeapon(this.weapon);
    screens.setName(kept('name'));
    game.weapon.setHand(game.savedHand());
    offerFullScreen();

    // What the menus stand in: a photograph, because nobody has been asked
    // for a camera yet.
    const aim = () => game.room.set(this.photo, view.w > view.h ? FOCUS.wide : FOCUS.tall);
    this.photo = await picture('./assets/menu/room.jpg');
    aim();
    onView(() => {
      aim();
      if (['home', 'party'].includes(this.screens.now)) this.arm();
    });

    // Nobody has touched anything yet, and the first touch is a shot.
    game.loadWeaponSfx(HOME_GUN, false);

    await Promise.all([
      document.fonts.load('900 32px Handjet', 'Aã'),
      document.fonts.load('900 32px Zero', '0'),
      screens.load(),
    ]);

    // Off the code on somebody else's screen: straight to where they are.
    const asked = new URLSearchParams(location.search);
    const kind = Object.keys(LINKS).find((k) => asked.has(LINKS[k]));
    if (kind) this.lobby(kind);
    else this.home();

    // With the first screen up and nothing happening on it.
    setTimeout(() => {
      game.sfx.open();
      screens.rehearse();
    }, 250);

    if (!window.isSecureContext) {
      screens.trouble('Abra pelo endereço https: sem ele o navegador não libera a câmera.');
    }
  }

  // ------------------------------------------------------------------- home

  home() {
    this.game.net.close();
    this.game.tracker.stop();
    this.screens.trouble('');
    this.screens.show('home');
    this.game.loadWeaponSfx(HOME_GUN, false);
    this.arm();
  }

  /**
   * The weapon on the first screen, which is there only while the phone is
   * lying down. Upright the two ways to play are one over the other, and they
   * need the room it would stand in.
   */
  arm() {
    const wide = view.w > view.h;
    this.game.behind(wide ? HOME_GUN : null, { cross: wide, gate: () => this.screens.gate() });
    // It comes in all the same: it is what an invasion opens with.
    if (!wide) this.game.bring(HOME_GUN);
  }

  /**
   * You pick a mode by shooting it, and it is the same shot either way: how it
   * looks, how it sounds, and how long until the next screen. Counted from
   * the first picture of it, since a phone takes a moment to open the sound.
   */
  async pick(which) {
    this.game.sfx.unlock();
    this.game.blank(HOME_GUN);
    const seen = shown().then(() => after(SHOT_MS));
    // Straight in, and from inside the tap: the phone is about to be asked for
    // its camera and its sensors.
    if (which === 'solo') {
      this.mode = 'pve';
      this.kind = 'duel';
      this.play('go-solo', seen);
      return;
    }
    // It is going to be one, however many are in it.
    if (which === 'invasion') shown().then(() => this.game.summon());
    await seen;
    if (which === 'invasion') this.party();
    else this.lobby(which === 'coop' ? 'squad' : 'duel');
  }

  /** An invasion: alone, or with somebody. */
  party() {
    this.game.net.close();
    this.screens.trouble('');
    this.screens.show('party');
    this.arm();
  }

  /** Is this the room of an invasion? */
  get together() {
    return this.kind === 'squad';
  }

  back() {
    if (this.screens.now === 'call') {
      if (this.whom === 0) this.skip();
      else {
        this.spot = null;
        this.game.net.leave();
        this.disarm();
        this.game.watch(null);
        this.lobby();
      }
    } else if (this.screens.now === 'guns') this.lobby();
    else if (this.screens.now === 'lobby' && this.together) this.party();
    else this.home();
  }

  // ---------------------------------------------------------------- weapons

  /** For a duel, where everybody chooses. */
  guns() {
    this.screens.trouble('');
    this.screens.show('guns');
    this.game.behind(this.weapon, { above: this.above });
    shown().then(() => this.game.loadWeaponSfx(this.weapon));
  }

  /** @param {boolean} [show] fire it once, so that choosing is also seeing */
  async setWeapon(key, show) {
    this.weapon = key;
    keep('gun', key);
    this.screens.setWeapon(key);
    if (!show) return;
    await Promise.all([this.game.behind(key, { above: this.above }), this.game.loadWeaponSfx(key)]);
    clearTimeout(this._try);
    this._try = setTimeout(() => {
      if (this.screens.now === 'guns' && this.weapon === key) this.game.blank(key, true);
    }, 560);
  }

  // --------------------------------------------------------------- the room

  async lobby(kind = this.kind) {
    const { game, screens } = this;
    this.kind = kind;
    this.mode = this.together ? 'pve' : 'pvp';
    screens.trouble('');
    screens.show('lobby');
    game.behind(null);
    this.roomChanged();
    // Opening a line and a reader takes a phone a moment. This screen is up
    // first, and as soon after the shot as the other one.
    await shown();
    if (screens.now !== 'lobby') return;
    game.net.setName(screens.name);
    game.net.connect(kind);
    if (this.together) game.summon();
    else {
      // The model that finds people is five megabytes. It comes down while they
      // are still turning up.
      game.tracker.start();
      game.tracker.rest(true);
    }
    const address = new URL(`/?${LINKS[kind]}`, location.origin).href;
    screens.setCode(this.codes[kind] || null, address);
    if (this.codes[kind]) return;
    try {
      const res = await fetch(`/qr?t=${encodeURIComponent(address)}`);
      if (!res.ok) throw new Error(res.status);
      this.codes[kind] = await res.json();
      if (this.kind === kind) screens.setCode(this.codes[kind], address);
    } catch (err) {
      console.error(err);
    }
  }

  setName(name) {
    keep('name', name);
    if (name !== this.game.net.name) this.game.net.setName(name);
  }

  roomChanged() {
    if (this.screens.now === 'call' && this.whom === null) this.drawCall();
    if (this.screens.now !== 'lobby') return;
    const { net } = this.game;
    const { maxPlayers } = this.together ? CONFIG.squad : CONFIG.player;
    this.screens.setRoom(net.connected && net.id ? net.players : null, net.id, maxPlayers, this.kind);
  }

  // ------------------------------------------------------------ who is who

  /**
   * The camera is on. Everybody is recorded by one of the others, and then it
   * starts for all of them at once: who points at whom, and when it starts, is
   * up to the server.
   */
  call() {
    const { game, screens } = this;
    this.told = null;
    game.behind(null);
    screens.show('call', this.together ? 'Onde fica o portal' : 'Quem é quem');
    this.spot = null;
    this.point(null);
    this.drawCall();
    game.net.call();
    // Three seconds is long enough to count and too short to load anything.
    if (!this.together) game.prepare({ mode: 'pvp', weapon: this.weapon });
  }

  called(m) {
    if (this.screens.now !== 'call' || this.game.playing) return;
    this.told = m;
    this.toldAt = performance.now();
    if (m.stage === STAGE.GO) {
      this.go();
      return;
    }
    // Somebody who is not playing first, if that is what it is on.
    if (this.whom !== 0) this.point(m.stage === STAGE.SIGN && m.aim ? m.aim : null);
    if (this.whom === null) this.drawCall();
  }

  // ------------------------------------------------- where the portal goes

  /**
   * How far the others have got, in an invasion. There is one portal and all of
   * them see it in the same place, because each of them says where that is:
   * they point their phones at one spot of the wall and press. Nothing else
   * about the room has to be known, and nobody has to be found in it.
   */
  mustered(m) {
    if (this.screens.now !== 'call' || this.game.playing) return;
    this.told = m;
    this.toldAt = performance.now();
    if (m.stage === STAGE.GO && this.spot?.set) this.join(m);
    else this.drawCall();
  }

  /** The portal under the crosshair, going where it goes. */
  seek() {
    if (this.spot) return;
    this.disarm();
    this.spot = { set: false };
    this.game.watch({ place: this.spot, each: () => this.watching() });
  }

  /** There. */
  place() {
    const { game, spot } = this;
    if (!spot || spot.set) return;
    spot.set = true;
    spot.bearing = -game.look.yaw;
    game.sfx.play('portal', { channel: 'portal' });
    navigator.vibrate?.(30);
    game.net.sendMark();
    this.drawCall();
  }

  /** Or not. It is this phone's own business: the others only wait for it. */
  unplace() {
    if (!this.spot || this.told?.stage === STAGE.COUNT) return;
    this.spot.set = false;
    this.drawCall();
  }

  async join({ at, wave, rest }) {
    const { game, screens, spot } = this;
    if (spot.going) return;
    spot.going = true;
    await game.play({ mode: 'pve', weapon: weaponAt(rest ? wave + 1 : wave), squad: { at, bearing: spot.bearing } });
    // Gone back out in the meantime.
    if (this.spot !== spot) {
      game.stop();
      return;
    }
    this.spot = null;
    game.watch(null);
    screens.show(null);
  }

  /** The same place for all of them, and each a little to one side of it. */
  drawMark() {
    const { told, screens, game: { net } } = this;
    this.seek();
    const all = [...net.players.values()].sort((a, b) => a.slot - b.slot);
    const me = all.findIndex((p) => p.id === net.id);
    if (this.spot.set) {
      if (told.stage === STAGE.COUNT) this.watching();
      else {
        const late = all.filter((p) => !p.marked && p.id !== net.id);
        screens.setMark(late.length ? 'Falta' : 'Quase lá', late.map((p) => p.name).join(' e '), '');
      }
      return;
    }
    const [left, right] = [all[me - 1], all[me + 1]];
    if (right) screens.setMark('Fique à esquerda de', right.name, 'Mirem no mesmo ponto');
    else if (left) screens.setMark('Fique à direita de', left.name, 'Mirem no mesmo ponto');
    else screens.setMark('Escolha o lugar do', 'Portal', 'Mire numa parede');
  }

  async go() {
    const { game, screens } = this;
    this.whom = null;
    await game.play({ mode: 'pvp', weapon: this.weapon });
    game.watch(null);
    screens.show(null);
  }

  /** @param {number|null} whom see `whom` */
  point(whom) {
    const { game, screens } = this;
    if (whom === null || whom !== this.whom || !game.looking) {
      this.whom = whom;
      this.whomAt = performance.now();
      game.watch({
        scan: whom === null ? null : new Scan(),
        done: (made) => this.recorded(made),
        each: () => this.watching(),
      });
    }
    if (whom === null) return;
    this.disarm();
    const name = whom ? game.net.players.get(whom)?.name || '' : 'quem não joga';
    screens.setAsk(name, whom ? 'Pular' : 'Cancelar');
    this.watching();
  }

  /**
   * Nothing to do but wait, and it may be minutes. The gun comes up and works,
   * and what it is waiting for is one line at the top: whom to point at will be
   * in that same place.
   *
   * @param {string} go there are enough to start without the rest
   */
  wait(what, go = '') {
    if (this.spot) {
      this.spot = null;
      this.game.watch(null);
    }
    this.screens.setEarly(what, go);
    this.game.early(this.together ? HOME_GUN : this.weapon);
  }

  disarm() {
    if (this.game.waiting) this.armedAt = performance.now();
    this.game.early(null);
  }

  /** On every frame of it: what is in the way, or how long is left. */
  watching() {
    const { game, screens, told } = this;
    const now = performance.now();
    if (this.whom === null) {
      if (told?.stage === STAGE.COUNT) screens.setCount(Math.max(1, Math.ceil((told.in - (now - this.toldAt)) / 1000)), !this.together);
      return;
    }
    // Shot down with the back turned.
    if (game.playing && !game.alive) {
      this.unguest();
      return;
    }
    const { scan } = game.looking;
    screens.setHint(!game.tracker.knows ? 'Quase pronto…'
      : !game.crosshair.locked ? 'Mire no corpo'
        : scan.lacks === 'feet' ? 'Afaste até ver os pés' : 'Segure aí');
    // A phone that cannot do it is not going to in the next minute either.
    if (!game.tracker.knows && now - this.whomAt > KNOWS_MS) this.skip();
  }

  recorded(made) {
    const { whom } = this;
    this.game.signed(whom, made);
    if (whom === 0) this.unguest();
    else {
      this.point(null);
      this.drawCall();
    }
  }

  skip() {
    if (this.whom === 0) this.unguest();
    else if (this.whom) this.game.net.sendSkip(this.whom);
  }

  /** Somebody about who is not playing. From the call, or in mid match. */
  guest() {
    if (!this.game.playing) this.game.net.sendBusy(true);
    this.screens.show('call');
    this.point(0);
  }

  unguest() {
    const { game, screens } = this;
    this.whom = null;
    if (game.playing) {
      game.watch(null);
      screens.show(null);
      game.resume();
      return;
    }
    game.net.sendBusy(false);
    this.point(null);
    this.drawCall();
  }

  /** Nobody to point at: who there is, and what it is waiting for. */
  drawCall() {
    const { told, screens, game: { net } } = this;
    if (!net.connected || !net.id) {
      this.wait('Procurando a sala');
      return;
    }
    const all = [...net.players.values()].sort((a, b) => a.slot - b.slot);
    const missing = all.filter((p) => p.calling && !p.signed);
    const late = all.filter((p) => !p.calling && !p.playing);
    if (this.together && told && told.stage !== STAGE.WAIT) {
      this.drawMark();
      return;
    }
    // Two fit in the title. More than that are counted there, and listed.
    const who = (some) => (some.length > 2 ? `${some.length} pessoas` : some.map((p) => p.name).join(' e '));
    const list = (some) => (some.length > 2 ? some.map((p) => p.name) : []);

    if (all.length < 2) {
      this.wait('Esperando alguém');
      return;
    }
    if (late.length && (!told || told.stage === STAGE.WAIT)) {
      const both = who(late);
      this.wait(
        late.length < 2 ? `Falta ${both} entrar` : `Faltam ${both.length > 16 ? `${late.length} pessoas` : both}`,
        !this.together && all.length - late.length > 1 ? 'Começar já' : '',
      );
      return;
    }
    this.disarm();
    if (told?.stage === STAGE.COUNT) this.watching();
    else if (told?.stage === STAGE.ALIKE) {
      screens.setWait({
        title: `${who(told.alike.map((id) => net.players.get(id)))} estão parecidos`,
        note: 'Troquem uma camisa ou coloquem um boné e gravem de novo.',
        go: 'Começar assim',
        again: true,
      });
    } else if (told?.stage === STAGE.SIGN && missing.some((p) => p.id === net.id)) {
      screens.setWait({ title: 'Falta gravar você', note: 'Fique à vista: alguém vai apontar para você.' });
    } else if (told?.stage === STAGE.SIGN) {
      screens.setWait({ title: `Falta gravar ${who(missing)}`, names: list(missing) });
    } else screens.setWait({ title: 'Quase lá', note: 'Alguém está gravando quem não joga.' });
  }

  // --------------------------------------------------------------- the match

  /**
   * @param {string} button the one that was pressed, and that waits
   * @param {Promise} [seen] not before this, however quick the camera is
   */
  async play(button, seen) {
    const { game, screens } = this;
    screens.trouble('');
    const from = screens.now;
    const asked = game.open();
    if (!game.feed.active) screens.busy('Abrindo…', button);
    try {
      await asked;
      let able = true;
      if (this.mode === 'pvp' && !game.tracker.ready) {
        // It has been getting ready since this screen opened. Whoever is
        // quicker than it waits here, and not in the middle of a duel with a
        // gun that cannot hit anybody yet.
        game.tracker.start();
        screens.busy('Quase pronto…', button);
        // Long enough to look stuck, on a phone that has never been here.
        const slow = setTimeout(() => screens.busy('Só na 1ª vez…', button), 3000);
        able = await game.tracker.warm(READER_MS);
        clearTimeout(slow);
      }
      // Changed their mind on the way in.
      if (screens.now !== from) return;
      if (!able) throw new Error(game.tracker.why);
      if (this.mode === 'pvp' || this.together) {
        this.call();
        return;
      }
      await seen;
      await game.play({ mode: this.mode, weapon: weaponAt(1) });
      screens.show(null);
    } catch (err) {
      console.error(err);
      // The mark that was shot is there to be shot again.
      if (from === 'party') screens.show('party');
      screens.busy(null);
      screens.trouble(err?.message || String(err));
    }
  }

  /** @param {number} [by] whoever else it was that stopped it */
  paused(mode, by) {
    const { game, screens } = this;
    screens.setPause(mode, game.tracker.knows, by ? game.net.players.get(by)?.name : '');
    if (mode === 'pvp') {
      screens.setRanking('pause-score', [...game.net.players.values()].filter((p) => p.playing), game.net.id);
    }
    screens.show('pause');
  }

  /** Walked out. Against people that is also how a duel ends. */
  leave() {
    const result = this.game.stop();
    if (result.mode === 'pve') this.home();
    else if (result.players.length < 2) this.lobby();
    else this.over(result);
  }

  over({ mode, squad, wave, kills, weapon, players, meId }) {
    const { screens, game } = this;
    game.behind(null);
    if (squad) {
      const total = players.reduce((n, p) => n + (p.kills || 0), 0);
      screens.setEnd({
        number: String(wave),
        title: `Vocês chegaram na onda ${wave}`,
        note: `${total ? count(total, 'monstro derrubado', 'monstros derrubados') : 'Nenhum monstro derrubado'}. Última arma: ${DOOM_WEAPONS[weapon].label}.`,
        score: ranked(players),
        meId,
        guns: false,
      });
    } else if (mode === 'pve') {
      screens.setEnd({
        number: String(wave),
        title: `Você chegou na onda ${wave}`,
        note: `${kills ? count(kills, 'monstro derrubado', 'monstros derrubados') : 'Nenhum monstro derrubado'}. Última arma: ${DOOM_WEAPONS[weapon].label}.`,
        guns: false,
      });
    } else {
      const list = ranked(players);
      const place = list.findIndex((p) => p.id === meId) + 1;
      const me = list[place - 1];
      screens.setEnd({
        number: `${place}º`,
        title: `Você ficou em ${place}º de ${list.length}`,
        note: `${me.kills ? `Derrubou ${count(me.kills, 'pessoa', 'pessoas')}` : 'Não derrubou ninguém'} e ${
          me.deaths ? `caiu ${count(me.deaths, 'vez', 'vezes')}` : 'não caiu nenhuma vez'}.`,
        score: list,
        meId,
      });
    }
    screens.show('end');
  }
}
