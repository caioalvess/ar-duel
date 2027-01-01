import { S2C } from '../shared/protocol.js';

/** For whoever comes in without typing one. The number is the seat they took. */
export const nameFor = (slot) => `Jogador ${slot + 1}`;

let nextId = 1;

/**
 * Somewhere with a line to several phones: who is there, what they are called,
 * and how to tell them things. What they are there for is somebody else's
 * business: see room.js and squad.js.
 */
export class Hall {
  /** @param {string} name @param {number} seats how many there is room for */
  constructor(name, seats) {
    this.name = name;
    this.seats = seats;
    this.players = new Map();
    this.bySlot = new Map();
    this.pingTimer = setInterval(() => this.sendPings(), 1000);
  }

  get size() {
    return this.players.size;
  }

  nextId() {
    return nextId++;
  }

  /** The player with this key, if they are still here as far as we can tell. */
  holds(key) {
    for (const p of this.players.values()) if (p.key === key) return p;
    return null;
  }

  /** The lowest seat nobody is in. */
  freeSlot() {
    for (let i = 0; i < this.seats; i++) if (!this.bySlot.has(i)) return i;
    return 0;
  }

  /** @returns {boolean} whether that is a new name for them */
  rename(p, asked) {
    const name = String(asked || '').trim().slice(0, 14) || nameFor(p.slot);
    const other = name !== p.name;
    p.name = name;
    return other;
  }

  heardBack(p, stamp) {
    const rtt = Date.now() - (stamp || 0);
    if (rtt >= 0 && rtt < 2000) p.rtt = p.rtt * 0.7 + rtt * 0.3;
  }

  sendPings() {
    const now = Date.now();
    for (const p of this.players.values()) {
      this.send(p, { t: S2C.PING, s: now, rtt: Math.round(p.rtt) });
    }
  }

  send(p, obj) {
    if (!p.ws || p.ws.readyState !== 1) return;
    p.ws.send(JSON.stringify(obj));
  }

  broadcast(obj, exceptId = 0) {
    const data = JSON.stringify(obj);
    for (const p of this.players.values()) {
      if (p.id === exceptId || !p.ws || p.ws.readyState !== 1) continue;
      p.ws.send(data);
    }
  }
}
