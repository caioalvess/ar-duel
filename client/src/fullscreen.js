// The whole screen, for whoever came in through a browser.
//
// Lying down, Safari keeps 110 of an iPhone's 390 pixels for its own bars. An
// Android gives them up when a page asks. An iPhone does not let a page ask:
// there the only way is the icon on the Home Screen, and nothing but a person
// can put it there. So one button does whichever of the two there is, and
// where there is neither it is not shown.

const el = (id) => document.getElementById(id);
const root = document.documentElement;
/** Opened from its icon, or with the whole screen already asked for. */
const bare = matchMedia('(display-mode: standalone), (display-mode: fullscreen)');

/**
 * @returns {''|'ask'|'more'|'page'|'share'|'chrome'} what there is to do here:
 *   ask for it, or show where the first tap goes, which Safari has moved twice
 */
export function wayIn(ua = navigator.userAgent) {
  if (navigator.standalone || bare.matches) return '';
  if (document.fullscreenEnabled && root.requestFullscreen) return 'ask';
  if (!/iPhone|iPod/.test(ua)) return '';
  if (/CriOS/.test(ua)) return 'chrome';
  // The version of iOS in there has said 18 ever since. Safari's own is true.
  // Without one this is a page inside some other app, which has no such menu.
  const safari = Number(/Version\/(\d+)[\d.]* .*Safari/.exec(ua)?.[1]);
  if (!safari) return '';
  if (safari < 26) return 'share';
  return safari === 26 ? 'more' : 'page';
}

export function offerFullScreen() {
  const button = el('home-full');
  const sheet = el('full');

  const look = () => {
    const way = wayIn();
    button.hidden = !way;
    button.setAttribute('aria-haspopup', way === 'ask' ? 'false' : 'dialog');
    if (way) sheet.dataset.way = way;
    else if (sheet.open) sheet.close();
  };

  button.addEventListener('click', () => {
    if (wayIn() !== 'ask') sheet.showModal();
    // Turned down, it is still a game with a bar over it.
    else root.requestFullscreen({ navigationUI: 'hide' }).catch((err) => console.info(err));
  });
  el('full-close').addEventListener('click', () => sheet.close());
  // Anywhere that is not the sheet of paper.
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
  bare.addEventListener('change', look);
  document.addEventListener('fullscreenchange', look);
  look();
}
