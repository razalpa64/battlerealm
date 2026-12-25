# Asset Pipeline — Blender → Optimization → Engine

## Principle

Editable sources live outside the shipped build; runtime exports are optimized,
measured artifacts. The pipeline is designed for the Godot 4 production track and is
exercised today by the prototype's procedural stand-ins through the *same*
optimization steps (so the measured gains below are real, not projected).

## Folder contract

```
assets_src/            (gitignored — editable sources, licenses recorded)
  blender/
    heroes/            .blend sources (thor, hulk, red_hulk, + future heroes)
    enemies/           sentinels, behemoth, stalker, furnace, phantom, colossus
    environments/      per-region architecture/terrain sculpt sources
    props/             rocks, crystals, vegetation, industrial props
    vfx/               Effekseer .efk sources (production track)
  textures/            Substance/Material-Maker sources + exports
assets/                (committed — optimized runtime GLB + textures, manifest-checked)
  heroes/ enemies/ environments/ props/ vfx/
docs/ASSET_MANIFEST.md (provenance: source, author, license, version per asset)
```

## Naming & export rules

- `mesh_<category>_<name>_lod{n}.glb`, textures `<name>_<map>_<size>.png` (sRGB albedo,
  linear data maps), animations `<hero>_<clip>` on a shared retargetable skeleton rig.
- glTF Binary with Draco/meshopt compression; one material slot per mesh unless justified;
  UV2 lightmaps only where baked lighting is used.
- Scale: 1 unit = 1 m; origin at ground-contact center for characters/props; +Y up.
- Collision is a **separate simplified mesh** (`_col`) — never the visual mesh.

## Optimization pass (automated, measured)

`npm run audit:assets` (`tools/asset-optimizer.js`) runs the meshoptimizer steps on
representative exports and prints a table; the live renderer applies the same
`optimizeVertexCache` with a measured adoption guard at region build.

Measured results (this repo, Node 22):

| Mesh | Triangles | ACMR before → after | Fetch misses before → after |
|---|---|---|---|
| Citadel tower (Blender-style cylinder) | 288 | 1.042 → 0.608 | 300 → 175 (−42%) |
| Sentinel rock (sphere) | 396 | 1.056 → 0.932 | 418 → 267 (−36%) |
| Behemoth body (sphere) | 720 | 1.042 → 0.981 | 750 → 498 (−34%) |
| Terrain 150² grid (naive order) | 44,402 | 1.007 → 1.151* | 44,700 → kept original* |
| Terrain 150² (shuffled export) | 44,402 | 2.999 → 1.127 | 133,070 → 36,981 (−72%) |

\* Adoption guard: keep whichever ordering measures better. Grid exports are already
cache-optimal; unordered exports (the common Blender case) gain the most.

LOD policy: LOD0 full; LOD1 ≈ ¼ tris; LOD2 ≈ 1/16; LOD3 ≈ 1/64 (`lodTriangleBudget`),
silhouette-preserving simplification, screensize-based switching. Terrain LOD via grid
decimation (stride 4 → 2,888 tris from 44,402).

## Materials

PBR metalness/roughness workflow; shared material library per region (Asgardian stone/
gold, basalt/lava, obsidian crystal, neon facade). Prototype uses generated canvas
textures (facades, plaza) + constant PBR materials; Material Maker is the production
authoring tool for the reusable libraries. Texture budgets: heroes 2K, bosses 2K,
environment 1K (2K citadel), props 512–1K; mipmaps always; BC7/ASTC compression on export.

## Animation

One retargetable skeleton per body type (heroic humanoid, quadruped, floater, colossus).
Clips exported as separate glTF animations; state machines mirror `locomotionStates()`
(idle/walk/run/jump/land/light/heavy/evade/cast/fly/ultimate/hurt/death) so prototype
behavior and production clips share timing contracts. Foot-slide prevented by
velocity-grounded playback (already in the prototype's AnimController).

## Current prototype stand-ins (honest status)

The sandbox has no Blender/GPU, so shipped-slice characters/environments are
procedural rigs generated in code (`src/render/characters.js`, region builders in
`src/render/renderer.js`): fully articulated, shaded, and animated — but explicitly
**stand-ins**. Dropping real GLB exports into `assets/` requires only mesh-provider
changes behind the existing rig interfaces; no gameplay code depends on primitives.

## Licensing rules (enforced)

- Only assets with recorded commercial-use licenses enter `assets/` (manifest entry required).
- No ripped models/textures/audio from films or games. No actor likenesses.
- Marvel characters/trademarks: private prototype only until rights are secured;
  original-IP replacement names/motifs are pre-mapped in LICENSE_NOTE.md.
