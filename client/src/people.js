import { CONFIG } from '/shared/config.js';
import { BoxSmoother, iou } from './smooth.js';
import { buildBody, bodyHeight } from './body.js';
import { stage } from './view.js';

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

/** Somebody who is not playing: see who.js. */
const isNobody = (seen) => seen.body?.who === null;

const within = (box, x, y) => x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h;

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
    this._sentAt = 0;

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
    /** And how far the room has slid across the screen since one of those. */
    this.getDrift = () => ({ dx: 0, dy: 0 });

    this._poses = 1;
    this._rivals = 1;
    /** Is there anybody about who is not playing? See `_glance`. */
    this._crowd = false;
    /** When there were last two in the picture, if it is looking for two. */
    this._crowdAt = 0;
    /** The bodies in the last reading, each a box with its arms and legs. */
    this._seen = [];
    /** The first of them, and when there was one. */
    this._found = null;
    this._foundAt = 0;
    /** Readings still to be taken with that one painted out, and since when. */
    this._past = 0;
    this._pastAt = 0;
    /** What was painted out of the picture the reader has now. */
    this._cover = null;
    this._doubt = false;
    /** Was the last picture the middle of the frame, and will the next look
     *  past somebody be? See `_nearer`. */
    this._close = false;
    this._aside = false;
    /** Whoever is painted out of the middle while it looks there. */
    this._hide = [];
    /** The reader follows a body from one picture to the next. Holding one, it
     *  answers the first after a change with something where that body would
     *  have been, and there may be nothing there but wall. */
    this._holds = false;
    this._wasNear = false;
    this._ghost = false;
    /** How wide that middle is on the screen. */
    this._middle = 0;
    this._resting = false;
    /** When it last had reason to start answering. */
    this._since = 0;
    /** Whoever is waiting for it to be able to see. */
    this._waiting = [];
    /** Can it tell one person from another? See detector.worker.js. */
    this.knows = false;
    /** Asked before each reading: is it time to look at who they are? False,
     *  true, or 'both' for somebody who is being recorded. */
    this.printing = () => false;
    /** And whether what they wear is of any use. */
    this.clothes = () => true;
    /** Why it is not running, in words for the player. */
    this.why = '';

    this.onError = () => {};
    this.onReady = () => {};
    /** Told who is there, each time it has read, to say which are playing. */
    this.onPeople = () => {};
  }

  static supported() {
    return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined';
  }

  start() {
    if (this.running) return true;
    if (!PeopleTracker.supported()) {
      this.why = 'Este navegador não consegue procurar pessoas na câmera.';
      this.onError(this.why);
      return false;
    }
    const worker = new Worker(new URL('./detector.worker.js', import.meta.url));
    const from = performance.now();
    worker.onmessage = (e) => { if (worker === this.worker) this._onMessage(e.data); };
    worker.onerror = (e) => {
      if (worker !== this.worker) return;
      // One that was working is worth starting again. One that falls over as
      // soon as it starts is not, and the player has to be told.
      const worked = this.ready && performance.now() - from > 5000;
      if (worked) console.error('people reader:', e.message);
      this.stop();
      if (worked) this.start();
      else this.fail(e.message);
    };
    this.worker = worker;
    this.running = true;
    if (this._poses !== 1) this.worker.postMessage({ type: 'expect', poses: this._poses });
    this._pump();
    return true;
  }

  /**
   * Settled when it can see. Or once `ms` have gone by, since going in while it
   * is still loading is better than not going in.
   *
   * @returns {Promise<boolean>} false when it is not going to: see `why`
   */
  warm(ms) {
    if (this.ready || !this.running) return Promise.resolve(this.ready);
    return new Promise((done) => {
      this._waiting.push(done);
      setTimeout(done, ms, true);
    });
  }

  _settle(can) {
    for (const done of this._waiting.splice(0)) done(can);
  }

  /** What it was is for whoever is fixing it. What to do is for the player. */
  fail(what) {
    console.error('people reader:', what);
    this.why = 'O leitor de pessoas não ligou. Recarregue a página.';
    this.stop();
    this.onError(this.why);
  }

  stop() {
    clearTimeout(this._timer);
    this.running = false;
    this.ready = false;
    this.knows = false;
    this.inFlight = false;
    this.worker?.terminate();
    this.worker = null;
    this.people = [];
    this._tracks = [];
    this._canvas = null;
    this._forget();
    // Nothing is being read, and the match says so for as long as it is true.
    this.rate = 0;
    this._ticks = 0;
    this._settle(false);
  }

  /**
   * From nothing, model and all. When a phone takes its graphics back it takes
   * the model's with them, and what is left goes on answering, every time,
   * that there is nobody in the room.
   */
  restart() {
    if (!this.running) return;
    const waiting = this._waiting.splice(0);
    this.stop();
    this._waiting = waiting;
    this.start();
  }

  _forget() {
    this._seen = [];
    this._found = null;
    this._past = 0;
    this._close = false;
    this._hide = [];
    this._holds = false;
    this._ghost = false;
  }

  /**
   * How many other people are playing.
   *
   * The model is told how many bodies to look for, and with fewer than that in
   * the picture it searches the whole of it again on every read: that is half
   * the work, and most of the heat. So a duel between two looks for one, and
   * only a crowded one pays for the crowd. Past four they are standing in
   * front of each other anyway.
   */
  expect(rivals) {
    this._rivals = rivals;
    this._ask();
  }

  /** Whoever was standing about has gone, or this is another match. */
  afresh() {
    this._crowd = false;
    this._ask();
  }

  _ask() {
    const poses = Math.max(this._crowd ? 2 : 1, Math.min(4, this._rivals));
    if (poses === this._poses) return;
    this._poses = poses;
    this.worker?.postMessage({ type: 'expect', poses });
  }

  // --------------------------------------------------------------- bystanders

  /** Somebody fired at nobody: perhaps there was somebody. */
  doubt() {
    this._doubt = true;
  }

  /**
   * Is it time to look past the one it has?
   *
   * Looking for one body, the reader holds on to the first it finds, and in a
   * living room that can be whoever is sitting on the sofa. The other player
   * could stand next to them all night and not be hit. So every now and then
   * it is shown the picture with that one painted out, twice over: once to let
   * go of them, and once to look for somebody else. If there is, then it looks
   * for two for as long as there are two.
   *
   * Not while the crosshair is on the one it has, or anywhere near: that is
   * the one you want, and where they are just now matters more than who else
   * there may be.
   *
   * @returns {object|null} what to paint out of the next picture, if anything
   */
  _glance(now) {
    if (this._poses > 1 || !this._found) return null;
    if (this._past > 0) return this._where(this._found);
    if (now - this._pastAt < (this._doubt ? V.doubtMs : V.glanceMs)) return null;
    const cover = this._where(this._found);
    if (within(cover, stage.w / 2, stage.h / 2) && !isNobody(this._found)) return null;
    this._past = 2;
    this._aside = !this._aside;
    return cover;
  }

  /** Where somebody is by now, and enough round them for hair and hands. */
  _where({ x, y, w, h, pose }) {
    const { dx, dy } = this.getDrift(pose);
    const side = Math.max(w * 0.25, h * 0.12);
    return { x: x + dx - side, y: y + dy - h * 0.2, w: w + side * 2, h: h * 1.3 };
  }

  // ----------------------------------------------------------------- far off

  /**
   * Is the next picture the middle of the frame, from nearer?
   *
   * The reader gets 320 pixels, whatever they are of. Of the whole frame they
   * find everybody up to seven metres off, and past that it is luck. Of the
   * middle square, where everything is nearly twice as large, they find
   * everybody at nine; and the middle is where the crosshair is. But somebody
   * near does not fit in it.
   *
   * So with nobody under the crosshair it looks at one and then at the other,
   * and whoever turns up there is followed in the picture they turned up in.
   * It takes no more readings than before.
   *
   * With others about it stays on the whole of it, where they are, and looks
   * at the middle every so often with them painted out, because beside somebody
   * near, somebody eight metres off is not found at all.
   */
  _nearer(now) {
    const aimedAt = (b) => !isNobody(b) && within(this._where(b), stage.w / 2, stage.h / 2);
    // The last one was thrown away: nothing is known of this picture yet.
    if (this._ghost) return this._close;
    const back = () => {
      this._hide = [];
      this._pastAt = now;
      return false;
    };
    // The crosshair has come to one of the painted out: that is who you want.
    if (this._hide.some(aimedAt)) return back();
    // Following one body, a change of picture is a reading lost. When to look
    // for another is up to `_glance`.
    const kept = this._seen.find(aimedAt) || (this._poses === 1 && this._found);
    if (!kept) {
      if (!this._seen.length && !this._hide.length) return !this._close;
      if (this._close) return back();
      if (now - this._pastAt < V.doubtMs) return false;
      this._hide = this._seen;
      return true;
    }
    this._hide = [];
    const { x, w, h } = this._where(kept);
    return this._close && h < this._middle * 0.8
      && Math.abs(x + w / 2 - stage.w / 2) < this._middle / 2;
  }

  // ---------------------------------------------------------------- capture

  /** One clock and no more: two of them would read twice as often. */
  _next(ms) {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this._pump(), ms);
  }

  _pump() {
    clearTimeout(this._timer);
    if (!this.running || this.inFlight) return;

    const v = this.video;
    const vw = v.videoWidth;
    const vh = v.videoHeight;
    if (!vw || !vh || !this.ready || this._resting) {
      this._next(150);
      return;
    }

    if (!this._canvas) {
      this._canvas = new OffscreenCanvas(V.inputPx, V.inputPx);
      this._ctx = this._canvas.getContext('2d', { alpha: false });
    }

    const ctx = this._ctx;
    let bitmap = null;
    let fine = null;
    let both = false;
    try {
      this._measure(vw, vh);
      this._cover = this._glance(performance.now());
      if (!this._cover) this._close = this._nearer(performance.now());
      // The whole frame inside the square, centred, letterboxed. Or its middle,
      // which fills the square: the rest falls outside it.
      const near = this._cover ? this._aside : this._close;
      this._ghost = this._holds && near !== this._wasNear;
      this._wasNear = near;
      const fit = V.inputPx / (near ? Math.min(vw, vh) : Math.max(vw, vh));
      const dx = (V.inputPx - vw * fit) / 2;
      const dy = (V.inputPx - vh * fit) / 2;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, V.inputPx, V.inputPx);
      ctx.drawImage(v, dx, dy, vw * fit, vh * fit);
      this._fit = fit;
      this._padX = dx;
      this._padY = dy;
      const s = fit / this.scale;
      for (const { x, y, w, h } of this._cover ? [this._cover] : this._hide.map((b) => this._where(b))) {
        ctx.fillRect((x - this.originX) * s + dx, (y - this.originY) * s + dy, w * s, h * s);
      }
      bitmap = this._canvas.transferToImageBitmap();
      both = !this._cover && this.knows && this.printing(performance.now());
      if (both) fine = this._larger(v, vw, vh);
    } catch { /* the graphics are gone for a moment; ask again */ }
    if (!bitmap) {
      this._canvas = null;
      this._next(150);
      return;
    }

    this.inFlight = true;
    const at = performance.now();
    this._sentAt = at;
    this._poseAtCapture = this.getPose ? this.getPose() : null;
    this.worker.postMessage(
      {
        type: 'frame', bitmap, size: V.inputPx, seq: ++this.seq, at, clothes: this.clothes(),
        fine, both: both === 'both',
        map: fine && { k: fine.width / vw / this._fit, x: this._padX, y: this._padY, size: V.inputPx },
      },
      fine ? [bitmap, fine] : [bitmap],
    );
  }

  /**
   * The same frame again, larger. In the model's 320 pixels somebody five
   * metres off is ninety tall: enough to find them, and not to know them.
   */
  _larger(v, vw, vh) {
    const k = Math.min(1, V.printPx / Math.max(vw, vh));
    const [w, h] = [Math.round(vw * k), Math.round(vh * k)];
    if (this._fine?.width !== w || this._fine.height !== h) {
      this._fine = new OffscreenCanvas(w, h);
      this._fineCtx = this._fine.getContext('2d', { alpha: false });
    }
    this._fineCtx.drawImage(v, 0, 0, w, h);
    return this._fine.transferToImageBitmap();
  }

  /** How camera pixels map onto CSS pixels under object-fit: cover. */
  _measure(vw, vh) {
    const sw = stage.w;
    const sh = stage.h;
    const scale = Math.max(sw / vw, sh / vh);
    this.scale = scale;
    this.originX = (sw - vw * scale) / 2;
    this.originY = (sh - vh * scale) / 2;
    this._middle = Math.min(vw, vh) * scale;
  }

  _onMessage(msg) {
    if (msg.type === 'ready') {
      this.ready = true;
      this._since = performance.now();
      this.backend = msg.backend || '?';
      this._settle(true);
      this.onReady();
      this._pump();
      return;
    }
    if (msg.type === 'error') {
      this.fail(msg.message);
      return;
    }

    this.inFlight = false;
    if (!this.running) return;

    if (msg.type === 'skip') {
      this._canvas = null;
      this._fine = null;
      this._next(V.minIntervalMs);
      return;
    }

    if (msg.type === 'bodies') {
      this.lastMs = msg.ms;
      this.knows = msg.knows;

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

      // Landmarks come in frame pixels; lift them straight to screen pixels
      // so everything downstream works in one coordinate system.
      const all = msg.bodies.map((lm) => lm.map((q) => ({ x: ox + q.x * s, y: oy + q.y * s, v: q.v })));
      this._holds = all.length > 0;
      if (this._cover) this._lookedPast(this._ghost ? [] : all);
      // With people painted out, nobody there says nothing about them.
      else if (!this._ghost && (all.length || !this._hide.length)) this._read(all, msg.at, msg.looks, msg.prints);

      this._ticks++;
      const now = performance.now();
      if (now - this._rateAt >= 1000) {
        this.rate = Math.round((this._ticks * 1000) / (now - this._rateAt));
        this._ticks = 0;
        this._rateAt = now;
      }
    }

    const now = performance.now();
    const took = now - this._sentAt;
    const idle = now - this._foundAt > V.idleAfterMs;
    const wait = Math.max(
      this.backend.endsWith('GPU') ? this._breather(took) : 0,
      (idle ? V.idleIntervalMs : V.minIntervalMs) - took,
    );
    if (wait > 1) this._next(wait);
    else this._pump();
  }

  /** How long to leave the chip alone after a reading that took this long. */
  _breather(took) {
    const rest = (duty) => took * (1 / duty - 1);
    return Math.max(rest(V.maxDuty), Math.min(rest(V.duty), V.slowestMs - took));
  }

  /** Who is there, and at times what they look like. */
  _read(all, at, looks, prints) {
    this.at = at;
    this.poseAtRead = this._poseAtCapture;
    const st = this.stats;
    st.raw = all.length;
    st.tooSmall = 0;

    this.people = [];
    const built = all.map((pts) => buildBody(pts));
    for (const [i, body] of built.entries()) {
      if (!body) continue;
      body.look = looks?.[i] || null;
      body.print = prints?.[i] || null;
      if (bodyHeight(body) < V.minHeightPx) {
        st.tooSmall++;
        continue;
      }
      this.people.push(body);
    }
    this.people = this._smooth(this.people, at);
    st.ok = this.people.length;

    if (all.length && all.length + this._hide.length > 1) this._crowdAt = performance.now();
    else if (this._crowd && performance.now() - this._crowdAt > V.crowdMs) this.afresh();

    this._seen = all.map((pts, i) => {
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const [x, y] = [Math.min(...xs), Math.min(...ys)];
      return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, pose: this.poseAtRead, body: built[i] };
    });
    this._found = this._seen[0] || null;
    if (this._found) this._foundAt = performance.now();
    if (this.people.length) this.onPeople(this.people);
  }

  /**
   * Who is there besides. The reading everybody goes by is still the last one:
   * nobody has moved far, and the one that was painted out is not gone.
   */
  _lookedPast(all) {
    this._past--;
    this._pastAt = performance.now();
    this._doubt = false;
    const other = all.some((pts) => {
      const body = buildBody(pts);
      return body && bodyHeight(body) >= V.minHeightPx
        && !within(this._cover, body.shoulderMid.x, body.shoulderMid.y);
    });
    if (!other) return;
    this._past = 0;
    this._crowd = true;
    this._crowdAt = performance.now();
    this._ask();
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
      body.track = track;
      kept.push(track);
    }

    this._tracks = kept;
    return bodies;
  }

  /** Loaded, and not looking: there is nobody to find, or nobody to tell. */
  rest(on) {
    if (on) {
      this.people = [];
      this._forget();
    }
    if (on === this._resting) return;
    this._resting = on;
    if (on) return;
    this._since = this._rateAt = this._foundAt = performance.now();
    this._ticks = 0;
    this._pump();
  }

  /** Readings a second, or 0 while it loads and when it has gone quiet. */
  get pace() {
    if (this.ready && this._resting) return Math.max(1, this.rate);
    const quiet = performance.now() - Math.max(this.at, this._since) > 2500;
    return this.ready && !quiet ? Math.max(1, this.rate) : 0;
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
