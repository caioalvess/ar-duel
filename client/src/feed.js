// The camera feed is a plain <video> element behind a transparent WebGL canvas.
// That is deliberate: letting the browser compositor paint the video costs the
// GPU almost nothing, while pushing every frame into a THREE.VideoTexture would
// mean a full texture upload per frame — the single most expensive thing you can
// do on a phone in a game like this.

// The size of the picture is how sharp the room looks, and nothing else: the
// reader of people gets one of 320 whatever this is, so nobody is hit from any
// further away for it. What it does cost is heat, and how much of it only a
// phone can say. `?cam=720` asks for the smaller one, to tell the two apart.
const SMALL = new URLSearchParams(location.search).get('cam') === '720';
const CONSTRAINTS = {
  audio: false,
  video: {
    facingMode: { ideal: 'environment' },
    width: { ideal: SMALL ? 1280 : 1920 },
    height: { ideal: SMALL ? 720 : 1080 },
    frameRate: { ideal: 30, max: 30 },
  },
};

/** Pictures a second while it is on and nobody is looking through it. */
const EASY_RATE = 10;

const FALLBACK = {
  audio: false,
  video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
};

export class CameraFeed {
  constructor(videoEl) {
    this.el = videoEl;
    this.stream = null;
    this.active = false;
    this.error = null;
    this.hFovDeg = 62; // sane default for a phone rear camera

    /**
     * Optical zoom, if the camera has any.
     *
     * `factor` is what the rest of the game reads: 1 means no zoom, 2 means
     * everything looks twice as tall. It is NOT the raw constraint value —
     * the spec leaves the units to the device and phones disagree wildly,
     * some reporting 1 to 8 and others 100 to 800 for the same lens.
     *
     * It is normalised against the value the camera STARTS at, not the
     * minimum, and that distinction turned out to matter a great deal. An
     * iPhone reports a minimum of 0.5 because 0.5 is its ultra-wide lens,
     * while the lens it actually opens on is 1.0. Dividing by the minimum
     * there declares the camera to be at two times zoom while it sits at
     * rest — which doubles every distance the game estimates, and leaves
     * aiming almost no magnification to give because it believes it has
     * already spent it.
     *
     * Whatever the camera hands back before anything touches it is, by
     * definition, no zoom. `min` stays, but only to clamp what may be
     * asked for; it is not the origin of the scale.
     */
    this.zoom = { supported: false, min: 1, max: 1, step: 0, base: 1, raw: 1, factor: 1 };
    this.track = null;
    /** Is it going slowly? And is it one that had better not? See `ease`. */
    this.eased = false;
    this.steady = false;
  }

  async start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.error = 'Este navegador não expõe a câmera (precisa de HTTPS).';
      return false;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia(CONSTRAINTS);
    } catch (err) {
      // Step down: 1080p first, then 720p, then whatever the device will give.
      try {
        this.stream = await navigator.mediaDevices.getUserMedia(FALLBACK);
      } catch {
        try {
          this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        } catch {
          this.error = describe(err);
          return false;
        }
      }
    }

    this.el.srcObject = this.stream;
    this.el.muted = true;
    this.el.playsInline = true;
    try {
      await this.el.play();
    } catch {
      /* autoplay blocked: the element still renders once the user interacts */
    }

    const track = this.stream.getVideoTracks()[0];
    this.track = track || null;
    const settings = track?.getSettings?.() || {};
    if (settings.width && settings.height) {
      this.width = settings.width;
      this.height = settings.height;
    }

    // Read AFTER play(): a track that has not delivered a frame yet reports
    // no zoom capability on several Android builds, and asking too early
    // decides the feature is missing on a phone that has it.
    const caps = track?.getCapabilities?.() || {};
    if (caps.zoom && caps.zoom.max > caps.zoom.min) {
      this.zoom.supported = true;
      this.zoom.min = caps.zoom.min;
      this.zoom.max = caps.zoom.max;
      this.zoom.step = caps.zoom.step || 0;
      this.zoom.base = typeof settings.zoom === 'number' && settings.zoom > 0
        ? settings.zoom
        : caps.zoom.min;
      this.zoom.raw = this.zoom.base;
      this.zoom.factor = 1;
    }

    this.active = true;
    this.eased = false;
    return true;
  }

  /**
   * Re-read the magnification the camera is actually at.
   *
   * applyConstraints resolves when the request is accepted, not when the
   * lens has finished moving, and some devices ramp over a couple of
   * hundred milliseconds. Polling the track during the move keeps the
   * distance maths honest instead of assuming the zoom landed instantly.
   */
  refreshZoom() {
    if (!this.zoom.supported || !this.track) return 1;
    const got = this.track.getSettings?.().zoom;
    if (typeof got === 'number' && got > 0) {
      this.zoom.raw = got;
      this.zoom.factor = got / this.zoom.base;
    }
    return this.zoom.factor;
  }

  /** The largest magnification this camera will give, capped at `want`. */
  maxFactor(want) {
    if (!this.zoom.supported) return 1;
    return Math.min(want, this.zoom.max / this.zoom.base);
  }

  /**
   * Magnify by `factor`, where 1 is no zoom.
   *
   * Resolves with the factor actually achieved, which can be smaller than
   * asked for — the caller needs the real number because the focal length
   * and the field of view are derived from it, and guessing wrong there
   * moves every estimated distance in the game.
   */
  async setZoom(factor) {
    if (!this.zoom.supported || !this.track) return 1;
    const want = Math.max(1, Math.min(factor, this.zoom.max / this.zoom.base));
    let raw = want * this.zoom.base;
    if (this.zoom.step > 0) {
      raw = this.zoom.min + Math.round((raw - this.zoom.min) / this.zoom.step) * this.zoom.step;
    }
    raw = Math.max(this.zoom.min, Math.min(this.zoom.max, raw));
    try {
      await this.track.applyConstraints({ advanced: [{ zoom: raw }] });
      // Read it back rather than trusting the request: a device is free to
      // clamp or round, and this number feeds the distance maths.
      const got = this.track.getSettings?.().zoom ?? raw;
      this.zoom.raw = got;
      this.zoom.factor = got / this.zoom.base;
    } catch {
      /* the camera refused; the feature degrades to no magnification */
    }
    return this.zoom.factor;
  }

  /**
   * Fewer pictures while nobody needs them, and all of them again after that.
   *
   * It cannot be turned off between matches: an iPhone that has had it off for
   * a minute asks for permission again. So it stayed on, thirty times a second,
   * behind a menu or in the hand of somebody waiting for the others. One phone
   * stood like that for five minutes before its first duel, and came into it
   * warm. A camera that will not go slower goes on as it was.
   */
  async ease(on) {
    if (!this.active || this.eased === on || this._easing || (on && this.steady)) return;
    this._easing = true;
    const rate = on ? EASY_RATE : CONSTRAINTS.video.frameRate.max;
    try {
      await this.track.applyConstraints({
        ...CONSTRAINTS.video,
        frameRate: { ideal: rate, max: rate },
        ...(this.zoom.supported && { advanced: [{ zoom: this.zoom.raw }] }),
      });
      this.eased = on;
    } catch {
      // It would not slow down, and is not asked again. Or it would not come
      // back, and is, until it does: there is a match to be played with it.
      if (on) this.steady = true;
      else await new Promise((done) => { setTimeout(done, 300); });
    }
    this._easing = false;
  }

  /**
   * Back to the picture this camera started with, if it has come down to a
   * thumbnail.
   *
   * An iPhone that let go of the camera while the page was away gives it back
   * without its settings: 144 by 192 where there were 1080 by 1920. Asking
   * for them again is enough. Opening the camera again is for when it is not.
   */
  async sharpen() {
    const { el } = this;
    const small = () => el.videoWidth * el.videoHeight < (this.width * this.height) / 4;
    if (!this.active || this._sharpening || !small()) return;
    this._sharpening = true;
    // Perhaps that is what came of slowing it down.
    if (this.eased) this.steady = true;
    this.eased = false;
    try {
      await this.track.applyConstraints(CONSTRAINTS.video);
      await new Promise((done) => { setTimeout(done, 1000); });
      if (this.active && small()) {
        const stream = await navigator.mediaDevices.getUserMedia(CONSTRAINTS);
        const old = this.stream;
        this.stream = stream;
        [this.track] = stream.getVideoTracks();
        el.srcObject = stream;
        await el.play();
        old.getTracks().forEach((t) => t.stop());
      }
    } catch (err) {
      console.error('camera:', err); // a thumbnail is still a picture
    }
    this._sharpening = false;
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.active = false;
  }
}

function describe(err) {
  switch (err?.name) {
    case 'NotAllowedError':
      return 'Permissão de câmera negada. Libere nas configurações do site e recarregue.';
    case 'NotFoundError':
      return 'Nenhuma câmera encontrada neste aparelho.';
    case 'NotReadableError':
      return 'A câmera está ocupada por outro app. Feche e tente de novo.';
    default:
      return 'Não consegui abrir a câmera: ' + (err?.name || 'erro desconhecido');
  }
}
