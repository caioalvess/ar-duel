import { Quaternion, Euler, Vector3, MathUtils } from 'three';

// Where the player is looking. Three sources, same output quaternion:
//   gyro    - device orientation sensors (the real game on a phone)
//   drag    - one finger on the screen (phone with no/denied sensors)
//   pointer - mouse look with pointer lock (desktop, for testing)
//
// The sensor events fire on their own schedule (~60Hz on Android, ~60Hz on iOS).
// We never do work inside the event: it only stores raw angles. The quaternion is
// rebuilt once per rendered frame from the freshest values, so there is no extra
// frame of lag between moving the phone and the view moving.

const ZEE = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);
const Q_SCREEN = new Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2); // -90deg about X
const DRAG_SENS = 0.0042;
const POINTER_SENS = 0.0022;
const MAX_PITCH = MathUtils.degToRad(88);
/** How long the compass takes to bring the bearing round. */
const NORTH_MS = 5000;

export class Look {
  constructor() {
    this.mode = 'drag';
    this.quaternion = new Quaternion();
    this.enabled = false;
    this.hasSensor = false;
    this.smoothing = 0; // 0 = raw sensor, zero added latency

    this.yawOffset = 0;
    this._alpha = 0;
    this._beta = 0;
    this._gamma = 0;
    this._screen = 0;
    this._gotEvent = false;

    this._manualYaw = 0;
    this._manualPitch = 0;

    // Absolute compass bearing of the top of the phone, when the device offers
    // one. It tells a victim which way a shot came from and the server which of
    // several people was hit; nothing about aiming depends on it, which is just
    // as well because magnetic north drifts indoors.
    this._compass = null;
    /** What to take the yaw from to have a bearing. See `_findNorth`. */
    this._north = null;

    this._euler = new Euler();
    this._raw = new Quaternion();
    this._spin = new Quaternion();
    this._fwd = new Vector3();

    this._onOrient = this._onOrient.bind(this);
    this._onAbsolute = this._onAbsolute.bind(this);
    this._onScreen = this._onScreen.bind(this);
  }

  /**
   * Which way the camera is pointing, in compass degrees, or null.
   *
   * A compass answers for the top of the phone. Upright, that is as good as
   * the camera. Lying down the top points off to one side, a quarter of a turn
   * away, and to the other side for whoever holds it the other way up: three
   * people in one room would have had three different norths.
   */
  get heading() {
    return this._north === null ? null : this.headingAt(this.yaw);
  }

  /** The bearing the camera had when its yaw was this. */
  headingAt(yaw) {
    if (this._north === null) return null;
    return (((this._north - yaw * MathUtils.RAD2DEG) % 360) + 360) % 360;
  }

  /**
   * The compass knows where north is and jumps about; the gyroscope turns
   * smoothly and does not know. So the turning is the gyroscope's, and the
   * compass only pulls it round, slowly.
   */
  _findNorth() {
    if (this._compass === null) return;
    const says = this._compass + this._screen * MathUtils.RAD2DEG + this.yaw * MathUtils.RAD2DEG;
    if (this._north === null) {
      this._north = says;
      this._northAt = performance.now();
      return;
    }
    const now = performance.now();
    const off = ((((says - this._north) % 360) + 540) % 360) - 180;
    this._north += off * (1 - Math.exp((this._northAt - now) / NORTH_MS));
    this._northAt = now;
  }

  // ------------------------------------------------------------- sensors

  static sensorPossible() {
    return typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
  }

  static needsPermission() {
    return typeof DeviceOrientationEvent !== 'undefined'
      && typeof DeviceOrientationEvent.requestPermission === 'function';
  }

  /** Asks for sensor access and waits for the first real event. */
  async enableGyro() {
    if (!Look.sensorPossible()) return false;

    if (Look.needsPermission()) {
      let state;
      try {
        state = await DeviceOrientationEvent.requestPermission();
      } catch {
        return false;
      }
      if (state !== 'granted') return false;
    }

    this._readScreenAngle();
    window.addEventListener('orientationchange', this._onScreen, { passive: true });
    screen.orientation?.addEventListener?.('change', this._onScreen, { passive: true });
    window.addEventListener('deviceorientation', this._onOrient, { passive: true });
    window.addEventListener('deviceorientationabsolute', this._onAbsolute, { passive: true });

    const ok = await this._waitForEvent(1200);
    if (!ok) {
      window.removeEventListener('deviceorientation', this._onOrient);
      return false;
    }
    this.hasSensor = true;
    this.mode = 'gyro';
    return true;
  }

  _waitForEvent(ms) {
    return new Promise((resolve) => {
      if (this._gotEvent) return resolve(true);
      const started = performance.now();
      const check = () => {
        if (this._gotEvent) return resolve(true);
        if (performance.now() - started > ms) return resolve(false);
        requestAnimationFrame(check);
      };
      check();
    });
  }

  _onAbsolute(e) {
    if (typeof e.alpha === 'number') this._compass = (360 - e.alpha) % 360;
  }

  _onOrient(e) {
    if (e.alpha === null && e.beta === null && e.gamma === null) return;
    // iOS exposes a true compass bearing directly; Android reports it through
    // the absolute event instead.
    if (typeof e.webkitCompassHeading === 'number') this._compass = e.webkitCompassHeading;
    else if (e.absolute && typeof e.alpha === 'number' && this._compass === null) {
      this._compass = (360 - e.alpha) % 360;
    }
    this._alpha = (e.alpha || 0) * MathUtils.DEG2RAD;
    this._beta = (e.beta || 0) * MathUtils.DEG2RAD;
    this._gamma = (e.gamma || 0) * MathUtils.DEG2RAD;
    this._gotEvent = true;
  }

  _onScreen() {
    this._readScreenAngle();
  }

  _readScreenAngle() {
    const deg = screen.orientation?.angle ?? window.orientation ?? 0;
    this._screen = (Number(deg) || 0) * MathUtils.DEG2RAD;
  }

  // ------------------------------------------------------------- manual

  /** Finger drag or mouse delta, in CSS pixels. */
  applyDelta(dx, dy, pointer = false) {
    const s = pointer ? POINTER_SENS : DRAG_SENS;
    this._manualYaw -= dx * s;
    this._manualPitch -= dy * s;
    this._manualPitch = MathUtils.clamp(this._manualPitch, -MAX_PITCH, MAX_PITCH);
  }

  // ------------------------------------------------------------- frame

  /** Rebuild the quaternion from the freshest input. Call once per frame. */
  update() {
    if (this.mode === 'gyro' && this._gotEvent) {
      // Standard device-orientation -> world rotation (YXZ, then screen twist).
      this._euler.set(this._beta, this._alpha, -this._gamma, 'YXZ');
      this._raw.setFromEuler(this._euler);
      this._raw.multiply(Q_SCREEN);
      this._raw.multiply(this._spin.setFromAxisAngle(ZEE, -this._screen));
      this._raw.premultiply(this._spin.setFromAxisAngle(UP, this.yawOffset));
    } else {
      this._euler.set(this._manualPitch, this._manualYaw + this.yawOffset, 0, 'YXZ');
      this._raw.setFromEuler(this._euler);
    }

    if (this.smoothing > 0) this.quaternion.slerp(this._raw, 1 - this.smoothing);
    else this.quaternion.copy(this._raw);
    this._findNorth();
  }

  /**
   * Something measured along the phone's own sides, turned to lie along the
   * room's. Its sides stay where they are when the page turns round on it, so
   * that turn is taken back out first.
   */
  toRoom(v) {
    return v.applyAxisAngle(ZEE, this._screen).applyQuaternion(this.quaternion);
  }

  /** Current heading in world space: 0 = looking down -Z. */
  get yaw() {
    this._fwd.set(0, 0, -1).applyQuaternion(this.quaternion);
    return Math.atan2(-this._fwd.x, -this._fwd.z);
  }

  /** Rotate the world so that the player is currently facing `targetYaw`. */
  recenterTo(targetYaw) {
    this.update();
    const delta = targetYaw - this.yaw;
    this.yawOffset += delta;
    if (this._north !== null) this._north += delta * MathUtils.RAD2DEG;
    this.update();
  }

  dispose() {
    window.removeEventListener('deviceorientation', this._onOrient);
    window.removeEventListener('deviceorientationabsolute', this._onAbsolute);
    window.removeEventListener('orientationchange', this._onScreen);
    screen.orientation?.removeEventListener?.('change', this._onScreen);
  }
}
