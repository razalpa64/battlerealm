// Anime-style VFX director (state model only — the renderer consumes getActive()).
// Implements freeze-frame (hitstop), silhouette flash, inversion pulse, burst lines,
// impact rings, afterimages, camera punch and energy trails. Quality tiers bound
// resource usage; reduced-flashing clamps screen effects. (Spec §10)
import { Vec3 } from '../core/mathx.js';

const QUALITY = {
  low: { max: 120, freezeMul: 0.0, fullscreen: false },
  medium: { max: 400, freezeMul: 0.4, fullscreen: true },
  high: { max: 1200, freezeMul: 0.8, fullscreen: true },
  ultra: { max: 3000, freezeMul: 1.0, fullscreen: true },
};

export class VfxDirector {
  constructor(quality = 'high', accessibility = {}) {
    this.setQuality(quality);
    this.accessibility = accessibility;
    this.active = [];
    this.hitstop = 0;          // seconds of time-scale reduction remaining
    this.timeScale = 1;
    this.shake = 0;
    this.shakeDecay = 4;
    this.silhouette = null;    // { mode, t, dur, color }
    this.inversion = 0;        // 0..1 strength
  }
  setQuality(q) { this.q = QUALITY[q] || QUALITY.high; this.qualityName = q; }
  setReducedFlashing(v) { this.accessibility.reducedFlashing = v; }
  freezeFrame(duration, intensity = 0.8) {
    if (this.accessibility.reducedFlashing) duration *= 0.25;
    this.hitstop = Math.max(this.hitstop, duration * (this.q.freezeMul + 0.2));
  }
  cameraPunch(intensity) {
    if (this.accessibility.reducedMotion) intensity *= 0.3;
    this.shake = Math.min(1.2, this.shake + intensity);
  }
  afterimage(hero) { this._push({ type: 'afterimage', pos: hero.position.clone(), color: hero.color, life: 0.35, t: 0 }); }
  impactRing(pos, color) { this._push({ type: 'impact_ring', pos: pos.clone(), color: color || '#ffffff', life: 0.5, t: 0, r: 0.5 }); }
  burstLines(pos) { this._push({ type: 'burst_lines', pos: pos.clone(), life: 0.3, t: 0 }); }
  lightning(a, b) { this._push({ type: 'lightning', a: a.clone(), b: b.clone(), life: 0.4, t: 0 }); }
  energyTrail(hero) { this._push({ type: 'trail', pos: hero.position.clone(), color: hero.color, life: 0.25, t: 0 }); }
  silhouetteFlash(hero, mode = 'hero') { if (!this.accessibility.reducedFlashing) this.silhouette = { mode, t: 0, dur: 0.18, color: hero.color }; }
  inversionPulse(duration = 0.4) { if (!this.accessibility.reducedFlashing) this.inversion = Math.max(this.inversion, duration); }
  _push(eff) { if (this.active.length >= this.q.max) this.active.shift(); this.active.push(eff); }
  update(dt) {
    if (this.hitstop > 0) { this.hitstop -= dt; this.timeScale = 0.08; } else this.timeScale = 1;
    this.inversion = Math.max(0, this.inversion - dt);
    this.shake = Math.max(0, this.shake - this.shakeDecay * dt);
    if (this.silhouette) { this.silhouette.t += dt; if (this.silhouette.t >= this.silhouette.dur) this.silhouette = null; }
    for (let i = this.active.length - 1; i >= 0; i--) {
      const e = this.active[i]; e.t += dt; if (e.t >= e.life) this.active.splice(i, 1);
    }
  }
  getTimeScale() { return this.timeScale; }
  getActive() { return this.active; }
  getShake() { return this.shake; }
  getInversion() { return this.inversion; }
}
