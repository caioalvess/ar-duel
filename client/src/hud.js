import { Vector3 } from 'three';
import { CONFIG } from '/shared/config.js';
import { aimPadPx } from './hitbox.js';
import { doomText } from './doom-text.js';
import { CONFIG as CFG } from '/shared/config.js';

const HEAD_PAD = CFG.vision.headPadFactor;

const V = CONFIG.vision;

// DOM HUD. Text and bars only change when the underlying value changes, so a
// normal frame touches the DOM zero times; the only per-frame writes are the
// enemy markers, and those are transform-only.

const _v = new Vector3();

/**
 * Draw a number as DOOM drew it: one sprite per digit.
 *
 * The <img> elements are reused rather than rebuilt, because this runs on
 * every health and ammo change and replacing nodes would make the browser
 * re-fetch and re-decode sprites it already has.
 */
function digits(host, value, cache) {
  if (!host) return;
  const text = String(value);
  while (host.children.length > text.length) host.lastChild.remove();
  while (host.children.length < text.length) {
    const img = document.createElement('img');
    img.alt = '';
    host.append(img);
  }
  for (let i = 0; i < text.length; i++) {
    const want = `./assets/doom/hud/sttnum${text[i]}.png`;
    const img = host.children[i];
    if (img.dataset.d !== text[i]) {
      img.dataset.d = text[i];
      img.src = want;
    }
  }
}

export class Hud {
  constructor() {
    this.el = {
      hud: document.getElementById('hud'),
      hpDigits: document.getElementById('hp-digits'),
      ammoDigits: document.getElementById('ammo-digits'),
      ammo: document.getElementById('ammo'),

      crosshair: document.getElementById('crosshair'),
      hitmarker: document.getElementById('hitmarker'),
      damage: document.getElementById('damage-flash'),
      ads: document.getElementById('btn-ads'),
      adsZoom: document.getElementById('ads-zoom'),
      hurtDir: document.getElementById('hurt-dir'),
      scoreboard: document.getElementById('scoreboard'),
      killfeed: document.getElementById('killfeed'),
      markers: document.getElementById('markers'),
      dead: document.getElementById('dead-overlay'),
      deadBy: document.getElementById('dead-by'),
      respawn: document.getElementById('btn-respawn'),
      ping: document.getElementById('ping'),
      fps: document.getElementById('fps'),
      scan: document.getElementById('scan'),
      link: document.getElementById('link'),
      diag: document.getElementById('diag'),
      reloadBtn: document.getElementById('btn-reload'),
      toast: document.getElementById('toast'),
    };

    this._hp = -1;
    this._ammo = -1;
    this._magSize = 0;
    this._reloading = false;
    this._ping = -1;
    this._fps = -1;
    this._scoreKey = '';
    this._canRespawn = null;
    this._boxes = [];
    this.showBoxes = new URLSearchParams(location.search).get('debug') === '1';
    this._diagText = '';
    if (this.showBoxes) document.getElementById('diag').hidden = false;
    this._toastTimer = 0;
  }

  show() {
    this.el.hud.hidden = false;
  }

  // ---------------------------------------------------------------- vitals

  /**
   * Health, in DOOM's big red digits.
   *
   * The marine's face used to sit beside them, cycling five damage levels
   * plus a wince and a grin. It is the most recognisable thing on DOOM's
   * status bar and it still went, because this screen is mostly live camera
   * and the face was a second copy of a number that was already there.
   */
  setHealth(hp, max) {
    if (hp === this._hp) return;
    this._hp = hp;
    digits(this.el.hpDigits, Math.max(0, hp), this._digitCache);
  }

  setAmmo(cur, magSize, reloading) {
    if (cur !== this._ammo) {
      this._ammo = cur;
      digits(this.el.ammoDigits, Math.max(0, cur), this._digitCache);
      this.el.ammo.classList.toggle('empty', cur === 0);
    }
    if (reloading !== this._reloading) {
      this._reloading = reloading;
      this.el.ammo.classList.toggle('reloading', reloading);
      this.el.reloadBtn.classList.toggle('spin', reloading);
    }
  }

  /**
   * The sights went up or down.
   *
   * `available` is whether the camera can actually magnify. When it cannot,
   * the button still works — the weapon still drops out of the way, the
   * reticle still closes, the shot is still steadier — but it stops
   * claiming a magnification it is not delivering, and says so once. A
   * control that looks like it did nothing is worse than one that explains
   * itself.
   */
  setAds(on, available) {
    document.body.classList.toggle('ads', on);
    this.el.ads?.classList.toggle('no-zoom', !available);
    if (on && !available && !this._warnedNoZoom) {
      this._warnedNoZoom = true;
      this.toast('esta camera nao tem zoom: a mira firma, mas nao aproxima', 3200);
    }
  }

  /**
   * How far the sights have come up, 0 to 1, every frame.
   *
   * The reticle closes as the view magnifies, which is the one piece of
   * feedback that says the sights are UP rather than merely toggled.
   */
  setAdsAmount(t, factor) {
    const el = this.el.crosshair;
    if (el) el.style.setProperty('--ch-scale', (1 - t * 0.45).toFixed(3));

    const z = this.el.adsZoom;
    if (!z) return;
    // Redrawn only when the reading changes: this runs every frame, and
    // rebuilding a run of glyph elements sixty times a second to show the
    // same number is work for nothing.
    const text = factor > 1.05 ? factor.toFixed(1).replace('.', ',') + 'X' : '';
    if (text === this._zoomText) return;
    this._zoomText = text;
    z.replaceChildren(text ? doomText(text, 2) : document.createTextNode(''));
  }

  setStats(ping, fps, scanRate) {
    if (ping !== this._ping) {
      this._ping = ping;
      this.el.ping.textContent = ping + 'ms';
    }
    if (fps !== this._fps) {
      this._fps = fps;
      this.el.fps.textContent = fps + 'fps';
    }
    if (scanRate !== this._scan) {
      this._scan = scanRate;
      this.el.scan.textContent = scanRate + 'Hz';
      // No readings at all means the camera is not being analysed, which the
      // player needs to know: nothing they shoot will ever register.
      this.el.scan.classList.toggle('bad', !scanRate);
    }

    // These numbers are only worth screen space when one of them is bad.
    // Shown permanently they are the brightest thing on a HUD that is mostly
    // live video, and the player can do nothing with them in a good round.
    const sick = !scanRate || ping > 180 || (fps > 0 && fps < 24);
    const show = this.showBoxes || sick;
    if (show !== this._linkShown) {
      this._linkShown = show;
      this.el.link.hidden = !show;
    }
  }

  setScoreboard(players, meId) {
    // Alone in the room there is no score to compare, so the board is simply
    // not drawn. One fewer thing between the player and the person they are
    // trying to shoot.
    const list = players.size < 2
      ? []
      : [...players.values()].sort((a, b) => (b.kills || 0) - (a.kills || 0)).slice(0, 6);
    const key = list.map((p) => `${p.id}:${p.kills || 0}:${p.name}`).join('|');
    if (key === this._scoreKey) return;
    this._scoreKey = key;
    this.el.scoreboard.replaceChildren(...list.map((p) => {
      const li = document.createElement('li');
      if (p.id === meId) li.className = 'me';
      const name = document.createElement('span');
      name.textContent = p.name;
      const b = document.createElement('b');
      b.textContent = String(p.kills || 0);
      // Name first, kills hard against the right edge: the column of numbers
      // stays aligned however long the names are.
      li.append(name, b);
      return li;
    }));
  }

  // ---------------------------------------------------------------- events

  hitmarker(kind = '') {
    const h = this.el.hitmarker;
    h.classList.remove('show', 'head', 'kill');
    void h.offsetWidth; // restart the animation
    h.classList.add('show');
    if (kind) h.classList.add(kind);
  }

  crosshairKick() {
    const c = this.el.crosshair;
    c.classList.add('kick');
    requestAnimationFrame(() => c.classList.remove('kick'));
  }

  onTarget(yes) {
    this.el.crosshair.classList.toggle('on-target', yes);
  }

  /**
   * @param {number} [bearing] radians, 0 = straight ahead, positive = to the
   *   right. Omit when the source is unknown.
   */
  tookDamage(bearing, amount) {
    // The full-screen red flash is rate-limited, and the limit is a safety
    // requirement rather than a taste call. fireIntervalMs is 135, so a
    // player under sustained fire takes up to 7.4 hits a second; firing the
    // flash on every one of them puts a saturated-red full-field flash right
    // in the 3-60 Hz photosensitive-seizure band, whose peak sensitivity sits
    // at 15-20 Hz. WCAG 2.3.1 caps it at three per second and saturated red
    // is called out separately as the worst case. Two per second, and the
    // direction arc — which does not flash the whole field — still fires on
    // every hit, so no information is lost.
    // DOOM's P_DamageMobj: the damage is ADDED to a running count that is
    // capped at 100, and P_PlayerThink drains one per tic. ST_doPaletteStuff
    // then reads the count and picks a red palette, `(count+7)>>3` of eight.
    // Nothing here fires an animation; drainDamage below does the rest.
    this.damageCount = Math.min(100, (this.damageCount || 0) + (amount || 10));

    if (bearing === undefined) return;
    const h = this.el.hurtDir;
    // A custom property, not a transform: the arc is a conic gradient drawn
    // in polar coordinates, so the bearing is the gradient's start angle.
    // Conic 0deg already points up and grows clockwise, which is exactly how
    // bearing is defined, so the two map one to one.
    h.style.setProperty('--a', `${(bearing * 57.2958).toFixed(1)}deg`);
    h.classList.remove('show');
    void h.offsetWidth;
    h.classList.add('show');
  }

  /**
   * DOOM's red palette, drained a tic at a time.
   *
   * Called every frame. `damagecount` loses one per tic — 100 damage fades
   * over 100 tics, just under three seconds — and the eight palette steps
   * come straight out of ST_doPaletteStuff. Capped at the same .55 the
   * gradient was capped at, so a full count is as red as the old flash got
   * at its peak and arrives by swelling rather than by snapping on.
   */
  drainDamage(dt) {
    if (!this.damageCount) {
      if (this._redLevel) { this._redLevel = 0; this.el.damage.style.opacity = '0'; }
      return;
    }
    this.damageCount = Math.max(0, this.damageCount - dt * 35);
    const level = Math.min(8, (Math.ceil(this.damageCount) + 7) >> 3);
    if (level === this._redLevel) return;
    this._redLevel = level;
    this.el.damage.style.opacity = (level / 8).toFixed(3);
  }

  killfeed(text) {
    const div = document.createElement('div');
    div.textContent = text;
    this.el.killfeed.prepend(div);
    // Two lines, not four, and gone in under three seconds. Everyone is in
    // the same room: the feed is repeating something the player already saw
    // and heard, so it earns a glance, not a column.
    while (this.el.killfeed.children.length > 2) this.el.killfeed.lastChild.remove();
    setTimeout(() => div.remove(), 2800);
  }

  /** @param {boolean} canRespawn the lock has expired, the button is live */
  setDead(active, byName, canRespawn) {
    const shouldHide = !active;
    if (this.el.dead.hidden !== shouldHide) {
      this.el.dead.hidden = shouldHide;
      // The class is what hides the combat chrome; see body.dead in the CSS.
      document.body.classList.toggle('dead', active);
      if (active) this.el.deadBy.textContent = byName ? 'eliminado por ' + byName : 'eliminado';
    }
    if (!active) {
      this._canRespawn = null;
      return;
    }
    if (canRespawn !== this._canRespawn) {
      this._canRespawn = canRespawn;
      this.el.respawn.disabled = !canRespawn;
    }
  }

  toast(text, ms = 2600) {
    this.el.toast.textContent = text;
    this.el.toast.hidden = false;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.el.toast.hidden = true;
    }, ms);
  }

  // ---------------------------------------------------------------- targets

  /**
   * Debug readout: every stage where a detected body can be dropped, plus the
   * two time limits. Lets a phone that never finds a target say which filter
   * is eating it, instead of failing silently.
   */
  updateDiag(tracker, aim, turnedAwayDeg) {
    if (!this.showBoxes) return;
    const st = tracker.stats;
    const age = Math.round(tracker.age());
    const max = Math.round(tracker.maxAge());
    const text =
      `motor     ${tracker.backend}
`
      + `leitura   ${tracker.rate} Hz   ${Math.round(tracker.lastMs)} ms
`
      + `idade     ${age} / ${max} ms ${age > max ? '<em>VELHA</em>' : ''}
`
      + `vistos    ${st.raw}
`
      + `pequenos  ${st.tooSmall}
`

      + `validos   ${st.ok}
`
      + `girou     ${turnedAwayDeg === null ? '-' : turnedAwayDeg.toFixed(0) + ' graus'}
`
      + `alvo      ${aim ? '<b>' + aim.zone + '</b>' : '<em>nenhum</em>'}`;
    if (text !== this._diagText) {
      this._diagText = text;
      this.el.diag.innerHTML = text;
    }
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
    if (!this.showBoxes) return;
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
