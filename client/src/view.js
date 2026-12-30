// What can be seen of the page, and the only place that knows.
//
// "How tall is the screen" has more than one answer on a phone, and they only
// agree on a desktop:
//
//   - `height: 100%` on a fixed layer is the LAYOUT viewport. WebKit promises
//     it is never smaller than what is showing. It may well be taller.
//   - window.innerHeight is what the browser's own bars leave showing.
//   - and in the `resize` that comes with turning the phone, either can still
//     be the wrong one. Chrome for iOS lays the page out under its bars and
//     then says how much of it they cover, so the right number turns up some
//     hundreds of milliseconds later, and no event says that it has. That is
//     WebKit 170595 and 267545, both open.
//
// The layers used to be as tall as the first and draw themselves by the
// second, asked once, a quarter of a second after the turn. Where the two part
// company the difference comes off the bottom of the screen, and the bottom of
// the screen is where the gun is: fifty pixels of bar over a phone lying down
// hide a third of every weapon, and all of the hands.
//
// So there is one measurement. It is taken again ten times a second, which is
// what it takes to notice a correction nobody announces, and every layer is
// given it in pixels rather than left to work it out.

const CHECK_MS = 100;

/**
 * How far down the screen the crosshair is, lying down. Upright it is the
 * middle.
 *
 * This is where DOOM has it: a view of 168 lines on a screen of 200, because
 * the status bar has the rest, and the middle of 168 is 84. There is no bar
 * here, but the room under the crosshair is still what decides how big a gun
 * can be drawn, and a phone lying down has none to spare: Safari keeps 110 of
 * an iPhone's 390 pixels for itself.
 */
const EYE_WIDE = 84 / 200;

/**
 * The rectangle that is showing, in CSS pixels of the page, and how far down
 * it the crosshair is. The gun and the HUD live in here. Read it, never write
 * it.
 */
export const view = { x: 0, y: 0, w: 0, h: 0, eye: 0 };

/**
 * And the rectangle the ROOM is drawn in: the camera, the monsters, the blood.
 *
 * A shot goes down the middle of the lens, so the crosshair has to be the
 * middle of the picture. When it is not the middle of the screen the picture
 * is taller than the screen, and what is over goes off the top. Everything
 * about aiming is measured from the middle of this, whichever way up the
 * phone is.
 */
export const stage = { w: 0, h: 0 };

const heard = new Set();
let told = '';

/**
 * Be told when the screen changes size.
 *
 * Moving is not that, and neither is a pinch: the layers are stretched to the
 * new rectangle by CSS, which keeps every one of them in proportion, and
 * drawing the lot again ten times a second would be felt in the fingers.
 */
export function onView(fn) {
  heard.add(fn);
}

export function measureView() {
  const vv = window.visualViewport;
  // The menu can be pinched larger, and what is left of that when the match
  // starts is a page bigger than its window. innerHeight stands for either
  // one, depending on the browser; visualViewport is always the window.
  // Unpinched it is the other way about: visualViewport also gives way to the
  // keyboard, and iOS 26 does not always take the keyboard back off it.
  const zoom = vv?.scale || 1;
  const pinched = zoom > 1.01;
  const w = pinched ? vv.width : window.innerWidth;
  const h = pinched ? vv.height : window.innerHeight;
  const x = vv?.offsetLeft || 0;
  const y = vv?.offsetTop || 0;

  // Halfway through a turn there can be no size at all.
  if (!(w > 0 && h > 0)) return;
  if (w === view.w && h === view.h && x === view.x && y === view.y) return;
  const eye = h * (w > h ? EYE_WIDE : 0.5);
  Object.assign(view, { x, y, w, h, eye });
  Object.assign(stage, { w, h: 2 * (h - eye) });

  const { style } = document.documentElement;
  style.setProperty('--view-x', `${x}px`);
  style.setProperty('--view-y', `${y}px`);
  style.setProperty('--view-w', `${w}px`);
  style.setProperty('--view-h', `${h}px`);
  style.setProperty('--eye', `${eye}px`);
  style.setProperty('--stage-y', `${y + h - stage.h}px`);
  style.setProperty('--stage-h', `${stage.h}px`);
  // The menu is as tall as the screen too, but it is the thing being pinched:
  // shrinking it to fit would undo the reason somebody did.
  if (!pinched) style.setProperty('--page-h', `${h}px`);

  const page = `${Math.round(w * (pinched ? zoom : 1))}x${Math.round(h * (pinched ? zoom : 1))}`;
  if (page === told) return;
  told = page;
  for (const fn of heard) fn();
}

measureView();
window.addEventListener('resize', measureView, { passive: true });
setInterval(measureView, CHECK_MS);
