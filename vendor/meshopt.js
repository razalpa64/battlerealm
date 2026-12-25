// meshopt.js — focused JS adaptation of zeux/meshoptimizer (MIT).
// We integrate the *index* optimizers (highest value, well-specified) and a grid
// decimator used for terrain LOD. The full quadric edge-collapse simplifier and
// WASM builds are documented as the production path in docs/REPOSITORY_INTEGRATION_MATRIX.md.
// These functions are pure (no rendering dependency) so they run in Node for offline
// asset processing (tools/asset-optimizer.js) and in-browser for runtime LOD.

// Tom Forsyth vertex-cache optimization (greedy, adjacency-accelerated).
// Emits triangles in an order that maximizes reuse of a small LRU vertex cache:
// candidates are triangles sharing a vertex with the cache; the best-scoring
// (most cache hits, most-recent hits weighted highest) is emitted next. When no
// candidate shares the cache, seeding falls back to the next triangle in the
// original order, preserving exporter locality instead of jumping around.
export function optimizeVertexCache(indices, vertexCount, cacheSize = 16) {
  const triCount = (indices.length / 3) | 0;
  const out = new Uint32Array(triCount * 3);
  const done = new Uint8Array(triCount);
  const adjacency = new Array(vertexCount);
  for (let v = 0; v < vertexCount; v++) adjacency[v] = [];
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) adjacency[indices[t * 3 + k]].push(t);
  }
  const cache = []; // LRU: index 0 = oldest, end = most recent
  const inCache = new Uint8Array(vertexCount);
  const candidates = new Set();
  let emitted = 0, writePos = 0, cursor = 0;

  function cacheInsert(v) {
    if (inCache[v]) {
      const at = cache.indexOf(v);
      if (at >= 0) cache.splice(at, 1);
    } else {
      inCache[v] = 1;
      if (cache.length >= cacheSize) { const evicted = cache.shift(); inCache[evicted] = 0; }
    }
    cache.push(v);
  }
  function scoreTri(t) {
    let s = 0;
    for (let k = 0; k < 3; k++) {
      const v = indices[t * 3 + k];
      if (inCache[v]) s += 2 + (cache.length - cache.indexOf(v)) / cacheSize;
      else s -= 1;
    }
    return s;
  }
  while (emitted < triCount) {
    let best = -1, bestScore = -Infinity;
    for (const t of candidates) {
      if (done[t]) continue;
      const s = scoreTri(t);
      if (s > bestScore) { bestScore = s; best = t; }
    }
    if (best < 0) {
      while (cursor < triCount && done[cursor]) cursor++;
      if (cursor >= triCount) break;
      best = cursor;
    }
    done[best] = 1;
    candidates.delete(best);
    const b = best * 3;
    out[writePos++] = indices[b]; out[writePos++] = indices[b + 1]; out[writePos++] = indices[b + 2];
    emitted++;
    for (let k = 0; k < 3; k++) {
      const v = indices[b + k];
      cacheInsert(v);
      for (const t of adjacency[v]) if (!done[t]) candidates.add(t);
    }
  }
  return out;
}

// Average cache miss ratio — a measurable, comparable quality metric.
export function computeACMR(indices, vertexCount) {
  const cache = []; const used = new Set();
  let misses = 0;
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    if (!cache.includes(v)) { misses++; cache.unshift(v); if (cache.length > 16) cache.pop(); }
    used.add(v);
  }
  const acmr = misses / (indices.length / 3);
  return { acmr, verticesReferenced: used.size };
}

// Reorder vertices to maximize vertex fetch locality (vertex fetch optimization).
export function optimizeVertexFetch(indices, vertexCount) {
  const remap = new Int32Array(vertexCount).fill(-1);
  let next = 0;
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    if (remap[v] < 0) remap[v] = next++;
    indices[i] = remap[v];
  }
  return { remap, liveVertices: next, indices };
}

// Terrain grid decimation: build LOD index buffer at a stride (1=full, 2=half, ...).
// Produces an indexed triangle list over a (size+1)x(size+1) grid skipping cells.
export function decimateGridIndices(size, stride) {
  const idx = [];
  for (let z = 0; z < size; z += stride) {
    for (let x = 0; x < size; x += stride) {
      const x1 = Math.min(x + stride, size);
      const z1 = Math.min(z + stride, size);
      const a = z * (size + 1) + x;
      const b = z * (size + 1) + x1;
      const c = z1 * (size + 1) + x;
      const d = z1 * (size + 1) + x1;
      idx.push(a, c, b, b, c, d);
    }
  }
  return new Uint32Array(idx);
}

// Compute a simple quadric-style LOD target count for reporting only.
export function lodTriangleBudget(fullTris, level) {
  return Math.max(2, Math.floor(fullTris / Math.pow(4, level)));
}
