// Touch + keyboard/mouse input. Every pointer is tracked by id so the player can
// hold fire and swipe to look at the same time.
//
// There is no movement stick: you move by walking. WASD stays bound because it
// is the only way to move a desktop browser around while testing.

export class Input {
  constructor(look) {
    this.look = look;
    this.firing = false;
    // A tap that starts and ends between two animation frames would be
    // invisible to a per-frame boolean, so the press is latched here and
    // consumed by the game loop. A fast tap always produces exactly one shot.
    this.firePending = 0;
    this.pointerLocked = false;
    this.onReload = () => {};
    this.onSwapHand = () => {};
    /** The sights were raised or lowered. Carries the new state. */
    this.onAds = () => {};
    this.aiming = false;
    this.onRespawn = () => {};

    this._keys = new Set();
    this._lookId = null;
    this._lookLast = { x: 0, y: 0 };
    this._fireIds = new Set();

    this.el = {
      fire: document.getElementById('btn-fire'),
      reload: document.getElementById('btn-reload'),
      hand: document.getElementById('btn-hand'),
      ads: document.getElementById('btn-ads'),
      respawn: document.getElementById('btn-respawn'),
    };

    this._bindButtons();
    this._bindLook();
    this._bindKeyboard();
  }

  // --------------------------------------------------------------- buttons

  _bindButtons() {
    const f = this.el.fire;
    f.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      f.setPointerCapture?.(e.pointerId);
      this._fireIds.add(e.pointerId);
      this.firing = true;
      this.firePending++;
      f.classList.add('down');
    });
    const release = (e) => {
      this._fireIds.delete(e.pointerId);
      if (!this._fireIds.size) {
        this.firing = false;
        f.classList.remove('down');
      }
    };
    f.addEventListener('pointerup', release);
    f.addEventListener('pointercancel', release);
    f.addEventListener('lostpointercapture', release);
    f.addEventListener('contextmenu', (e) => e.preventDefault());

    const r = this.el.reload;
    r.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      r.classList.add('down');
      this.onReload();
    });
    const rUp = () => r.classList.remove('down');
    r.addEventListener('pointerup', rUp);
    r.addEventListener('pointercancel', rUp);

    // A toggle, kept here rather than in the game, so the button's pressed
    // state and the game's state can never disagree — there is one place
    // that flips it.
    this.el.ads?.addEventListener('click', (e) => {
      e.preventDefault();
      this.setAiming(!this.aiming);
    });

    this.el.hand.addEventListener('click', (e) => {
      e.preventDefault();
      this.onSwapHand();
    });

    this.el.respawn.addEventListener('click', (e) => {
      e.preventDefault();
      this.onRespawn();
    });
  }

  // --------------------------------------------------------------- look

  _bindLook() {
    // Dragging anywhere that is not a control looks around. On a phone with a
    // working gyro this is a bonus; without one it is the only way to aim.
    // This has to be on the window: #hud is pointer-events:none, so a touch on
    // empty screen lands on the canvas and never reaches the HUD at all.
    window.addEventListener('pointerdown', (e) => {
      if (e.target.closest?.('button')) return;
      if (this._lookId !== null) return;
      this._lookId = e.pointerId;
      this._lookLast.x = e.clientX;
      this._lookLast.y = e.clientY;
    }, { capture: true, passive: true });

    window.addEventListener('pointermove', (e) => {
      if (this.pointerLocked) {
        this.look.applyDelta(e.movementX || 0, e.movementY || 0, true);
        return;
      }
      if (e.pointerId !== this._lookId) return;
      this.look.applyDelta(e.clientX - this._lookLast.x, e.clientY - this._lookLast.y);
      this._lookLast.x = e.clientX;
      this._lookLast.y = e.clientY;
    }, { passive: true });

    const end = (e) => {
      if (e.pointerId === this._lookId) this._lookId = null;
    };
    window.addEventListener('pointerup', end, { passive: true });
    window.addEventListener('pointercancel', end, { passive: true });

    // Desktop: click the canvas to capture the mouse.
    const gl = document.getElementById('gl');
    gl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (!this.pointerLocked) {
        gl.requestPointerLock?.();
        return;
      }
      this.firing = true;
      this.firePending++;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.firing = false;
    });
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === gl;
      if (!this.pointerLocked) this.firing = false;
    });
  }

  // --------------------------------------------------------------- keyboard

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      this._keys.add(k);
      if (k === 'r') this.onReload();
      // Shift for the sights on a desktop, where the right mouse button is
      // already taken by the pointer lock this game uses to aim.
      if (k === 'shift') this.setAiming(!this.aiming);
      if (k === ' ') {
        e.preventDefault();
        this.firing = true;
        this.firePending++;
      }
    });
    window.addEventListener('keyup', (e) => {
      const k = e.key.toLowerCase();
      this._keys.delete(k);
      if (k === ' ') this.firing = false;
    });
    window.addEventListener('blur', () => {
      this._keys.clear();
      this.firing = false;
    });
  }

  /** Raise or lower the sights, keeping the button's state in step. */
  setAiming(on) {
    if (this.aiming === on) return;
    this.aiming = on;
    this.el.ads?.setAttribute('aria-pressed', String(on));
    this.onAds(on);
  }

  /** True if the trigger is held, or was tapped since the last frame. */
  wantsToFire() {
    if (this.firePending > 0) {
      this.firePending = 0;
      return true;
    }
    return this.firing;
  }

  /** Keyboard movement only — desktop testing aid, no on-screen equivalent. */
  sampleMove() {
    const k = this._keys;
    let x = 0;
    let y = 0;
    if (k.has('w') || k.has('arrowup')) y += 1;
    if (k.has('s') || k.has('arrowdown')) y -= 1;
    if (k.has('d') || k.has('arrowright')) x += 1;
    if (k.has('a') || k.has('arrowleft')) x -= 1;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    return { x, y };
  }
}
