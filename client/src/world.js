import { MathUtils, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { stage } from './view.js';

// The 3D layer is small: a transparent canvas over the camera's picture, with
// the monsters and what they come out of, and nothing else.
//
// Nothing in it is lit. Everything here brings its own colours, and what the
// camera sees neither changes them nor is changed by them.
//
// There are no opponent avatars. The opponents are real people in the room:
// the camera is already showing them, so drawing a second, invented copy
// floating somewhere would only lie to the player about where they are.

/** As often as a camera's picture changes, near enough. */
const CALM_MS = 30;

/**
 * How many dots of the screen's this is drawn at, to a pixel of the page.
 *
 * On a phone that has three, half of them: exactly two by two, so that every
 * edge is still an edge. What stands in here is made of squares five or six
 * dots wide, and nobody can tell. The phone can, by its temperature.
 */
const finenessOf = (dots) => (dots >= 2.5 ? dots / 2 : Math.min(dots, 2));

export class World {
  constructor(canvas) {
    this.canvas = canvas;
    /** Is there anything in it, and so is it on the screen? */
    this.shown = false;
    this.canvas.style.opacity = 0;
    this.drawnAt = 0;
    this.renderer = new WebGLRenderer({
      canvas,
      alpha: true,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.info.autoReset = false;
    this.scene = new Scene();
    this.camera = new PerspectiveCamera(70, 1, 0.02, 60);
    this.camera.rotation.order = 'YXZ';
    // The eyes of somebody standing up: the floor the monsters walk on is this
    // far below.
    this.camera.position.set(0, 1.6, 0);
    this.scene.add(this.camera);

    /**
     * The phone's rear camera field of view along its long axis, unzoomed.
     *
     * A guess, because the browser does not report it, and 65 degrees is
     * the middle of the range that phone main cameras actually sit in. It
     * is the single source for this number: the distance estimate in
     * main.js reads it from here rather than carrying its own copy, which
     * it used to, and which would have silently split in two the moment
     * zoom arrived.
     */
    this.cameraFovLong = 65;

    /**
     * Optical magnification currently applied to the feed.
     *
     * Zooming narrows the real field of view, and every distance this game
     * reports is derived from the field of view — a person's height in
     * pixels only means a distance if you know how wide the lens sees. Left
     * uncorrected, aiming down sights would make everyone look closer than
     * they are, and the server would hand out shotgun damage for a shot
     * taken across the room.
     */
    this.zoom = 1;

    this.videoSize = { w: 0, h: 0 };
    this.onResize = null;

    this.resize();
  }

  setVideoSize(w, h) {
    this.videoSize.w = w;
    this.videoSize.h = h;
    this.resize();
  }

  /**
   * Match the 3D field of view to the slice of the camera image that is on
   * screen, since the <video> is object-fit: cover and part of it is cropped.
   */
  resize() {
    const sw = stage.w;
    const sh = stage.h;
    const aspect = sw / sh;

    // Until the camera says otherwise it is a camera: 16 by 9, and turned the
    // way the phone is.
    const { w: vw, h: vh } = this.videoSize.w > 0 && this.videoSize.h > 0
      ? this.videoSize
      : aspect < 1 ? { w: 9, h: 16 } : { w: 16, h: 9 };
    const longIsHeight = vh >= vw;
    const tanLong = Math.tan(MathUtils.degToRad(this.cameraFovLong) / 2);
    const tanShort = (tanLong * Math.min(vw, vh)) / Math.max(vw, vh);
    const tanVideoV = longIsHeight ? tanLong : tanShort;
    const tanVideoH = longIsHeight ? tanShort : tanLong;

    const scale = Math.max(sw / vw, sh / vh);
    const visibleW = Math.min(1, sw / scale / vw);
    const visibleH = Math.min(1, sh / scale / vh);
    const tanV = tanVideoV * visibleH;
    const tanH = tanVideoH * visibleW;
    const vFovDeg = MathUtils.radToDeg(2 * Math.atan(Math.max(tanV, tanH / aspect)));

    // Clamped UNZOOMED, then magnified — in that order, and this took a
    // measurement to catch. Folding the zoom in before the clamp ran a 2.4x
    // view into the 55 degree floor, which reported 55 when the lens was
    // actually seeing about 30, and quietly pushed every 3D marker away
    // from the body it was supposed to be pinned to. The clamp is there to
    // survive a nonsense video size, not to overrule the lens.
    //
    // It went on overruling it for as long as the phone was lying down. From
    // top to bottom that is 33 degrees of room, 24 with Safari's bars out, and
    // a floor of 55 drew the monsters through a lens two and a half times as
    // wide as the one the room came in by: small, and sliding over the carpet
    // whenever the phone turned. No phone gets near 15.
    //
    // Magnification divides the TANGENT of the half-angle: 2x zoom sees
    // half as wide, not half the degrees.
    const baseFov = MathUtils.clamp(vFovDeg, 15, 105);
    const z = Math.max(1, this.zoom);
    this.camera.fov = z > 1
      ? MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(baseFov) / 2) / z))
      : baseFov;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(finenessOf(window.devicePixelRatio || 1));
    this.renderer.setSize(sw, sh, false);
    this.onResize?.();
  }

  /**
   * Apply a new magnification and rebuild the projection.
   *
   * Everything downstream reads the camera's FOV, so this one call keeps
   * the 3D overlay, the crosshair and the distance estimate agreeing with
   * what the lens is actually doing.
   */
  setZoom(factor) {
    const z = Math.max(1, factor || 1);
    if (Math.abs(z - this.zoom) < 1e-3) return;
    this.zoom = z;
    this.resize();
  }

  /** Vertical field of view in radians — used to estimate target distance. */
  get fovRad() {
    return MathUtils.degToRad(this.camera.fov);
  }

  /**
   * Draw what is in the room, if there is anything.
   *
   * Between one wave and the next there is not, and in a duel there never is.
   * An empty layer is as much work for a phone as a full one, since it has to
   * be put together with the camera's picture just the same. So it is wiped,
   * and then it is not there.
   *
   * @param {number} [now] milliseconds
   * @param {boolean} [calm] nothing in it is going anywhere fast, and neither
   *   is the phone: then every other frame is as good as every one
   */
  render(now = 0, calm = false) {
    const some = this.scene.children.length > 1;   // the camera is one of them
    if (!some && !this.shown) return;
    if (some && calm && now - this.drawnAt < CALM_MS) return;
    this.drawnAt = now;
    this.renderer.info.reset();
    this.renderer.render(this.scene, this.camera);
    if (some === this.shown) return;
    this.shown = some;
    // Not `hidden`: on a computer this is what the mouse is caught by.
    this.canvas.style.opacity = some ? 1 : 0;
  }
}
