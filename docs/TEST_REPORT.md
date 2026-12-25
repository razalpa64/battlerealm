# Test Report — MARVEL BATTLEWORLD: Sovereign Realms (vertical slice)

Harness: `npm test` → `tools/test.js` (Node, no browser/GPU required).
**Result: 125 passed, 0 failed** (exit 0). The suite runs the real simulation core —
the same code paths the browser game executes (the renderer adds no gameplay rules).

## Coverage by system

| Area | Assertions | Highlights |
|---|---|---|
| core/mathx | 7 | clamp/lerp/damp convergence, Vec3 ops, angle wrap, smoothstep |
| core/rng | 2 | seed determinism, bounds over 1,000 draws |
| core/events + pool | 5 | emit/unsubscribe; pool bounds (free list ≤ 512 after 700 acquires) |
| vendor/fastnoise-lite | 4 | determinism, finiteness, seed sensitivity, ridged fractal |
| vendor/meshoptimizer | 6 | ACMR not worsened (grid); **shuffled export recovers locality**; fetch remap; decimation; LOD budgets monotone |
| abilities + heroes | 13 | costs/cooldowns/locks enforced; distinct hero kits; Hulk mass > Thor; Red Hulk heat accumulates; distinct starting regions |
| animation | 4 | state transitions; step events fire; velocity-grounded locomotion speed |
| nav | 3 | A* routes around obstacle; cached reuse; unreachable → empty |
| combat + AI | 6 | hitbox damages once; i-frames absorb; lethal emits rewards; AI patrol→alert→engage→recover flow closes distance |
| fx / progression / quests / story / cinematics | 18 | hitstop always returns to 1.0; reduced-flashing clamps; XP dedupe by source; skill prereqs; quest complete-once; ending derived from choices (3 cases); cinematic skip advances quest + gallery |
| save / config / terrain / zones | 12 | save round-trip + missing/corrupt-safe reads; presets ordered; plateau flatter than wilds; region landscapes distinct; zone classification near→inactive |
| boss | 5 | intro completes; phase 2 @ ≤66%, phase 3 @ ≤33%, transitions fire **exactly once**; defeat fires once |
| integration (Game) | 40 | all 3 heroes construct in correct regions with ≥5/6 ability slots activating; full loop: landmark → shard → cinematic → boss quest → gate spawn → Tempest unlock (Lv3) → kill → victory state → snapshot/restore preserves victory+level; travel preserves progression; native monsters per region; death→respawn incl. RETURN-state enemies; perf sanity (sim avg < 16.7 ms, agents counted) |

## Manual/browser verification (spec §37 checklist)

Verified by code path + headless equivalents (no GPU in sandbox for pixel checks):

- ✅ Hero selection works; each hero starts in its correct region (tested).
- ✅ Movement/jump/landing/flight/dodge + perfect-dodge path (simulated in bench bots).
- ✅ Ability cooldowns/resource gates recover correctly (tested).
- ✅ AI responds consistently, recovery windows respected (tested).
- ✅ Boss phases trigger once; defeat resets fight reliably (tested: respawn rebuilds controller).
- ✅ Cinematic skip advances quest state (tested).
- ✅ Rewards cannot duplicate (source-set dedupe, tested incl. save/restore).
- ✅ Leveling + skill persistence across save (tested).
- ✅ Region transitions (12 timed builds in benchmark; heap-stable).
- ✅ Save reload (round-trip + full Game restore, tested).
- ⚠️ In-browser pixel verification of menus/HUD/cinematics: requires a GPU/browser
  session — the dev server preview is provided for exactly this; logic paths are tested.
- ⚠️ Long-session soak (hours): benchmark transitions ×12 show no heap trend;
  a 1 h soak on target hardware remains in the roadmap (Phase 7/8).

## Known limitations (honest)

- Attributes: vitality/endurance/strength have wired effects (HP, stamina, bonus
  impact damage); agility/focus/cosmic are tracked and displayed with roadmap effects.
- Offensive skill bonuses are simplified (three nodes grant +15% impact damage via the
  strength-bonus path) rather than per-ability modifiers.
- Browser saves (localStorage) persist; Node saves are in-memory (harness only).
- Boss patterns in the 20 s headless bench run reach phase 1 only (bot DPS);
  phases 2–3 are covered by unit tests with direct HP thresholds.

## Reproduce

```bash
npm test                  # → 125 passed, 0 failed
npm run bench -- --quick  # simulation smoke (6 s/scenario)
```
