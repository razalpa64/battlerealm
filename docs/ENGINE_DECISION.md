# Engine Decision — MARVEL BATTLEWORLD: Sovereign Realms

## Decision

- **Production primary engine: Godot 4** (Forward+ renderer).
- **Executable vertical slice (this repository): Three.js + Node simulation core** —
  the only stack that can be built, run, tested and benchmarked in the development
  sandbox (no GPU, no Blender, no native toolchain). The sim/render split is deliberate:
  all gameplay systems live in engine-agnostic JS (`src/game`, `src/core`) behind clean
  interfaces, so the Godot production track reuses the *architecture and design*, while
  the prototype remains honestly playable and measurable today.

This satisfies the requirement to pick **one** primary runtime (Godot 4 for the shipping
game) without combining engines. The prototype renderer is a development vehicle, not a
second shipping engine.

## Comparison matrix

Scores: 1 (weak) – 5 (strong), judged for *this* project: third-person open-world action
RPG, six streamed regions, cinematic tooling, skeletal animation, heavy custom VFX,
small-team production reality, open-source/licensable pipeline.

| Criterion | Unreal Engine 5 | Godot 4 | WickedEngine | Three.js (web) |
|---|---|---|---|---|
| Visual ceiling (PBR, GI, volumetrics) | 5 | 4 | 4 | 3 |
| Open-world streaming | 5 | 4 (Terrain3D) | 3 (custom) | 3 (custom, proven here) |
| Physics | 5 (Chaos) | 4 | 4 (Jolt-based) | 2 (custom kinematic) |
| Animation (state machines, retarget) | 5 | 4 | 3 | 3 (custom, proven here) |
| Cinematics | 5 (Sequencer) | 4 | 2 | 3 (custom director, proven here) |
| AI/navigation | 5 | 4 | 3 | 3 (custom GridNav, proven here) |
| Terrain/voxel ecosystem | 4 | 5 (Terrain3D + godot_voxel) | 2 | 3 (custom heightfield) |
| Asset pipeline (Blender/glTF) | 5 | 4 (glTF import) | 3 | 4 (glTF loader) |
| Licensing cost/risk | 3 (5% royalty over threshold) | 5 (MIT) | 5 (MIT) | 5 (MIT) |
| Toolchain available in sandbox | 0 | 0 (binary absent) | 0 (C++ build/GPU absent) | 5 (Node + WebGL) |
| Team-scale fit (indie/small studio) | 2 | 5 | 3 | 4 |
| **Total** | **32** | **38** | **27** | **30 (prototype)** |

## Rationale

**Why Godot 4 for production**
- Terrain3D and godot_voxel — two of the mandated repositories — are Godot-native; choosing
  Godot turns them from adaptations into direct integrations.
- MIT license, zero royalty, full source access; Blender/glTF pipeline is first-class.
- Forward+ renderer with clustered lighting, SDFGI and volumetric fog reaches the
  "cinematic stylized-realistic" target without Unreal's runtime cost.
- GDScript/C# + GDExtension path lets Jolt/Recast/Effekseer integrate natively later
  (see REPOSITORY_INTEGRATION_MATRIX.md) instead of being forced into the architecture now.

**Why not Unreal (now):** highest fidelity, but royalty terms, binary/toolchain weight,
and team-scale cost are unjustified before a publisher-funded pivot. Revisit only if a
licensor (Marvel) requires a specific platform/toolchain — at which point the portable
sim-core design (data-driven abilities/heroes/quests/AI) is the migration asset.

**Why not WickedEngine:** strong rendering technology, weak RPG production pipeline
(editor content flow, animation tooling, streaming are thin). Adopting it means building
half an engine team. Retained as a rendering reference (its feature/pipeline documentation
informs our lighting/quality-tier design).

**Why Three.js for the slice:** it is the only candidate that runs *here* — and therefore
the only one whose performance and gameplay claims can be measured rather than asserted
(optimization prompt rule #1: measure first). Its limitations (no native GI, manual
streaming) are handled by design: baked-feel lighting via hemisphere+directional rig,
region-at-a-time streaming, instancing, pooled FX, and quality presets with an in-app
benchmark that recommends settings from measured FPS.

## Consequences / migration path

1. **Portable core:** abilities, heroes, quests, AI, boss phases, progression, cinematics,
   saves and zone simulation are engine-neutral data+logic. A Godot port re-implements
   *adapters* (physics → Jolt/Godot physics, nav → NavigationServer/Recast, VFX →
   Effekseer/Godot particles, rendering → Forward+) behind the same interfaces.
2. **Content:** regions defined by seed+profile data port directly; terrain heights are
   reproducible from FastNoiseLite seeds in any language.
3. **No throwaway gameplay design:** combat feel, boss patterns, quest flow and pacing are
   validated in the slice before production spend.

## Target platforms & hardware budgets (production)

- Windows/Linux desktop (Steam-class): 60 FPS target on High preset hardware; stable 30
  FPS floor on Minimum. Browser prototype targets the same frame budgets at reduced
  fidelity (see PERFORMANCE_LOG.md for measured sim costs and the in-app GPU benchmark).
