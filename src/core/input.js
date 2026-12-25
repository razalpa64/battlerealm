// Input manager: keyboard + mouse + gamepad, fully remappable, with input buffering
// so combat feels responsive even at low frame rates ("include input buffering").
export const DEFAULT_BINDINGS = {
  up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  jump: ['Space'], dodge: ['ShiftLeft', 'ShiftRight'],
  light: ['Mouse0'], heavy: ['Mouse1'], interact: ['KeyE', 'KeyF'],
  ability1: ['KeyQ'], ability2: ['KeyR'], ability3: ['KeyF'],
  ability4: ['KeyC'], pause: ['Escape'], map: ['KeyM'],
};

export class InputManager {
  constructor() {
    this.bindings = structuredClone(DEFAULT_BINDINGS);
    this.state = {};           // action -> { held, pressed, released }
    this.axes = { moveX: 0, moveY: 0 };
    this.bufferWindow = 0.18;  // seconds an action stays "buffered"
    this._buffered = {};       // action -> expiry time
    this._mouse = { x: 0, y: 0, dx: 0, dy: 0 };
    this._gamepadIndex = null;
    this._time = 0;
    this._down = new Set();
    this._init();
  }
  _init() {
    for (const a of Object.keys(this.bindings)) this.state[a] = { held: false, pressed: false, released: false };
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', (e) => this._onKey(e, true));
      window.addEventListener('keyup', (e) => this._onKey(e, false));
      window.addEventListener('mousemove', (e) => { this._mouse.dx += e.movementX || 0; this._mouse.dy += e.movementY || 0; this._mouse.x = e.clientX; this._mouse.y = e.clientY; });
      window.addEventListener('mousedown', (e) => this._onCode(e.code || ('Mouse' + e.button), true));
      window.addEventListener('mouseup', (e) => this._onCode(e.code || ('Mouse' + e.button), false));
      window.addEventListener('gamepadconnected', (e) => { this._gamepadIndex = e.gamepad.index; });
    }
  }
  _onKey(e, down) { if (e.code) { e.preventDefault?.(); this._onCode(e.code, down); } }
  _onCode(code, down) {
    if (down) { if (!this._down.has(code)) this._down.add(code); }
    else this._down.delete(code);
    for (const [action, codes] of Object.entries(this.bindings)) {
      if (!codes.includes(code)) continue;
      const s = this.state[action];
      if (down && !s.held) { s.pressed = true; s.held = true; this._buffered[action] = this._time + this.bufferWindow; }
      if (!down && s.held) { s.released = true; s.held = false; }
    }
  }
  remap(action, codes) { if (this.bindings[action]) this.bindings[action] = codes.slice(); }
  // Call once per simulation tick with the current sim time (seconds).
  beginFrame(time) {
    this._time = time;
    // consume per-frame edge flags
    for (const s of Object.values(this.state)) { s.pressed = false; s.released = false; }
    this._mouse.dx = 0; this._mouse.dy = 0;
    // gamepad
    if (typeof navigator !== 'undefined' && navigator.getGamepads) {
      const gp = navigator.getGamepads().find((g) => g);
      if (gp) this._applyGamepad(gp);
    }
    // derive analog axes
    const s = this.state;
    let x = (s.right.held ? 1 : 0) - (s.left.held ? 1 : 0);
    let y = (s.up.held ? 1 : 0) - (s.down.held ? 1 : 0);
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    this.axes.moveX = x; this.axes.moveY = y;
  }
  _applyGamepad(gp) {
    const ax = gp.axes;
    if (ax.length >= 2) {
      const dead = 0.2;
      const lx = Math.abs(ax[0]) > dead ? ax[0] : 0;
      const ly = Math.abs(ax[1]) > dead ? ax[1] : 0;
      if (lx || ly) { this.axes.moveX = lx; this.axes.moveY = -ly; }
    }
    const map = { 0: 'light', 1: 'heavy', 2: 'dodge', 3: 'interact', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
    gp.buttons.forEach((b, i) => {
      const act = map[i];
      if (act) this._onCode('Pad' + i, b.pressed);
    });
  }
  // True once if action was pressed this frame OR is within buffer window.
  pressed(action) {
    if (this.state[action]?.pressed) return true;
    return (this._buffered[action] || 0) > this._time;
  }
  held(action) { return !!this.state[action]?.held; }
  consumeBuffer(action) { this._buffered[action] = 0; }
  get mouse() { return this._mouse; }
}
