// The camera feed is a plain <video> element behind a transparent WebGL canvas.
// That is deliberate: letting the browser compositor paint the video costs the
// GPU almost nothing, while pushing every frame into a THREE.VideoTexture would
// mean a full texture upload per frame — the single most expensive thing you can
// do on a phone in a game like this.

// Resolution is range. The marker is read by counting the cells inside it, so
// every extra pixel across the frame is extra metres of play distance. The
// decode cost is paid by the browser's video pipeline, not by the game loop,
// and only a small window of the frame is ever analysed.
const CONSTRAINTS = {
  audio: false,
  video: {
    facingMode: { ideal: 'environment' },
    width: { ideal: 1920 },
    height: { ideal: 1080 },
    frameRate: { ideal: 30, max: 30 },
  },
};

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
