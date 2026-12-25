// Performance monitor. Measures simulation and render frame times separately so we
// can attribute cost. Draw-call / agent counts are pushed by the render & sim layers.
export class PerfMonitor {
  constructor() {
    this.sim = [];      // ms per fixed step
    this.render = [];   // ms per frame
    this.fps = 0;
    this.drawCalls = 0;
    this.triangles = 0;
    this.activeAgents = 0;
    this.activePhysics = 0;
    this.particles = 0;
    this.memMB = 0;
    this._simWindow = 240;   // keep ~4s at 60Hz
    this._renderWindow = 240;
    this.frameStart = 0;
    this.phase = null;
  }
  reset() { this.sim.length = 0; this.render.length = 0; }
  begin() { this.frameStart = now(); }
  sampleSim(ms) { push(this.sim, ms, this._simWindow); }
  sampleRender(ms) { push(this.render, ms, this._renderWindow); }
  setCounts({ drawCalls, triangles, activeAgents, activePhysics, particles }) {
    if (drawCalls !== undefined) this.drawCalls = drawCalls;
    if (triangles !== undefined) this.triangles = triangles;
    if (activeAgents !== undefined) this.activeAgents = activeAgents;
    if (activePhysics !== undefined) this.activePhysics = activePhysics;
    if (particles !== undefined) this.particles = particles;
  }
  updateMem() {
    try {
      if (typeof process !== 'undefined' && process.memoryUsage) {
        this.memMB = process.memoryUsage().heapUsed / 1048576;
      } else if (typeof performance !== 'undefined' && performance.memory) {
        this.memMB = performance.memory.usedJSHeapSize / 1048576;
      }
    } catch (_) { /* not available */ }
  }
  _stats(arr) {
    if (!arr.length) return { avg: 0, p95: 0, min: 0, max: 0, n: 0 };
    const s = arr.slice().sort((a, b) => a - b);
    const avg = s.reduce((a, b) => a + b, 0) / s.length;
    const p95 = s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
    return { avg, p95, min: s[0], max: s[s.length - 1], n: s.length };
  }
  summary() {
    return {
      fps: this.fps,
      sim: this._stats(this.sim),
      render: this._stats(this.render),
      drawCalls: this.drawCalls,
      triangles: this.triangles,
      activeAgents: this.activeAgents,
      activePhysics: this.activePhysics,
      particles: this.particles,
      memMB: Math.round(this.memMB * 10) / 10,
    };
  }
}
function push(arr, v, max) { arr.push(v); if (arr.length > max) arr.shift(); }
function now() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }
