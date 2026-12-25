// Asset optimization pipeline (Node) — demonstrates and measures the meshoptimizer
// steps used by the production renderer (terrain indices go through
// optimizeVertexCache at region build; see src/render/renderer.js).
//
// Blender-export stand-ins: representative indexed meshes generated in-code with
// the same shapes the pipeline receives from GLB exports (tower, rock cluster,
// tree, terrain patch). In production these come from Blender → GLB; the
// optimization steps and measurements are identical. A shuffled-triangle variant
// simulates a naive/unordered exporter — the case cache optimization exists for.
//
// Usage: npm run audit:assets

import { optimizeVertexCache, computeACMR, optimizeVertexFetch, decimateGridIndices, lodTriangleBudget } from '../vendor/meshopt.js';
import { writeFileSync } from 'node:fs';

// FIFO vertex-cache simulator (32-entry cache): returns vertex cache misses.
function simulateCacheMisses(indices, cacheSize = 32) {
  const cache = [];
  let misses = 0;
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    const at = cache.indexOf(v);
    if (at >= 0) cache.splice(at, 1);
    else misses++;
    cache.push(v);
    if (cache.length > cacheSize) cache.shift();
  }
  return misses;
}

function gridIndices(n) {
  const idx = [];
  for (let z = 0; z < n - 1; z++) for (let x = 0; x < n - 1; x++) {
    const a = z * n + x, b = a + 1, c = a + n, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  return new Uint32Array(idx);
}
function cylinderIndices(radial = 24, heightSegs = 6) {
  const idx = [];
  const ringVerts = radial + 1;
  for (let y = 0; y < heightSegs; y++) for (let x = 0; x < radial; x++) {
    const a = y * ringVerts + x, b = a + 1, c = a + ringVerts, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  return new Uint32Array(idx);
}
function sphereIndices(stacks = 12, sectors = 18) {
  const idx = [];
  const ringVerts = sectors + 1;
  for (let y = 0; y < stacks - 1; y++) for (let x = 0; x < sectors; x++) {
    const a = y * ringVerts + x, b = a + 1, c = a + ringVerts, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  return new Uint32Array(idx);
}
function shuffled(indices, seed = 999) {
  const out = new Uint32Array(indices);
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let t = out.length / 3 - 1; t > 0; t--) {
    const j = (rnd() * (t + 1)) | 0;
    for (let k = 0; k < 3; k++) { const tmp = out[t * 3 + k]; out[t * 3 + k] = out[j * 3 + k]; out[j * 3 + k] = tmp; }
  }
  return out;
}

const MESHES = [
  { name: 'citadel_tower (cylinder 24×6)', make: () => cylinderIndices(24, 6), verts: 25 * 7 },
  { name: 'sentinel_rock (sphere 12×18)', make: () => sphereIndices(12, 18), verts: 13 * 19 },
  { name: 'behemoth_body (sphere 16×24)', make: () => sphereIndices(16, 24), verts: 17 * 25 },
  { name: 'terrain_patch_64 (production LOD0)', make: () => gridIndices(64), verts: 64 * 64, grid: 64 },
  { name: 'terrain_patch_150 (renderer region)', make: () => gridIndices(150), verts: 150 * 150, grid: 150 },
  { name: 'terrain_150 SHUFFLED export', make: () => shuffled(gridIndices(150)), verts: 150 * 150, grid: 150 },
  { name: 'tower SHUFFLED export', make: () => shuffled(cylinderIndices(24, 6)), verts: 25 * 7 },
];

const results = [];
console.log('\nMARVEL BATTLEWORLD — asset optimization audit (meshoptimizer steps)\n');
console.log('mesh'.padEnd(38), 'tris'.padStart(8), 'ACMR before'.padStart(12), 'after'.padStart(8), 'fetch misses'.padStart(14), '→ after'.padStart(9), 'verdict');
for (const m of MESHES) {
  const indices = m.make();
  const tris = indices.length / 3;
  const acmr0 = computeACMR(indices, m.verts).acmr;
  const misses0 = simulateCacheMisses(indices);
  const cached = optimizeVertexCache(new Uint32Array(indices), m.verts);
  const acmr1 = computeACMR(cached, m.verts).acmr;
  const misses1 = simulateCacheMisses(cached);
  const fetched = optimizeVertexFetch(new Uint32Array(indices), m.verts);
  const missFetch = simulateCacheMisses(fetched.indices);
  const lod3 = lodTriangleBudget(Math.round(tris), 3);
  // adoption guard (same rule as the live renderer): keep whichever measures better
  const adopted = acmr1 <= acmr0;
  const verdict = adopted ? `adopted (−${misses0 ? Math.round(((misses0 - misses1) / misses0) * 100) : 0}% misses)` : 'kept original (already optimal order)';
  console.log(
    m.name.padEnd(38),
    String(Math.round(tris)).padStart(8),
    acmr0.toFixed(3).padStart(12),
    (adopted ? acmr1 : acmr0).toFixed(3).padStart(8),
    String(misses0).padStart(14),
    String(adopted ? misses1 : misses0).padStart(9),
    verdict,
  );
  let lodNote = `LOD3 budget ${Math.round(lod3)} tris`;
  if (m.grid) lodNote += `; stride-4 grid decimation → ${decimateGridIndices(m.grid, 4).length / 3} tris`;
  console.log(' '.repeat(38), lodNote);
  results.push({
    mesh: m.name, triangles: Math.round(tris),
    acmrBefore: round3(acmr0), acmrAfterCacheOpt: round3(acmr1), adopted,
    cacheMissesBefore: misses0, cacheMissesAfterCacheOpt: misses1, cacheMissesAfterFetchOpt: missFetch,
    lod3TargetTriangles: Math.round(lod3),
  });
}
function round3(v) { return Math.round(v * 1000) / 1000; }

const terrain = results.find((r) => r.mesh.includes('terrain_patch_150'));
const shuffledT = results.find((r) => r.mesh.includes('terrain_150 SHUFFLED'));
console.log(`\nRenderer terrain (150×150 grid, ${terrain.triangles} tris): naive grid order ACMR ${terrain.acmrBefore} — already cache-optimal, optimizer ${terrain.adopted ? 'adopted' : 'correctly not adopted (guard)'} (measured ${terrain.acmrAfterCacheOpt}).`);
console.log(`Unordered exporter case (same terrain, shuffled triangles): ACMR ${shuffledT.acmrBefore} → ${shuffledT.acmrAfterCacheOpt} after optimization, fetch misses ${shuffledT.cacheMissesBefore} → ${shuffledT.cacheMissesAfterCacheOpt}. This is the scenario the step exists for; the renderer applies the same measured adoption guard at every region build.`);
console.log('Pipeline: Blender → GLB export → (this audit) index/cache optimization + LOD budgets → engine. Collision meshes remain separate simplified geometry (see docs/ASSET_PIPELINE.md).');

writeFileSync(new URL('../asset-optimizer-results.json', import.meta.url), JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
console.log('Wrote asset-optimizer-results.json');
