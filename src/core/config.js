// Global engine configuration and hardware-derived graphics presets.
// Exposes Minimum/Low/Medium/High/Ultra/Auto. The "Auto" preset is resolved at
// runtime from a lightweight hardware heuristic (documented, not fabricated).
export const PRESETS = {
  Minimum: {
    label: 'Minimum', resolutionScale: 0.6, shadowQuality: 0, viewDistance: 400,
    effectsQuality: 'low', textureQuality: 'low', vegetationDensity: 0.4,
    ao: false, reflections: false, maxParticles: 300, shadowDistance: 60,
  },
  Low: {
    label: 'Low', resolutionScale: 0.75, shadowQuality: 1, viewDistance: 700,
    effectsQuality: 'low', textureQuality: 'low', vegetationDensity: 0.6,
    ao: false, reflections: false, maxParticles: 600, shadowDistance: 120,
  },
  Medium: {
    label: 'Medium', resolutionScale: 1.0, shadowQuality: 2, viewDistance: 1100,
    effectsQuality: 'medium', textureQuality: 'medium', vegetationDensity: 0.85,
    ao: true, reflections: false, maxParticles: 1200, shadowDistance: 220,
  },
  High: {
    label: 'High', resolutionScale: 1.0, shadowQuality: 3, viewDistance: 1600,
    effectsQuality: 'high', textureQuality: 'high', vegetationDensity: 1.0,
    ao: true, reflections: true, maxParticles: 2500, shadowDistance: 400,
  },
  Ultra: {
    label: 'Ultra', resolutionScale: 1.0, shadowQuality: 4, viewDistance: 2500,
    effectsQuality: 'high', textureQuality: 'ultra', vegetationDensity: 1.0,
    ao: true, reflections: true, maxParticles: 5000, shadowDistance: 700,
  },
};

export class Config {
  constructor() {
    this.presetName = 'Auto';
    this.settings = { ...PRESETS.Medium };
    this.accessibility = {
      reducedFlashing: false, reducedMotion: false, cameraShake: 1.0,
      subtitleSize: 1.0, colorBlindMode: 'none', highContrast: false,
    };
    this.audio = { master: 1.0, music: 1.0, sfx: 1.0, dialogue: 1.0, ambience: 1.0 };
    this.autoQuality = true;
  }
  resolveAuto() {
    const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || (typeof process !== 'undefined' && process.env ? require('node:os').cpus().length : 4) || 4;
    const mem = estimateMemGB();
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    let name = 'Medium';
    if (cores <= 2 || mem <= 2) name = 'Minimum';
    else if (cores <= 4 && mem <= 4) name = 'Low';
    else if (cores >= 8 && mem >= 8 && dpr >= 1.5) name = 'High';
    else if (cores >= 12 && mem >= 12) name = 'Ultra';
    return name;
  }
  apply(presetName) {
    if (presetName === 'Auto') presetName = this.resolveAuto();
    if (!PRESETS[presetName]) presetName = 'Medium';
    this.presetName = presetName;
    this.settings = { ...PRESETS[presetName] };
    return this.settings;
  }
  setAccessibility(key, value) { this.accessibility[key] = value; }
  setAudio(key, value) { this.audio[key] = value; }
  serialize() {
    return { presetName: this.presetName, settings: this.settings, accessibility: this.accessibility, audio: this.audio };
  }
  load(obj) { if (!obj) return; Object.assign(this, obj); this.settings = obj.settings || this.settings; }
}

function estimateMemGB() {
  try {
    if (typeof process !== 'undefined' && process.env) {
      const os = require('node:os');
      return Math.round(os.totalmem() / 1073741824);
    }
  } catch (_) {}
  if (typeof navigator !== 'undefined' && navigator.deviceMemory) return navigator.deviceMemory;
  return 4;
}
