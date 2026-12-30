// What the phone remembers from one visit to the next: a name, a weapon and
// which hand. Private mode remembers nothing, and then it holds for as long as
// the page is open.

const HERE = 'pxl-duel.';

/** What the game was called at first. Whoever played it then loses nothing. */
const BEFORE = 'ar-duel.';

try {
  for (const old of Object.keys(localStorage).filter((key) => key.startsWith(BEFORE))) {
    const now = HERE + old.slice(BEFORE.length);
    if (localStorage.getItem(now) === null) localStorage.setItem(now, localStorage.getItem(old));
    localStorage.removeItem(old);
  }
} catch {
  /* private mode */
}

/** @param {() => Storage} where asked for each time: even that can be refused */
const shelf = (where) => ({
  keep(key, value) {
    try {
      where().setItem(HERE + key, value);
    } catch {
      /* private mode */
    }
  },
  /** @returns {string} empty when there is nothing */
  kept(key) {
    try {
      return where().getItem(HERE + key) || '';
    } catch {
      return '';
    }
  },
});

export const { keep, kept } = shelf(() => localStorage);

/** For as long as this page is open, however many times it is loaded. */
export const { keep: keepOpen, kept: keptOpen } = shelf(() => sessionStorage);
