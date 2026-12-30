// A canvas that is only painted when the picture on it would change.
//
// The gun is on a canvas as big as the screen, and it used to be wiped and
// drawn again sixty times a second, in the very same place, for as long as
// nobody was shooting. A phone pays for that twice: once to paint it, and
// once more to put the layer back together with the camera behind it. All it
// got for it was warm.
//
// So nothing is painted as it is drawn. Every stroke is written down first,
// and at the end of the frame the list is read against the one that is on the
// canvas already. The same strokes are the same picture, and it is left alone.
// Nobody has to remember what the picture depends on, which is the way this
// kind of saving usually goes wrong.

import { keep } from './ink.js';

/** What can be done on one, and what can be set: the parts that get used. */
const DO = [
  'save', 'restore', 'translate', 'scale', 'beginPath', 'moveTo', 'lineTo', 'arc', 'stroke', 'fillRect', 'drawImage',
];
const SET = ['fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'globalAlpha', 'imageSmoothingEnabled'];

/**
 * Painted again after this long whatever the list says. A phone that is short
 * of memory can take a picture away without a word, and this is how long
 * anybody would have to go without a gun.
 */
const TRUST_MS = 1000;

export class Sheet {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.real = canvas.getContext('2d');
    this.list = [];
    this.shown = [];
    this.at = -Infinity;
    keep(canvas, () => this.forget());
  }

  /** What is on the canvas is not to be relied on any more. */
  forget() {
    this.at = -Infinity;
  }

  /** Start on a frame. */
  begin() {
    this.list.length = 0;
  }

  /** That was all of it. @param {number} now in milliseconds */
  end(now) {
    const { list, shown, real, canvas } = this;
    if (now - this.at < TRUST_MS && list.length === shown.length && list.every((v, i) => v === shown[i])) return;
    real.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < list.length;) {
      const [name, count] = [list[i], list[i + 1]];
      if (count < 0) real[name] = list[i + 2];
      else real[name](...list.slice(i + 2, i + 2 + count));
      i += 2 + Math.abs(count);
    }
    this.list = shown;
    this.shown = list;
    this.at = now;
  }
}

for (const name of DO) {
  Sheet.prototype[name] = function write(...what) {
    this.list.push(name, what.length, ...what);
  };
}
for (const name of SET) {
  Object.defineProperty(Sheet.prototype, name, {
    set(what) { this.list.push(name, -1, what); },
  });
}
