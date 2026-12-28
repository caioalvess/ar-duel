// The start flow, in DOOM's menu.
//
// Three steps — title, name, weapon — because they are three decisions and
// DOOM never put two on one screen. A stack of items and nothing else: no
// chips, no cards of chrome, nothing that needs explaining.
//
// DOOM marks the current item with a skull, and that is not copied here. A
// skull cursor answers "which row will Enter press", which is a question a
// keyboard has and a thumb does not — you press the thing you touch. On a
// phone it was decoration pretending to be state.
//
// What is NOT from DOOM is the weapon cards. DOOM never let you choose a
// weapon before a level — you found them on the floor. But this game has
// four and you carry one for the whole match, so the choice has to be made
// somewhere and it has to show what it is between. The cards are built out
// of DOOM's own parts: the weapon's ready sprite, the console font, and the
// slider from the options menu.

import { CONFIG } from '../../shared/config.js';
import { DOOM_WEAPONS } from './doom-weapon.js';
import { loadFont, setDoomText, doomText, foldToDoom, fitScale } from './doom-text.js';
import { Fire } from './fire.js';

const GUNS = CONFIG.weapons;


const TIC_MS = 1000 / 35;
const DEG = 180 / Math.PI;

// ------------------------------------------------------------------ metrics

/**
 * The share of a cone of spread that lands inside a half-angle.
 *
 * DOOM aims each pellet with `(P_Random() - P_Random())` scaled by the
 * weapon's spread, and the difference of two uniforms is a triangle peaked
 * at zero. So the fraction within ±h of centre has a closed form, and there
 * is no reason to roll dice in a menu: the numbers on the cards are exact,
 * and they come from the same table the server shoots with.
 */
const withinCone = (spread, half) =>
  (half >= spread ? 1 : 1 - ((spread - half) / spread) ** 2);

/** What a shot is worth, on average, at this range. */
function damageAt(gun, distM) {
  const half = Math.atan2(CONFIG.bodyHalfWidthM, Math.max(0.6, distM)) * DEG;
  const hits = gun.pellets === 1 ? 1 : Math.max(1, gun.pellets * withinCone(gun.spreadDeg, half));
  // The weapon's own table, falling back to the bullet. DOOM does not use
  // one formula: a bullet is 5/10/15, the plasma ball rolls 5 to 40 and the
  // chainsaw 2 to 20. Reading the default for everybody put 10 on the
  // plasma's card when it is really 23 — a card that lies about the thing
  // it exists to compare.
  const d = gun.damage || CONFIG.doomDamage;
  const perHit = d.unit * (d.steps + 1) / 2;
  return hits * perHit;
}

/**
 * The four numbers on a card, each as a value and a 0..1 bar.
 *
 * Normalised across the arsenal rather than against an absolute ceiling, so
 * a full bar means "most of any gun here" — which is the only comparison a
 * player can act on while choosing between exactly these four.
 */
/**
 * What each weapon eats.
 *
 * DOOM's own ammunition taxonomy, and here it doubles as the colour system:
 * bullets are amber, shells are hellfire, cells are plasma blue and the
 * chainsaw — which spends nothing — is the one green thing in the arsenal.
 */
const AMMO = {
  pistol: 'balas',
  chaingun: 'balas',
  shotgun: 'cartuchos',
  ssg: 'cartuchos',
  plasma: 'celulas',
  chainsaw: 'combustivel',
};

export function weaponStats() {
  const raw = Object.keys(DOOM_WEAPONS).map((k) => {
    const g = GUNS[k] || GUNS.pistol;
    return {
      key: k,
      melee: !!g.melee,
      infinite: !!g.infiniteAmmo,
      // A melee weapon is compared at the only distance it works at.
      dano: damageAt(g, g.melee ? (g.rangeM || 1.8) : 5),
      cadencia: 1000 / (g.fireTics * TIC_MS),
      // How much of its close-range bite survives to ten metres. A single
      // bullet keeps all of it; a spread of twenty pellets keeps a quarter.
      //
      // A chainsaw keeps none, and the formula would have said it keeps all
      // of it — a full bar on the one weapon in the list that cannot reach
      // across a room. Melee reports its actual reach instead, measured
      // against the ten metres the others are judged over.
      alcance: g.melee ? (g.rangeM || 1.8) / 10 : damageAt(g, 10) / damageAt(g, 2),
      pente: g.mag,
    };
  });

  const top = (f) => Math.max(...raw.map((r) => r[f]));
  const tops = {
    dano: top('dano'),
    cadencia: top('cadencia'),
    alcance: top('alcance'),
    pente: top('pente'),
  };

  const out = {};
  for (const r of raw) {
    out[r.key] = [
      { label: 'DANO', shown: Math.round(r.dano), bar: r.dano / tops.dano },
      { label: 'TIRO/S', shown: r.cadencia.toFixed(1).replace('.', ','), bar: r.cadencia / tops.cadencia },
      {
        label: 'ALCANCE',
        shown: r.melee ? (r.alcance * 10).toFixed(1).replace('.', ',') + 'M' : Math.round(r.alcance * 100) + '%',
        bar: r.alcance / tops.alcance,
      },
      {
        label: 'PENTE',
        // A full bar and no number: infinite ammo really is the most of it
        // there is, and a zero would read as empty.
        shown: r.infinite ? 'INF' : String(r.pente),
        bar: r.infinite ? 1 : r.pente / tops.pente,
      },
    ];
  }
  return out;
}

// -------------------------------------------------------------------- parts

/**
 * DOOM's options slider, read-only.
 *
 * Marked as an image and not a slider, because it shows a value and does
 * not take one — calling it a slider would promise a screen reader an
 * interaction that is not there.
 */
function therm(label, shown, bar) {
  const row = document.createElement('div');
  row.className = 'stat';

  // System type, not the WAD font. STBAR's own labels — AMMO, HEALTH,
  // ARMOR — are stamped into the plate rather than set in the menu font,
  // and that is the right call for the same reason here: the menu font is
  // seven pixels tall at scale 1 and has no lowercase, which is fine for a
  // heading you read once and poor for four labels you compare.
  const name = document.createElement('span');
  name.className = 'stat-name';
  name.setAttribute('aria-hidden', 'true');
  name.textContent = label;

  const track = document.createElement('span');
  track.className = 'therm';
  track.setAttribute('role', 'img');
  track.setAttribute('aria-label', label + ' ' + shown);
  const fill = document.createElement('i');
  fill.className = 'fill';
  fill.style.width = Math.round(Math.min(1, Math.max(0, bar)) * 100) + '%';
  track.append(fill);

  const val = document.createElement('span');
  val.className = 'stat-val';
  val.setAttribute('aria-hidden', 'true');
  val.append(doomText(shown, 1));

  row.append(name, track, val);
  return row;
}

// --------------------------------------------------------------------- menu

/**
 * Wire the three steps.
 *
 * `onStart` is called with the chosen name and weapon when the player
 * commits. Everything before that is local: nothing touches the camera, the
 * sensors or the socket until the last button, so backing out of the flow
 * costs nothing and asks for no permissions.
 */
export async function buildMenu({ onStart, initialWeapon, initialName }) {
  await loadFont();

  const steps = {
    title: document.getElementById('step-title'),
    name: document.getElementById('step-name'),
    mode: document.getElementById('step-mode'),
    gun: document.getElementById('step-gun'),
  };
  const root = document.getElementById('start');

  const fire = new Fire(document.getElementById('menu-fire'));

  let opened = false;
  const show = (which) => {
    // Idempotent, so stepping between pages costs nothing — and so that
    // coming back to the menu after a match relights it without main.js
    // needing to know the fire exists.
    fire.start();
    for (const [k, el] of Object.entries(steps)) el.hidden = k !== which;
    root.dataset.step = which;
    // Focus the first control on the new step. Without this, a keyboard or
    // screen-reader user who presses JOGAR lands nowhere: the old step is
    // gone, focus falls back to <body>, and the next Tab starts from the
    // top of the document.
    //
    // Not on the very first paint, though: nobody has pressed anything yet,
    // and grabbing focus before the first interaction puts a ring on a
    // button the player never chose and scrolls some browsers to it.
    if (opened) {
      steps[which].querySelector('button, input:not(.visually-hidden)')
        ?.focus({ preventScroll: true });
    }
    opened = true;
    // Now that the step is laid out, its cards have a width to fit to. The
    // page carrying the current choice opens, not always the first: coming
    // back to the menu should show you what you are holding.
    if (which === 'gun') {
      fitCardNames();
      // Without animating: the step just appeared, and sliding in from
      // wherever the track was last reads as a glitch rather than a move.
      select(index, false);
    }
  };

  // Everything with a data-doom attribute gets its lettering from the WAD,
  // at the biggest whole scale that still fits across. data-scale is the
  // size it would like; the screen decides whether it can have it.
  const letter = () => {
    // Measured against the step's own width, not the element's parent.
    // A menu item's parent is an <li> that shrinks to fit the text already
    // in it, so measuring that fed the previous scale back into the next
    // one and every label collapsed to the smallest size in one pass. And a
    // hidden step measures zero, which did the same thing to every label on
    // a step the player had not reached yet.
    const max = parseInt(getComputedStyle(root).getPropertyValue('--step-max'), 10) || 560;
    const room = Math.min(root.clientWidth, max) - 32;
    // Not the weapon names: they carry data-doom too, but they are fitted
    // to their own card by fitCardNames, and re-letting this pass have them
    // would measure them against the whole step and overflow the card
    // again on the first rotation.
    for (const el of document.querySelectorAll('[data-doom]:not(.gun-name)')) {
      const want = Number(el.dataset.scale || 2);
      setDoomText(el, el.dataset.doom, fitScale(el.dataset.doom, room, want));
    }
  };
  letter();
  // Turning the phone changes how much room there is, and a title measured
  // in portrait overflows the moment it goes landscape.
  window.addEventListener('resize', () => { letter(); fitCardNames?.(); });

  for (const b of document.querySelectorAll('[data-go]')) {
    b.addEventListener('click', () => show(b.dataset.go));
  }

  // ---- the mode. Picking one IS the continue: there is nothing else on
  // the step to decide, so asking for a second press would be a press for
  // its own sake.
  let mode = 'pvp';
  try {
    mode = localStorage.getItem('ar-duel.mode') === 'pve' ? 'pve' : 'pvp';
  } catch {
    /* private mode */
  }
  for (const b of document.querySelectorAll('[data-mode]')) {
    b.addEventListener('click', () => {
      mode = b.dataset.mode;
      try {
        localStorage.setItem('ar-duel.mode', mode);
      } catch {
        /* private mode: the choice holds for this round only */
      }
      show('gun');
    });
  }

  // ---- step 2: the name
  const input = document.getElementById('name-input');
  const render = document.getElementById('name-render');
  input.value = initialName || '';

  const paint = () => {
    // The field is a real <input>, invisible but focused and typed into;
    // this is its reflection in DOOM's letters, with the blinking underscore
    // the original uses for save-game names. Driving a drawn caret off a
    // real input is the only way to get the look without losing the mobile
    // keyboard, autocomplete, or the ability to paste.
    render.replaceChildren(doomText(foldToDoom(input.value), 3));
    const caret = document.createElement('i');
    caret.className = 'caret';
    render.append(caret);
  };
  input.addEventListener('input', paint);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); show('gun'); }
  });
  render.addEventListener('click', () => input.focus());
  input.addEventListener('focus', () => render.classList.add('typing'));
  input.addEventListener('blur', () => render.classList.remove('typing'));
  paint();

  // ---- step 3: the weapon
  const cards = document.getElementById('gun-cards');
  const stats = weaponStats();
  // Best effort: without it the cards still lay out correctly, they just
  // lose the intrinsic ratio hint.
  const sizes = await fetch('./assets/doom/offsets.json').then((r) => r.json()).catch(() => ({}));
  let chosen = DOOM_WEAPONS[initialWeapon] ? initialWeapon : Object.keys(DOOM_WEAPONS)[0];

  const built = [];
  for (const [key, spec] of Object.entries(DOOM_WEAPONS)) {
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'gun';
    radio.id = 'gun-' + key;
    radio.value = key;
    radio.checked = key === chosen;
    radio.className = 'visually-hidden';

    const label = document.createElement('label');
    label.className = 'gun-card' + (key === chosen ? ' on' : '');
    label.htmlFor = radio.id;
    // Drives the card's whole colour: the ring, the glow behind the weapon,
    // the name strip and every bar on it. See AMMO below for why.
    label.dataset.gun = key;

    const art = document.createElement('div');
    art.className = 'gun-art';
    const img = document.createElement('img');
    img.src = './assets/doom/' + spec.ready + '.png';
    img.alt = '';
    // The sprite's real pixel size, from the same offsets file the game
    // reads. The CSS box already fixes the layout so nothing can shift, but
    // stating the intrinsic size keeps the aspect ratio right before the
    // bytes land — and this fetch warms the cache for the match, where the
    // file is needed anyway.
    const dim = sizes[spec.ready];
    if (dim) { img.width = dim.w; img.height = dim.h; }
    art.append(img);

    const name = document.createElement('div');
    name.className = 'gun-name';
    name.setAttribute('aria-hidden', 'true');
    // Drawn at a scale that fits the card, which cannot be known until the
    // card is in the document and the grid has decided how wide it is. The
    // label is kept here so the second pass can redraw it without rebuilding
    // the card.
    name.dataset.doom = spec.label;

    // What it eats, in the colour that means it. This caption is what turns
    // the colour coding from decoration into a legend you never have to be
    // shown: once you have read CELULAS under the blue card, blue means
    // cells everywhere else on the screen.
    const ammo = document.createElement('div');
    ammo.className = 'gun-ammo';
    ammo.setAttribute('aria-hidden', 'true');
    ammo.textContent = AMMO[key] || '';

    const table = document.createElement('div');
    table.className = 'gun-stats';
    for (const s of stats[key]) table.append(therm(s.label, s.shown, s.bar));

    label.append(art, name, ammo, table);

    // The radio carries the whole card in words, so choosing by ear is the
    // same choice as choosing by eye.
    radio.setAttribute('aria-label',
      spec.label + ': ' + stats[key].map((s) => s.label + ' ' + s.shown).join(', '));

    built.push(radio, label);
  }
  cards.replaceChildren(...built);

  /**
   * Draw each weapon's name at the biggest whole scale its card can hold.
   *
   * Has to run after the cards are in the document: a card's width comes
   * from the layout, and none of it exists while the card is being built.
   * One scale for all of them, the largest the LONGEST name can hold —
   * fitting each on its own gave PISTOLA twice the size of ESPINGARDA
   * DUPLA next to it, which reads as a bug rather than as cards of a kind.
   */
  const fitCardNames = () => {
    const names = [...cards.querySelectorAll('.gun-name')];
    const room = (names[0]?.parentElement?.clientWidth || 0) - 16;
    if (room <= 0) return;
    const scale = Math.min(...names.map((el) => fitScale(el.dataset.doom, room, 2)));
    for (const el of names) el.replaceChildren(doomText(el.dataset.doom, scale));
  };


  // ---- carousel
  //
  // The cards sit in a row and the row slides. Whatever ends up in the
  // middle is what you are taking, which means the selection needs no
  // control of its own — no tick, no highlight to hunt for, nothing to
  // press before pressing play.
  const carousel = document.getElementById('gun-carousel');
  const dots = document.getElementById('gun-dots');
  const keys = Object.keys(DOOM_WEAPONS);
  let index = Math.max(0, keys.indexOf(chosen));
  let dragX = 0;

  /** The gap between cards, read from the stylesheet rather than repeated. */
  const gapPx = () => parseFloat(getComputedStyle(cards).gap) || 0;

  /** How far the track must slide to put card `i` under the middle. */
  const offsetFor = (i) => {
    const card = cards.querySelector('.gun-card');
    if (!card) return 0;
    // From the card's width and the index, not offsetLeft. offsetLeft is
    // measured against the nearest POSITIONED ancestor, and the track is
    // not positioned — so it was reporting distances from somewhere up in
    // the page and the centred card landed 68 pixels off centre.
    const w = card.offsetWidth;
    const pitch = w + gapPx();
    return carousel.clientWidth / 2 - (i * pitch + w / 2);
  };

  const place = (animate = true) => {
    cards.style.transition = animate ? '' : 'none';
    cards.style.transform = `translateX(${offsetFor(index) + dragX}px)`;
    if (!animate) {
      // Flush, or the next frame coalesces the two writes and animates
      // from wherever the track happened to be.
      void cards.offsetWidth;
      cards.style.transition = '';
    }
  };

  const select = (i, animate = true) => {
    index = Math.max(0, Math.min(keys.length - 1, i));
    chosen = keys[index];
    const radio = cards.querySelector(`#gun-${chosen}`);
    if (radio && !radio.checked) radio.checked = true;
    for (const [n, card] of [...cards.querySelectorAll('.gun-card')].entries()) {
      card.classList.toggle('on', n === index);
    }
    for (const [n, dot] of [...dots.children].entries()) {
      dot.classList.toggle('on', n === index);
    }
    try {
      localStorage.setItem('ar-duel.gun', chosen);
    } catch {
      /* private mode: the choice holds for this round only */
    }
    place(animate);
  };

  dots.replaceChildren(...keys.map(() => document.createElement('i')));

  // Dragging. Pointer events rather than touch, so a mouse on the desktop
  // drags the same way a thumb does and there is one code path.
  let startX = 0;
  let dragging = false;
  let moved = 0;

  carousel.addEventListener('pointerdown', (e) => {
    dragging = true;
    moved = 0;
    startX = e.clientX;
    dragX = 0;
    carousel.classList.add('dragging');
    carousel.setPointerCapture?.(e.pointerId);
  });

  carousel.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    dragX = e.clientX - startX;
    moved = Math.max(moved, Math.abs(dragX));
    place(false);
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    carousel.classList.remove('dragging');
    // Snap to whichever card is nearest the middle now. A card is one
    // step, so the distance dragged divided by a card's pitch is how many
    // steps the thumb asked for.
    const card = cards.querySelector('.gun-card');
    const pitch = card ? card.offsetWidth + gapPx() : 1;
    const steps = Math.round(-dragX / pitch);
    dragX = 0;
    select(index + steps);
  };

  carousel.addEventListener('pointerup', endDrag);
  carousel.addEventListener('pointercancel', endDrag);

  // A drag that ends over a card would otherwise also count as a click on
  // it, selecting whatever the finger happened to lift over.
  cards.addEventListener('click', (e) => {
    if (moved > 6) { e.preventDefault(); e.stopPropagation(); return; }
    const label = e.target.closest('.gun-card');
    if (!label) return;
    const i = [...cards.querySelectorAll('.gun-card')].indexOf(label);
    if (i >= 0 && i !== index) { e.preventDefault(); select(i); }
  }, true);

  // The radios stay the keyboard and screen-reader path: arrow keys move
  // within a radiogroup for free, and the carousel just follows.
  cards.addEventListener('change', (e) => {
    const i = keys.indexOf(e.target.value);
    if (i >= 0) select(i);
  });

  window.addEventListener('resize', () => place(false));

  document.getElementById('btn-start').addEventListener('click', () => {
    // Before onStart, not after: the match is about to want every frame,
    // and the menu has no business still painting into one.
    fire.stop();
    onStart({ name: input.value.trim(), weapon: chosen, mode });
  });

  show('title');

  return {
    show,
    get weapon() { return chosen; },
    get name() { return input.value.trim(); },
    get mode() { return mode; },
  };
}
