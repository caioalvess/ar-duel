// Wire protocol. Keys are short because snapshots go out tickRate times per second.
//
// Being in the room and being in the match are two things. You are in the
// room from the moment you open the duel, where everybody can see who has
// turned up; you are in the match from the moment you press to go in, and
// only then can anybody shoot you. Each phone goes in by itself, because each
// phone has to be asked for its own camera.
//
// A phone that answers a message loses its line, and so does one that walks
// out of the Wi-Fi. The server hands every phone a key of its own, and a phone
// that opens the line with it (/ws?k=...) is given back the score it had.
export const C2S = {
  JOIN: 'j',      // { t, name }  into the room, or a new name for somebody in it
  ENTER: 'e',     // { t, w (weapon) }  into the match
  LEAVE: 'x',     // { t }  out of the match and back to the room
  INPUT: 'i',     // { t, h (compass heading, degrees) }
  FIRE: 'f',      // { t, hit, z (body zone), d (decimetres), a (aimed), f (which way they face) }
  RELOAD: 'r',    // { t }
  RESPAWN: 'R',   // { t }  the screen was touched once the time was up
  PONG: 'p',      // { t, c (client stamp) }
};

export const S2C = {
  WELCOME: 'w',   // { t, id, key, now, cfg, you, players }
  SNAPSHOT: 's',  // { t, now, p: [[id, hp, flags, kills, deaths], ...] }
  PLAYER: 'J',    // { t, player }  somebody is new here, or something about them is
  LEFT: 'L',      // { t, id }
  HIT: 'H',       // { t, by, on, dmg, n (projectiles that landed), hp, zone, kill, heading }
  DIED: 'D',      // { t, id, by, respawnIn, killerName, victimName }
  SPAWN: 'R',     // { t, id, hp }
  AMMO: 'A',      // { t, ammo, reloadIn (milliseconds left, 0 for not reloading) }
  NOHIT: 'N',     // { t, why }  the shot was discarded, and for what reason
  PING: 'P',      // { t, s (server stamp), rtt }
};

/** Why a line was closed: the same key has just opened another one. */
export const REPLACED = 4001;

export const FLAG = {
  ALIVE: 1,
  RELOADING: 2,
  PLAYING: 4,
};
