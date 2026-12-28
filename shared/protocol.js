// Wire protocol. Keys are short because snapshots go out tickRate times per second.
export const C2S = {
  JOIN: 'j',      // { t, name }
  INPUT: 'i',     // { t, h (compass heading, degrees) }
  FIRE: 'f',      // { t, hit, z (body zone), d (decimetres), a (aimed) }
  RELOAD: 'r',    // { t }
  RESPAWN: 'R',   // { t }  the player pressed the come-back button
  PONG: 'p',      // { t, c (client stamp) }
};

export const S2C = {
  WELCOME: 'w',   // { t, id, now, cfg, you, players }
  SNAPSHOT: 's',  // { t, now, p: [[id, hp, flags, kills], ...] }
  JOINED: 'J',    // { t, player }
  LEFT: 'L',      // { t, id }
  HIT: 'H',       // { t, by, on, dmg, n (projeteis que acertaram), hp, zone, kill, heading }
  DIED: 'D',      // { t, id, by, canRespawnAt, killerName, victimName }
  SPAWN: 'R',     // { t, id, hp }
  AMMO: 'A',      // { t, ammo, reloadingUntil }
  NOHIT: 'N',     // { t, why }  the shot was discarded, and for what reason
  PING: 'P',      // { t, s (server stamp), rtt }
};

export const FLAG = {
  ALIVE: 1,
  RELOADING: 2,
};
