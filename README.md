# MARVEL BATTLEWORLD — Sovereign Realms

An original open-world superhero action RPG vertical slice, built from scratch:
choose **Thor, Hulk, or Red Hulk**, cross the storm-wracked **Thunderlands**, claim
the first **Resonance Shard**, and confront the **Astral Colossus** at the
Convergence Gate — while the Fracture tears six sovereign realms apart.

> **Status:** playable vertical slice (complete quest loop, boss, saves, all six
> regions streamable). Private pre-license prototype — Marvel names/likenesses would
> require separate rights for public distribution; all code, art and writing here are
> original. See [docs/LICENSE_NOTE.md](docs/LICENSE_NOTE.md).

## Play

```bash
npm install
npm run dev        # http://localhost:5173 — menus, hero select, full game loop
```

**Controls:** WASD move · mouse look · LMB/RMB light/heavy · Q/R/F/C abilities ·
Shift dodge · Space jump · E interact · M world map · Esc pause · P perf HUD.
Fully remappable (Settings → Controls); gamepad + touch supported.

**The loop:** intro cinematic → citadel settlement (talk to villagers) → reach the
Storm Observatory → defeat Stormbound Sentinels → claim the Resonance Shard →
open the Convergence Gate → defeat the Astral Colossus (3 phases) → ending derived
from your choices → free roam across all six realms (Savage Expanse, Crimson Wastes,
Neon Convergence, Hollow Reach, The Convergence).

## Verified (not claimed — measured)

```bash
npm test                 # 125 assertions: systems + full-game integration — all passing
npm run bench            # headless sim benchmark, baseline vs optimized (20 s/scenario)
npm run audit:assets     # meshoptimizer audit (ACMR / fetch-miss measurements)
npm run build            # production bundle (~184 KB gzip)
```

Headline measured results (full detail in [PERFORMANCE_LOG.md](PERFORMANCE_LOG.md)):

- Simulation: worst scenario **0.030 ms/tick optimized** (0.18% of a 60 FPS frame);
  zone-based AI scheduling cuts sim cost 48–57% vs unoptimized baseline.
- Region transitions: 15–47 ms, heap-stable across repeated travel.
- Vertex-cache optimization: −42% fetch misses (tower) to −72% (shuffled exports),
  adoption-guarded by measurement in the live renderer.
- In-app GPU benchmark (Main Menu → Performance Benchmark) measures *your* hardware
  and recommends a graphics preset — no fabricated FPS anywhere.

## Architecture

Engine-agnostic fixed-step simulation core (`src/game`, `src/core` — runs in Node
for tests/benchmarks) + Three.js presentation layer (`src/render`). Ten mandated
open-source technologies assessed in
[docs/REPOSITORY_INTEGRATION_MATRIX.md](docs/REPOSITORY_INTEGRATION_MATRIX.md);
production engine decision (Godot 4) in [docs/ENGINE_DECISION.md](docs/ENGINE_DECISION.md);
full module map in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

```
src/core/    fixed-step loop · remappable/buffered input · versioned saves ·
             quality presets · perf monitor · pools/events/RNG
src/game/    orchestrator · 3 distinct heroes · data-driven abilities · combat ·
             AI FSM + nav · 3-phase boss · quests/story · cinematics ·
             progression · 6 regions/streaming · VFX director state
src/render/  Three.js renderer · procedural rigs/environment · pooled FX ·
             instancing · cinematic camera · meshoptimizer-guarded terrain
vendor/      FastNoiseLite (MIT) · meshoptimizer (MIT) JS adaptations
tools/       test.js · benchmark.js · asset-optimizer.js
docs/        integration matrix · engine decision · architecture ·
             asset pipeline · roadmap · test & benchmark reports
```

## Original story — The Fracture of Battleworld

Across six realms stitched from realities that should never have coexisted, skies
begin to remember worlds that never were. A **Resonance Shard** — memory of an erased
civilization — is being collected by **the Archivist**, who would overwrite every
fragment with a single chosen reality to "save" existence. Your choices across the
realms (stability, independence, memory) shape relationships and determine which of
three endings the Last Horizon offers. Five chapters, original dialogue, no film
material — full structure in `src/game/story.js`.

## Production path

Godot 4 primary (Terrain3D/voxel direct fits), Blender → GLB pipeline, Effekseer VFX
presets, Jolt physics, Recast navigation — each mapped from the prototype's proven
interfaces. Remaining work is enumerated honestly in
[docs/ROADMAP.md](docs/ROADMAP.md) and [PERFORMANCE_LOG.md](PERFORMANCE_LOG.md) §6.

## License

Private prototype. Third-party components: three (MIT), vite (MIT),
FastNoiseLite (MIT), meshoptimizer (MIT) — see docs/LICENSE_NOTE.md. Marvel
characters/marks require separate licensing for any public use.
