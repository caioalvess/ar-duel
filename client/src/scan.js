import { CONFIG } from '/shared/config.js';
import { KINDS, likeness, unit } from './who.js';

// Recording somebody: a few looks at whoever is under the crosshair, all of
// them agreeing, come to one. It is what who.js compares everybody with
// afterwards, and what goes to the other phones: 512 numbers, and no picture.
//
// It wants all of them, feet and all. In a small room that may not be
// possible, and then from the waist up has to do.

const C = CONFIG.call;

/** 512 numbers as text, for the server: a byte each says as much. */
function pack(print) {
  let most = 0;
  for (const v of print) most = Math.max(most, Math.abs(v));
  const bytes = new Uint8Array(print.length);
  for (let i = 0; i < print.length; i++) bytes[i] = Math.round((print[i] / (most || 1)) * 127) & 0xff;
  return btoa(String.fromCharCode(...bytes));
}

/** And back. */
export function unpack(text) {
  if (!text) return null;
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  return unit(Float32Array.from(new Int8Array(bytes.buffer)));
}

export class Scan {
  constructor() {
    this.reset();
  }

  reset() {
    this.looks = [];
    this.talls = [];
    this.since = 0;
    this.at = 0;
    this.askedAt = -Infinity;
    /** What is in the way: '' for nothing, 'nobody' or 'feet'. */
    this.lacks = 'nobody';
  }

  /** How far it has got, 0 to 1: enough with their feet, or long enough without. */
  get done() {
    const all = this.looks.filter((l) => l.whole).length;
    const waited = this.since ? (this.at - this.since) / C.wholeMs : 0;
    return Math.min(1, Math.max(all / C.looks, Math.min(waited, this.looks.length / C.looks)));
  }

  /** Is it time for another look? See `printing` in people.js. */
  due(now) {
    if (now - this.askedAt < C.everyMs) return false;
    this.askedAt = now;
    return 'both';
  }

  /**
   * @param {object|null} body whoever is under the crosshair
   * @param {number|null} tall in heights of this phone
   * @returns {{whole: string, top: string, tall: number}|null} once it is done
   */
  feed(body, tall, now) {
    if (!body) {
      if (now - this.at > C.lostMs) this.reset();
      return null;
    }
    this.at = now;
    if (!this.since) this.since = now;
    if (tall) this.talls.push(tall);
    const { print } = body;
    if (!print?.top) return null;

    this.lacks = print.whole ? '' : 'feet';
    // Somebody else has walked in front, or they were let go of for another.
    if (this.looks.some((l) => likeness(l.top, print.top) < CONFIG.who.another)) this.looks = [];
    this.looks.push(print);
    if (this.done < 1) return null;

    const of = (kind) => {
      const all = this.looks.map((l) => l[kind]).filter(Boolean);
      // Their feet in one or two of them is luck, and may be somebody else's.
      if (all.length * 2 < C.looks) return '';
      const sum = new Float32Array(all[0].length);
      for (const p of all) for (let i = 0; i < p.length; i++) sum[i] += p[i];
      return pack(sum);
    };
    const talls = this.talls.sort((a, b) => a - b);
    const out = { ...Object.fromEntries(KINDS.map((k) => [k, of(k)])), tall: talls.length > 2 ? talls[talls.length >> 1] : 0 };
    this.reset();
    return out;
  }
}
