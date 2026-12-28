import { CONFIG } from '/shared/config.js';
import { BoxSmoother, iou } from './smooth.js';
import { buildBody, bodyHeight } from './body.js';
import { Ambient } from './ambient.js';

// Continuous body tracking against the camera feed.
//
// The whole frame goes to the model, letterboxed into a square — never cropped.
//
// Cropping a square out of the middle was the original approach and it was
// wrong on a phone. Held upright the camera gives 1080x1920, so the square
// crop kept only y=420..1500: forty-four per cent of the height thrown away.
// Anyone standing close lost their head and feet, the detector saw a floating
// torso, and the body zones derived from that box pointed at the wrong parts.
//
// Letterboxing is done here rather than left to the model because we need to
// know the exact padding to map boxes back to the screen. Scaling straight to
// the model's own 320x320 input also keeps the transfer tiny.

const V = CONFIG.vision;

export class PeopleTracker {
  constructor(video) {
    this.video = video;
    this.worker = null;
    this.running = false;
    this.ready = false;
    this.inFlight = false;
    this.seq = 0;

    /** Latest reading. Boxes are in screen pixels. */
    this.people = [];
    this.at = 0;
    this.lastMs = 0;
    this.rate = 0;
    this.backend = '?';   // which model/delegate pair actually loaded
    this._ticks = 0;
    this._rateAt = 0;

    this.scale = 1;      // camera px -> CSS px
    this._fit = 1;       // camera px -> model px
    this._padX = 0;
    this._padY = 0;
    this.originX = 0;
    this.originY = 0;

    this.periodMs = 200; // measured gap between readings, smoothed
    this._lastAt = 0;

    /** Counts for the debug overlay. */
    this.stats = { raw: 0, tooSmall: 0, ok: 0 };

    // One smoother per tracked body. Pairing is by overlap and is used ONLY to
    // decide which filter continues — a box that pairs with nothing is still
    // reported, raw. Nothing here may ever reject a detection; an earlier
    // version used matching as a filter and that broke the game on a slow phone.
    this._tracks = [];

    /** Where the camera was pointing when the current reading was captured. */
    this.poseAtRead = null;
    /** Supplied by the game: the current aim direction. */
    this.getPose = null;

    /** Average colour of what the camera sees; lights the weapon. */
    this.ambient = new Ambient();

    this.onError = () => {};
    this.onReady = () => {};
  }

  static supported() {
    return typeof Worker !== 'undefined' && typeof createImageBitmap === 'function';
  }

  start() {
    if (this.running) return true;
    if (!PeopleTracker.supported()) {
      this.onError('este navegador nao suporta a leitura da camera');
      return false;
    }
    this.worker = new Worker(new URL('./detector.worker.js', import.meta.url));
    this.worker.onmessage = (e) => this._onMessage(e.data);
    this.worker.onerror = (e) => {
      this.onError('falha no leitor: ' + e.message);
      this.stop();
    };
    this.running = true;
    this._pump();
    return true;
  }

  stop() {
    this.running = false;
    this.worker?.terminate();
    this.worker = null;
  }

  // ---------------------------------------------------------------- capture

  async _pump() {
    if (!this.running || this.inFlight) return;

    const v = this.video;
    const vw = v.videoWidth;
    const vh = v.videoHeight;
    if (!vw || !vh || !this.ready) {
      setTimeout(() => this._pump(), 150);
      return;
    }

    if (!this._canvas) {
      this._canvas = new OffscreenCanvas(V.inputPx, V.inputPx);
      this._ctx = this._canvas.getContext('2d', { alpha: false });
    }

    // Fit the whole frame inside the square, centred, letterboxed.
    const fit = Math.min(V.inputPx / vw, V.inputPx / vh);
    const dw = vw * fit;
    const dh = vh * fit;
    const dx = (V.inputPx - dw) / 2;
    const dy = (V.inputPx - dh) / 2;

    const ctx = this._ctx;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, V.inputPx, V.inputPx);
    ctx.drawImage(v, 0, 0, vw, vh, dx, dy, dw, dh);

    this._fit = fit;
    this._padX = dx;
    this._padY = dy;
    this._measure(vw, vh);

    this.inFlight = true;
    const at = performance.now();
    // Must happen before the transfer: transferToImageBitmap empties the
    // canvas, so afterwards there is nothing left to average.
    this.ambient.sample(this._canvas, dx, dy, dw, dh, at);
    const bitmap = this._canvas.transferToImageBitmap();

    this._poseAtCapture = this.getPose ? this.getPose() : null;
    this.worker.postMessage(
      { type: 'frame', bitmap, size: V.inputPx, seq: ++this.seq, at },
      [bitmap],
    );
  }

  /** How camera pixels map onto CSS pixels under object-fit: cover. */
  _measure(vw, vh) {
    const sw = window.innerWidth;
    const sh = window.innerHeight;
    const scale = Math.max(sw / vw, sh / vh);
    this.scale = scale;
    this.originX = (sw - vw * scale) / 2;
    this.originY = (sh - vh * scale) / 2;
  }

  _onMessage(msg) {
    if (msg.type === 'ready') {
      this.ready = true;
      this.backend = msg.backend || '?';
      this.onReady();
      this._pump();
      return;
    }
    if (msg.type === 'error') {
      this.onError(msg.message);
      return;
    }

    this.inFlight = false;
    if (!this.running) return;

    if (msg.type === 'bodies') {
      this.lastMs = msg.ms;
      this.at = msg.at;
      this.poseAtRead = this._poseAtCapture;

      // Boxes come back in letterboxed-square pixels. Undo the padding and the
      // fit, then apply the object-fit: cover mapping, so the HUD and the aim
      // test both work in plain screen pixels.
      const s = this.scale / this._fit;
      const ox = this.originX - (this._padX * this.scale) / this._fit;
      const oy = this.originY - (this._padY * this.scale) / this._fit;
      // Measure how fast this device actually is, so the staleness limit can
      // follow it instead of a number tuned on a different machine.
      if (this._lastAt) {
        const gap = msg.at - this._lastAt;
        if (gap > 0 && gap < 2000) this.periodMs += (gap - this.periodMs) * 0.3;
      }
      this._lastAt = msg.at;

      const st = this.stats;
      st.raw = msg.bodies.length;
      st.tooSmall = 0;

      this.people = [];
      for (const lm of msg.bodies) {
        // Landmarks come in frame pixels; lift them straight to screen pixels
        // so everything downstream works in one coordinate system.
        const pts = lm.map((q) => ({ x: ox + q.x * s, y: oy + q.y * s, v: q.v }));
        const body = buildBody(pts);
        if (!body) continue;
        if (bodyHeight(body) < V.minHeightPx) {
          st.tooSmall++;
          continue;
        }
        this.people.push(body);
      }
      this.people = this._smooth(this.people, msg.at);
      st.ok = this.people.length;

      this._ticks++;
      const now = performance.now();
      if (now - this._rateAt >= 1000) {
        this.rate = Math.round((this._ticks * 1000) / (now - this._rateAt));
        this._ticks = 0;
        this._rateAt = now;
      }
    }

    const wait = Math.max(0, V.minIntervalMs - (performance.now() - this.at));
    if (wait > 1) setTimeout(() => this._pump(), wait);
    else this._pump();
  }

  /**
   * Carry each body's filter forward between reads, so a still person stops
   * wobbling without a walking one lagging behind.
   */
  _smooth(bodies, at) {
    const free = this._tracks.slice();
    const kept = [];

    for (const body of bodies) {
      let best = -1;
      let bestIoU = V.trackIoU;
      for (let i = 0; i < free.length; i++) {
        if (!free[i]) continue;
        const o = iou(body.box, free[i].last);
        if (o > bestIoU) {
          bestIoU = o;
          best = i;
        }
      }
      const track = best >= 0 ? free[best] : { smoother: new BoxSmoother(), last: body.box };
      if (best >= 0) free[best] = null;

      // Smooth the bounding box, then move the whole body by the same
      // correction. Filtering 33 points independently would let the skeleton
      // come apart; this keeps the pose rigid and only steadies where it sits.
      const sb = track.smoother.apply(body.box, at);
      const dx = sb.x - body.box.x;
      const dy = sb.y - body.box.y;
      if (dx || dy) {
        for (const c of body.capsules) {
          c.ax += dx; c.ay += dy; c.bx += dx; c.by += dy;
        }
        if (body.head) {
          body.head.x += dx;
          body.head.y += dy;
          // maxY is an absolute screen coordinate, not an offset — it has to
          // travel with the head or the neck cut-off drifts off the body.
          if (body.head.maxY !== undefined) body.head.maxY += dy;
        }
        body.shoulderMid.x += dx; body.shoulderMid.y += dy;
        body.box = { ...body.box, x: sb.x, y: sb.y };
      }
      track.last = body.box;
      kept.push(track);
    }

    this._tracks = kept;
    return bodies;
  }

  /** How stale the current reading is, in milliseconds. */
  age() {
    return performance.now() - this.at;
  }

  /**
   * How stale a reading may be and still count. Never tighter than the
   * device's own detection period, or a slower phone would reject every
   * reading it produces.
   */
  maxAge() {
    return Math.max(V.maxAgeMs, this.periodMs * V.agePeriods);
  }
}
