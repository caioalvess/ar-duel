// Every sound is synthesised once into an AudioBuffer at unlock time, then
// replayed through a throwaway BufferSource. No files to download, no decode
// hitch on the first shot, and firing is a handful of microseconds.

/**
 * tanh transfer curve. Quiet samples get roughly `drive` times louder, loud
 * ones bend smoothly into the ceiling rather than wrapping around.
 */
function saturationCurve(drive, n = 2048) {
  const curve = new Float32Array(n);
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(drive * x) / norm;
  }
  return curve;
}

/** What there is before any recording has come down: a name, how long, and how. */
const SYNTH = [
  ['shot', 0.26, (t, d) => {
    const crack = (Math.random() * 2 - 1) * Math.exp(-t * 58);
    const body = Math.sin(2 * Math.PI * (190 - 120 * t / d) * t) * Math.exp(-t * 26);
    const tail = (Math.random() * 2 - 1) * Math.exp(-t * 9) * 0.22;
    return crack * 0.95 + body * 0.6 + tail;
  }],
  ['hit', 0.09, (t) => Math.sin(2 * Math.PI * 1500 * t) * Math.exp(-t * 70) * 0.85],
  ['head', 0.14, (t) => {
    const a = Math.sin(2 * Math.PI * 2100 * t) * Math.exp(-t * 48);
    const b = Math.sin(2 * Math.PI * 3100 * t) * Math.exp(-t * 60);
    return (a + b) * 0.62;
  }],
  ['kill', 0.4, (t) => {
    const f = 420 + 520 * Math.min(1, t * 7);
    return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 7) * 0.6;
  }],
  ['hurt', 0.3, (t) => {
    const thud = Math.sin(2 * Math.PI * (120 - 70 * t) * t) * Math.exp(-t * 14);
    const grit = (Math.random() * 2 - 1) * Math.exp(-t * 34) * 0.35;
    return (thud + grit) * 0.95;
  }],
  ['spawn', 0.34, (t) => Math.sin(2 * Math.PI * (180 + 420 * t) * t) * Math.exp(-t * 6) * 0.5],
  ['die', 0.6, (t) => {
    const f = 320 * Math.exp(-t * 2.4);
    return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 3.6) * 0.65;
  }],
];

export class Sfx {
  constructor() {
    this.ctx = null;
    this.buffers = {};
    /** Every recording that has been asked for, by file: each comes down once. */
    this.files = new Map();
    /** Which file each name is meant to be, by the last one to say so. */
    this.wanted = {};
    this.master = null;
    this.enabled = true;
    /** What is sounding on each channel, oldest first. */
    this.channels = new Map();
    this.loops = new WeakMap();
  }

  /** Must run inside a user gesture. */
  unlock() {
    this.open();
    this.wake();
  }

  /**
   * Everything but the sound itself, which waits for `unlock`. Opening an
   * output takes a phone a good part of the time a shot is on the screen, so
   * it is done before anybody shoots.
   */
  open() {
    if (this.ctx || !this.enabled) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) {
      this.enabled = false;
      return;
    }
    this.ctx = new AC({ latencyHint: 'interactive' });

    // Phone speakers are small and this is played out in the open, so loudness
    // matters more than headroom.
    //
    // A compressor is the wrong tool here: WebAudio's has no make-up gain, so
    // it only ever turns things down — measured, it bought 0.1 dB. Soft
    // saturation does the opposite: it lifts everything quiet toward the
    // ceiling and rounds off the peaks instead of clipping them, which is how
    // a gunshot gets loud on a phone speaker without turning to buzz.
    // Measured on the gunshot: drive 5 with no oversampling gives +7.6 dB of
    // RMS at a peak of exactly 1.0. Oversampling sounds cleaner in theory but
    // its interpolation overshoots past 1.0, and the output gain needed to pull
    // that back costs more than the aliasing was worth (+3.7 dB instead).
    this.shaper = this.ctx.createWaveShaper();
    this.shaper.curve = saturationCurve(5);
    this.shaper.oversample = 'none';
    this.shaper.connect(this.ctx.destination);

    this.master = this.ctx.createGain();
    this.master.gain.value = 1.0;
    this.master.connect(this.shaper);
    this._build();
  }

  /**
   * Going again, if it was stopped. A call, the lock screen or another app
   * takes the sound away from an iPhone's page and does not give it back by
   * itself, and calls that a state of its own: `interrupted`.
   */
  wake() {
    if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => { /* wants a finger */ });
  }

  /** Whatever has not been recorded over yet: see `loadDoom`. */
  _build() {
    const sr = this.ctx.sampleRate;
    for (const [name, seconds, fn] of SYNTH) {
      if (!this.buffers[name]) this.buffers[name] = this._render(seconds, fn, sr);
    }
  }

  _render(seconds, fn, sr) {
    const n = Math.floor(seconds * sr);
    const buf = this.ctx.createBuffer(1, n, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < n; i++) {
      const v = fn(i / sr, seconds);
      data[i] = v > 1 ? 1 : v < -1 ? -1 : v;
    }
    return buf;
  }

  /**
   * Swap the synthesised bank for DOOM's own sounds.
   *
   * The names the game calls stay the same — `shot`, `hurt`, `spawn` — so
   * nothing else has to know. What changes is what comes out: Freedoom's
   * WAVs, BSD licensed, recorded for the 1993 soundscape this game is now
   * wearing. They are 11 KB each, which is less than the synthesiser's code.
   *
   * Best-effort per file: a sound that fails to load leaves the generated one
   * in place rather than leaving silence where a gunshot was.
   *
   * It does not wait for a finger. Playing needs one, decoding does not, and
   * the very first tap in the game is a shot.
   */
  async loadDoom(map) {
    if (!this.decoder) return;
    await Promise.all(Object.entries(map).map(async ([name, file]) => {
      this.wanted[name] = file;
      try {
        const recording = await this.recording(file);
        // Another weapon was asked for since, and this name is its now.
        if (this.wanted[name] === file) this.buffers[name] = recording;
      } catch (e) {
        console.warn('som nao carregou:', file, e.message);
      }
    }));
  }

  /** One file, fetched and decoded the first time and kept from then on. */
  recording(file) {
    let it = this.files.get(file);
    if (!it) {
      it = (async () => {
        const res = await fetch(`./assets/sfx/${file}.wav`);
        if (!res.ok) throw new Error(res.status);
        return this.decoder.decodeAudioData(await res.arrayBuffer());
      })();
      this.files.set(file, it);
      it.catch(() => this.files.delete(file));
    }
    return it;
  }

  /** Something to decode with, before there is anything to play on. */
  get decoder() {
    if (this.ctx) return this.ctx;
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (Offline) this._deaf ||= new Offline(1, 1, 44100);
    return this._deaf;
  }

  /**
   * @param {string} name
   * @param {object} [opt] volume 0..1, rate playback rate, pan -1..1
   * @param {string} [opt.channel] whoever is making the noise. S_StartSound
   *   opens with `S_StopSound(origin)`: a thing makes one sound at a time,
   *   and a new one ends the last. Without that, a held chaingun was four
   *   gunshots deep and plasma fifteen, all going into a saturating output
   *   stage, and came out as mush instead of as a gun.
   * @param {number} [opt.voices] how many may overlap on that channel
   * @param {number} [opt.delay] when to start, in milliseconds from now
   * @param {number} [opt.until] and when to be cut short, from now too
   */
  play(name, opt = {}) {
    if (!this.enabled || !this.ctx) return;
    const buf = this.buffers[name];
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opt.rate ?? (1 + (Math.random() - 0.5) * 0.06);
    this._start(src, opt);
  }

  /**
   * The first `seconds` of a sound, round and round, until its channel is
   * taken or stopped. DOOM's chainsaw idles by restarting SAWIDL every
   * eight tics; restarting it on a frame clock would land up to a frame
   * late each time, and a motor that hiccups is the one thing you hear.
   */
  loop(name, opt = {}) {
    if (!this.enabled || !this.ctx) return;
    const buf = this.buffers[name];
    if (!buf) return;
    let ring = this.loops.get(buf);
    if (!ring) {
      const sr = buf.sampleRate;
      const n = Math.min(buf.length, Math.round(opt.seconds * sr));
      const fade = Math.min(Math.round(0.008 * sr), buf.length - n);
      ring = this.ctx.createBuffer(1, n, sr);
      const from = buf.getChannelData(0);
      const to = ring.getChannelData(0);
      for (let i = 0; i < n; i++) {
        // What would have come next, faded into the start, so the seam is
        // the sound carrying on rather than a click.
        const k = i < fade ? i / fade : 1;
        to[i] = from[i] * k + (k < 1 ? from[n + i] * (1 - k) : 0);
      }
      this.loops.set(buf, ring);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = ring;
    src.loop = true;
    this._start(src, opt);
  }

  /**
   * Several sounds in a row on one channel, all of them set going now. Each
   * ends the one before, as if they were started one at a time; but they are
   * on the sound card's clock, and nothing the page does in the meantime can
   * make one late or leave it out.
   *
   * @param {{at: number, sound: string}[]} list in order, `at` in milliseconds
   */
  run(list, channel) {
    this.stop(channel);
    list.forEach(({ at, sound }, i) => {
      this.play(sound, { channel, voices: list.length, rate: 1, delay: at, until: list[i + 1]?.at });
    });
  }

  /** Silence a channel. */
  stop(channel) {
    for (const v of this.channels.get(channel) || []) this._cut(v);
    this.channels.delete(channel);
  }

  /** Only what would go on for ever. A shot is let ring. */
  hush(channel) {
    const live = this.channels.get(channel);
    if (!live) return;
    for (const v of live.filter((o) => o.src.loop)) {
      this._cut(v);
      live.splice(live.indexOf(v), 1);
    }
  }

  /** Off in a few milliseconds: stopping a waveform dead is a click. */
  _cut({ src, gain }) {
    const t = this.ctx.currentTime;
    gain.gain.setValueAtTime(gain.gain.value, t);
    gain.gain.linearRampToValueAtTime(0, t + 0.006);
    src.stop(t + 0.01);
  }

  _start(src, opt) {
    const now = this.ctx.currentTime;
    let node = src;
    if (opt.channel || (opt.volume !== undefined && opt.volume !== 1)) {
      const g = this.ctx.createGain();
      g.gain.value = opt.volume ?? 1;
      if (opt.until !== undefined) {
        g.gain.setValueAtTime(g.gain.value, now + opt.until / 1000);
        g.gain.linearRampToValueAtTime(0, now + opt.until / 1000 + 0.006);
      }
      node.connect(g);
      node = g;
    }
    if (opt.channel) {
      const live = this.channels.get(opt.channel) || [];
      while (live.length >= (opt.voices || 1)) this._cut(live.shift());
      const voice = { src, gain: node };
      live.push(voice);
      this.channels.set(opt.channel, live);
      src.onended = () => {
        const at = live.indexOf(voice);
        if (at >= 0) live.splice(at, 1);
      };
    }
    if (opt.pan !== undefined && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, opt.pan));
      node.connect(p);
      node = p;
    }
    node.connect(this.master);
    src.start(opt.delay ? now + opt.delay / 1000 : 0);
    if (opt.until !== undefined) src.stop(now + opt.until / 1000 + 0.01);
  }
}
