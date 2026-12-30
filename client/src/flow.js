// What follows what.
//
//   home ─ Invasão ─ weapon ─ match ─ how it went
//        └ Duelo ─ the room, with everybody who has turned up ─ match ─ ranking
//
// Nobody types a name to shoot monsters, and nobody picks a mode twice. The
// camera is asked for by the last button and not before, so backing out costs
// nothing; the duel's room is the only screen that talks to anybody else.

import { CONFIG } from '/shared/config.js';
import { offerFullScreen } from './fullscreen.js';
import { picture } from './ink.js';
import { ranked } from './hud.js';
import { keep, kept } from './saved.js';
import { Screens } from './screens.js';
import { withArticle } from './stats.js';
import { onView, view } from './view.js';

/**
 * How long the first screen stays once a mode has been shot: the white, the
 * way back out of it, and a moment to have seen it. `struck` in styles.css is
 * the first two.
 */
const SHOT_MS = 480;
/** The longest anybody waits at the door for the reader of people. */
const READER_MS = 25000;

/** What of the photograph has to stay in sight, upright and lying down. */
const FOCUS = { tall: { x: 0.2, y: 0.56 }, wide: { x: 0.56, y: 0.66 } };

/** After the next picture is up, for work that would have held it back. */
const shown = () => new Promise((done) => { requestAnimationFrame(() => setTimeout(done)); });

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export class Flow {
  constructor(game, weapon) {
    this.game = game;
    this.screens = new Screens();
    this.weapon = weapon;
    this.mode = 'pve';
    /** Where the weapon screen goes back to. */
    this.from = 'home';

    const { on } = this.screens;
    on.home = (mode) => this.pick(mode);
    on.back = () => this.back();
    on.weapon = (key) => this.setWeapon(key, true);
    on.gunsDone = () => (this.from === 'lobby' ? this.lobby() : this.play('gun-go'));
    on.name = (name) => this.setName(name);
    on.swap = () => this.guns('lobby');
    on.enter = () => { this.setName(this.screens.name); this.play('lobby-go'); };
    on.resume = () => { this.screens.show(null); this.game.resume(); };
    on.leave = () => this.leave();
    on.again = () => this.play('end-again');
    on.changeGun = () => this.guns(this.mode === 'pvp' ? 'lobby' : 'home');
    on.out = () => this.home();

    game.on.pause = (mode) => this.paused(mode);
    game.on.over = (result) => this.over(result);
    game.on.room = () => this.roomChanged();
    game.on.trouble = (text) => this.screens.trouble(text);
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
    game.loadWeaponSfx(this.weapon, false);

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
    this.arm();
  }

  /**
   * The weapon on the first screen, which is there only while the phone is
   * lying down. Upright the two ways to play are one over the other, and they
   * need the room it would stand in.
   */
  arm() {
    const wide = view.w > view.h;
    this.game.behind(wide ? this.weapon : null, { cross: wide, gate: () => this.screens.gate() });
    // It comes in all the same, for the next screen to open with.
    if (!wide) this.game.bring(this.weapon);
  }

  /**
   * You pick a mode by shooting it, and it is the same shot either way: how it
   * looks, how it sounds, and how long until the next screen. Counted from
   * the first picture of it, since a phone takes a moment to open the sound.
   */
  async pick(mode) {
    this.game.sfx.unlock();
    this.game.blank(this.weapon);
    await shown();
    setTimeout(() => {
      if (mode === 'pvp') this.lobby();
      else this.guns('home');
    }, SHOT_MS);
  }

  back() {
    if (this.screens.now === 'guns' && this.from === 'lobby') this.lobby();
    else this.home();
  }

  // ---------------------------------------------------------------- weapons

  guns(from) {
    this.from = from;
    this.mode = from === 'lobby' ? 'pvp' : 'pve';
    this.screens.trouble('');
    this.screens.setGunsButton(from === 'lobby' ? 'Usar esta' : 'Jogar');
    this.screens.show('guns');
    this.game.behind(this.weapon);
    shown().then(() => this.game.loadWeaponSfx(this.weapon));
  }

  /** @param {boolean} [show] fire it once, so that choosing is also seeing */
  async setWeapon(key, show) {
    this.weapon = key;
    keep('gun', key);
    this.screens.setWeapon(key);
    if (!show) return;
    await Promise.all([this.game.behind(key), this.game.loadWeaponSfx(key)]);
    clearTimeout(this._try);
    this._try = setTimeout(() => {
      if (this.screens.now === 'guns' && this.weapon === key) this.game.blank(key);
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
    if (this.screens.now !== 'lobby') return;
    const { net } = this.game;
    this.screens.setRoom(net.connected && net.id ? net.players : null, net.id, CONFIG.player.maxPlayers);
  }

  // --------------------------------------------------------------- the match

  /** @param {string} button the one that was pressed, and that waits */
  async play(button) {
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
      await game.play({ mode: this.mode, weapon: this.weapon });
      screens.show(null);
    } catch (err) {
      console.error(err);
      screens.busy(null);
      screens.trouble(err?.message || String(err));
    }
  }

  paused(mode) {
    const { game, screens } = this;
    screens.setPause(mode);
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
        note: kills
          ? `${count(kills, 'monstro derrubado', 'monstros derrubados')} com ${withArticle(weapon)}.`
          : `Nenhum monstro derrubado com ${withArticle(weapon)}.`,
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
