import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  HemisphereLight,
  MathUtils,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// The 3D layer is now very small: a transparent canvas over the camera feed
// holding the weapon and its effects, and nothing else.
//
// There are no opponent avatars any more. The opponents are real people in the
// room — the camera is already showing them, so drawing a second, invented copy
// floating somewhere would only lie to the player about where they are.

export class World {
  constructor(canvas) {
    this.renderer = new WebGLRenderer({
      canvas,
      alpha: true,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.info.autoReset = false;
    // Filmic roll-off instead of a hard clip. A metal gun has specular
    // highlights far brighter than white, and clipping them to flat #ffffff is
    // most of what makes a 3D object look like a sticker on top of a photo.
    // Only the weapon is affected: the camera feed is a <video> behind this
    // canvas and never passes through the renderer.
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;

    this.scene = new Scene();
    this.camera = new PerspectiveCamera(70, 1, 0.02, 60);
    this.camera.rotation.order = 'YXZ';
    // Eye height only matters so ejected brass falls to a believable floor.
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

    // Image-based lighting, generated rather than downloaded. RoomEnvironment
    // is a handful of emissive boxes; PMREMGenerator prefilters it once into a
    // small cubemap. That buys real reflections on metal for about 15 ms at
    // startup and nothing per frame, where an HDRI would have cost megabytes
    // on a connection that is already carrying the vision model.
    const pmrem = new PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 1;
    pmrem.dispose();

    this.hemi = new HemisphereLight(0xcfe6ff, 0x182430, 1.2);
    this.scene.add(this.hemi);
    this.sun = new DirectionalLight(0xffffff, 1.5);
    this.sun.position.set(4, 9, 3);
    this.scene.add(this.sun);

    this._skyBase = new Color(0xcfe6ff);
    this._sunBase = new Color(0xffffff);
    this._sky = new Color();
    this._lit = new Color();

    this.resize();
  }

  /**
   * Relight the weapon from the room the camera is looking at.
   *
   * Without this the gun carries its own fixed studio light everywhere: a lit
   * object in a dark hallway, a grey one in a sunlit room. Driving exposure
   * and light colour from the frame's own average is what makes it sit in the
   * scene instead of on top of it.
   *
   * @param {{r:number,g:number,b:number,lum:number}} amb
   */
  relight(amb) {
    if (!amb) return;

    const lum = MathUtils.clamp(amb.lum, 0, 1);

    // Exposure stays fixed, and that is a correction, not an omission.
    // Driving it from the same lum that drives the environment counted the
    // room twice, because the two multiply: a white wall gave 1.41 x 1.23
    // and a dark corridor 0.64 x 0.62, a 4.4x swing on one variable. The
    // visible effect was the gun's brightness chasing the wall's, so it
    // ended up at the same value as whatever was behind it. Exposure is the
    // camera's transfer curve anyway, and the phone's own auto-exposure is
    // already baked into the video underneath.
    this.renderer.toneMappingExposure = 1;

    // Colour, not brightness: normalise the sample so only its hue and
    // saturation carry over. A warm bulb tints the slide warm, daylight
    // leaves it neutral, and the amount is deliberately halved — a gun that
    // took the room's full colour cast would read as tinted plastic.
    const m = Math.max(amb.r, amb.g, amb.b, 1e-3);
    this._sky.setRGB(amb.r / m, amb.g / m, amb.b / m);
    this._lit.copy(this._skyBase).lerp(this._sky, 0.5);
    this.hemi.color.copy(this._lit);
    this._lit.copy(this._sunBase).lerp(this._sky, 0.35);
    this.sun.color.copy(this._lit);

    // The one term the room drives, and it is worth driving: measured by
    // reading back pixels, the environment supplies about 86% of the light
    // reaching the gun. The hemisphere and directional lights are nearly
    // decorative next to it.
    this.scene.environmentIntensity = 0.45 + lum * 0.70;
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
    const sw = window.innerWidth;
    const sh = window.innerHeight;
    const aspect = sw / sh;

    let vFovDeg;
    const { w: vw, h: vh } = this.videoSize;
    if (vw > 0 && vh > 0) {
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
      vFovDeg = MathUtils.radToDeg(2 * Math.atan(Math.max(tanV, tanH / aspect)));
    } else {
      vFovDeg = aspect < 1 ? 78 : 62;
    }

    // Clamped UNZOOMED, then magnified — in that order, and this took a
    // measurement to catch. Folding the zoom in before the clamp ran a 2.4x
    // view into the 55 degree floor, which reported 55 when the lens was
    // actually seeing about 30, and quietly pushed every 3D marker away
    // from the body it was supposed to be pinned to. The clamp is there to
    // survive a nonsense video size, not to overrule the lens.
    //
    // Magnification divides the TANGENT of the half-angle: 2x zoom sees
    // half as wide, not half the degrees.
    const baseFov = MathUtils.clamp(vFovDeg, 55, 105);
    const z = Math.max(1, this.zoom);
    this.camera.fov = z > 1
      ? MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(baseFov) / 2) / z))
      : baseFov;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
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

  render() {
    this.renderer.info.reset();
    this.renderer.render(this.scene, this.camera);
  }
}
