// Grid-based navigation mesh + A* pathfinding — an adaptation of the Recast
// concept (a baked navmesh sampled as a uniform grid, with throttled queries and
// path result caching). Used by enemy AI, civilians and the boss. (Spec §5, §9)
import { distXZ } from '../core/mathx.js';

export class GridNav {
  constructor(size, cell, walkableFn) {
    this.size = size; this.cell = cell; this.n = Math.ceil(size / cell);
    this.grid = new Uint8Array(this.n * this.n);
    for (let z = 0; z < this.n; z++)
      for (let x = 0; x < this.n; x++)
        this.grid[z * this.n + x] = walkableFn(x * cell - size / 2, z * cell - size / 2) ? 1 : 0;
    this.cache = new Map(); // agentId -> { goalKey, path, idx }
  }
  idx(x, z) { return z * this.n + x; }
  cellAt(wx, wz) {
    const x = Math.floor((wx + this.size / 2) / this.cell);
    const z = Math.floor((wz + this.size / 2) / this.cell);
    return { x: clampI(x, 0, this.n - 1), z: clampI(z, 0, this.n - 1) };
  }
  walkableAt(wx, wz) {
    const c = this.cellAt(wx, wz);
    return this.grid[this.idx(c.x, c.z)] === 1;
  }
  // A* from world pos a to world pos b. Returns array of world Vec3 waypoints (XZ).
  findPath(ax, az, bx, bz, maxExpand = 4000) {
    const s = this.cellAt(ax, az), g = this.cellAt(bx, bz);
    if (!this.walkableAt(bx, bz)) { // snap goal to nearest walkable
      const snapped = this._nearestWalkable(g.x, g.z); if (!snapped) return [];
      g.x = snapped.x; g.z = snapped.z;
    }
    const open = new MinHeap();
    const came = new Map();
    const gScore = new Map();
    const startK = this.idx(s.x, s.z);
    open.push(startK, 0);
    gScore.set(startK, 0);
    let expanded = 0;
    const goalK = this.idx(g.x, g.z);
    while (!open.empty() && expanded < maxExpand) {
      const cur = open.pop();
      if (cur === goalK) return this._reconstruct(came, cur);
      expanded++;
      const cx = cur % this.n, cz = (cur - cx) / this.n;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = cx + dx, nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= this.n || nz >= this.n) continue;
        if (this.grid[this.idx(nx, nz)] === 0) continue;
        const nk = this.idx(nx, nz);
        const step = (dx && dz) ? 1.4142 : 1;
        const tentative = (gScore.get(cur) ?? Infinity) + step;
        if (tentative < (gScore.get(nk) ?? Infinity)) {
          came.set(nk, cur);
          gScore.set(nk, tentative);
          const h = Math.hypot(nx - g.x, nz - g.z);
          open.push(nk, tentative + h);
        }
      }
    }
    return [];
  }
  _reconstruct(came, cur) {
    const path = [];
    while (cur !== undefined) {
      const x = cur % this.n, z = (cur - x) / this.n;
      path.push({ x: x * this.cell - this.size / 2 + this.cell / 2, z: z * this.cell - this.size / 2 + this.cell / 2 });
      cur = came.get(cur);
    }
    path.reverse();
    return path;
  }
  _nearestWalkable(x, z) {
    for (let r = 1; r < this.n; r++)
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= this.n || nz >= this.n) continue;
        if (this.grid[this.idx(nx, nz)] === 1) return { x: nx, z: nz };
      }
    return null;
  }
  // Cached, throttled request: recompute only when goal cell differs.
  requestPath(agentId, ax, az, bx, bz) {
    const key = `${Math.round(bx / this.cell)}_${Math.round(bz / this.cell)}`;
    const cached = this.cache.get(agentId);
    if (cached && cached.goalKey === key) return cached.path;
    const path = this.findPath(ax, az, bx, bz);
    this.cache.set(agentId, { goalKey: key, path, idx: 0 });
    return path;
  }
}

class MinHeap {
  constructor() { this.h = []; }
  empty() { return this.h.length === 0; }
  push(node, pri) { this.h.push({ node, pri }); this._up(this.h.length - 1); }
  pop() { const top = this.h[0].node; const last = this.h.pop(); if (this.h.length) { this.h[0] = last; this._down(0); } return top; }
  _up(i) { while (i > 0) { const p = (i - 1) >> 1; if (this.h[p].pri <= this.h[i].pri) break; [this.h[p], this.h[i]] = [this.h[i], this.h[p]]; i = p; } }
  _down(i) { const n = this.h.length; for (;;) { let l = 2 * i + 1, r = 2 * i + 2, m = i; if (l < n && this.h[l].pri < this.h[m].pri) m = l; if (r < n && this.h[r].pri < this.h[m].pri) m = r; if (m === i) break; [this.h[m], this.h[i]] = [this.h[i], this.h[m]]; i = m; } }
}
function clampI(v, a, b) { return v < a ? a : v > b ? b : v; }
