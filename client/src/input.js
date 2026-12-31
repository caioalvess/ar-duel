// Touch + keyboard/mouse input. Every pointer is tracked by id so the player can
// hold fire and swipe to look at the same time.
//
// There is no movement stick: you move by walking.

/**
 * How long a tap waits for the gun to be ready.
 *
 * DOOM reads the button as it is on the tic it looks, so a press that comes
 * and goes while a weapon is still busy never happened. On a mouse held
 * down that costs nothing. A thumb tapping glass in rhythm is early about
 * half the time, and every one of those was a shot the player made and the
 * game threw away.
 */
const TAP_MS = 220;

export class Input {
  constructor(look) {
    this.look = look;
    this.firing = false;
    // A tap that starts and ends between two animation frames would be
    // invisible to a per-frame boolean, so the press is stamped here and
    // stands until a shot answers it or it goes stale.
    this.tapAt = -Infinity;
    this.pointerLocked = false;
    this.onReload = () => {};
    this.onPunch = () => {};
    this.onSwapHand = () => {};
    /** The sights were raised or lowered. Carries the new state. */
    this.onAds = () => {};
    this.aiming = false;
    this.onPause = () => {};
    /** False in the menus and behind the pause: nothing in here answers. */
    this.enabled = false;

    this._lookId = null;
    this._lookLast = { x: 0, y: 0 };
    this._fireIds = new Set();

    this.el = {
      // The whole screen is the trigger. A phone with no gyroscope aims by
      // dragging a finger over that same screen, so there it is a button.
      fire: [document.getElementById('trigger'), document.getElementById('btn-fire')],
      keys: [
        [document.getElementById('btn-reload'), () => this.onReload()],
        [document.getElementById('btn-punch'), () => this.onPunch()],
      ],
      hand: document.getElementById('btn-hand'),
      ads: document.getElementById('btn-ads'),
      pause: document.getElementById('btn-pause'),
    };

    this._bindButtons();
    this._bindLook();
    this._bindKeyboard();
  }

  // --------------------------------------------------------------- buttons

  _bindButtons() {
    for (const f of this.el.fire) {
      f.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        f.setPointerCapture?.(e.pointerId);
        this._fireIds.add(e.pointerId);
        this.firing = true;
        this.tapAt = performance.now();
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
      // Enter on a focused trigger is a click with no pointer behind it. A
      // finger's own click is the pull it already made.
      f.addEventListener('click', (e) => {
        if (e.detail === 0) this.tapAt = performance.now();
      });
    }

    // On the way down, and not on the way up: both of them are pressed in a
    // hurry.
    for (const [key, press] of this.el.keys) {
      key.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        key.classList.add('down');
        press();
      });
      const up = () => key.classList.remove('down');
      key.addEventListener('pointerup', up);
      key.addEventListener('pointercancel', up);
      // And by Enter, as above.
      key.addEventListener('click', (e) => {
        if (e.detail === 0) press();
      });
    }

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

    this.el.pause.addEventListener('click', (e) => {
      e.preventDefault();
      this.onPause();
    });
  }

  /** Let go of everything: the match has stopped, or is about to. */
  rest(enabled) {
    this.enabled = enabled;
    this.firing = false;
    this.tapAt = -Infinity;
    this._fireIds.clear();
    this._lookId = null;
    for (const f of this.el.fire) f.classList.remove('down');
    if (!enabled && this.pointerLocked) document.exitPointerLock?.();
  }

  // --------------------------------------------------------------- look

  _bindLook() {
    // Dragging anywhere that is not a control looks around. On a phone with a
    // working gyro this is a bonus; without one it is the only way to aim.
    // This has to be on the window: #hud is pointer-events:none, so a touch on
    // empty screen lands on the canvas and never reaches the HUD at all.
    window.addEventListener('pointerdown', (e) => {
      if (!this.enabled || e.target.closest?.('button')) return;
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
      if (e.button !== 0 || !this.enabled) return;
      if (!this.pointerLocked) {
        gl.requestPointerLock?.();
        return;
      }
      this.firing = true;
      this.tapAt = performance.now();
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
      if (e.repeat || !this.enabled) return;
      const k = e.key.toLowerCase();
      if (k === 'escape') this.onPause();
      if (k === 'r') this.onReload();
      if (k === 'f') this.onPunch();
      // Shift for the sights on a desktop, where the right mouse button is
      // already taken by the pointer lock this game uses to aim.
      if (k === 'shift') this.setAiming(!this.aiming);
      if (k === ' ' && !e.target.closest?.('button:not(.fire)')) {
        e.preventDefault();
        this.firing = true;
        this.tapAt = performance.now();
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === ' ') this.firing = false;
    });
    window.addEventListener('blur', () => {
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

  /** True if the trigger is held, or a tap is still waiting for its shot. */
  wantsToFire(now) {
    return this.firing || now - this.tapAt < TAP_MS;
  }

  /** A shot went off. Whatever tap asked for it has been answered. */
  fired() {
    this.tapAt = -Infinity;
  }
}
