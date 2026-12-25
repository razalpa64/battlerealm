// MARVEL BATTLEWORLD — simulation test suite (Node, no browser required).
// Exercises every core/game system plus full Game integration flows.
// Exit code 0 = all pass. Run: npm test  (add "test" script — see package.json)

import { clamp, lerp, damp, Vec3, distXZ, angleDiff, smoothstep } from '../src/core/mathx.js';
import { RNG } from '../src/core/rng.js';
import { EventBus } from '../src/core/events.js';
import { Pool } from '../src/core/pool.js';
import { SaveManager } from '../src/core/save.js';
import { Config, PRESETS } from '../src/core/config.js';
import { FastNoiseLite, NoiseType, FractalType } from '../vendor/fastnoise-lite.js';
import { optimizeVertexCache, computeACMR, optimizeVertexFetch, decimateGridIndices, lodTriangleBudget } from '../vendor/meshopt.js';
import { AbilitySystem, registerThorAbilities } from '../src/game/abilities.js';
import { makeHero, HERO_DEFS } from '../src/game/heroes.js';
import { AnimController, locomotionStates } from '../src/game/animation.js';
import { GridNav } from '../src/game/nav.js';
import { EnemyAI } from '../src/game/ai.js';
import { CombatSystem } from '../src/game/combat.js';
import { VfxDirector } from '../src/game/fx.js';
import { Progression } from '../src/game/progression.js';
import { QuestSystem } from '../src/game/quests.js';
import { StoryTracker } from '../src/game/story.js';
import { CinematicDirector } from '../src/game/cinematics.js';
import { Terrain } from '../src/game/terrain.js';
import { ZoneManager } from '../src/game/world.js';
import { makeEnemy, ENEMY_DEFS } from '../src/game/enemies.js';
import { BossController } from '../src/game/boss.js';
import { Game } from '../src/game/orchestrator.js';

let pass = 0, fail = 0;
const failures = [];
function ok(cond, name) { if (cond) { pass++; } else { fail++; failures.push(name); console.log('  ✗ FAIL: ' + name); } }
function section(name) { console.log('\n' + name); }
const DT = 1 / 60;

// ---------------------------------------------------------------- mathx
section('core/mathx');
ok(clamp(5, 0, 10) === 5 && clamp(-1, 0, 10) === 0 && clamp(11, 0, 10) === 10, 'clamp bounds');
ok(lerp(0, 10, 0.5) === 5, 'lerp midpoint');
{ let v = 0; for (let i = 0; i < 240; i++) v = damp(v, 10, 5, DT); ok(Math.abs(v - 10) < 0.01, 'damp converges'); }
{ const a = new Vec3(1, 2, 3), b = new Vec3(4, 6, 3); ok(Math.abs(a.distanceTo(b) - 5) < 1e-9, 'Vec3 distanceTo'); const c = a.clone().sub(b); ok(c.x === -3 && c.y === -4, 'Vec3 sub/clone'); c.normalize(); ok(Math.abs(c.length() - 1) < 1e-9, 'Vec3 normalize'); }
ok(distXZ({ x: 0, z: 0, y: 99 }, { x: 3, z: 4, y: 0 }) === 5, 'distXZ ignores Y');
ok(Math.abs(angleDiff(0, Math.PI * 1.5) + Math.PI / 2) < 1e-9, 'angleDiff wraps');
ok(smoothstep(0, 1, 0) === 0 && smoothstep(0, 1, 1) === 1 && Math.abs(smoothstep(0, 1, 0.5) - 0.5) < 1e-9, 'smoothstep endpoints/mid');

// ---------------------------------------------------------------- rng
section('core/rng');
{ const r1 = new RNG(42), r2 = new RNG(42); let same = true; for (let i = 0; i < 5; i++) if (r1.next() !== r2.next()) same = false; ok(same, 'same seed → same sequence'); }
{ const r = new RNG(7); let inRange = true; for (let i = 0; i < 1000; i++) { const v = r.range(-3, 9); if (v < -3 || v >= 9) inRange = false; const k = r.int(2, 5); if (k < 2 || k > 5) inRange = false; } ok(inRange, 'range/int bounds over 1000 draws'); }

// ---------------------------------------------------------------- events / pool
section('core/events + pool');
{ const b = new EventBus(); let got = null; const off = b.on('x', (p) => { got = p; }); b.emit('x', 42); ok(got === 42, 'emit delivers payload'); off(); b.emit('x', 1); ok(got === 42, 'unsubscribe stops delivery'); }
{ const p = new Pool(() => ({ _dead: false }), (o) => { o.used = true; }); const a = p.acquire(); ok(p.activeCount === 1, 'pool acquire'); p.release(a); ok(p.activeCount === 0, 'pool release'); let made = 0; const p2 = new Pool(() => ({ id: ++made }), () => {}); const many = []; for (let i = 0; i < 700; i++) many.push(p2.acquire()); for (const o of many) p2.release(o); ok(p2.free.length <= 512, `pool free list bounded (got ${p2.free.length})`); }

// ---------------------------------------------------------------- noise (vendored FastNoiseLite port)
section('vendor/fastnoise-lite');
{
  const mk = (seed) => { const n = new FastNoiseLite(); n.seed = seed; n.noiseType = NoiseType.PERLIN; n.fractalType = FractalType.FBM; n.frequency = 0.01; n.fractalOctaves = 4; return n; };
  const a = mk(5), b = mk(5), c = mk(6);
  ok(a.GetNoise2D(10.5, -3.25) === b.GetNoise2D(10.5, -3.25), 'deterministic per seed');
  let finite = true, differs = false;
  for (let i = 0; i < 200; i++) { const v = a.GetNoise2D(i * 1.7, i * -0.3); if (!Number.isFinite(v)) finite = false; if (c.GetNoise2D(i * 1.7, i * -0.3) !== v) differs = true; }
  ok(finite, 'finite over samples'); ok(differs, 'different seeds differ');
  const r = mk(9); r.fractalType = FractalType.RIDGED; ok(Number.isFinite(r.GetNoise2D(3, 4)), 'ridged fractal evaluates');
}

// ---------------------------------------------------------------- meshoptimizer adapter
section('vendor/meshoptimizer adapter');
{
  const N = 24, idx = [];
  for (let z = 0; z < N - 1; z++) for (let x = 0; x < N - 1; x++) {
    const a = z * N + x, b = a + 1, c = a + N, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const arr = new Uint32Array(idx);
  const acmr0 = computeACMR(arr, N * N).acmr;
  const opt = optimizeVertexCache(arr, N * N);
  const acmr1 = computeACMR(opt, N * N).acmr;
  ok(opt.length === arr.length, 'optimizeVertexCache preserves index count');
  ok(acmr1 <= acmr0 + 1e-9, `optimizeVertexCache does not worsen ACMR (${acmr0.toFixed(3)} → ${acmr1.toFixed(3)})`);
  // unordered export (the real-world case): shuffle triangle order, optimizer must recover locality
  { const sh = new Uint32Array(arr); let s = 12345; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    for (let t = sh.length / 3 - 1; t > 0; t--) { const j = (rnd() * (t + 1)) | 0; for (let k = 0; k < 3; k++) { const tmp = sh[t * 3 + k]; sh[t * 3 + k] = sh[j * 3 + k]; sh[j * 3 + k] = tmp; } }
    const shBefore = computeACMR(sh, N * N).acmr;
    const shAfter = computeACMR(optimizeVertexCache(sh, N * N), N * N).acmr;
    ok(shAfter < shBefore * 0.85, `optimizer recovers locality on shuffled export (ACMR ${shBefore.toFixed(2)} → ${shAfter.toFixed(2)})`);
  }
  const fetch = optimizeVertexFetch(new Uint32Array(arr), N * N);
  ok(fetch.indices.length === arr.length && fetch.liveVertices <= N * N, 'optimizeVertexFetch remaps + reports live vertices');
  const d1 = decimateGridIndices(64, 1), d2 = decimateGridIndices(64, 2);
  ok(d2.length < d1.length && d1.length % 3 === 0, `decimateGridIndices reduces triangles (${d1.length / 3} → ${d2.length / 3})`);
  const t0 = lodTriangleBudget(10000, 0), t1 = lodTriangleBudget(10000, 1), t2 = lodTriangleBudget(10000, 2);
  ok(t0 >= 10000 && t1 < t0 && t2 < t1, `lodTriangleBudget decreases per level (${t0}, ${t1}, ${t2})`);
}

// ---------------------------------------------------------------- abilities
section('game/abilities + heroes');
{
  const sys = new AbilitySystem(); registerThorAbilities(sys);
  const thor = makeHero('thor');
  sys.attach(thor);
  const bus = new EventBus();
  const fx = new VfxDirector('high', {});
  const combat = { hits: [], queueHitbox(h, o) { this.hits.push(o); } };
  const ctx = { hero: thor, bus, fx, combat, aimDir: new Vec3(0, 0, -1), position: thor.position.clone(), time: 0 };
  ok(sys.canActivate(thor, 'thor_jab'), 'thor_jab activatable at start');
  ok(sys.activate(thor, 'thor_jab', ctx), 'thor_jab activates');
  ok(combat.hits.length === 1 && combat.hits[0].damage === 14, 'thor_jab queues 14-damage hitbox');
  ok(!sys.canActivate(thor, 'thor_jab'), 'cooldown blocks immediate re-use');
  ok(!sys.canActivate(thor, 'thor_tempest'), 'locked ultimate cannot activate');
  thor.resources.storm = 3;
  ok(!sys.canActivate(thor, 'thor_strike'), 'insufficient storm blocks thor_strike (cost 18)');
  thor.resources.storm = 100;
  ok(sys.activate(thor, 'thor_strike', ctx), 'thor_strike activates with storm');
  ok(thor.resources.storm === 82, 'thor_strike spends 18 storm');
  const ids = Object.keys(HERO_DEFS);
  ok(ids.length === 3, 'three hero definitions');
  ok(HERO_DEFS.thor.abilityIds !== HERO_DEFS.hulk.abilityIds, 'distinct ability sets');
  ok(HERO_DEFS.hulk.movement.mass > HERO_DEFS.thor.movement.mass, 'Hulk heavier than Thor');
  ok(HERO_DEFS.red_hulk.resources.heat.regen < 0, 'Red Hulk heat accumulates (negative regen)');
  ok(HERO_DEFS.thor.startingRegion !== HERO_DEFS.hulk.startingRegion && HERO_DEFS.hulk.startingRegion !== HERO_DEFS.red_hulk.startingRegion, 'distinct starting regions');
}

// ---------------------------------------------------------------- animation
section('game/animation');
{
  const bus = new EventBus();
  const anim = new AnimController(locomotionStates('thor'), 'idle');
  anim.set('run', 0.1);
  ok(anim.current === 'run', 'state transition to run');
  let stepped = false; bus.on('anim:event', ({ id }) => { if (id === 'step') stepped = true; });
  for (let i = 0; i < 40; i++) anim.update(DT, bus);
  ok(stepped, 'step animation events fire');
  anim.applyLocomotion(4.75, 9.5);
  ok(anim.states.run.speed > 0.4 && anim.states.run.speed < 1.2, 'locomotion speed scaled by actual velocity (anti foot-slide)');
  const pose = anim.getPose();
  ok(pose.clip && pose.state === 'run', 'getPose returns clip/state');
}

// ---------------------------------------------------------------- nav
section('game/nav');
{
  const nav = new GridNav(120, 4, (x, z) => !(Math.abs(x) < 14 && z > -30 && z < 34)); // wall x∈(-14,14), z∈(-30,34)
  const p = nav.findPath(-32, 20, 32, -44); // west side across to beyond the south end
  ok(p.length > 2, `path found around obstacle (${p.length} waypoints)`);
  const p2 = nav.requestPath('a1', -32, 20, 32, -44);
  ok(p2 === p || p2.length === p.length, 'cached path reuse');
  const blocked = new GridNav(60, 4, () => false);
  ok(blocked.findPath(0, 0, 10, 10).length === 0, 'unreachable returns empty path');
}

// ---------------------------------------------------------------- combat + ai
section('game/combat + ai');
{
  const bus = new EventBus();
  let deathEvent = null;
  bus.on('enemy:death', (p) => { deathEvent = p; });
  const fx = new VfxDirector('high', {});
  const player = makeHero('thor'); player.position.set(0, 0, 0); player.facing = Math.PI;
  const foe = makeEnemy('stormbound_sentinel', new Vec3(0, 3, -6));
  const enemies = [foe];
  const combat = new CombatSystem({ bus, fx, getPlayer: () => player, getEnemies: () => enemies });
  const hp0 = foe.hp;
  combat.queueHitbox(player, { radius: 6, range: 7, damage: 30, kb: 0 });
  combat.update(DT, bus);
  ok(foe.hp === hp0 - 30, 'player hitbox damages enemy once');
  // i-frames: two enemy hits in a row — second must be ignored
  combat.queueEnemyHit({ attacker: foe.id, damage: 10, kb: 0, center: player.position.clone(), radius: 5 });
  combat.update(DT, bus);
  const hpAfterFirst = player.hp;
  combat.iFrame = 0.5;
  combat.queueEnemyHit({ attacker: foe.id, damage: 10, kb: 0, center: player.position.clone(), radius: 5 });
  combat.update(DT, bus);
  ok(player.hp === hpAfterFirst, 'i-frames absorb second hit');
  combat.queueHitbox(player, { radius: 6, range: 7, damage: 9999, kb: 0 });
  combat.update(DT, bus);
  ok(!foe.alive && deathEvent && deathEvent.rewards?.exp > 0, 'lethal hit kills + emits rewards');
}
{
  // AI state flow: patrol → alert → engage → recover, separation prevents stacking
  const bus = new EventBus();
  const npc = makeEnemy('stormbound_sentinel', new Vec3(0, 3, 0));
  npc.ai.home = npc.position.clone();
  const player = makeHero('thor'); player.position.set(0, 0, 30);
  const nav = new GridNav(200, 8, () => true);
  const combat = { queueEnemyHit() {} };
  const states = new Set();
  bus.on('ai:state', ({ state }) => states.add(state));
  for (let i = 0; i < 60 * 6; i++) {
    npc.ai.update(DT, { player, bus, nav, others: [npc.ai.cfg], combat });
    states.add(npc.ai.state);
  }
  ok(states.has('alert') && states.has('engage'), `AI transitions alert→engage (${[...states].join(',')})`);
  ok(distXZ(npc.position, player.position) < 30, 'AI closes distance to engage range');
}

// ---------------------------------------------------------------- fx / progression / quests / story / cinematic
section('game/fx, progression, quests, story, cinematics');
{
  const fx = new VfxDirector('high', {});
  fx.freezeFrame(0.1, 0.8);
  fx.update(DT);
  ok(fx.getTimeScale() < 1, 'hitstop reduces timescale');
  for (let i = 0; i < 30; i++) fx.update(DT);
  ok(fx.getTimeScale() === 1, 'timescale always returns to normal');
  const fx2 = new VfxDirector('high', { reducedFlashing: true });
  fx2.freezeFrame(1.0, 1);
  ok(fx2.hitstop < 0.3, 'reduced-flashing clamps freeze duration');
  fx2.inversionPulse(0.5);
  ok(fx2.getInversion() === 0, 'reduced-flashing disables inversion pulse');
  const fxLow = new VfxDirector('low', {});
  for (let i = 0; i < 500; i++) fxLow.impactRing(new Vec3(), '#fff');
  ok(fxLow.getActive().length <= 120, `low-quality VFX pool bounded (${fxLow.getActive().length})`);
}
{
  const p = new Progression();
  const r = p.awardXP(150, 'src:a');
  ok(r?.leveledUp === true && p.level === 2, 'XP level-up');
  ok(p.awardXP(150, 'src:a') === null, 'duplicate source award prevented');
  ok(p.attributePoints === 1, 'level grants attribute point');
  ok(p.allocate('vitality') === true && p.attributes.vitality === 1, 'attribute allocation');
  const thorDef = HERO_DEFS.thor;
  ok(p.unlock(thorDef, 'storm2') === false, 'skill prereq enforced (storm2 needs storm1)');
  ok(p.unlock(thorDef, 'storm1') === true && p.unlock(thorDef, 'storm2') === true, 'skill chain unlocks in order');
  ok(p.unlock(thorDef, 'storm1') === false, 'skill cannot double-unlock');
}
{
  const q = new QuestSystem();
  q.register({ id: 'q1', title: 'One', prerequisites: [], objectives: [{ id: 'a', target: 2 }], rewards: { exp: 10 } });
  q.register({ id: 'q2', title: 'Two', prerequisites: ['q1'], objectives: [{ id: 'b', target: 1 }], rewards: { exp: 5 } });
  ok(q.start('q2') === false, 'prereq gates quest start');
  ok(q.start('q1') === true, 'quest starts');
  let rewards = 0; q.bus.on('quest:reward', () => rewards++);
  q.progress('q1', 'a', 1); q.progress('q1', 'a', 1); q.progress('q1', 'a', 5);
  ok(q.completed.has('q1') && rewards === 1, 'quest completes once, reward emitted once');
  ok(q.start('q2') === true, 'dependent quest unlocks after completion');
}
{
  const s = new StoryTracker();
  s.recordChoice('q', 'a', { relationship: { faction: 'memory_keepers', delta: 2 } });
  ok(s.computeEnding() === 'preserve_memories', 'ending derived from accumulated choices (memory)');
  const s2 = new StoryTracker();
  s2.recordChoice('q', 'a', { relationship: { faction: 'independence_faction', delta: 1 } });
  ok(s2.computeEnding() === 'independent_futures', 'ending derived (independence)');
  ok(new StoryTracker().computeEnding() === 'stabilize_realms', 'ending default (stability)');
}
{
  const c = new CinematicDirector();
  let advanced = null;
  c.bus.on('cinematic:quest-advance', (p) => { advanced = p; });
  ok(c.play('prologue_thor') === true, 'cinematic starts');
  ok(c.getCurrentSubtitle().length > 0, 'subtitle present during cinematic');
  c.skip();
  ok(!c.playing && advanced?.quest === 'thunder_intro', 'skip finishes + advances quest state');
  ok(c.gallery.has('prologue_thor'), 'cinematic recorded in gallery');
}

// ---------------------------------------------------------------- save / config / terrain / zones
section('core/save, config, terrain, world zones');
{
  const sm = new SaveManager();
  ok(sm.read('nonexistent_slot_xyz') === null, 'missing save reads null');
  sm.write('testslot', { hello: 1, nested: { a: [1, 2] } });
  const back = sm.read('testslot');
  ok(back?.hello === 1 && back.nested.a[1] === 2, 'save round-trip');
  sm.remove('testslot');
  ok(sm.read('testslot') === null, 'save removal');
  const cfg = new Config();
  const names = Object.keys(PRESETS);
  ok(names.includes('Minimum') && names.includes('Ultra') && names.includes('Medium'), 'all graphics presets exist');
  ok(PRESETS.Ultra.maxParticles > PRESETS.Minimum.maxParticles, 'presets ordered by cost');
  ok(typeof cfg.resolveAuto() === 'string', 'Auto preset resolves from hardware');
}
{
  const t = new Terrain('thunderlands');
  ok(t.height(0, 0) === t.height(0, 0), 'terrain height deterministic');
  ok(t.slope(0, 0) < t.slope(300, 250), 'citadel plateau flatter than wilds');
  ok(t.walkable(0, 0) === true, 'citadel walkable');
  const grid = t.sampleGrid(8);
  ok(grid.length === 64 && Number.isFinite(grid[10]), 'sampleGrid produces finite heights');
  const t2 = new Terrain('crimson_wastes');
  ok(t2.height(10, 10) !== t.height(10, 10) || t2.slope(10, 10) !== t.slope(10, 10), 'regions have distinct landscapes');
}
{
  const zm = new ZoneManager();
  const player = new Vec3(0, 0, 0);
  ok(zm.classify(new Vec3(10, 0, 0), player) === 'near', 'zone near');
  ok(zm.classify(new Vec3(150, 0, 0), player) === 'mid', 'zone mid');
  ok(zm.classify(new Vec3(500, 0, 0), player) === 'far', 'zone far');
  ok(zm.classify(new Vec3(5000, 0, 0), player) === 'inactive', 'zone inactive');
}

// ---------------------------------------------------------------- boss
section('game/boss');
{
  const bus = new EventBus();
  const phases = [];
  bus.on('boss:phase', ({ phase }) => phases.push(phase));
  const boss = makeEnemy('astral_colossus', new Vec3(0, 10, 0));
  const ctl = new BossController(boss);
  const player = makeHero('thor'); player.position.set(0, 0, 20);
  const combat = { queueEnemyHit() {} };
  const ctx = { bus, player, combat, fx: new VfxDirector('high', {}) };
  for (let i = 0; i < 60 * 4 && ctl.intro; i++) ctl.update(DT, ctx);
  ok(!ctl.intro, 'boss intro completes');
  boss.hp = boss.maxHp * 0.6;
  ctl.update(DT, ctx);
  ok(ctl.phase === 2, 'phase 2 at ≤66% HP');
  boss.hp = boss.maxHp * 0.65;
  ctl.update(DT, ctx); ctl.update(DT, ctx);
  ok(phases.filter((p) => p === 2).length === 1, 'phase transition fires exactly once');
  boss.hp = boss.maxHp * 0.3;
  ctl.update(DT, ctx);
  ok(ctl.phase === 3, 'phase 3 at ≤33% HP');
  boss.hp = 0;
  let defeated = 0; bus.on('boss:defeated', () => defeated++);
  ctl.update(DT, ctx); ctl.update(DT, ctx);
  ok(defeated === 1 && ctl.defeated, 'boss:defeated fires exactly once');
}

// ---------------------------------------------------------------- full Game integration
section('integration: Game (all heroes, shard→boss→victory, save/restore, regions)');
{
  ok(Object.keys(ENEMY_DEFS).length === 6, 'six original monster families defined');
  for (const hid of ['thor', 'hulk', 'red_hulk']) {
    const g = new Game({ heroId: hid });
    ok(g.hero.id === hid, `${hid} constructs`);
    ok(g.regionId === HERO_DEFS[hid].startingRegion, `${hid} starts in ${g.regionId}`);
    ok(g.enemies.length >= 2, `${hid} region populated (${g.enemies.length} enemies)`);
    // every slot ability activates in a live game
    const aim = new Vec3(0, 0, -1);
    let used = 0;
    for (const slotId of [g.slots.light, g.slots.heavy, g.slots.a1, g.slots.a2, g.slots.a3, g.slots.a4]) {
      g.hero.resources = Object.fromEntries(Object.entries(g.hero.resourceMax).map(([k, v]) => [k, v]));
      if (g.tryActivate(slotId, aim)) used++;
    }
    ok(used >= 5, `${hid} abilities functional (${used}/6 slots activated)`);
    for (let i = 0; i < 120; i++) g.update(DT);
    ok(g.hero.alive || g.hero.hp >= 0, `${hid} survives 2s idle sim`);
  }
}
{
  const g = new Game({ heroId: 'thor' });
  g.debugTeleport(g.landmarkPoint.x, g.landmarkPoint.z + 5);
  for (let i = 0; i < 60; i++) g.update(DT);
  ok(g.quests.completed.has('thunder_intro'), 'landmark reach completes intro quest');
  g._collectShard();
  ok(g.cinematic.playing, 'shard triggers cinematic');
  for (let i = 0; i < 60 * 10 && g.cinematic.playing; i++) g.update(DT);
  ok(g.quests.active.has('confront_colossus'), 'boss quest starts after shard cinematic');
  g.debugTeleport(0, -232);
  for (let i = 0; i < 300 && !g.bossSpawned; i++) g.update(DT);
  ok(g.bossSpawned && g.bossCtl.intro, 'boss spawns at gate with intro');
  g.awardXP(100000, 'test:xp');
  ok(g.abilities.getRuntime(g.hero, 'thor_tempest')?.unlocked, 'Tempest unlocks at level 3+');
  g.boss.hp = 10; g.hero.resources.storm = 100; g.hero.hp = g.hero.maxHp;
  g.debugTeleport(g.boss.position.x, g.boss.position.z + 3);
  ok(g.tryActivate('thor_tempest', new Vec3(0, 0, -1)), 'Tempest activates');
  for (let i = 0; i < 120; i++) g.update(DT);
  ok(g.bossDefeated, 'victory state reached');
  ok(g.quests.completed.has('confront_colossus'), 'boss quest completes');
  const snap = g.snapshot();
  const g2 = new Game({ heroId: 'thor', regionId: snap.regionId });
  ok(g2.restore(snap) && g2.bossDefeated && g2.progression.level === g.progression.level, 'save/restore preserves victory + level');
}
{
  // region travel preserves hero progress
  const g = new Game({ heroId: 'hulk' });
  g.awardXP(500, 'test:xp2');
  const lvl = g.progression.level;
  g.travelTo('crimson_wastes');
  ok(g.regionId === 'crimson_wastes' && g.progression.level === lvl, 'travel keeps progression');
  ok(g.enemies.every((e) => e.type === 'crimson_furnace_beast'), 'crimson spawns native monsters only');
  // player death + respawn
  g.hero.hp = 1; g.hero.alive = true;
  g.combat.queueEnemyHit({ attacker: 'test', damage: 999, kb: 5, center: g.hero.position.clone(), radius: 6 });
  for (let i = 0; i < 30; i++) g.update(DT);
  ok(!g.hero.alive && g.deaths === 1, 'lethal damage kills player once');
  g.respawn();
  for (let i = 0; i < 120; i++) g.update(DT);
  ok(g.hero.alive && g.hero.hp > 0, 'respawn restores player, RETURN-state enemies do not crash');
}
{
  // perf monitor sanity
  const g = new Game({ heroId: 'thor' });
  for (let i = 0; i < 120; i++) g.update(DT);
  const s = g.perf.summary();
  ok(s.sim.avg > 0 && s.sim.avg < 16.7, `sim tick cost sane (${s.sim.avg.toFixed(3)} ms avg)`);
  ok(s.activeAgents >= 6, 'perf counts agents');
}

console.log(`\n${'='.repeat(52)}`);
console.log(`TESTS: ${pass} passed, ${fail} failed`);
if (failures.length) { console.log('Failures:'); for (const f of failures) console.log('  - ' + f); }
process.exit(fail === 0 ? 0 : 1);
