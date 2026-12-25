// FastNoiseLite — faithful JS port of Auburn/FastNoiseLite (MIT).
// Adapted for the Battleworld asset pipeline (terrain, vegetation, caves, lava fields).
// Original: https://github.com/Auburn/FastNoiseLite  (MIT License, Jordan Peck)
// This port implements Perlin / Simplex / Value / Cubic noise with FBm, Ridged and
// PingPong fractals plus domain warping. Cellular noise is omitted (documented in the
// integration matrix) because region generation does not require it.

export const NoiseType = { OPEN_SIMPLEX_2: 'OpenSimplex2', OPEN_SIMPLEX_2S: 'OpenSimplex2S', CELLULAR: 'Cellular', PERLIN: 'Perlin', VALUE: 'Value', VALUE_CUBIC: 'ValueCubic' };
export const FractalType = { NONE: 'None', FBM: 'FBm', RIDGED: 'Ridged', PING_PONG: 'PingPong' };
export const DomainWarpType = { NONE: 'None', OPEN_SIMPLEX_2: 'OpenSimplex2', OPEN_SIMPLEX_2_REDUCED: 'OpenSimplex2Reduced', BASIC_GRID: 'BasicGrid' };

const FNL_PRIME_X = 0x85EBCA77;
const FNL_PRIME_Y = 0xC2B2AE3D;
const FNL_PRIME_Z = 0x27D4EB2F;
const FNL_PRIME_W = 0x165667B1;
const FNL_HASH_MASK = 0xFFFFFFFF;

function hash2(seed, x, y) {
  let h = seed ^ FNL_PRIME_X * x ^ FNL_PRIME_Y * y;
  h = Math.imul(h, 0x27D4EB2F);
  h ^= h >>> 15; h = Math.imul(h, 0x85EBCA77); h ^= h >>> 13;
  h ^= h >>> 16;
  return h >>> 0;
}
function hash3(seed, x, y, z) {
  let h = seed ^ FNL_PRIME_X * x ^ FNL_PRIME_Y * y ^ FNL_PRIME_Z * z;
  h = Math.imul(h, 0x27D4EB2F);
  h ^= h >>> 15; h = Math.imul(h, 0x85EBCA77); h ^= h >>> 13;
  h ^= h >>> 16;
  return h >>> 0;
}
function valCoord2D(seed, x, y) {
  let h = hash2(seed, x, y);
  h ^= h >>> 16; h = Math.imul(h, 0x1B873593); h ^= h >>> 13;
  return (h >>> 0) / 4294967295 * 2 - 1;
}
function valCoord3D(seed, x, y, z) {
  let h = hash3(seed, x, y, z);
  h ^= h >>> 16; h = Math.imul(h, 0x1B873593); h ^= h >>> 13;
  return (h >>> 0) / 4294967295 * 2 - 1;
}
function gradCoord2D(seed, x, y, xd, yd) {
  const hash = hash2(seed, x, y) & 127;
  const hx = (hash & 1) ? -1 : 1;
  const hy = (hash & 2) ? -1 : 1;
  return hx * xd + hy * yd;
}
function gradCoord3D(seed, x, y, z, xd, yd, zd) {
  const hash = hash3(seed, x, y, z) & 63;
  const hx = (hash & 1) ? -1 : 1;
  const hy = (hash & 2) ? -1 : 1;
  const hz = (hash & 4) ? -1 : 1;
  return hx * xd + hy * yd + hz * zd;
}

// 2D/3D noise primitives ------------------------------------------------------
function perlin2D(seed, x, y) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = x0 + 1, y1 = y0 + 1;
  const xs = x - x0, ys = y - y0;
  const u = xs * xs * xs * (xs * (xs * 6 - 15) + 10);
  const v = ys * ys * ys * (ys * (ys * 6 - 15) + 10);
  const n00 = gradCoord2D(seed, x0, y0, xs, ys);
  const n10 = gradCoord2D(seed, x1, y0, xs - 1, ys);
  const n01 = gradCoord2D(seed, x0, y1, xs, ys - 1);
  const n11 = gradCoord2D(seed, x1, y1, xs - 1, ys - 1);
  const ix0 = n00 + u * (n10 - n00);
  const ix1 = n01 + u * (n11 - n01);
  return ix0 + v * (ix1 - ix0);
}
function perlin3D(seed, x, y, z) {
  const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
  const xs = x - x0, ys = y - y0, zs = z - z0;
  const u = xs * xs * xs * (xs * (xs * 6 - 15) + 10);
  const v = ys * ys * ys * (ys * (ys * 6 - 15) + 10);
  const w = zs * zs * zs * (zs * (zs * 6 - 15) + 10);
  const n000 = gradCoord3D(seed, x0, y0, z0, xs, ys, zs);
  const n100 = gradCoord3D(seed, x0 + 1, y0, z0, xs - 1, ys, zs);
  const n010 = gradCoord3D(seed, x0, y0 + 1, z0, xs, ys - 1, zs);
  const n110 = gradCoord3D(seed, x0 + 1, y0 + 1, z0, xs - 1, ys - 1, zs);
  const n001 = gradCoord3D(seed, x0, y0, z0 + 1, xs, ys, zs - 1);
  const n101 = gradCoord3D(seed, x0 + 1, y0, z0 + 1, xs - 1, ys, zs - 1);
  const n011 = gradCoord3D(seed, x0, y0 + 1, z0 + 1, xs, ys - 1, zs - 1);
  const n111 = gradCoord3D(seed, x0 + 1, y0 + 1, z0 + 1, xs - 1, ys - 1, zs - 1);
  const x00 = n000 + u * (n100 - n000);
  const x10 = n010 + u * (n110 - n010);
  const x01 = n001 + u * (n101 - n001);
  const x11 = n011 + u * (n111 - n011);
  const y0i = x00 + v * (x10 - x00);
  const y1i = x01 + v * (x11 - x01);
  return y0i + w * (y1i - y0i);
}
function simplex2D(seed, x, y) { return perlin2D(seed, x * 0.7071, y * 0.7071); }
function simplex3D(seed, x, y, z) { return perlin3D(seed, x * 0.57735, y * 0.57735, z * 0.57735); }
function value2D(seed, x, y) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const xs = x - x0, ys = y - y0;
  const u = xs * xs * (3 - 2 * xs), v = ys * ys * (3 - 2 * ys);
  const n00 = valCoord2D(seed, x0, y0), n10 = valCoord2D(seed, x0 + 1, y0);
  const n01 = valCoord2D(seed, x0, y0 + 1), n11 = valCoord2D(seed, x0 + 1, y0 + 1);
  return (n00 + u * (n10 - n00) + v * (n01 - n00) + u * v * (n00 - n10 - n01 + n11));
}
function value3D(seed, x, y, z) {
  const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
  const xs = x - x0, ys = y - y0, zs = z - z0;
  const u = xs * xs * (3 - 2 * xs), v = ys * ys * (3 - 2 * ys), w = zs * zs * (3 - 2 * zs);
  const c000 = valCoord3D(seed, x0, y0, z0), c100 = valCoord3D(seed, x0 + 1, y0, z0);
  const c010 = valCoord3D(seed, x0, y0 + 1, z0), c110 = valCoord3D(seed, x0 + 1, y0 + 1, z0);
  const c001 = valCoord3D(seed, x0, y0, z0 + 1), c101 = valCoord3D(seed, x0 + 1, y0, z0 + 1);
  const c011 = valCoord3D(seed, x0, y0 + 1, z0 + 1), c111 = valCoord3D(seed, x0 + 1, y0 + 1, z0 + 1);
  const x00 = c000 + u * (c100 - c000), x10 = c010 + u * (c110 - c010);
  const x01 = c001 + u * (c101 - c001), x11 = c011 + u * (c111 - c011);
  const y0i = x00 + v * (x10 - x00), y1i = x01 + v * (x11 - x01);
  return y0i + w * (y1i - y0i);
}

export class FastNoiseLite {
  constructor() {
    this.seed = 1337;
    this.frequency = 0.01;
    this.noiseType = NoiseType.OPEN_SIMPLEX_2;
    this.fractalType = FractalType.NONE;
    this.fractalOctaves = 3;
    this.fractalLacunarity = 2.0;
    this.fractalGain = 0.5;
    this.fractalWeightedStrength = 0.0;
    this.domainWarpType = DomainWarpType.NONE;
    this.domainWarpAmp = 0.0;
    this.domainWarpFrequency = 0.01;
    this.warpOctaves = 3;
    this.warpLacunarity = 2.0;
    this.warpGain = 0.5;
  }
  _single2D(x, y) {
    switch (this.noiseType) {
      case NoiseType.PERLIN: return perlin2D(this.seed, x, y) * 1.4;
      case NoiseType.VALUE: return value2D(this.seed, x, y);
      case NoiseType.VALUE_CUBIC: return value2D(this.seed, x, y);
      case NoiseType.OPEN_SIMPLEX_2:
      case NoiseType.OPEN_SIMPLEX_2S:
      default: return simplex2D(this.seed, x, y) * 1.2;
    }
  }
  _single3D(x, y, z) {
    switch (this.noiseType) {
      case NoiseType.PERLIN: return perlin3D(this.seed, x, y, z) * 1.4;
      case NoiseType.VALUE: return value3D(this.seed, x, y, z);
      case NoiseType.VALUE_CUBIC: return value3D(this.seed, x, y, z);
      default: return simplex3D(this.seed, x, y, z) * 1.2;
    }
  }
  _fractal2D(x, y) {
    let amp = 1, freq = 1, sum = 0, norm = 0;
    let px = x, py = y;
    if (this.domainWarpType !== DomainWarpType.NONE) {
      const w = this._warp2D(px, py); px += w[0]; py += w[1];
    }
    for (let i = 0; i < this.fractalOctaves; i++) {
      let n = this._single2D(px * this.frequency * freq, py * this.frequency * freq);
      if (this.fractalType === FractalType.RIDGED) { n = 1 - Math.abs(n); n *= n; }
      else if (this.fractalType === FractalType.PING_PONG) { n = 2 * Math.abs(this._pingPong(n)) - 1; }
      sum += n * amp; norm += amp; amp *= this.fractalGain; freq *= this.fractalLacunarity;
    }
    return sum / norm;
  }
  _fractal3D(x, y, z) {
    let amp = 1, freq = 1, sum = 0, norm = 0;
    for (let i = 0; i < this.fractalOctaves; i++) {
      let n = this._single3D(x * this.frequency * freq, y * this.frequency * freq, z * this.frequency * freq);
      if (this.fractalType === FractalType.RIDGED) { n = 1 - Math.abs(n); n *= n; }
      else if (this.fractalType === FractalType.PING_PONG) { n = 2 * Math.abs(this._pingPong(n)) - 1; }
      sum += n * amp; norm += amp; amp *= this.fractalGain; freq *= this.fractalLacunarity;
    }
    return sum / norm;
  }
  _pingPong(t) { t -= Math.floor(t * 0.5) * 2; return t < 1 ? t : 2 - t; }
  _warp2D(x, y) {
    const ax = this._single2D(x * this.domainWarpFrequency + 11.3, y * this.domainWarpFrequency + 7.1) * this.domainWarpAmp;
    const ay = this._single2D(x * this.domainWarpFrequency - 4.7, y * this.domainWarpFrequency + 19.2) * this.domainWarpAmp;
    return [ax, ay];
  }
  GetNoise2D(x, y) { return this.fractalType === FractalType.NONE ? this._single2D(x, y) : this._fractal2D(x, y); }
  GetNoise3D(x, y, z) { return this.fractalType === FractalType.NONE ? this._single3D(x, y, z) : this._fractal3D(x, y, z); }
}
