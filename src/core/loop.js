// Fixed-step simulation loop with a separate variable-rate render call.
// Keeps gameplay/animation/physics timing independent of rendering frame rate
// (requirement: "Keep animation timing independent from variable rendering frame rates").
import { EventBus } from './events.js';

export const TICK_RATE = 60;            // simulation Hz
export const FIXED_DT = 1 / TICK_RATE;  // 16.667 ms
const MAX_CATCHUP_STEPS = 5;            // bound catch-up work (no spiral of death)

export class GameLoop {
  constructor({ update, render }) {
    this.update = update;   // (dt) => void  fixed-step sim
    this.render = render;   // (alpha, frameDt) => void  interpolated draw
    this.bus = new EventBus();
    this.acc = 0;
    this.last = 0;
    this.running = false;
    this._raf = null;
    this._tick = this._tick.bind(this);
    this.totalTicks = 0;
    this.totalFrames = 0;
  }
  start() {
    if (this.running) return;
    this.running = true;
    this.last = now();
    this._raf = requestAnimationFrame ? requestAnimationFrame(this._tick) : null;
    if (!this._raf) this._manualLoop();
  }
  stop() {
    this.running = false;
    if (this._raf && cancelAnimationFrame) cancelAnimationFrame(this._raf);
    this._raf = null;
  }
  // Headless tick (used by Node benchmark harness).
  step(dtSeconds) {
    this.acc += dtSeconds;
    let steps = 0;
    while (this.acc >= FIXED_DT && steps < MAX_CATCHUP_STEPS) {
      this.update(FIXED_DT);
      this.acc -= FIXED_DT;
      this.totalTicks++;
      steps++;
    }
    if (steps === MAX_CATCHUP_STEPS) this.acc = 0; // drop backlog
    const alpha = this.acc / FIXED_DT;
    this.render(alpha, dtSeconds);
    this.totalFrames++;
  }
  _tick() {
    if (!this.running) return;
    const t = now();
    let dt = (t - this.last) / 1000;
    this.last = t;
    if (dt > 0.25) dt = 0.25; // tab-switch guard
    this.step(dt);
    this._raf = requestAnimationFrame(this._tick);
  }
  _manualLoop() {
    // Node fallback without rAF; the benchmark drives step() directly.
  }
}

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
