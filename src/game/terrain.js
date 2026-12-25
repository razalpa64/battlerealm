// Shared procedural terrain heightfield. Uses the vendored FastNoiseLite port so
// the simulation (ground collision, nav walkability) and the renderer (mesh
// generation) sample the exact same landscape. Each region has a distinct
// character — never one repeated landscape. (Spec §5, §7)
import { FastNoiseLite, NoiseType, FractalType } from '../../vendor/fastnoise-lite.js';
import { REGIONS } from './world.js';

function makeNoise(seed, type, fractal, freq, octaves) {
  // vendored JS port uses plain fields + GetNoise2D (not the C# setter API)
  const n = new FastNoiseLite();
  n.seed = seed;
  n.noiseType = type;
  n.fractalType = fractal;
  n.frequency = freq;
  n.fractalOctaves = octaves;
  n.fractalLacunarity = 2.0;
  n.fractalGain = 0.5;
  return n;
}

// Per-region height profiles. Height is in world units; region spans [-SIZE/2, SIZE/2].
const PROFILES = {
  thunderlands: {
    size: 1200, base: 6, amp: 26, citadel: { x: 0, z: 0, r: 90, h: 10 },
    build: () => makeNoise(1337, NoiseType.PERLIN, FractalType.FBM, 0.004, 4),
    shape: (n, x, z) => n.GetNoise2D(x, z) * 26 + 6,
  },
  savage_expanse: {
    size: 1400, base: 4, amp: 34, citadel: null,
    build: () => makeNoise(4242, NoiseType.PERLIN, FractalType.RIDGED, 0.003, 4),
    shape: (n, x, z) => Math.abs(n.GetNoise2D(x, z)) * 34 + 4,
  },
  crimson_wastes: {
    size: 1200, base: 5, amp: 30, citadel: { x: -120, z: 80, r: 70, h: 8 },
    build: () => makeNoise(777, NoiseType.PERLIN, FractalType.RIDGED, 0.005, 5),
    shape: (n, x, z) => Math.abs(n.GetNoise2D(x, z)) * 30 + 5,
  },
  neon_convergence: {
    size: 1000, base: 0, amp: 2, citadel: null,
    build: () => makeNoise(99, NoiseType.VALUE, FractalType.FBM, 0.002, 2),
    shape: (n, x, z) => n.GetNoise2D(x, z) * 2,
  },
  hollow_reach: {
    size: 1100, base: 3, amp: 20, citadel: null,
    build: () => makeNoise(31337, NoiseType.PERLIN, FractalType.FBM, 0.006, 3),
    shape: (n, x, z) => n.GetNoise2D(x, z) * 20 + 3,
  },
  convergence: {
    size: 1300, base: 5, amp: 28, citadel: { x: 0, z: 0, r: 110, h: 12 },
    build: () => makeNoise(2024, NoiseType.PERLIN, FractalType.FBM, 0.004, 5),
    shape: (n, x, z) => n.GetNoise2D(x, z) * 28 + 5,
  },
};

export class Terrain {
  constructor(regionId) {
    this.regionId = regionId;
    this.region = REGIONS[regionId] || REGIONS.thunderlands;
    this.profile = PROFILES[regionId] || PROFILES.thunderlands;
    this.noise = this.profile.build();
    this.size = this.profile.size;
  }
  // World height at (x,z). Citadel plateau flattens near its center.
  height(x, z) {
    let h = this.profile.shape(this.noise, x, z);
    const c = this.profile.citadel;
    if (c) {
      const d = Math.hypot(x - c.x, z - c.z);
      if (d < c.r) {
        const t = Math.min(1, d / c.r);
        h = h * (t * t) + (this.profile.base + c.h) * (1 - t * t);
      }
    }
    return h;
  }
  // Slope magnitude (for walkability / vegetation density).
  slope(x, z) {
    const e = 2;
    const dx = this.height(x + e, z) - this.height(x - e, z);
    const dz = this.height(x, z + e) - this.height(x, z - e);
    return Math.hypot(dx, dz) / (2 * e);
  }
  walkable(x, z) { return this.slope(x, z) < 1.6; }
  // Sample a grid of heights for mesh generation.
  sampleGrid(resolution) {
    const half = this.size / 2;
    const step = this.size / (resolution - 1);
    const heights = new Float32Array(resolution * resolution);
    for (let j = 0; j < resolution; j++)
      for (let i = 0; i < resolution; i++)
        heights[j * resolution + i] = this.height(-half + i * step, -half + j * step);
    return heights;
  }
}
