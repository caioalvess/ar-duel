// The screens before, between and after the matches.
//
// Pictures and buttons, and nothing that decides anything: what follows what
// is in flow.js. Each of these is told what to show and says what was
// pressed.

import { DOOM_WEAPONS, LYING } from './arsenal.js';
import { crowd, flyer, imp, party } from './cast.js';
import { INK, PRINT, canvasOf, dither, fitPrint, keep, picture, printed } from './ink.js';
import { drawPortal } from './portal.js';
import { ranked, scoreRow } from './hud.js';
import { WEAPON_KEYS, shortName, weaponStats, withArticle } from './stats.js';
import { onView, view } from './view.js';

const el = (id) => document.getElementById(id);
const NAMES = ['home', 'party', 'guns', 'lobby', 'call', 'pause', 'end'];

/** What each kind of room says while it fills up. */
const ROOMS = {
  duel: { alone: 'Chame a turma', in: 'Entrar no duelo' },
  squad: { alone: 'Chame alguém', in: 'Entrar na invasão' },
};

/** The marks there are to shoot, and which screen each is on. */
const MARKS = { invasion: 'home', duel: 'home', solo: 'party', coop: 'party' };

/** The portal on the first screen, in dots, and how often it turns. */
const GATE = { rx: 39, ry: 57, ms: 80 };
/** Where the one in the air is coming out of it, from the middle of it: to the
 *  right, or to the left when the phone is lying and the name is on the right. */
const FLIES = { x: 26, y: -32 };
/** The larger of the two standing there, which are drawn to one scale. */
const STANDING_BOX = { w: 74, h: 66 };
/** What is kept clear round each of the lying ones: the border of the button,
 *  and as much again. */
const LYING_CLEAR = 6;

/** How long the name of a gun that has just been won stays: `won` in styles.css. */
const AWARD_MS = 1900;

const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** A flat ink, and a second one coming up through it from the bottom. */
function rising(from, to, tall = 30, dot = 3) {
  const c = canvasOf(8, tall);
  const ctx = c.getContext('2d');
  ctx.fillStyle = to;
  for (let y = 0; y < tall; y++) {
    for (let x = 0; x < 8; x++) if (y / tall > dither(x, y)) ctx.fillRect(x, y, 1, 1);
  }
  return `url(${c.toDataURL()}) bottom / ${8 * dot}px ${tall * dot}px repeat-x, ${from}`;
}

export class Screens {
  constructor() {
    this.now = 'home';
    this.weapon = 'pistol';
    /** What the first screen's marks and the rest have been told to do. */
    this.on = {
      mark: () => {}, back: () => {}, weapon: () => {}, gunsDone: () => {}, name: () => {},
      swap: () => {}, enter: () => {}, resume: () => {}, leave: () => {}, again: () => {},
      changeGun: () => {}, out: () => {}, skip: () => {}, start: () => {}, guest: () => {}, record: () => {},
      place: () => {}, move: () => {},
    };
    this._prints = new Map();
    this._gateAt = -Infinity;
    this._gate = null;
    this._flyer = null;
    this._busy = null;

    document.documentElement.style.setProperty('--rising', rising(INK.hot, INK.paper));
    this._bind();
    onView(() => this.fit());
  }

  _bind() {
    const press = (id, fn) => el(id).addEventListener('click', fn);
    for (const which of Object.keys(MARKS)) {
      press(`go-${which}`, () => {
        // One shot picks one of them, and the other is not there after that.
        if (document.querySelector('.mark.shot')) return;
        el(`go-${which}`).classList.add('shot');
        this.on.mark(which);
      });
    }
    for (const b of document.querySelectorAll('[data-back]')) b.addEventListener('click', () => this.on.back());
    press('gun-go', () => this.on.gunsDone());
    press('lobby-swap', () => this.on.swap());
    el('lobby-you').addEventListener('submit', (e) => { e.preventDefault(); el('name').blur(); this.on.enter(); });
    el('name').addEventListener('change', () => this.on.name(el('name').value.trim()));
    press('call-skip', () => this.on.skip());
    press('call-mark', () => this.on.place());
    press('call-move', () => this.on.move());
    press('call-go', () => this.on.start());
    press('call-now', () => this.on.start());
    press('call-guest', () => this.on.guest());
    press('call-again', () => this.on.record());
    press('pause-guest', () => this.on.guest());
    press('pause-on', () => this.on.resume());
    press('pause-out', () => this.on.leave());
    press('end-again', () => this.on.again());
    press('end-gun', () => this.on.changeGun());
    press('end-out', () => this.on.out());
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (this.now === 'pause') this.on.resume();
      else if (['party', 'guns', 'lobby', 'call'].includes(this.now)) this.on.back();
    });
  }

  /** Everything the screens draw. One that is missing draws as nothing. */
  async load() {
    const load = async (key, file, dress) => {
      this._prints.set(key, dress(await picture(`./assets/${file}.png`)));
    };
    await Promise.all([
      imp().then((c) => this._prints.set('imp', c)),
      crowd().then((c) => this._prints.set('crowd', c)),
      party(['right']).then((c) => this._prints.set('solo', c)),
      party(['left', 'right']).then((c) => this._prints.set('coop', c)),
      flyer().then((draw) => { this._flyer = draw; }),
      ...WEAPON_KEYS.map((key) => load(key, `menu/${LYING[key]}`, (img) => printed(img, PRINT.mine))),
    ]);
    el('gun-tabs').replaceChildren(...WEAPON_KEYS.map((key) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.weapon = key;
      b.setAttribute('aria-label', DOOM_WEAPONS[key].label);
      b.append(document.createElement('canvas'));
      b.addEventListener('click', () => this.on.weapon(key));
      return b;
    }));
    this.fit();
    keep(el('home-imp'), () => this.fit());
  }

  /**
   * Lay the next two screens out once, unseen. The first time is slow, with
   * every size of the lettering to be worked out, and it would come right
   * after the shot that opens them.
   */
  rehearse() {
    if (this.now !== 'home') return;
    for (const name of ['party', 'guns', 'lobby']) {
      const screen = el(name);
      screen.style.visibility = 'hidden';
      screen.hidden = false;
      screen.getBoundingClientRect();
      screen.hidden = true;
      screen.style.visibility = '';
    }
  }

  // ----------------------------------------------------------------- moving

  /**
   * @param {string|null} name which one, or null for the match itself
   * @param {string} [title] what it is called this time, if that changes
   */
  show(name, title) {
    if (title) el(name).querySelector('h2').textContent = title;
    const was = this.now;
    this.now = name;
    document.body.dataset.screen = name || 'match';
    for (const n of NAMES) el(n).hidden = n !== name;
    this.unaward();
    el('gun-title').hidden = name !== 'guns';
    for (const m of document.querySelectorAll('.mark')) m.classList.remove('shot');
    this.busy(null);
    this.fit();
    // Whoever is not using a finger is told where they are: the heading of
    // the new screen, or the button the pause left them on.
    if (was !== name && name) {
      el(name).querySelector('h1, h2')?.focus({ preventScroll: true });
    }
  }

  /** The button that was pressed is waiting for something. What is in it says
   *  so, or the part of it that is there for words. */
  busy(text, id) {
    if (this._busy) {
      this._busy.button.disabled = false;
      this._busy.says.textContent = this._busy.text;
      this._busy = null;
    }
    if (!text) return;
    const button = el(id);
    const says = button.querySelector('[data-says]') || button;
    this._busy = { button, says, text: says.textContent };
    button.disabled = true;
    says.textContent = text;
  }

  trouble(text) {
    el('trouble').textContent = text || '';
    el('trouble').hidden = !text;
  }

  /** Sizes that depend on what is showing and how large the screen is. */
  fit() {
    if (this.now === 'home') {
      for (const key of ['imp', 'crowd']) {
        const print = this._prints.get(key);
        if (print) fitPrint(el(`home-${key}`), print, { as: STANDING_BOX });
      }
      this.placeGate();
    }
    if (this.now === 'party') {
      for (const key of ['solo', 'coop']) {
        const print = this._prints.get(key);
        if (print) fitPrint(el(`party-${key}`), print);
      }
    }
    if (this.now === 'guns') {
      for (const b of el('gun-tabs').children) {
        const on = b.dataset.weapon === this.weapon;
        b.setAttribute('aria-pressed', String(on));
      }
      this.fitGuns();
      this.fitTitle();
    }
    if (this.now === 'lobby') {
      const print = this._prints.get(this.weapon);
      if (print) fitPrint(el('lobby-gun'), print, { inset: [0, 3] });
    }
  }

  // ------------------------------------------------------------------- home

  /** The portal's dots are the size of the thing's that is coming out of it. */
  placeGate() {
    const c = el('home-portal');
    const imp = el('home-imp');
    const dot = parseFloat(imp.style.width) / (imp.width || 1);
    if (!dot) return;
    c.width = Math.ceil(GATE.rx * 3.1);
    c.height = Math.ceil(GATE.ry * 2.5);
    c.style.width = `${c.width * dot}px`;
    c.style.height = `${c.height * dot}px`;
    this._gateAt = -Infinity;
  }

  /** What moves on the first screen, which is everything that is alive. */
  update(now) {
    // Shot, it is one white shape: there is nothing to see moving in it.
    const still = (id) => el(id).classList.contains('shot');
    if (this.now === 'party' && !calm.matches) {
      for (const key of ['solo', 'coop']) if (!still(`go-${key}`)) this._move(key, now, `party-${key}`);
    }
    if (this.now !== 'home') return;
    if (!calm.matches) {
      if (!still('go-duel')) this._move('crowd', now);
      if (!still('go-invasion')) this._move('imp', now);
    }
    if (now - this._gateAt < (calm.matches ? 1e9 : GATE.ms) || still('go-invasion')) return;
    this._gateAt = now;
    const c = el('home-portal');
    if (!c.width) return;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const t = calm.matches ? 1400 : now;
    ctx.clearRect(0, 0, c.width, c.height);
    drawPortal(ctx, c.width / 2, c.height / 2, GATE.rx, GATE.ry, t / 1000);
    this._flyer?.(ctx, c.width / 2 + (view.w > view.h ? -FLIES.x : FLIES.x), c.height / 2 + FLIES.y, t);
  }

  /** Copied over only when it changed, which is a few times a second. */
  _move(key, now, id = `home-${key}`) {
    const print = this._prints.get(key);
    if (!print?.at(now)) return;
    const c = el(id);
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(print, 0, 0);
  }

  /** Where that portal stands on the page, for the light it throws. */
  gate() {
    if (this.now === 'party') return this._between();
    if (this.now !== 'home') return null;
    // It jumps when it is shot. The light it throws on the room does not:
    // that is a picture of the whole wall, and takes a frame to draw.
    if (this._gate && el('go-invasion').classList.contains('shot')) return this._gate;
    const r = el('home-portal').getBoundingClientRect();
    if (!r.width) return null;
    this._gate = { x: r.left + r.width / 2, y: r.top + r.height / 2, rx: r.width / 3.1, ry: r.height / 2.5 };
    return this._gate;
  }

  /** There are two of them there, and the light of both is one from between
   *  them. */
  _between() {
    const [a, b] = ['solo', 'coop'].map((key) => el(`party-${key}`).getBoundingClientRect());
    if (!a.width || document.querySelector('.mark.shot')) return this._gate;
    this._gate = {
      x: (a.left + a.right + b.left + b.right) / 4, y: (a.top + a.bottom + b.top + b.bottom) / 4, rx: a.width * 0.3, ry: a.height * 0.4,
    };
    return this._gate;
  }

  // ------------------------------------------------------------------- guns

  setWeapon(key) {
    this.weapon = key;
    el('gun-stats').replaceChildren(...weaponStats(key).map(([value, words]) => {
      const row = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = words;
      dd.textContent = value;
      row.append(dt, dd);
      return row;
    }));
    el('gun-title').textContent = shortName(key);
    el('lobby-gun').setAttribute('aria-label', `Sua arma: ${withArticle(key)}`);
    this.fit();
  }

  /**
   * A better gun, in the middle of a match: its name comes up behind it, as it
   * does where they are chosen, and goes again by itself.
   */
  award(key) {
    const t = el('gun-title');
    clearTimeout(this._award);
    t.textContent = shortName(key);
    t.hidden = false;
    this.fitTitle();
    t.classList.remove('won');
    void t.offsetWidth;
    t.classList.add('won');
    el('say').textContent = `Nova arma: ${DOOM_WEAPONS[key].label}`;
    this._award = setTimeout(() => this.unaward(), AWARD_MS);
  }

  unaward() {
    clearTimeout(this._award);
    const t = el('gun-title');
    if (!t.classList.contains('won')) return;
    t.classList.remove('won');
    t.hidden = this.now !== 'guns';
    t.textContent = shortName(this.weapon);
    el('say').textContent = '';
  }

  /**
   * All of them to one scale, so that a dot is the same size on each, and as
   * large as the row they are in allows.
   *
   * A pistol is a third as wide as a rocket launcher, and in columns of one
   * width that is a third of the button with nothing in it while the launcher
   * is cut down to fit. So each column is as wide as what is in it, and the
   * room left over is shared out: see `#gun-tabs`.
   */
  fitGuns() {
    const tabs = el('gun-tabs');
    const buttons = [...tabs.children];
    const prints = buttons.map((b) => this._prints.get(b.dataset.weapon));
    const box = tabs.clientWidth;
    if (!box || prints.some((p) => !p)) return;
    const { columnGap, gridTemplateColumns } = getComputedStyle(tabs);
    const n = gridTemplateColumns.split(' ').length;
    let dots = 0;
    for (let i = 0; i < n; i++) dots += Math.max(...prints.filter((_, k) => k % n === i).map((p) => p.width));
    const across = box - parseFloat(columnGap) * (n - 1) - LYING_CLEAR * 2 * n;
    const down = buttons[0].clientHeight - LYING_CLEAR * 2;
    const tall = Math.max(...prints.map((p) => p.height));
    const dpr = window.devicePixelRatio || 1;
    const dot = Math.max(1, Math.floor(Math.min(across / dots, down / tall) * dpr)) / dpr;
    buttons.forEach((b, i) => {
      const c = b.firstElementChild;
      const print = prints[i];
      if (c.width !== print.width || c.height !== print.height) Object.assign(c, { width: print.width, height: print.height });
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(print, 0, 0);
      c.style.width = `${print.width * dot}px`;
      c.style.height = `${print.height * dot}px`;
    });
  }

  /** How far down the page what stands over the gun being chosen reaches. */
  above() {
    return el(view.w > view.h ? 'gun-tabs' : 'gun-go').getBoundingClientRect().bottom;
  }

  /** As wide as it can be, whatever the name: measured once, then scaled. */
  fitTitle() {
    const t = el('gun-title');
    const wide = view.w > view.h;
    // In a match it is over the crosshair and not across it.
    const won = this.now !== 'guns';
    t.style.fontSize = '100px';
    const across = t.getBoundingClientRect().width || 1;
    const most = view.w * (wide ? 0.54 : 0.93);
    const tallest = view.h * (wide ? (won ? 0.17 : 0.4) : 0.13);
    t.style.fontSize = `${Math.min((most / across) * 100, tallest)}px`;
    if (won) return;
    // Upright the name is one of a stack. It gets the room the tallest of
    // them needs, or the button under it would move from gun to gun.
    document.documentElement.style.setProperty('--title', `${tallest * 0.78}px`);
  }

  // ------------------------------------------------------------------ lobby

  setName(name) {
    if (document.activeElement !== el('name')) el('name').value = name;
  }

  get name() {
    return el('name').value.trim();
  }

  /** @param {string[]} rows ones and zeroes, or null when there is no code */
  setCode(rows, address) {
    const svg = el('lobby-qr').firstElementChild;
    if (!rows) { svg.replaceChildren(); return; }
    svg.setAttribute('viewBox', `0 0 ${rows.length} ${rows.length}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', rows.map((row, y) => [...row]
      .map((on, x) => (on === '1' ? `M${x} ${y}h1v1h-1z` : '')).join('')).join(''));
    svg.replaceChildren(path);
    svg.setAttribute('aria-label', `Código para outro celular entrar na sala: ${address}`);
  }

  /** @param {Map|null} players null while there is no line to the server */
  setRoom(players, meId, seats, kind = 'duel') {
    el('lobby').dataset.kind = kind;
    const list = players ? [...players.values()].sort((a, b) => a.slot - b.slot) : [];
    const others = list.filter((p) => p.id !== meId);
    el('lobby-who').querySelector('h2').textContent = !players ? 'Procurando a sala…'
      : others.length ? `${list.length} na sala` : ROOMS[kind].alone;
    const taken = list.map((p) => {
      const li = document.createElement('li');
      li.classList.toggle('me', p.id === meId);
      const name = document.createElement('span');
      name.textContent = p.name;
      li.append(name);
      const note = p.id === meId ? 'você' : p.playing ? 'jogando' : p.calling ? 'pronto' : '';
      if (note) {
        const i = document.createElement('i');
        i.textContent = note;
        li.append(i);
      }
      return li;
    });
    // The empty places too: it says how many can come without a word about it,
    // and nothing on the sheet moves when somebody does.
    const free = Array.from({ length: Math.max(0, seats - list.length) }, () => {
      const li = document.createElement('li');
      li.className = 'free';
      li.setAttribute('aria-hidden', 'true');
      return li;
    });
    el('lobby-who').querySelector('ol').replaceChildren(...taken, ...free);
    const go = el('lobby-go');
    if (this._busy?.button === go) return;
    go.disabled = !players;
    go.textContent = others.length ? ROOMS[kind].in : 'Entrar e esperar';
  }

  // ------------------------------------------------------------------- call

  /**
   * Whom to point at.
   *
   * @param {string} name @param {string} skip what the way out of it is called
   */
  setAsk(name, skip) {
    el('call').dataset.stage = 'ask';
    this._ask('Aponte para', name);
    el('call-skip').textContent = skip;
    this._found();
  }

  _ask(what, name) {
    const [says, who] = el('call-ask').children;
    if (says.textContent !== what) says.textContent = what;
    if (who.textContent !== name) who.textContent = name;
  }

  /**
   * Where the portal goes.
   *
   * @param {string} what @param {string} name whom that is about
   * @param {string} hint and what to do about it, or nothing once it is there
   */
  setMark(what, name, hint) {
    el('call').dataset.stage = hint ? 'mark' : 'marked';
    this._ask(what, name);
    if (hint) this.setHint(hint);
    this._found();
  }

  setHint(text) {
    if (el('call-hint').textContent !== text) el('call-hint').textContent = text;
  }

  /**
   * Nobody to point at: what everybody is waiting for, and for whom.
   *
   * @param {{title: string, note?: string, names?: string[], go?: string,
   *   guest?: boolean, again?: boolean}} o the names when there are too many
   *   for the title. A button that is not mentioned is not there.
   */
  setWait({ title, note = '', names = [], go = '', guest = false, again = false }) {
    el('call').dataset.stage = 'wait';
    el('call-title').textContent = title;
    el('call-note').textContent = note;
    el('call-note').hidden = !note;
    el('call-list').querySelector('ol').replaceChildren(...names.map((name) => {
      const li = document.createElement('li');
      li.textContent = name;
      return li;
    }));
    this._does(go, guest, again);
  }

  /**
   * Waiting with the gun in hand: one line, out of the way of it.
   *
   * @param {string} what it is waiting for
   * @param {string} go what the button says, or nothing for no button
   */
  setEarly(what, go) {
    el('call').dataset.stage = 'early';
    if (el('call-early').firstElementChild.textContent !== what) el('call-early').firstElementChild.textContent = what;
    el('call-now').textContent = go;
    el('call-now').hidden = !go;
    this._found();
  }

  /** @param {number} seconds @param {boolean} [duel] whoever has been recorded can be again */
  setCount(seconds, duel = true) {
    if (el('call').dataset.stage === 'count' && el('call-count').textContent === String(seconds)) return;
    el('call').dataset.stage = 'count';
    el('call-count').textContent = String(seconds);
    this._does('', duel, duel);
  }

  _does(go, guest, again) {
    el('call-go').textContent = go;
    el('call-go').hidden = !go;
    el('call-guest').hidden = !guest;
    el('call-again').hidden = !again;
    this._found();
  }

  /** The button they were on has gone: back to the top, and not to nowhere. */
  _found() {
    const on = document.activeElement;
    if (on && on !== document.body && on.offsetParent) return;
    el('call').querySelector('h2').focus({ preventScroll: true });
  }

  // ---------------------------------------------------------- pause and end

  /** @param {boolean} [knows] can this phone tell one person from another?
   *  @param {string} [by] whoever else it was that stopped it */
  setPause(mode, knows, by = '') {
    const duel = mode === 'pvp';
    el('pause-guest').hidden = !duel || !knows;
    el('pause-title').textContent = duel ? 'Menu' : 'Pausa';
    el('pause-note').textContent = duel ? 'O duelo não para: ainda podem te acertar.'
      : by ? `${by} pausou o jogo para vocês.` : 'Os monstros esperam por você.';
    el('pause').classList.toggle('duel', duel);
    el('pause-score').hidden = !duel;
  }

  setRanking(id, players, meId) {
    const list = ranked(players);
    el(id).hidden = !list.length;
    el(id).replaceChildren(...list.map((p, i) => scoreRow(i + 1, p.name, p.kills, p.id === meId)));
  }

  /** @param {{number: string, title: string, note: string, score?: object[],
   *    meId?: number, guns?: boolean}} r `guns` is whether there is one to choose */
  setEnd({ number, title, note, score = [], meId, guns = true }) {
    el('end-gun').hidden = !guns;
    el('end-number').textContent = number;
    // With a score under it there is not the room for a single figure either.
    el('end-number').dataset.long = String(Math.max(number.length, score.length ? 2 : 1));
    el('end').querySelector('h2').textContent = title;
    el('end-note').textContent = note;
    this.setRanking('end-score', score, meId);
  }
}
