# Development Roadmap — MARVEL BATTLEWORLD: Sovereign Realms

Milestone-based plan from the master specification (§36), with current status.
Rule: each phase ships only when its systems are tested and measured (no fake claims).

## Phase 1 — Preproduction ✅ complete
- Game design + original story bible (`src/game/story.js`, ARCHITECTURE.md) · region/hero sheets.
- Repository integration matrix + engine decision (this docs package).
- Performance budgets defined (60 FPS target / stable 30 floor, 16.67/33.33 ms frames).

## Phase 2 — Vertical slice ✅ complete (this build)
- Thunderlands playable end-to-end: hero select (Thor/Hulk/Red Hulk) → intro cinematic →
  citadel settlement + NPCs → observatory route → 6 Sentinels → Resonance Shard →
  shard cinematic → Convergence Gate → Astral Colossus (3 phases) → victory + ending
  derivation → free roam. Save/load/autosave, settings, map, progression, gallery all functional.
- All six regions streamable with distinct terrain/biomes/enemies (content depth is Phase 5).
- 125 automated tests pass; headless + in-browser benchmarks implemented.

## Phase 3 — Core systems hardening 🔨 in progress
- Real skeletal meshes via Blender pipeline (replace procedural stand-ins per ASSET_PIPELINE.md).
- Effekseer preset authoring for hero/boss VFX (states already designed).
- Full attribute effects (agility/focus/cosmic), per-skill combat modifiers, equipment/relics + inventory UI.
- Controller glyphs + full remap persistence audit; gamepad playtest pass.
- Audio: authored music/SFX beds per region (current build uses original synth cues — no licensed audio).
- Localization-ready string table (dialogue currently inline).

## Phase 4 — Additional heroes
- Hulk & Red Hulk campaigns: unique opening cinematics, personal quest lines, region arcs
  (Savage Expanse / Crimson Wastes settlements, companions, first-boss equivalents).
  Movement/abilities/progression already distinct in the slice (mass, rage, heat loop).
- Future heroes (Black Panther / Captain Marvel / Doctor Strange) gated on scope + rights.

## Phase 5 — World expansion
- Per-region content depth: landmarks, side quests, world events, roaming/entity bosses
  (Verdant Behemoth, Crimson Furnace Beast encounters), civilian schedules.
- Selective destruction (Hulk) with pre-fractured props; voxel experiments scoped to Hollow Reach.
- Convergence region endgame content.

## Phase 6 — Story completion
- Chapters 2–5 full quest chains, Archivist encounters, choice/relationship web,
  three endings fully staged, credits + post-credits, chapter select, free-roam epilogue.
- Cinematic gallery completion (all scenes replayable).

## Phase 7 — Optimization (continuous; see PERFORMANCE_LOG.md)
- GPU profiling on target hardware via in-app benchmark + presets per region budget.
- Terrain LOD rings, occlusion culling for Neon Convergence, cascade shadows,
  texture streaming, animation LOD at scale (100+ agents stress test).
- Long-session soak: repeated transitions/boss/cinematics memory stability.

## Phase 8 — QA & release readiness
- Full checklist from spec §37 (hero selection, boss phases once-only, reward dupe-proofing,
  save corruption handling, reduced-flashing/motion verification, controller tests).
- Original-IP replacement pass **required** before any public distribution without Marvel license.
- Packaging: production Godot export (primary), browser build (prototype/store page demo).

## Remaining production work (explicit)

1. Blender-authored heroes/enemies/environments replacing procedural rigs.
2. Effekseer production presets + authored audio (music/SFX/voice-free by design).
3. Godot 4 production port (adapters: Jolt physics, Terrain3D, Recast, Forward+ rendering).
4. Chapters 2–5 written content, side quests, world events per region.
5. Inventory/equipment/cosmetics systems and UI.
6. Hardware-tier GPU validation + preset tuning (needs target GPUs; sandbox is CPU-only).
7. Rights clearance or original-IP re-skin for public release.
