// Real-time cinematic director. Camera tracks, cuts, subtitles, pause/skip and a
// replay gallery. Skipping correctly advances quest state via event emission.
// (Spec §21) Original in-engine scenes only — no film footage.
import { EventBus } from '../core/events.js';
import { lerp, Vec3 } from '../core/mathx.js';

export const CINEMATICS = {
  prologue_thor: {
    id: 'prologue_thor', title: 'The Silent Collision', chapter: 0, duration: 12,
    intro: 'A floating Asgardian citadel shudders as an impossible aurora tears the storm.',
    shots: [
      { t0: 0, t1: 3, cam: [-40, 30, 60], tgt: [0, 8, 0], sub: 'The Thunderlands — where the sky first began to remember.' },
      { t0: 3, t1: 6, cam: [-20, 14, 28], tgt: [0, 4, 0], sub: 'Thor: "The storm speaks a name I was told never to speak."' },
      { t0: 6, t1: 9, cam: [-8, 6, 12], tgt: [0, 2, 0], sub: 'Something is fracturing between the realms.' },
      { t0: 9, t1: 12, cam: [0, 3, 8], tgt: [0, 2, 0], sub: '' },
    ],
    onComplete: { quest: 'thunder_intro', event: 'player:gain-control' },
  },
  shard_found: {
    id: 'shard_found', title: 'A Resonance Shard', chapter: 1, duration: 8,
    shots: [
      { t0: 0, t1: 4, cam: [6, 4, 10], tgt: [0, 1, 0], sub: 'A shard of an erased reality pulses with stolen light.' },
      { t0: 4, t1: 8, cam: [2, 2, 6], tgt: [0, 1, 0], sub: 'Thor: "Who would collect such grief?"' },
    ],
    onComplete: { quest: 'first_shard', event: 'story:shard-collected' },
  },
};

export class CinematicDirector {
  constructor() {
    this.bus = new EventBus();
    this.current = null; this.time = 0; this.playing = false; this.gallery = new Set();
  }
  play(id) {
    const def = CINEMATICS[id]; if (!def) return false;
    this.current = def; this.time = 0; this.playing = true;
    this.bus.emit('cinematic:start', { id, title: def.title });
    return true;
  }
  skip() { if (this.playing) this._finish(); }
  update(dt) {
    if (!this.playing) return;
    this.time += dt;
    if (this.time >= this.current.duration) this._finish();
  }
  _finish() {
    const def = this.current; this.playing = false; this.gallery.add(def.id);
    this.bus.emit('cinematic:complete', { id: def.id });
    if (def.onComplete?.quest) this.bus.emit('cinematic:quest-advance', def.onComplete);
    this.current = null;
  }
  // Interpolated camera pose for the renderer.
  getCameraPose() {
    if (!this.current) return null;
    const t = this.time;
    const shots = this.current.shots;
    let s = shots[shots.length - 1];
    for (let i = 0; i < shots.length; i++) { if (t >= shots[i].t0 && t < shots[i].t1) { s = shots[i]; break; } if (t >= shots[i].t1) s = shots[i]; }
    return { cam: new Vec3(s.cam[0], s.cam[1], s.cam[2]), tgt: new Vec3(s.tgt[0], s.tgt[1], s.tgt[2]) };
  }
  getCurrentSubtitle() {
    if (!this.current) return '';
    const t = this.time;
    for (const s of this.current.shots) if (t >= s.t0 && t < s.t1 && s.sub) return s.sub;
    return '';
  }
}
