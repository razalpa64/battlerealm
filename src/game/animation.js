// Animation state machine + blending. Designed so gameplay timing is independent of
// render frame rate (fixed-step sampling) and foot-slide is avoided by grounding the
// locomotion speed to actual movement velocity. (Spec §8)
export class AnimController {
  constructor(states, defaultState = 'idle') {
    this.states = states;            // name -> { clip, loop, speed, events:[{t,id}] }
    this.current = defaultState;
    this.time = 0;
    this.blendFrom = null;           // { clip, time } during transition
    this.blendT = 0;
    this.blendDur = 0;
    this.eventBus = null;
    this._fired = new Map();         // clip -> set of fired event ids this loop
  }
  set(state, blendDur = 0.15) {
    if (state === this.current || !this.states[state]) return;
    this.blendFrom = { clip: this.current, time: this.time };
    this.blendT = 0; this.blendDur = blendDur;
    this.current = state; this.time = 0;
  }
  update(dt, bus) {
    this.eventBus = bus;
    const st = this.states[this.current];
    if (!st) return;
    const prevTime = this.time;
    this.time += dt * (st.speed ?? 1);
    if (st.loop && this.time > 1) this.time -= Math.floor(this.time);
    if (this.blendDur > 0) { this.blendT += dt; if (this.blendT >= this.blendDur) { this.blendFrom = null; this.blendDur = 0; } }
    // fire animation events that crossed this frame
    if (st.events && bus) {
      for (const ev of st.events) {
        if (prevTime < ev.t && this.time >= ev.t) bus.emit('anim:event', { id: ev.id, clip: this.current });
      }
    }
  }
  // Ground locomotion by actual speed to prevent foot sliding.
  applyLocomotion(speed, maxSpeed) {
    const st = this.states[this.current];
    if (st && (this.current === 'run' || this.current === 'walk')) {
      st.speed = Math.max(0.05, Math.min(2.2, (speed / (maxSpeed || 1)) * 1.4));
    }
  }
  getPose() {
    return {
      clip: this.states[this.current]?.clip || this.current,
      state: this.current,
      time: this.time,
      weight: 1,
      blendClip: this.blendFrom?.clip || null,
      blendTime: this.blendFrom?.time || 0,
      blendWeight: this.blendDur > 0 ? 1 - (this.blendT / this.blendDur) : 0,
      speed: this.states[this.current]?.speed ?? 1,
    };
  }
}

// Standard locomotion state set reused (with hero-specific clips passed in).
export function locomotionStates(heroId) {
  const p = `hero_${heroId}_`;
  return {
    idle: { clip: p + 'idle', loop: true, speed: 1, events: [] },
    walk: { clip: p + 'walk', loop: true, speed: 1, events: [{ t: 0.5, id: 'step' }] },
    run: { clip: p + 'run', loop: true, speed: 1, events: [{ t: 0.25, id: 'step' }, { t: 0.75, id: 'step' }] },
    jump: { clip: p + 'jump', loop: false, speed: 1 },
    land: { clip: p + 'land', loop: false, speed: 1 },
    light: { clip: p + 'light', loop: false, speed: 1.2, events: [{ t: 0.4, id: 'impact' }] },
    heavy: { clip: p + 'heavy', loop: false, speed: 1.0, events: [{ t: 0.55, id: 'impact' }] },
    evade: { clip: p + 'evade', loop: false, speed: 1.3 },
    cast: { clip: p + 'cast', loop: false, speed: 1.0 },
    fly: { clip: p + 'fly', loop: true, speed: 1 },
    ultimate: { clip: p + 'ultimate', loop: false, speed: 1.0, events: [{ t: 0.5, id: 'impact' }] },
    hurt: { clip: p + 'hurt', loop: false, speed: 1.2 },
    death: { clip: p + 'death', loop: false, speed: 1 },
  };
}
