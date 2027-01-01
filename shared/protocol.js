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
//
// Between the room and the match there is the call. Everybody has the camera on
// by then, each phone is told whom to point at, and what it makes of them goes
// round to the others: from then on they all know who is who. Once nobody is
// left to be recorded it counts down, and it starts for all of them at once.
export const C2S = {
  JOIN: 'j',      // { t, name }  into the room, or a new name for somebody in it
  ENTER: 'e',     // { t, w (weapon) }  into the match
  LEAVE: 'x',     // { t }  out of the match, or of the call, and back to the room
  CALL: 'c',      // { t }  ready to be recorded, and to record
  SIGN: 's',      // { t, of (whom, or 0 for somebody who is not playing), whole, top }
  SKIP: 'k',      // { t, of }  that one goes in without being recorded
  START: 'g',     // { t }  with whoever there is, or however alike they are
  AGAIN: 'a',     // { t }  everybody to be recorded again
  BUSY: 'b',      // { t, on }  recording somebody who is not playing: wait for me
  INPUT: 'i',     // { t, h (compass heading, degrees), u (tilt, degrees up) }
  FIRE: 'f',      // { t, v (the player it was aimed at, if any), z (body zone), d (decimetres), a (aimed), o (others it gets to) }
  PUNCH: 'u',     // { t, v (whoever it was at), z (body zone), d (decimetres) }  only when there is somebody
  RELOAD: 'r',    // { t }
  RESPAWN: 'R',   // { t }  the screen was touched once the time was up
  PONG: 'p',      // { t, c (client stamp) }

  // Against the monsters together. JOIN, CALL, ENTER, LEAVE, INPUT and PONG are
  // the same there; in INPUT, `h` is a way in the squad's own room and `v` half
  // of how wide the phone sees, both in degrees.
  MARK: 'm',      // { t }  the portal has a place in this phone's room
  CLAIM: 'h',     // { t, m: [[monster, damage], ...], f (it was a fist) }
  HURT: 'o',      // { t, d (damage), m (the monster, if it was one that flew at you) }
  PAUSE: 'z',     // { t, on }  for everybody
};

// `o` is for the two that do not stop at one: [[id, decimetres], ...], from where
// it goes off, or from the gun for the one that sweeps. `d` is then how far off
// that is, whether or not there was anybody there.

export const S2C = {
  WELCOME: 'w',   // { t, id, key, now, cfg, you, players }
  SNAPSHOT: 's',  // { t, now, p: [[id, hp, flags, kills, deaths, heading, tilt], ...] }
  PLAYER: 'J',    // { t, player }  somebody is new here, or something about them is
  LEFT: 'L',      // { t, id }
  HIT: 'H',       // { t, by, on, dmg, n (projectiles that landed), hp, zone, kill, heading, boom (it went off), fist (it was one) }
  DIED: 'D',      // { t, id, by, respawnIn, killerName, victimName }
  SPAWN: 'R',     // { t, id, hp }
  AMMO: 'A',      // { t, ammo, reloadIn (milliseconds left, 0 for not reloading) }
  NOHIT: 'N',     // { t, why }  the shot was discarded, and for what reason
  CALL: 'C',      // { t, stage, aim (whom to point at, or 0), alike ([id, id] or null), in (milliseconds) }
  SIGNS: 'G',     // { t, signs: { id: { whole, top } }, out: [{ whole, top }] }
  PING: 'P',      // { t, s (server stamp), rtt }

  // WELCOME, PLAYER, LEFT and PING are the same against the monsters.
  SQUAD: 'q',     // { t, stage, in (milliseconds), at: { h, x, z } (where you stand),
                  //   paused (whoever did it, or 0), wave, rest (it is over), open (the portal is) }
  TICK: 'T',      // { t, n (its own clock), m: [see `rowOf` in server/squad.js], e: [events] }
  OVER: 'O',      // { t, wave, kills: { id: how many } }
};

/**
 * What happens in a TICK, each as [which, ...what comes with it]. All of it goes
 * in the one message, in the order it happened, so that nobody is told of a
 * monster's death before the monster.
 */
export const NEWS = {
  WAVE: 'wave',   // number: it begins, and the portal opens
  SHUT: 'shut',   // the portal closes
  SAY: 'say',     // sound, whose phone it is for
  THROW: 'throw', // monster, whom at
  RUSH: 'rush',   // monster, whom at
  KILL: 'kill',   // monster, by whom
  LIFE: 'life',   // player, what they have left, the monster that did it or 0
  DOWN: 'down',   // player
  UP: 'up',       // player, what they are back with
  LOOT: 'loot',   // x, z: the wave is over, and that is where the last one fell
};

/** How far the call has got. */
export const STAGE = {
  SIGN: 'sign',   // somebody has yet to be recorded
  MARK: 'mark',   // or, against the monsters, to say where the portal goes
  WAIT: 'wait',   // somebody has yet to come, or to finish
  ALIKE: 'alike', // two of them are hard to tell apart
  COUNT: 'count', // it starts in `in` milliseconds
  GO: 'go',       // it has started
};

/** Why a line was closed: the same key has just opened another one. */
export const REPLACED = 4001;

export const FLAG = {
  ALIVE: 1,
  RELOADING: 2,
  PLAYING: 4,
};
