// World regions + distance-based zone simulation manager (Spec §5, §30).
// Six distinct Battleworld regions, each with its own identity. Entities are
// classified into near/mid/far/inactive zones so distant simulation is reduced or
// suspended — critical for stable open-world performance.
import { distXZ } from '../core/mathx.js';

export const REGIONS = {
  thunderlands: {
    id: 'thunderlands', name: 'The Thunderlands', theme: 'Asgardian mythology & supernatural storms',
    colors: { sky: '#2a3b66', ground: '#3a3550', accent: '#5aa9ff', fog: '#46557f' },
    locations: ['Royal Citadel', 'Floating Mountain Islands', 'Storm Observatory', 'Ancient Bridges', 'Hidden Cosmic Temples', 'Underground Chambers'],
    enemies: ['stormbound_sentinel'], boss: 'astral_colossus',
    blurb: 'A realm of golden architecture, floating mountains and storm-filled skies.',
  },
  savage_expanse: {
    id: 'savage_expanse', name: 'The Savage Expanse', theme: 'Primal fantasy wilderness',
    colors: { sky: '#5c7d4a', ground: '#3f5530', accent: '#7fcf6a', fog: '#6f8a5a' },
    locations: ['Dense Forests', 'Huge Canyons', 'Ancient Ruins', 'Creature Habitats', 'Waterfalls', 'Mountain Passes'],
    enemies: ['verdant_behemoth', 'rift_stalker'], boss: 'astral_colossus',
    blurb: 'A vast primal wilderness of enormous creatures and rugged landscapes.',
  },
  crimson_wastes: {
    id: 'crimson_wastes', name: 'The Crimson Wastes', theme: 'Volcanic industrial fantasy',
    colors: { sky: '#5a2418', ground: '#4a1f16', accent: '#ff7043', fog: '#6b2a1c' },
    locations: ['Geothermal Stations', 'Lava Valleys', 'Abandoned Research Complexes', 'Red Rock Plateaus', 'Underground Caverns'],
    enemies: ['crimson_furnace_beast'], boss: 'astral_colossus',
    blurb: 'A volcanic industrial territory of red mountains and ancient military ruins.',
  },
  neon_convergence: {
    id: 'neon_convergence', name: 'The Neon Convergence', theme: 'Futuristic city of overlapping realities',
    colors: { sky: '#101030', ground: '#1a1a3a', accent: '#66f0ff', fog: '#221a44' },
    locations: ['Dense City Blocks', 'Elevated Transit', 'Research Towers', 'Rooftop Gardens', 'Dimensional Gateways', 'Underground Markets'],
    enemies: ['neon_phantom'], boss: 'astral_colossus',
    blurb: 'A dense futuristic city formed from overlapping realities.',
  },
  hollow_reach: {
    id: 'hollow_reach', name: 'The Hollow Reach', theme: 'Fragments of lost worlds',
    colors: { sky: '#2a2240', ground: '#241c38', accent: '#b9a3ff', fog: '#332a52' },
    locations: ['Floating Ruins', 'Gravity Anomalies', 'Broken Landscapes', 'Memory Chambers', 'Crystal Forests', 'Forgotten Observatories'],
    enemies: ['rift_stalker'], boss: 'astral_colossus',
    blurb: 'A mysterious region of floating ruins and fractured landscapes.',
  },
  convergence: {
    id: 'convergence', name: 'The Convergence', theme: 'All realities overlapping',
    colors: { sky: '#3a2a55', ground: '#2e2444', accent: '#e7d6ff', fog: '#453463' },
    locations: ['Shifting Landscapes', 'Suspended Islands', 'Cosmic Structures', 'Cinematic Boss Arena'],
    enemies: [], boss: 'astral_colossus',
    blurb: 'The final region where every reality overlaps at once.',
  },
};

export class ZoneManager {
  constructor() {
    this.near = 70; this.mid = 240; this.far = 700; // hysteresis band
    this.zones = new Map(); // entityKey -> last zone
  }
  classify(pos, playerPos) {
    const d = distXZ(pos, playerPos);
    let z = 'inactive';
    if (d <= this.near) z = 'near';
    else if (d <= this.mid) z = 'mid';
    else if (d <= this.far) z = 'far';
    return z;
  }
  // Apply hysteresis so entities don't flip zones every frame.
  classifyStable(key, pos, playerPos) {
    const last = this.zones.get(key) || 'far';
    const d = distXZ(pos, playerPos);
    let z = last;
    if (last === 'near') z = d <= this.near * 1.15 ? 'near' : (d <= this.mid ? 'mid' : (d <= this.far ? 'far' : 'inactive'));
    else if (last === 'mid') z = d <= this.mid * 1.15 ? 'mid' : (d <= this.far ? 'far' : 'inactive');
    else if (last === 'far') z = d > this.far * 0.9 ? 'far' : (d <= this.mid ? 'mid' : 'near');
    else z = this.classify(pos, playerPos); // inactive -> recompute
    this.zones.set(key, z);
    return z;
  }
  reset() { this.zones.clear(); }
}
