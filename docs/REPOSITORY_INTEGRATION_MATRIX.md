# Repository Integration Matrix — MARVEL BATTLEWORLD: Sovereign Realms

Assessment of the ten mandated open-source repositories against this project's
architecture. Every repository was inspected via the GitHub API (stars, language,
license, default branch) on 2026-12-25 before any integration decision. Integration
requires a measured technical benefit — *downloaded ≠ integrated*.

Project architecture in one line: an **engine-agnostic fixed-step simulation core**
(`src/game`, `src/core` — runs in Node and browser) plus a **Three.js presentation
layer** (`src/render`). The production-native track is Godot 4 (see
[ENGINE_DECISION.md](ENGINE_DECISION.md)); where a repository is Godot-native, the
prototype reproduces its technique and the matrix says so explicitly.

## Summary

| # | Repository | Lang | License | Decision |
|---|-----------|------|---------|----------|
| 1 | jrouwe/JoltPhysics | C++ | Jolt License (MIT-style) | Technical reference (prototype adaptation) |
| 2 | TokisanGames/Terrain3D | C++ (Godot) | MIT | Direct integration (production Godot track) |
| 3 | effekseer/Effekseer | C++ | Effekseer License (BSD-style) | Technical reference + technique adaptation |
| 4 | Zylann/godot_voxel | C++ (Godot) | MIT | Technical reference (selective destruction) |
| 5 | recastnavigation/recastnavigation | C++ | MIT | Compatible adaptation (GridNav A*) |
| 6 | RodZill4/material-maker | GDScript (Godot) | MIT | Asset-production tool (production track) |
| 7 | guillaumeblanc/ozz-animation | C++ | MIT | Technical reference (not adopted — see notes) |
| 8 | turanszkij/WickedEngine | C++ | MIT | Alternative engine candidate (not selected) |
| 9 | zeux/meshoptimizer | C++ | MIT | **Direct integration** (vendored JS adaptation) |
| 10 | Auburn/FastNoiseLite | C++ (+ ports) | MIT | **Direct integration** (vendored JS port) |

Supporting (not mandated): mrdoob/three.js (MIT) — prototype renderer;
pmndrs/react-three-fiber — evaluated, not used (vanilla Three.js keeps the bundle
and dependency surface minimal); blender/blender + KhronosGroup/glTF-Blender-IO —
production content pipeline (not runnable in the dev sandbox; see ASSET_PIPELINE.md).

## Per-repository assessment

### 1. JoltPhysics — physics
- **What:** high-performance rigid-body/character physics (Horizon Forbidden West, Death Stranding 2 class).
- **Use here:** character collision, knockback, destruction debris (production).
- **Compatibility:** engine-agnostic C++ library; no JS/WASM build vendored in sandbox.
- **Decision:** *Technical reference.* The prototype implements a fixed-step kinematic
  character solver with terrain grounding, momentum, dash impulses and i-frame combat
  windows (`src/game/orchestrator.js`) — the same *interfaces* Jolt would fill in a
  native build (collision layers, sleeping bodies, pooled debris are pre-designed hooks).
  Do not simulate decorative objects rigidly (spec rule) — debris stays pooled/visual.

### 2. Terrain3D — large terrain
- **What:** sculptable, streamable heightfield terrain with LOD for Godot 4.
- **Use here:** all six regions' heightfields (production Godot track: direct integration).
- **Prototype adaptation:** `src/game/terrain.js` reproduces the technique — per-region
  heightfield profiles, citadel flattening, slope-based walkability — sampled identically
  by physics and by the renderer's mesh (single source of truth).

### 3. Effekseer — particle/VFX
- **What:** real-time particle editor + runtime (anime/combat VFX workflows).
- **Use here:** Thor's lightning, impact rings, trails, boss effects (production: Effekseer
  `.efk` presets per hero).
- **Prototype adaptation:** `src/game/fx.js` (VfxDirector state model: freeze-frame,
  silhouette flash, inversion pulse, burst lines, afterimages, camera punch, quality
  tiers, reduced-flashing clamps) + pooled renderer effects in `src/render/renderer.js`.
  Effect *presets* map 1:1 to future Effekseer authoring.

### 4. godot_voxel — voxel terrain
- **What:** editable voxel worlds for Godot (destruction, caves, large-world streaming).
- **Decision:** *Technical reference* for selective destruction only (Hulk breaking rocks /
  pre-fractured props). The whole world is **not** voxel: heightfield + meshes won on
  performance and art control. Voxel experimentation is scoped to the Hollow Reach in the
  production roadmap.

### 5. recastnavigation — navmesh/pathfinding
- **What:** navmesh generation + Detour pathfinding (industry standard).
- **Prototype adaptation:** `src/game/nav.js` — baked uniform-grid walkability (from the
  same terrain), A* with binary heap, per-agent path caching with goal-cell keys,
  throttled re-computation. This mirrors Recast's *usage pattern* (bake offline, query
  cheaply, cache aggressively) in pure JS.
- **Production:** native Recast/Detour or Godot NavigationServer + Terrain3D-baked meshes;
  the AI state machine (`src/game/ai.js`) is engine-neutral and ports unchanged.

### 6. material-maker — procedural PBR materials
- **What:** node-based procedural material/texture authoring (Godot).
- **Decision:** *Asset-production tool* for the production track (stone, gold, basalt,
  lava, crystal libraries). Prototype uses generated canvas facade/plaza textures +
  physically-based material constants; exports swap in without code changes.

### 7. ozz-animation — skeletal animation runtime
- **What:** optimized skeletal sampling/blending/compression.
- **Decision:** *Not adopted.* The spec itself warns against a second animation runtime.
  The prototype's `AnimController` (state machine, blend windows, animation events,
  velocity-grounded locomotion) + procedural posing covers the slice's needs; ozz remains
  the documented choice if skeletal counts/compression demands outgrow it in production.

### 8. WickedEngine — full engine
- **Decision:** *Alternative engine candidate — evaluated, not selected.* Excellent renderer
  (deferred/clustered lighting, volumetrics) but adopting it means building the RPG
  production pipeline (content editor flow, animation/VFX tooling, streaming) largely by
  hand. Retained as rendering-architecture reference. See ENGINE_DECISION.md.

### 9. meshoptimizer — mesh optimization ✅ integrated
- **Integration:** `vendor/meshopt.js` (MIT attribution retained). `optimizeVertexCache`
  runs on every region's terrain indices in the renderer behind a **measured adoption
  guard** (ACMR compared before/after; better order wins).
- **Audit finding (fixed):** the first adaptation's scoring was inverted — it *worsened*
  ACMR by ~50%. Replaced with a correct adjacency-greedy Forsyth-style optimizer.
  Measured (tools/asset-optimizer.js): tower ACMR 1.042→0.608 (−42% fetch misses);
  shuffled-export terrain 2.999→1.127 (−72%). Terrain grids are already cache-optimal,
  and the guard correctly keeps the original order there.

### 10. FastNoiseLite — procedural noise ✅ integrated
- **Integration:** `vendor/fastnoise-lite.js` (MIT). Perlin/Value/Simplex + FBm/Ridged/
  PingPong fractals + domain warp. Drives all six region heightfields
  (`src/game/terrain.js`) and shares the exact sampling between physics, nav and rendering.
- **API note:** the JS port uses fields + `GetNoise2D` (verified against the vendored
  source; terrain adapts accordingly).

## Dependency register

| Dependency | Version | License | Purpose | Attribution |
|-----------|---------|---------|---------|-------------|
| three | ^0.160.0 | MIT | WebGL renderer (prototype) | threejs.org |
| vite | ^5.0.0 | MIT | dev server / bundler | vitejs.dev |
| vendor/fastnoise-lite.js | local port | MIT | terrain noise | Auburn/FastNoiseLite |
| vendor/meshopt.js | local port | MIT | index cache optimization, LOD budgets | zeux/meshoptimizer |

No paid assets. No ripped game/movie assets. All characters/environments in the slice are
procedurally generated in-code (see ASSET_PIPELINE.md for the production Blender path).
