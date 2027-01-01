// What is printed over the room during a match.
//
// Along the top is what you read, down by the hand is what you press, and the
// middle is for playing. Life is up there because no thumb and no gun ever
// is. The shots left are on the key that reloads them: it is the same
// question, and the key was there already.
//
// Each mode gets only what is about it. Against the monsters there is one
// number, the wave. Against people there is a score, because there can be
// eight of them and the question is always who is ahead.
//
// The page is only touched when something on it changes, so a normal frame
// writes nothing at all.

import { CONFIG } from '/shared/config.js';
import { aimPadPx } from './hitbox.js';

const HEAD_PAD = CONFIG.vision.headPadFactor;

/** A shot that takes this long to be counted feels like one that missed. */
const SLOW_PING_MS = 300;

/** Below this much life the bar changes ink. */
const LOW_LIFE = 35;
/** With this much of the magazine left, the key asks to be pressed. */
const LOW_SHOTS = 0.25;
const LIFE_MARKS = 10;
/** The ring on the key moves in this many steps, or in shots if there are fewer. */
const SHOT_MARKS = 15;

const el = (id) => document.getElementById(id);

/** Have it arrive once more, though it was there already. */
function again(node) {
  node.classList.remove('fresh');
  void node.offsetWidth;
  node.classList.add('fresh');
}

/** Best first: most taken down, and of those whoever went down least. */
export function ranked(players) {
  return [...players].sort((a, b) => (b.kills || 0) - (a.kills || 0)
    || (a.deaths || 0) - (b.deaths || 0) || a.id - b.id);
}

/** One line of a score: the place, the name and how many. */
export function scoreRow(place, name, kills, mine) {
  const li = document.createElement('li');
  li.classList.toggle('me', mine);
  const at = document.createElement('i');
  at.textContent = `${place}º`;
  const who = document.createElement('span');
  who.textContent = name;
  const n = document.createElement('b');
  n.textContent = String(kills || 0);
  li.append(at, who, n);
  return li;
}

export class Hud {
  constructor() {
    this.el = {
      hud: el('hud'),
      damage: el('damage'),
      life: el('life'),
      hp: el('hp-text'),
      shots: el('shots-text'),
      shotsLeft: el('shots-left'),
      wave: el('wave'),
      waveN: el('wave-n'),
      mates: el('mates'),
      fallen: el('fallen'),
      score: el('score'),
      killfeed: el('killfeed'),
      link: el('link'),
      hint: el('hint'),
      reload: el('btn-reload'),
      ads: el('btn-ads'),
      punch: el('btn-punch'),
      down: el('down'),
      downBy: el('down-by'),
      downCount: el('down-count'),
      downGo: el('down-go'),
      say: el('say'),
      markers: el('markers'),
      diag: el('diag'),
    };
    this.debug = new URLSearchParams(location.search).get('debug') === '1';
    this.el.diag.hidden = !this.debug;
    this._boxes = [];
    this._hintTimer = 0;
    this.reset('pve');
  }

  /** Clean, and set out for one kind of match. */
  reset(mode) {
    this._shown = {};
    this.damageCount = 0;
    this._frame = 0;
    this.el.damage.style.borderWidth = '0';
    this.el.wave.hidden = mode !== 'pve';
    this.el.score.hidden = mode !== 'pvp';
    this.el.mates.replaceChildren();
    this.el.killfeed.replaceChildren();
    this.el.link.hidden = true;
    this.el.hint.hidden = true;
    this.stand();
  }

  show(on) {
    this.el.hud.hidden = !on;
  }

  /** Has this changed since it was last written? */
  _new(key, value) {
    if (this._shown[key] === value) return false;
    this._shown[key] = value;
    return true;
  }

  // ---------------------------------------------------------------- vitals

  setLife(hp, max) {
    if (!this._new('hp', hp)) return;
    const left = Math.max(0, hp);
    this.el.hp.textContent = String(left);
    this.el.life.style.setProperty('--lit', Math.ceil((left * LIFE_MARKS) / max));
    this.el.life.classList.toggle('low', hp < LOW_LIFE);
  }

  /**
   * The arrow round the count is the magazine: it runs down as you shoot and
   * goes round again as it loads. Nearly empty, the key turns the colour of
   * everything that wants pressing.
   *
   * @param {number} ammo @param {number} mag
   * @param {number} loading how far through a reload, 0 to 1; 1 when it is not
   */
  setShots(ammo, mag, loading) {
    const busy = loading < 1;
    const marks = Math.min(mag, SHOT_MARKS);
    const lit = busy ? Math.floor(loading * marks) : Math.ceil((ammo * marks) / mag);
    if (this._new('shots', busy ? '' : String(ammo))) this.el.shots.textContent = this._shown.shots;
    if (this._new('shotsLeft', Math.round((lit * 100) / marks))) {
      this.el.shotsLeft.setAttribute('stroke-dasharray', `${this._shown.shotsLeft} 100`);
    }
    // The last one always is, unless there never was more than one.
    const low = !busy && ammo <= Math.max(mag * LOW_SHOTS, mag > 1 ? 1 : 0);
    if (this._new('low', low)) this.el.reload.classList.toggle('low', low);
  }

  /** There is something within reach of a fist, or there is not. */
  setPunch(near) {
    if (this._new('punch', near)) this.el.punch.classList.toggle('near', near);
  }

  /** Some of it is back. */
  healed() {
    again(this.el.life);
  }

  /**
   * The sights went up or down.
   *
   * `available` is whether the camera can actually magnify. When it cannot,
   * the button still works — the weapon still comes up to the eye and the
   * shot is still steadier — but it stops claiming a magnification it is not
   * delivering, and says so once. A control that looks like it did nothing is
   * worse than one that explains itself.
   */
  setAds(on, available) {
    if (on && !available && !this._warnedNoZoom) {
      this._warnedNoZoom = true;
      this.hint('Sem zoom nesta câmera: a mira só firma', 3200);
    }
  }

  /** What the button promises, once the camera has said what it can do. */
  setZoom(factor) {
    this.el.ads.firstElementChild.textContent = factor > 1.05
      ? `${factor.toFixed(1).replace('.', ',')}×` : 'Mira';
  }

  // ---------------------------------------------------------------- panels

  setWave(n) {
    if (!this._new('wave', n)) return;
    this.el.waveN.textContent = String(n);
    again(this.el.wave);
  }

  /**
   * The top three. If you are not one of them the third line is you, with
   * your own place on it: with eight people in the room the board is as tall
   * as it is with three, and you are always on it.
   */
  setScore(players, meId) {
    const list = ranked([...players.values()].filter((p) => p.playing));
    const key = list.map((p) => `${p.id}:${p.kills}:${p.deaths}:${p.name}`).join('|');
    if (!this._new('score', key)) return;
    if (list.length < 2) {
      const li = document.createElement('li');
      li.className = 'alone';
      li.textContent = 'Esperando alguém entrar';
      this.el.score.replaceChildren(li);
      return;
    }
    const mine = list.findIndex((p) => p.id === meId);
    const rows = list.slice(0, 3).map((p, i) => [i, p]);
    if (mine > 2) rows[2] = [mine, list[mine]];
    this.el.score.replaceChildren(...rows.map(([i, p]) => scoreRow(i + 1, p.name, p.kills, p.id === meId)));
  }

  /** Who is in it with you, and how much life each of them has. */
  setMates(list) {
    const marks = (p) => (p.alive ? Math.ceil((Math.max(0, p.hp) * LIFE_MARKS) / CONFIG.player.maxHp) : 0);
    if (!this._new('mates', list.map((p) => `${p.id}:${p.name}:${marks(p)}:${p.alive}`).join('|'))) return;
    this.el.mates.replaceChildren(...list.map((p) => {
      const li = document.createElement('li');
      li.className = 'plate';
      const name = document.createElement('span');
      name.textContent = p.name;
      const life = document.createElement('i');
      life.style.setProperty('--lit', marks(p));
      life.setAttribute('role', 'img');
      life.setAttribute('aria-label', p.alive ? `${p.hp} de vida` : 'no chão');
      li.classList.toggle('low', p.hp < LOW_LIFE);
      li.append(name, life);
      return li;
    }));
  }

  // ---------------------------------------------------------------- events

  /**
   * DOOM's P_DamageMobj adds the damage to a running count capped at 100, and
   * P_PlayerThink drains one a tic; ST_doPaletteStuff reads eight levels of
   * red off it. The count and the levels are those. What they drive is a
   * frame round the edge of the screen, as thick as the level, and never the
   * whole field: a chaingun lands seven times a second, and a full screen
   * changing at that rate is exactly what triggers a photosensitive seizure.
   */
  tookDamage(amount) {
    this.damageCount = Math.min(100, this.damageCount + (amount || 10));
  }

  drainDamage(dt) {
    if (!this.damageCount && !this._frame) return;
    this.damageCount = Math.max(0, this.damageCount - dt * 35);
    const level = this.damageCount ? Math.min(8, (Math.ceil(this.damageCount) + 7) >> 3) : 0;
    if (level === this._frame) return;
    this._frame = level;
    this.el.damage.style.borderWidth = `${level * 2.5}px`;
  }

  /** @param {string} text @param {boolean} [mine] you are in it */
  killfeed(text, mine = false) {
    const div = document.createElement('div');
    div.className = mine ? 'plate me' : 'plate';
    div.textContent = text;
    this.el.killfeed.prepend(div);
    // Two lines, and gone in three seconds. Everyone is in the same room: it
    // is repeating something the player already saw and heard.
    while (this.el.killfeed.children.length > 2) this.el.killfeed.lastChild.remove();
    setTimeout(() => div.remove(), 3000);
  }

  /** One line for a moment. Empty takes down whatever is there. */
  hint(text, ms = 2600) {
    this.el.hint.textContent = text;
    this.el.hint.hidden = !text;
    clearTimeout(this._hintTimer);
    if (text) this._hintTimer = setTimeout(() => { this.el.hint.hidden = true; }, ms);
  }

  // ------------------------------------------------------------------ down

  /** On the floor. `by` is who did it. */
  fall(by) {
    this.el.down.hidden = false;
    this.el.down.disabled = true;
    this.el.downBy.replaceChildren(...(by ? [Object.assign(document.createElement('b'), { textContent: by }), ' derrubou você'] : ['Você caiu']));
    this.el.downCount.hidden = false;
    this.el.downGo.hidden = true;
    this._shown.count = null;
    /** For whoever has the screen read out: said once, with the first count. */
    this._who = by ? `${by} derrubou você. ` : '';
    // The blood says it from here on.
    this.damageCount = 0;
    this.hint('');
    document.body.classList.add('down');
  }

  /** On the floor, and somebody can still do something about it.
   *  @param {string[]} by who is left */
  drop(by) {
    const [who] = by;
    const how = by.length === 1 ? `Você volta se ${who} limpar a onda` : 'Você volta quando a onda acabar';
    this.el.fallen.lastElementChild.textContent = by.length ? how : 'A onda venceu';
    this.el.fallen.hidden = false;
    this.damageCount = 0;
    this.hint('');
    document.body.classList.add('down');
  }

  /** How long is left, in milliseconds. At zero the screen starts to answer. */
  countDown(ms) {
    const n = Math.ceil(ms / 1000);
    if (!this._new('count', n)) return;
    if (n > 0) {
      this.el.downCount.textContent = String(n);
      if (n === 5 || n === 3) this.el.say.textContent = `${this._who}Você volta em ${n} segundos`;
      this._who = '';
      return;
    }
    this.el.downCount.hidden = true;
    this.el.downGo.hidden = false;
    this.el.down.disabled = false;
    this.el.say.textContent = 'Toque na tela para voltar';
    this.el.down.focus({ preventScroll: true });
  }

  stand() {
    this.el.down.hidden = true;
    this.el.fallen.hidden = true;
    document.body.classList.remove('down');
    this.el.say.textContent = '';
  }

  // ------------------------------------------------------------------ link

  /**
   * How the match itself is doing, and only when something is wrong. The
   * numbers behind it are for ?debug=1: a player can do nothing with a ping.
   *
   * @param {object} s
   * @param {boolean} s.online  there is a line to the server, or none is needed
   * @param {number} s.ping     milliseconds
   * @param {number|null} s.scan readings of the camera a second; null when
   *   nobody is being looked for
   */
  setLink({ online, ping, fps, scan }) {
    // Slow for five seconds on end, and not for one bad reading of it.
    this._laggy = ping > SLOW_PING_MS ? (this._laggy || 0) + 1 : 0;
    let text = '';
    if (!online) text = 'Sem conexão. Tentando de novo…';
    else if (!this.el.down.hidden) text = ''; // it can wait till you are up
    else if (scan === 0) text = 'Ligando o leitor de pessoas…';
    else if (scan < 0) text = 'Sem o leitor de pessoas. Recarregue a página.';
    else if (this._laggy >= 10) text = 'Conexão lenta';
    if (this.debug) text += ` ${fps} fps, ${ping} ms${scan === null ? '' : `, ${scan} Hz`}`;
    if (!this._new('link', text)) return;
    this.el.link.textContent = text;
    this.el.link.hidden = !text;
  }

  // ---------------------------------------------------------------- targets

  /**
   * Debug readout: every stage where a detected body can be dropped, plus the
   * two time limits. Lets a phone that never finds a target say which filter
   * is eating it, instead of failing silently.
   */
  updateDiag(tracker, aim, turnedAwayDeg) {
    if (!this.debug) return;
    const st = tracker.stats;
    const age = Math.round(tracker.age());
    const max = Math.round(tracker.maxAge());
    const text = [
      `motor     ${tracker.backend}`,
      `leitura   ${tracker.rate} Hz   ${Math.round(tracker.lastMs)} ms`,
      `idade     ${age} / ${max} ms${age > max ? '   VELHA' : ''}`,
      `vistos    ${st.raw}`,
      `pequenos  ${st.tooSmall}`,
      `validos   ${st.ok}`,
      `girou     ${turnedAwayDeg === null ? '-' : `${turnedAwayDeg.toFixed(0)} graus`}`,
      `alvo      ${aim ? `${aim.zone}, ${Math.round(aim.box.turned)} graus` : 'nenhum'}`,
    ].join('\n');
    if (this._new('diag', text)) this.el.diag.textContent = text;
  }

  /**
   * Debug overlay: the exact shapes the hit test uses.
   *
   * Capsules for the limbs, a circle for the head, each drawn at its real
   * radius plus the aim tolerance. Generated from the same body object
   * resolveHit() is given, so the overlay cannot drift from the rule — an
   * overlay that disagrees with the test is worse than no overlay.
   */
  updateTargets(tracker, aim, vetoed, drift) {
    if (!this.debug) return;
    const stale = tracker.age() > tracker.maxAge();
    const people = stale ? [] : tracker.people;
    const dx = drift ? drift.dx : 0;
    const dy = drift ? drift.dy : 0;

    while (this._boxes.length < people.length) {
      const el = document.createElementNS(SVG_NS, 'svg');
      el.setAttribute('class', 'lock');
      this.el.markers.appendChild(el);
      this._boxes.push(el);
    }

    for (let i = 0; i < this._boxes.length; i++) {
      const el = this._boxes[i];
      const body = people[i];
      if (!body) {
        if (el.style.display !== 'none') el.style.display = 'none';
        continue;
      }
      el.style.display = '';
      el.classList.toggle('picked', !!aim && body === aim.box);
      el.classList.toggle('vetoed', !!vetoed);
      paintBody(el, body, aimPadPx(body, false), dx, dy);
    }
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Draw one body as capsules plus a head circle, in viewport coordinates. */
function paintBody(svg, body, pad, dx, dy) {
  const want = body.capsules.length + (body.head ? 1 : 0);
  while (svg.childNodes.length < want) {
    svg.appendChild(document.createElementNS(SVG_NS, 'path'));
  }
  while (svg.childNodes.length > want) svg.removeChild(svg.lastChild);

  let i = 0;
  for (const c of body.capsules) {
    const node = svg.childNodes[i++];
    node.setAttribute('class', 'limb ' + c.zone);
    node.setAttribute('d', capsulePath(
      c.ax + dx, c.ay + dy, c.bx + dx, c.by + dy, c.r + pad,
    ));
  }
  if (body.head) {
    const node = svg.childNodes[i];
    node.setAttribute('class', 'limb head');
    const h = body.head;
    // Same ellipse, same half-tolerance and same neck cut the test applies.
    const hp = pad * HEAD_PAD;
    const rx = (h.rx || h.r) + hp;
    const ry = (h.ry || h.r) + hp;
    const cx = h.x + dx;
    const cy = h.y + dy;
    node.setAttribute('d',
      `M ${(cx - rx).toFixed(1)} ${cy.toFixed(1)}`
      + ` a ${rx.toFixed(1)} ${ry.toFixed(1)} 0 1 0 ${(rx * 2).toFixed(1)} 0`
      + ` a ${rx.toFixed(1)} ${ry.toFixed(1)} 0 1 0 ${(-rx * 2).toFixed(1)} 0 Z`);
    if (h.maxY !== undefined) {
      const bottom = h.maxY + dy;
      node.style.clipPath = `inset(0 0 ${Math.max(0, cy + ry - bottom).toFixed(1)}px 0)`;
    }
  }
}

/** A capsule: the stadium shape swept by a circle of radius r from a to b. */
function capsulePath(ax, ay, bx, by, r) {
  const vx = bx - ax;
  const vy = by - ay;
  const len = Math.hypot(vx, vy) || 1;
  const nx = (-vy / len) * r;
  const ny = (vx / len) * r;
  return `M ${(ax + nx).toFixed(1)} ${(ay + ny).toFixed(1)}`
    + ` L ${(bx + nx).toFixed(1)} ${(by + ny).toFixed(1)}`
    + ` A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 0 ${(bx - nx).toFixed(1)} ${(by - ny).toFixed(1)}`
    + ` L ${(ax - nx).toFixed(1)} ${(ay - ny).toFixed(1)}`
    + ` A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 0 ${(ax + nx).toFixed(1)} ${(ay + ny).toFixed(1)} Z`;
}
