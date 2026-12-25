# PERFORMANCE_LOG — MARVEL BATTLEWORLD: Sovereign Realms

Living record of every audit, benchmark, optimization, regression and unresolved issue.
Rule (from the optimization directive): **measure first, optimize bottlenecks only,
never report success without a measurement, never fabricate numbers.** All figures
below were produced by running the code in this repository.

Test environment for headless numbers: Node v22.22.3, sandbox container (2 CPU cores,
~3.8 GB RAM, **no GPU**). GPU frame rates are therefore measured by the in-app
benchmark on the player's own hardware (Main Menu → Performance Benchmark); headless
numbers here cover simulation cost, streaming cost and asset-processing gains.
Final full run: `npm run bench` (20 s/scenario) + `npm run audit:assets` + `npm test`.

---

## 1. Baseline audit (Stage 1)

**Architecture found:** engine-agnostic fixed-step simulation core (`src/game`,
`src/core`) + Three.js renderer (`src/render`). Simulation/render separation already
existed by design; perf instrumentation (`PerfMonitor`) samples sim and render
separately. No profiling data existed yet — baseline was established with
`tools/benchmark.js` (scripted bots in every region, baseline mode = all
optimizations off).

**Baseline findings:**
- Simulation cost is *not* the bottleneck: worst baseline scenario = 0.070 ms/tick
  (0.42% of a 16.7 ms frame) with 10 agents; 27-agent stress = 0.027 ms. GPU rendering
  will dominate on real hardware → priority goes to render-side budgets (draw calls,
  particles, shadows, resolution scale) via quality presets + in-app benchmark.
- Region transitions cost 15–47 ms (terrain noise sampling + nav bake) — visible only
  behind the fade transition; heap delta across 12 transitions: −2.4…+1.9 MB (GC
  noise, no leak trend).
- **Critical bug found:** the vendored `optimizeVertexCache` *worsened* ACMR ~+50% on
  grid meshes (inverted scoring). See §3.1.

## 2. Headless benchmark — before/after (simulation)

`npm run bench` — 20 s per scenario, scripted hero (real InputManager path), 60 Hz
fixed ticks. BASELINE = zone throttling off, full-rate AI, no height cache.
OPTIMIZED = near 60 Hz / mid 30 Hz / far 10 Hz / inactive skipped, nav path cache,
terrain-height cache, pooled FX.

| Scenario | Agents | Baseline avg | Optimized avg | Δ | Baseline p95 | Optimized p95 |
|---|---|---|---|---|---|---|
| thunderlands_storm | 10 | 0.070 ms | 0.030 ms | **−57%** | 0.134 | 0.053 |
| savage_expanse | 9 | 0.034 ms | 0.016 ms | **−53%** | 0.056 | 0.025 |
| crimson_wastes | 9 | 0.024 ms | 0.027 ms | +12% (noise*) | 0.043 | 0.032 |
| neon_agent_storm (stress) | 27 | 0.027 ms | 0.014 ms | **−48%** | 0.047 | 0.036 |
| boss_astral_colossus | 12 | 0.057 ms | 0.026 ms | **−54%** | 0.069 | 0.055 |

\* Crimson delta is measurement noise at ±0.003 ms absolute (both modes < 0.2% of
frame). Honest reading: at current agent counts the sim is far from the budget in
either mode; zone throttling halves what little cost exists and protects the budget
when agent counts scale 5–10× in production content. *Visual/gameplay impact: none —
distant agents still animate; only their update rate changes.*

**Region transitions** (build terrain+nav+spawns, first tick): Thunderlands 33–35 ms,
Savage 38–45 ms, Crimson 45 ms, Neon 16–18 ms, Hollow 18–20 ms, Convergence 45–47 ms.
Two full passes, no heap growth trend → streaming lifecycle is leak-free at this scale.

## 3. Optimizations implemented (each with measurement)

### 3.1 meshoptimizer vertex-cache ordering — bug fix + measured adoption guard
- **Inefficient:** vendored `optimizeVertexCache` rewarded introducing new vertices,
  destroying locality: terrain ACMR 1.007 → 1.510, fetch misses +50%.
- **Changed:** replaced with correct adjacency-greedy Forsyth-style optimizer
  (LRU cache scoring, candidate triangles sharing cached vertices); renderer now
  measures ACMR before/after and **adopts only if better**.
- **Measured** (`npm run audit:assets`): tower ACMR 1.042→0.608 (fetch 300→175, −42%);
  sentinel rock −36%; behemoth −34%; shuffled-export terrain 2.999→1.127
  (133,070→36,981 misses, −72%); naive terrain grid correctly *kept* (guard).
- **Quality impact:** none (index order only).

### 3.2 Zone-based AI update scheduling + hysteresis
- Near 60 Hz / mid 30 Hz / far 10 Hz / inactive skip, with ±15% hysteresis bands to
  prevent zone flapping. Separation steering only in near zone.
- **Measured:** §2 (sim cost −48…−57% in 4/5 scenarios; absolute ≤0.03 ms/tick).

### 3.3 Navigation query caching
- Per-agent cached paths keyed by goal cell; repaths throttled to 0.4 s windows
  (was: potential request every tick). A* with binary heap + expansion cap (4,000).

### 3.4 Terrain height cache
- Runtime `heightAt()` memoizes rounded-cell heights (bounded 6,144-entry map);
  nav bake still samples the true field. Baseline mode disables it for A/B honesty.

### 3.5 Pooled everything (FX, particles, rings, bolts, ghosts)
- VfxDirector quality tiers hard-cap live effects (Low 120 … Ultra 3,000); particle
  system is allocation-free swap-remove arrays capped by preset (300–5,000);
  object pools for debris-style reuse. Reduced-flashing clamps hitstop/inversion.

### 3.6 Instancing & region lifecycle (render side)
- Vegetation/props/buildings/signs are `InstancedMesh` (1 draw call per type);
  only the active region exists in the scene; previous region GPU resources are
  disposed on travel (traverse-dispose verified in code review).

### 3.7 Quality presets + adaptive quality
- Minimum/Low/Medium/High/Ultra + Auto (hardware heuristic), individual overrides
  (resolution scale, shadows, view distance, particles, vegetation rebuild).
  Adaptive mode: 4 s FPS windows, hysteresis + 10 s cooldown, never during cinematics.

## 4. Regressions found & fixed during audit (all covered by tests)

| # | Bug | Impact | Fix |
|---|---|---|---|
| R1 | EnemyAI RECOVER state never exited (`recoverTimer` never set in `_attack`) | Enemies attacked once, then froze forever | Set recover timer on attack; recovery window per type |
| R2 | EnemyAI RETURN called missing `_moveTo()` → TypeError crash after respawn | Crash | Implemented `_moveTo` (nav-cached move-to-point) |
| R3 | `_updateBoss` alive-guard swallowed `boss:defeated` | Victory/quest could never complete | Dead boss still ticks controller once to emit defeat |
| R4 | Boss double-driven by EnemyAI **and** BossController | Conflicting movement/double patterns | Boss excluded from EnemyAI updates; single driver |
| R5 | Vertical hit gates (±6/8 m) vs boss hover 9 m | Hovering boss unhittable from ground; its attacks missed grounded player | Gates widened (10/12 m), boss hover lowered to 6.5 m |
| R6 | Vendored vertex-cache optimizer inverted scoring (+50% misses) | Slower GPU fetch | Replaced optimizer + measured adoption guard (§3.1) |
| R7 | Red Hulk charge crash (`Vec3.setY` nonexistent) | Crash on ability use | Direct `.y` assignment |
| R8 | Quest chain: boss quest required main quest completion before shard | Boss quest could never start via story flow | Re-chained via `first_shard` quest |
| R9 | `thor_tempest` locked with no unlock path | Signature ultimate unusable | Auto-unlock at level 3 in `awardXP` |
| R10 | FastNoiseLite port API mismatch (fields/`GetNoise2D`) | Terrain construction crash | Adapted terrain module to vendored API |
| R11 | `computeACMR` returns `{acmr,…}` — call sites treated as number | Silent wrong reporting | Unwrapped `.acmr`; test now asserts real values |
| R12 | Camera pitch convention inverted (mouse-down aimed up); default pitch 0.32 @ dist 11 put the camera *below* terrain, so the ground clamp pinned it at ground+0.8 and mouse-Y saturated. LookAt used raw yaw while position lagged (swimmy whip); shake jittered the target at ~7.5 Hz | Follow camera felt broken/messy | Convention flipped (mouse up = look up, pitch range −1.05…0.85, default −0.18); renderer now smooths yaw/pitch/position/pivot independently with velocity look-ahead; terrain handled by distance pull-in, not Y-clamp pinning; positional-only shake; camDist 11→8.5; flying FOV 58→64 |
| R13 | Hero movement glide: accel÷mass made Hulk τ≈0.53 s both ways (no braking — ~3.4 m stop glide); exponential facing damp orbited sideways through turns | Ice-rink controls, worst on Hulk | accel÷√mass + brake ×2.3 with no input + accel retune (98/88/100) + turn-rate-limited facing (12/8.5/10 rad/s). Measured (Node harness): t(90% speed) Thor 0.23 s / Hulk 0.38 s / Red 0.32 s; stop 0.24–0.37 m |

## 5. Regression test results

`npm test` — **125 passed, 0 failed** (see docs/TEST_REPORT.md). Re-run after every
change above; the suite includes R1–R11 scenarios implicitly (AI recover flow, RETURN
after respawn, boss defeat-once, shuffled-mesh ACMR recovery, full shard→boss→victory).

## 6. Unresolved issues / next bottlenecks (prioritized by expected impact)

1. **GPU frame cost unmeasured in sandbox** (no GPU): draw calls/shadows/particles are
   budgeted by presets, and the in-app benchmark measures real FPS on user hardware.
   Expected O(150–300) draw calls in-region; verify on target GPUs, then tune.
2. **Terrain single-resolution mesh** (150²): LOD rings/decimation measured in audit
   (44,402 → 2,888 tris at stride 4) but not yet wired into the renderer.
3. **No occlusion culling** (Neon Convergence will benefit most); fog + far plane bound it.
4. **Shadow camera follows player** with fixed preset size (512–2048); no cascades yet.
5. **Boss headless scenario stays in phase 1** within 20 s (bot DPS vs 2,600 HP);
   phases 2/3 are unit-tested, and pattern costs measured at phase 1 only.
6. **Agent stress ceiling**: 27-agent test ≈ 0.014–0.027 ms; retest at 100+ agents
   when production encounters land (zone throttling is the scaling mechanism).
7. **Crimson +12% delta** — noise at 0.003 ms scale; revisit with longer runs if desired.

## 7. Recommended settings policy

- Default: **Auto** (hardware heuristic) + adaptive quality ON.
- In-app benchmark recommends a preset from measured average FPS across all six
  regions on the *actual* device — trust it over heuristics.
- Headless CPU sim budget: worst optimized scenario 0.030 ms/tick = 0.18% of frame;
  even 10× that leaves >98% of frame for rendering/audio/UI. Spend the savings on
  resolution/shadows per device class, not on sim cuts that players would feel.

## 8. How to reproduce

```bash
npm test                 # 125 assertions (systems + integration)
npm run bench            # headless sim benchmark (20 s/scenario) → benchmark-results.json
npm run bench -- --quick # 6 s/scenario smoke
npm run audit:assets     # meshoptimizer audit → asset-optimizer-results.json
# In-app GPU benchmark: Main Menu → Performance Benchmark (measures this device)
```
