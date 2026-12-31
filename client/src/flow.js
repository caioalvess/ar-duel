// What follows what.
//
//   home ─ Invasão ─ match ─ how it went
//        └ Duelo ─ the room, with everybody who has turned up ─ who is who
//                  └ weapon ┘                        ranking ─ match ─┘
//
// Nobody types a name to shoot monsters, and nobody picks a mode twice. Nor a
// weapon for the invasion, which starts everybody with the pistol and hands
// out the rest: see hordes.js. The camera is asked for by the last button
// before a match and not sooner, so backing out costs nothing; the duel's room
// is the only screen that talks to anybody else.

import { CONFIG } from '/shared/config.js';
import { STAGE } from '/shared/protocol.js';
import { DOOM_WEAPONS } from './arsenal.js';
import { offerFullScreen } from './fullscreen.js';
import { weaponAt } from './hordes.js';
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

/** What of the photograph has to stay in sight, upright and lying down. */
const FOCUS = { tall: { x: 0.2, y: 0.56 }, wide: { x: 0.56, y: 0.66 } };

/** After the next picture is up, for work that would have held it back. */
const shown = () => new Promise((done) => { requestAnimationFrame(() => setTimeout(done)); });
const after = (ms) => new Promise((done) => { setTimeout(done, ms); });

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export class Flow {
  constructor(game, weapon) {
    this.game = game;
    this.screens = new Screens();
    this.weapon = weapon;
    /** What stands over a gun that is being chosen. */
    this.above = () => this.screens.above();
    this.mode = 'pve';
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
    on.home = (mode) => this.pick(mode);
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

    game.on.pause = (mode) => this.paused(mode);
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
      if (this.screens.now === 'home') this.arm();
    });

    // Nobody has touched anything yet, and the first touch is a shot.
    game.loadWeaponSfx(HOME_GUN, false);

    await Promise.all([
      document.fonts.load('900 32px Handjet', 'Aã'),
      document.fonts.load('900 32px Zero', '0'),
      screens.load(),
    ]);

    // Off the code on somebody else's screen: straight to where they are.
    if (new URLSearchParams(location.search).has('duelo')) this.lobby();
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
  async pick(mode) {
    this.game.sfx.unlock();
    this.game.blank(HOME_GUN);
    const seen = shown().then(() => after(SHOT_MS));
    this.mode = mode;
    // Straight in, and from inside the tap: the phone is about to be asked for
    // its camera and its sensors.
    if (mode === 'pve') {
      this.play('go-invasion', seen);
      shown().then(() => this.game.summon());
    } else {
      await seen;
      this.lobby();
    }
  }

  back() {
    if (this.screens.now === 'call') {
      if (this.whom === 0) this.skip();
      else {
        this.game.net.leave();
        this.disarm();
        this.game.watch(null);
        this.lobby();
      }
    } else if (this.screens.now === 'guns') this.lobby();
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

  async lobby() {
    const { game, screens } = this;
    this.mode = 'pvp';
    screens.trouble('');
    screens.show('lobby');
    game.behind(null);
    this.roomChanged();
    // Opening a line and a reader takes a phone a moment. This screen is up
    // first, and as soon after the shot as the other one.
    await shown();
    if (screens.now !== 'lobby') return;
    game.net.setName(screens.name);
    game.net.connect();
    // The model that finds people is five megabytes. It comes down while they
    // are still turning up.
    game.tracker.start();
    game.tracker.rest(true);
    if (this.code) return;
    const address = new URL('/?duelo', location.origin).href;
    try {
      const res = await fetch(`/qr?t=${encodeURIComponent(address)}`);
      if (!res.ok) throw new Error(res.status);
      this.code = await res.json();
      screens.setCode(this.code, address);
    } catch (err) {
      console.error(err);
      screens.setCode(null);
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
    this.screens.setRoom(net.connected && net.id ? net.players : null, net.id, CONFIG.player.maxPlayers);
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
    screens.show('call');
    this.point(null);
    this.drawCall();
    game.net.call();
    // Three seconds is long enough to count and too short to load anything.
    game.prepare({ mode: 'pvp', weapon: this.weapon });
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
    this.screens.setEarly(what, go);
    this.game.early(this.weapon);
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
      if (told?.stage === STAGE.COUNT) screens.setCount(Math.max(1, Math.ceil((told.in - (now - this.toldAt)) / 1000)));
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
    const late = all.filter((p) => !p.calling);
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
        all.length - late.length > 1 ? 'Começar já' : '',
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
      if (this.mode === 'pvp') {
        this.call();
        return;
      }
      await seen;
      await game.play({ mode: this.mode, weapon: weaponAt(1) });
      screens.show(null);
    } catch (err) {
      console.error(err);
      // The mark that was shot is there to be shot again.
      if (from === 'home') screens.show('home');
      screens.busy(null);
      screens.trouble(err?.message || String(err));
    }
  }

  paused(mode) {
    const { game, screens } = this;
    screens.setPause(mode, game.tracker.knows);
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

  over({ mode, wave, kills, weapon, players, meId }) {
    const { screens, game } = this;
    game.behind(null);
    if (mode === 'pve') {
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
