# Technical Architecture — MARVEL BATTLEWORLD: Sovereign Realms

## Layering (strict dependency direction)

```
┌─────────────────────────────────────────────────────────────────────────┐
│ PRESENTATION (browser only)          src/render/*, src/main.js, index   │
│  Three.js renderer · HUD/menus · minimap · touch · WebAudio adapter      │
│  Consumes Game state each frame; never owns gameplay rules.              │
└──────────────────────────────▲──────────────────────────────────────────┘
                               │ reads state / subscribes to bus events
┌──────────────────────────────┴──────────────────────────────────────────┐
│ SIMULATION CORE (engine-agnostic, Node + browser)   src/game/*          │
│  Game orchestrator · heroes/abilities · combat · AI · boss · quests     │
│  cinematics · progression · story · terrain · nav · VFX director state  │
│  NEVER imports three.js — benchmarked headless in tools/*.               │
└──────────────────────────────▲──────────────────────────────────────────┘
                               │ pure utilities, no game rules
┌──────────────────────────────┴──────────────────────────────────────────┐
│ FOUNDATION                                    src/core/*, vendor/*      │
│  fixed-step loop · input (remap+buffer) · save · config/presets         │
│  perf monitor · pools · events · RNG · FastNoiseLite · meshoptimizer    │
└─────────────────────────────────────────────────────────────────────────┘
```

## Frame model

- **Fixed-step simulation at 60 Hz** (`src/core/loop.js`): accumulator pattern with a
  bounded catch-up (max 5 steps, backlog dropped) — physics/animation/AI timing is
  independent of render rate; no spiral of death.
- **Hitstop** (VFX freeze-frame) scales simulated dt toward 0.08 for ≤0.15 s windows and
  *always* returns to 1.0 (asserted in tests). Cooldowns/animations sample the same dt.
- **Render** runs per rAF, interpolating presentation transforms (exponential damping),
  so 120 Hz displays stay smooth over a 60 Hz sim.

## Module map (simulation)

| Module | Responsibility |
|---|---|
| `orchestrator.js` | Game lifecycle, hero physics, input→abilities, zone-throttled enemy updates, boss driving, NPCs, world events, autosave, snapshot/restore. The only place systems are wired. |
| `heroes.js` | Three distinct hero definitions: movement model (speed/mass/flight), resources (Storm/Rage/Heat), attributes, skill trees, motivations. No shared recolored controller. |
| `abilities.js` | Data-driven ability definitions (anim, VFX, audio, cost, cooldown, tags) + runtime. Zero ability logic in controllers. |
| `combat.js` | Player/enemy hitboxes, knockback, hitstop hooks, i-frames, death/reward events. |
| `ai.js` | Enemy FSM: patrol/alert/engage/defend/evade/recover/reposition/retreat/return. Perception (range-based, non-omniscient), separation anti-stacking, nav queries. |
| `boss.js` | Astral Colossus: 3.2 s intro, single-fire phase transitions at 66%/33% HP, per-phase patterns, convergence environment event. |
| `enemies.js` | Six original monster families (def, stats, rewards, journal). |
| `nav.js` | GridNav: baked walkability from terrain, A* (binary heap), per-agent cached paths keyed by goal cell. |
| `terrain.js` | Per-region FastNoiseLite heightfields; citadel plateau flattening; slope/walkability; shared by physics, nav, renderer. |
| `world.js` | Six region definitions + ZoneManager (near/mid/far/inactive with hysteresis). |
| `quests.js` / `story.js` | Data-driven quests (prereqs, objectives, rewards-once, choices→relationships); 5-chapter original story; ending derived from accumulated choices, not a final dialogue pick. |
| `cinematics.js` | Real-time director: timed camera shots, subtitles, skip→quest-advance events, gallery. |
| `fx.js` | VFX *state* director (freeze, silhouette, inversion, burst, trails…) with quality tiers + reduced-flashing clamps. Renderer materializes visuals. |
| `progression.js` | XP curve, attribute points, skill prerequisites, mastery counters, duplicate-award prevention. |
| `audio.js` | Cue registry + mixer buses (+ browser synth adapter in main.js). No licensed audio. |
| `animation.js` | Anim state machine with blend windows + animation events; velocity-grounded locomotion (anti foot-slide). |

## World streaming & zones

Only the active region exists in memory. `Game.travelTo()` rebuilds terrain/nav/spawns
(measured 15–47 ms) and the renderer disposes the previous region's GPU resources.
Entities are classified by distance each tick with hysteresis:

| Zone | Range | AI update | Notes |
|---|---|---|---|
| near | ≤ 70 m | 60 Hz | full FSM, separation on |
| mid | ≤ 240 m | 30 Hz (dt×2) | simplified |
| far | ≤ 700 m | 10 Hz (dt×6) | minimal |
| inactive | > 700 m | skipped | state preserved |

`optimizationEnabled=false` disables throttling/caching everywhere (benchmark baseline).

## Save format

Versioned envelope `{ magic: "MBW1", version: 1, savedAt, data }` in localStorage
(browser) — slots: `autosave`, `slot1..3`, `settings`. `data` contains hero
(level/hp/resources/position), full progression (incl. awarded-source set so rewards
cannot dup across loads), quest states, story choices/relationships, shard/boss flags,
config. Corrupt or version-mismatched data reads as `null` (graceful). Autosave every
30 s when dirty; manual slots from pause menu.

## Performance instrumentation

`PerfMonitor` samples sim-step and render times separately (avg/p50/p95/max), draw
calls/triangles (renderer), active agents/physics bodies, live particles and heap.
Surfaced in: node benchmark (`tools/benchmark.js`), in-app perf HUD (P key), and the
in-browser GPU benchmark (Main Menu → Performance Benchmark) which also recommends a
preset from measured FPS.

## Accessibility hooks (wired, not stubs)

Remappable keyboard/gamepad/touch input with 180 ms press buffering; reduced-flashing
(clamps freeze/inversion/burst overlays), reduced-motion (camera shake scaling),
camera-shake slider, subtitle scaling, color-vision HUD palettes, high-contrast mode,
cinematic skip that correctly advances quest state, adaptive quality with hysteresis
(never during cinematics).

## Production mapping (Godot track)

Physics → Jolt via GDEP (interfaces already match: layers, sleeping, pools); terrain →
Terrain3D (same seed/profile data); nav → NavigationServer/Recast (same baked-grid
contract); VFX → Effekseer presets (VfxDirector states map 1:1); animation → engine
AnimationTree + glTF skeletons (AnimController states map 1:1); rendering → Forward+.
See ENGINE_DECISION.md.
