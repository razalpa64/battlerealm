// Headless simulation benchmark (Node). Measures the real Game simulation core —
// hero physics, AI, navigation, combat, boss patterns, region streaming — with a
// scripted bot driving each hero. Runs every scenario in OPTIMIZED mode (zone-based
// AI throttling, nav caching, pooled FX, terrain height cache) and BASELINE mode
// (all optimizations off) so before/after deltas are measured, never fabricated.
//
// Usage: npm run bench [-- --seconds=20] [--quick]
// Output: console table + benchmark-results.json (repo root, gitignored).

import { Game } from '../src/game/orchestrator.js';
import { Vec3, distXZ, angleDiff } from '../src/core/mathx.js';
import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const a = args.find((x) => x.startsWith('--' + name + '=')); return a ? a.split('=')[1] : dflt; };
const QUICK = args.includes('--quick');
const SECONDS = QUICK ? 6 : parseInt(opt('seconds', '20'), 10);
const DT = 1 / 60;

class Bot {
  constructor(game) { this.g = game; this.t = 0; this.keys = new Set(); }
  set(code, on) {
    if (on && !this.keys.has(code)) { this.g.input._onCode(code, true); this.keys.add(code); }
    if (!on && this.keys.has(code)) { this.g.input._onCode(code, false); this.keys.delete(code); }
  }
  releaseAll() { for (const c of [...this.keys]) this.set(c, false); }
  // FakeInput surface used by Game (we drive through the real InputManager pipeline)
  tick(dt) {
    const g = this.g, h = g.hero;
    this.t += dt;
    for (const c of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) this.set(c, false);
    if (!h.alive) g.respawn();
    const target = (g.boss && g.boss.alive) ? g.boss : g.nearestEnemy();
    if (target) {
      const dx = target.position.x - h.position.x, dz = target.position.z - h.position.z;
      const dist = Math.hypot(dx, dz);
      g.camYaw = Math.atan2(dx, dz);
      g.camPitch = -0.18;
      if (dist > 6) this.set('KeyW', true);
      else this.set(Math.sin(g.time * 1.9) > 0 ? 'KeyA' : 'KeyD', true);
    } else {
      // wander toward landmark
      const dx = g.landmarkPoint.x - h.position.x, dz = g.landmarkPoint.z - h.position.z;
      g.camYaw = Math.atan2(dx, dz);
      this.set('KeyW', true);
    }
    if (this.t > 0.6) {
      this.t = 0;
      const cyc = ['Mouse0', 'Mouse0', 'Mouse1', 'KeyQ', 'KeyR', 'KeyF', 'Space', 'ShiftLeft'];
      const code = cyc[(Math.random() * cyc.length) | 0];
      this.set(code, true);
      setTimeout(() => this.set(code, false), 40);
      if (Math.random() < 0.05) { this.set('KeyC', true); setTimeout(() => this.set('KeyC', false), 40); }
    }
  }
}

function makeGame(heroId, regionId, optimizationEnabled) {
  const g = new Game({ heroId, regionId, optimizationEnabled, preset: 'Medium' });
  // bot drives through the real InputManager so buffering/remap paths are exercised
  const { InputManager } = inputMod;
  g.input = new InputManager();
  return g;
}
let inputMod = null;

async function runScenario(def, optimizationEnabled) {
  const g = makeGame(def.hero, def.region, optimizationEnabled);
  const bot = new Bot(g);

  if (def.boss) {
    g.shardCollected = true;
    g.debugTeleport(0, -232);
    for (let i = 0; i < 600 && !(g.bossSpawned && !g.bossCtl?.intro); i++) g.update(DT);
  } else if (def.teleportToEnemy) {
    const e = g.enemies.find((x) => x.alive);
    if (e) g.debugTeleport(e.position.x, e.position.z + 18);
  }
  if (def.extraAgents) {
    // spawn extra agents around the hero to stress AI + separation + nav
    for (let i = 0; i < def.extraAgents; i++) {
      const a = (i / def.extraAgents) * Math.PI * 2;
      const ex = g.hero.position.x + Math.sin(a) * 26, ez = g.hero.position.z + Math.cos(a) * 26;
      const e = g.spawnEnemy(def.agentType, ex, ez);
      if (e) g.enemies.push(e);
    }
  }
  if (def.godMode) { g.hero.maxHp = 1e9; g.hero.hp = 1e9; }

  const ticks = Math.round(SECONDS / DT);
  const samples = [];
  // warm-up (1s) discarded
  for (let i = 0; i < 60; i++) { bot.tick(DT); g.update(DT); }
  samples.length = 0; g.perf.reset();

  const heap0 = process.memoryUsage().heapUsed;
  for (let i = 0; i < ticks; i++) {
    bot.tick(DT);
    const t0 = performance.now();
    g.update(DT);
    samples.push(performance.now() - t0);
    if (def.boss) { g.hero.hp = g.hero.maxHp; } // keep bot alive through phases in boss scenario unless godMode
  }
  bot.releaseAll();
  const heap1 = process.memoryUsage().heapUsed;
  samples.sort((a, b) => a - b);
  const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
  const p95 = samples[Math.floor(samples.length * 0.95)];
  const p99 = samples[Math.floor(samples.length * 0.99)] || p95;
  const summary = g.perf.summary();
  return {
    scenario: def.id, hero: def.hero, region: def.region, optimization: optimizationEnabled ? 'optimized' : 'baseline',
    seconds: SECONDS,
    avgMs: round3(avg), p95Ms: round3(p95), p99Ms: round3(p99),
    cpuPercentOfFrame: round2((avg / (1000 / 60)) * 100),
    simTicksPerSec: Math.round(1000 / avg),
    agents: summary.activeAgents, physicsBodies: summary.activePhysics,
    particles: summary.particles,
    heapDeltaMB: round2((heap1 - heap0) / 1048576),
    heapMB: round2(summary.memMB),
    bossPhase: def.boss ? g.bossCtl?.phase ?? null : undefined,
  };
}

const SCENARIOS = [
  { id: 'thunderlands_storm', hero: 'thor', region: 'thunderlands', teleportToEnemy: true },
  { id: 'savage_expanse', hero: 'hulk', region: 'savage_expanse', teleportToEnemy: true },
  { id: 'crimson_wastes', hero: 'red_hulk', region: 'crimson_wastes', teleportToEnemy: true },
  { id: 'neon_agent_storm', hero: 'thor', region: 'neon_convergence', teleportToEnemy: true, extraAgents: 18, agentType: 'neon_phantom' },
  { id: 'boss_astral_colossus', hero: 'thor', region: 'thunderlands', boss: true, godMode: true },
];

function round3(v) { return Math.round(v * 1000) / 1000; }
function round2(v) { return Math.round(v * 100) / 100; }

async function measureTransitions() {
  const rows = [];
  const regions = ['thunderlands', 'savage_expanse', 'crimson_wastes', 'neon_convergence', 'hollow_reach', 'convergence'];
  let g = makeGame('thor', 'thunderlands', true);
  for (let pass = 0; pass < 2; pass++) {
    for (const rid of regions) {
      const h0 = process.memoryUsage().heapUsed;
      const t0 = performance.now();
      g.travelTo(rid);
      g.update(DT);
      const ms = performance.now() - t0;
      const h1 = process.memoryUsage().heapUsed;
      rows.push({ region: rid, pass: pass + 1, buildMs: round2(ms), heapDeltaMB: round2((h1 - h0) / 1048576), enemies: g.enemies.length });
    }
  }
  return rows;
}

async function main() {
  inputMod = await import('../src/core/input.js');
  const results = [];
  console.log(`\nMARVEL BATTLEWORLD — headless simulation benchmark (${SECONDS}s per scenario, Node ${process.version})`);
  console.log('Each scenario runs BASELINE (optimizations off) then OPTIMIZED (zone AI throttle, nav cache, height cache, FX pools).\n');
  for (const def of SCENARIOS) {
    for (const optEnabled of [false, true]) {
      const r = await runScenario(def, optEnabled);
      results.push(r);
      console.log(`${r.scenario.padEnd(24)} ${r.optimization.padEnd(10)} avg ${String(r.avgMs).padStart(7)} ms  p95 ${String(r.p95Ms).padStart(7)} ms  CPU ${r.cpuPercentOfFrame}% of 16.7ms frame  agents=${r.agents}${r.bossPhase ? ' bossPhase=' + r.bossPhase : ''}`);
    }
  }
  console.log('\nRegion transitions (construct terrain+nav+spawns, first tick):');
  const transitions = await measureTransitions();
  for (const t of transitions) console.log(`  ${t.region.padEnd(20)} pass ${t.pass}: ${t.buildMs} ms, heap Δ ${t.heapDeltaMB} MB, enemies ${t.enemies}`);

  // deltas
  console.log('\nOptimization deltas (baseline → optimized simulation cost):');
  const deltas = [];
  for (const def of SCENARIOS) {
    const b = results.find((r) => r.scenario === def.id && r.optimization === 'baseline');
    const o = results.find((r) => r.scenario === def.id && r.optimization === 'optimized');
    if (b && o) {
      const pct = b.avgMs > 0 ? round2(((b.avgMs - o.avgMs) / b.avgMs) * 100) : 0;
      deltas.push({ scenario: def.id, baselineMs: b.avgMs, optimizedMs: o.avgMs, savingsPct: pct });
      console.log(`  ${def.id.padEnd(24)} ${b.avgMs} ms → ${o.avgMs} ms  (${pct > 0 ? '-' : '+'}${Math.abs(pct)}%)`);
    }
  }

  const payload = { generatedAt: new Date().toISOString(), node: process.version, secondsPerScenario: SECONDS, results, transitions, deltas };
  writeFileSync(new URL('../benchmark-results.json', import.meta.url), JSON.stringify(payload, null, 2));
  console.log('\nWrote benchmark-results.json');
}

main().catch((e) => { console.error('BENCHMARK FAIL', e.stack); process.exit(1); });
