// Audio system: cue registry + mixer buses. Pure data + state here; the render layer
// attaches a WebAudio adapter that listens to 'audio:cue' and plays original synth
// tones (no licensed audio). (Spec §33)
import { EventBus } from '../core/events.js';

export const CUES = {
  sfx_jab: { bus: 'sfx', freq: 520, type: 'square', dur: 0.12, gain: 0.3 },
  sfx_thunder: { bus: 'sfx', freq: 120, type: 'sawtooth', dur: 0.4, gain: 0.5 },
  sfx_dash: { bus: 'sfx', freq: 880, type: 'sine', dur: 0.18, gain: 0.25 },
  sfx_bolt: { bus: 'sfx', freq: 660, type: 'triangle', dur: 0.3, gain: 0.4 },
  sfx_flight: { bus: 'sfx', freq: 300, type: 'sine', dur: 0.5, gain: 0.2 },
  sfx_tempest: { bus: 'sfx', freq: 90, type: 'sawtooth', dur: 1.2, gain: 0.6 },
  sfx_hit: { bus: 'sfx', freq: 200, type: 'square', dur: 0.1, gain: 0.35 },
  amb_thunderlands: { bus: 'ambience', freq: 60, type: 'sine', dur: 2.0, gain: 0.12, loop: true },
  music_thunderlands: { bus: 'music', freq: 110, type: 'triangle', dur: 4.0, gain: 0.18, loop: true },
};

export class AudioSystem {
  constructor() {
    this.bus = new EventBus();
    this.buses = { master: 1.0, music: 1.0, sfx: 1.0, dialogue: 1.0, ambience: 1.0 };
    this.muted = false;
  }
  setBus(name, v) { if (this.buses[name] !== undefined) this.buses[name] = v; }
  play(cueId) {
    const cue = CUES[cueId]; if (!cue) return;
    this.bus.emit('audio:cue', { id: cueId, cue, gain: this.buses[cue.bus] * this.buses.master });
  }
  playFor(def, kind) {
    const map = { jab: 'sfx_jab', thunder: 'sfx_thunder', dash: 'sfx_dash', bolt: 'sfx_bolt', flight: 'sfx_flight', tempest: 'sfx_tempest' };
    if (map[kind]) this.play(map[kind]);
  }
}
