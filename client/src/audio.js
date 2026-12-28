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

export class Sfx {
  constructor() {
    this.ctx = null;
    this.buffers = {};
    this.master = null;
    this.enabled = true;
  }

  /** Must run inside a user gesture. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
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
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  _build() {
    const sr = this.ctx.sampleRate;
    this.buffers.shot = this._render(0.26, (t, d) => {
      const crack = (Math.random() * 2 - 1) * Math.exp(-t * 58);
      const body = Math.sin(2 * Math.PI * (190 - 120 * t / d) * t) * Math.exp(-t * 26);
      const tail = (Math.random() * 2 - 1) * Math.exp(-t * 9) * 0.22;
      return (crack * 0.95 + body * 0.6 + tail) * 1.0;
    }, sr);

    this.buffers.hit = this._render(0.09, (t) => {
      const click = Math.sin(2 * Math.PI * 1500 * t) * Math.exp(-t * 70);
      return click * 0.85;
    }, sr);

    this.buffers.head = this._render(0.14, (t) => {
      const a = Math.sin(2 * Math.PI * 2100 * t) * Math.exp(-t * 48);
      const b = Math.sin(2 * Math.PI * 3100 * t) * Math.exp(-t * 60);
      return (a + b) * 0.62;
    }, sr);

    this.buffers.kill = this._render(0.4, (t) => {
      const f = 420 + 520 * Math.min(1, t * 7);
      return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 7) * 0.6;
    }, sr);

    this.buffers.hurt = this._render(0.3, (t) => {
      const thud = Math.sin(2 * Math.PI * (120 - 70 * t) * t) * Math.exp(-t * 14);
      const grit = (Math.random() * 2 - 1) * Math.exp(-t * 34) * 0.35;
      return (thud + grit) * 0.95;
    }, sr);

    this.buffers.reload = this._render(0.1, (t) => {
      const k = (Math.random() * 2 - 1) * Math.exp(-t * 90);
      const m = Math.sin(2 * Math.PI * 320 * t) * Math.exp(-t * 55);
      return (k * 0.6 + m * 0.4) * 0.9;
    }, sr);

    this.buffers.empty = this._render(0.07, (t) => {
      const k = (Math.random() * 2 - 1) * Math.exp(-t * 130);
      return k * 0.6;
    }, sr);

    this.buffers.spawn = this._render(0.34, (t) => {
      const f = 180 + 420 * t;
      return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 6) * 0.5;
    }, sr);

    this.buffers.die = this._render(0.6, (t) => {
      const f = 320 * Math.exp(-t * 2.4);
      return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 3.6) * 0.65;
    }, sr);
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
   * The names the game calls stay the same — `shot`, `hurt`, `empty` — so
   * nothing else has to know. What changes is what comes out: Freedoom's
   * WAVs, BSD licensed, recorded for the 1993 soundscape this game is now
   * wearing. They are 11 KB each, which is less than the synthesiser's code.
   *
   * Decoding is best-effort per file: a sound that fails to load leaves the
   * generated one in place rather than leaving silence where a gunshot was.
   */
  async loadDoom(map) {
    if (!this.ctx) return;
    await Promise.all(Object.entries(map).map(async ([name, file]) => {
      try {
        const res = await fetch(`./assets/sfx/${file}.wav`);
        if (!res.ok) throw new Error(res.status);
        this.buffers[name] = await this.ctx.decodeAudioData(await res.arrayBuffer());
      } catch (e) {
        console.warn('som nao carregou:', file, e.message);
      }
    }));
  }

  /**
   * @param {string} name
   * @param {object} [opt] volume 0..1, rate playback rate, pan -1..1
   */
  play(name, opt = {}) {
    if (!this.enabled || !this.ctx) return;
    const buf = this.buffers[name];
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opt.rate ?? (1 + (Math.random() - 0.5) * 0.06);

    let node = src;
    if (opt.volume !== undefined && opt.volume !== 1) {
      const g = this.ctx.createGain();
      g.gain.value = opt.volume;
      node.connect(g);
      node = g;
    }
    if (opt.pan !== undefined && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, opt.pan));
      node.connect(p);
      node = p;
    }
    node.connect(this.master);
    src.start();
  }
}
