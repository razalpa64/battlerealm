# Licensing & Intellectual Property Note

## Status of this build

**Private pre-license prototype.** All code, procedural art, writing, music cues and
creature designs in this repository are original works created for this project.
No assets were ripped from films, games, or comics, and no actor likenesses are used.

## Marvel intellectual property

"MARVEL BATTLEWORLD", Thor, Hulk, Red Hulk and related names/motifs are trademarks /
copyrighted material of Marvel. Using them — in a title, character designs, story
adaptations, or marketing — requires appropriate licensing from Marvel for any public
distribution, sale, or promotion.

Until such rights are secured:
- Keep this build private (personal evaluation / pitch prototype only).
- Do not distribute publicly, monetize, or use in advertising.
- Do not use film footage, soundtracks, actor likenesses, or comic artwork.

## Original-IP replacement plan (for public release without a license)

The architecture is name-agnostic (data-driven heroes/regions/monsters). A public
original-IP edition is a data swap, not a rewrite:

| Current (licensed IP refs) | Original-IP replacement |
|---|---|
| Thor, the Thunderlands | "Alden, the Stormbound" — Thunderlands |
| Hulk, the Savage Expanse | "Brannok, the Verdant" — Savage Expanse |
| Red Hulk, the Crimson Wastes | "General Voss, the Emberlord" — Crimson Wastes |
| Stormbound Sentinel etc. | already original — unchanged |
| The Archivist | already original — unchanged |
| Battleworld / the Fracture | "the Sundered Realms" / "the Sundering" |

Visual identity must also be re-derived (silhouettes, color language, props) by the
Blender pipeline — the prototype's procedural rigs are placeholders in any case.

## Third-party components in this repository

| Component | License | Use |
|---|---|---|
| three (npm) | MIT | WebGL renderer |
| vite (npm) | MIT | dev server / bundler |
| vendor/fastnoise-lite.js | MIT | terrain noise (Auburn/FastNoiseLite port) |
| vendor/meshopt.js | MIT | index optimization (zeux/meshoptimizer adaptation) |

Full texts: consult each upstream repository. No other third-party code or assets are
included. Engine-production candidates (Godot 4 — MIT; Jolt — Jolt License; Recast —
MIT; Effekseer — Effekseer License; Terrain3D — MIT; godot_voxel — MIT;
material-maker — MIT; ozz-animation — MIT; WickedEngine — MIT) are evaluated in
REPOSITORY_INTEGRATION_MATRIX.md; all are permissive for commercial use with
attribution where required.
