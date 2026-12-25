// Game orchestrator — the engine-agnostic simulation core.
// Runs identically in Node (benchmark/test harness) and in the browser (Three.js
// renderer consumes state). Fixed-step updates arrive via core/loop.js; this class
// owns hero physics, ability input, enemy/boss updates with zone-based throttling,
// quest hooks, NPCs, world events, autosaves and snapshot/restore.
//
// IMPORTANT: this file must never import three.js — presentation stays in src/render.
import { Vec3, clamp, lerp, distXZ, damp, angleDiff } from '../core/mathx.js';
import { EventBus } from '../core/events.js';
import { RNG } from '../core/rng.js';
import { PerfMonitor } from '../core/perf.js';
import { SaveManager } from '../core/save.js';
import { Config } from '../core/config.js';
import { makeHero, HERO_DEFS } from './heroes.js';
import { AbilitySystem, registerThorAbilities } from './abilities.js';
import { AnimController, locomotionStates } from './animation.js';
import { CombatSystem } from './combat.js';
import { VfxDirector } from './fx.js';
import { Progression } from './progression.js';
import { QuestSystem } from './quests.js';
import { StoryTracker } from './story.js';
import { CinematicDirector } from './cinematics.js';
import { AudioSystem } from './audio.js';
import { Terrain } from './terrain.js';
import { GridNav } from './nav.js';
import { ZoneManager, REGIONS } from './world.js';
import { makeEnemy, ENEMY_DEFS } from './enemies.js';
import { BossController } from './boss.js';
import { AIState } from './ai.js';

const FLYING_TYPES = new Set(['stormbound_sentinel', 'neon_phantom', 'rift_stalker']);
const RECOVER_TIME = { stormbound_sentinel: 1.0, verdant_behemoth: 1.7, rift_stalker: 0.8, crimson_furnace_beast: 1.4, neon_phantom: 0.9, astral_colossus: 1.2 };

const SLOT_MAPS = {
  thor: { light: 'thor_jab', heavy: 'thor_hammer', a1: 'thor_strike', a2: 'thor_dash', a3: 'thor_flight', a4: 'thor_tempest' },
  hulk: { light: 'hulk_slam', heavy: 'hulk_crash', a1: 'hulk_quake', a2: 'hulk_leap', a3: 'hulk_wall', a4: 'hulk_rampage' },
  red_hulk: { light: 'red_punch', heavy: 'red_searing', a1: 'red_meteor', a2: 'red_charge', a3: 'red_vent', a4: 'red_overload' },
};

const VILLAGER_NAMES = ['Eira of the Bridge', 'Old Tormund', 'Sifra the Cartographer', 'Brother Fen', 'Lady Astrid', 'Kol the Smith', 'Mira Stormwalker', 'Joren'];
const VILLAGER_LINES = [
  'The aurora came back last night. Nobody dares say what it means.',
  'They say the Fracture remembers people who never existed.',
  'A Resonance Shard was seen glowing near the observatory.',
  'The Sentinels watch the gate. They have watched it since before we came.',
  'If the realms fold together, I want to be standing somewhere with good soup.',
  'The Archivist collects memories. Some of us are trying to keep ours.',
];

const dummyInput = () => ({ axes: { moveX: 0, moveY: 0 }, pressed: () => false, held: () => false, mouse: { dx: 0, dy: 0, x: 0, y: 0 } });

export class Game {
  constructor(opts = {}) {
    this.heroId = opts.heroId || 'thor';
    this.regionId = opts.regionId || HERO_DEFS[this.heroId].startingRegion;
    this.input = opts.input || dummyInput();
    this.optimizationEnabled = opts.optimizationEnabled !== false;
    this.rng = new RNG(opts.seed || 1337);
    this.bus = new EventBus();
    this.perf = new PerfMonitor();
    this.save = new SaveManager();
    this.config = new Config();
    this.config.apply(opts.preset || this.config.resolveAuto());

    // --- hero + animation ---
    this.hero = makeHero(this.heroId, 1);
    this.hero.attributes = { ...this.hero.attributes };
    this.anim = new AnimController(locomotionStates(this.heroId), 'idle');
    this.attackLock = 0;
    this.hurtLock = 0;
    this.guarding = false;
    this.camYaw = Math.PI;      // facing north (-Z) toward the citadel
    this.camPitch = -0.18;
    this.camDist = 8.5;

    // --- systems ---
    this.abilities = new AbilitySystem();
    registerThorAbilities(this.abilities);
    registerHulkAbilities(this.abilities);
    registerRedHulkAbilities(this.abilities);
    if (this.heroId === 'hulk') this.hero.abilityIds = [...this.hero.abilityIds, 'hulk_crash'];
    if (this.heroId === 'red_hulk') this.hero.abilityIds = [...this.hero.abilityIds, 'red_searing'];
    this.abilities.attach(this.hero);
    this.slots = SLOT_MAPS[this.heroId];

    this.fx = new VfxDirector(this.config.settings.effectsQuality, this.config.accessibility);
    this.combat = new CombatSystem({ bus: this.bus, fx: this.fx, getPlayer: () => this.hero, getEnemies: () => this.enemies });
    this.progression = new Progression();
    this.progression.attributes = { ...this.hero.attributes };
    this.quests = new QuestSystem();
    this.story = new StoryTracker();
    this.cinematic = new CinematicDirector();
    this.audio = new AudioSystem();
    for (const [k, v] of Object.entries(this.config.audio)) this.audio.setBus(k, v);
    this.audio.bus.on('audio:cue', (p) => this.bus.emit('audio:cue', p));

    this.zones = new ZoneManager();
    this.enemies = [];
    this.boss = null;
    this.bossCtl = null;
    this.bossSpawned = false;
    this.bossDefeated = false;
    this.npcs = [];
    this.shard = null;
    this.gatePos = new Vec3(0, 0, -260);
    this.weather = { storm: 0.6, kind: 'storm' };
    this.time = 0;
    this.playTime = 0;
    this.tickCount = 0;
    this.kills = 0;
    this.deaths = 0;
    this.dirty = false;
    this.autosaveTimer = 0;
    this.eventTimer = 38 + this.rng.range(0, 20);
    this.heatTimer = 0;       // red hulk: seconds since last heat ability
    this.venting = 0;
    this.overheated = 0;
    this.staminaDelay = 0;
    this._hCache = new Map();
    this._reachTimer = 0;

    this._wireEvents();
    this._buildRegion(this.regionId, true);
    this._registerQuests();
  }

  // ------------------------------------------------------------------ setup
  _wireEvents() {
    const bus = this.bus;
    bus.on('redhulk:vent', () => { this.venting = 2.2; });
    bus.on('anim:trigger', ({ clip, blend }) => {
      const st = clip === 'light' ? 'light' : clip in this.anim.states ? clip : 'cast';
      this.anim.set(st, blend ?? 0.12);
      this.attackLock = Math.max(this.attackLock, st === 'heavy' || st === 'ultimate' ? 0.55 : 0.32);
    });
    bus.on('enemy:death', ({ id, type, rewards, position }) => {
      this.kills++;
      this.dirty = true;
      if (rewards?.exp) this.awardXP(rewards.exp, 'foe:' + id);
      if (this.heroId === 'hulk') this.hero.resources.rage = clamp((this.hero.resources.rage || 0) + 8, 0, 100);
      const def = ENEMY_DEFS[type];
      if (def && !def.boss) this.quests.progress(this.mainQuestId(), 'slay_' + type, 1);
      bus.emit('loot', { type, rewards, position });
    });
    bus.on('enemy:damage', ({ amount }) => {
      if (this.heroId === 'thor') this.hero.resources.storm = clamp((this.hero.resources.storm || 0) + amount * 0.12, 0, 100);
    });
    bus.on('player:hit', () => {
      this.hurtLock = 0.3;
      this.anim.set('hurt', 0.08);
      if (this.heroId === 'hulk') this.hero.resources.rage = clamp((this.hero.resources.rage || 0) + 12, 0, 100);
      this.fx.cameraPunch(0.35);
    });
    bus.on('player:defeated', () => this._onPlayerDefeated());
    bus.on('boss:defeated', () => this._onBossDefeated());
    bus.on('boss:phase', ({ phase }) => {
      bus.emit('toast', { text: phase === 2 ? 'The Colossus fractures — Fragment Barrage!' : 'The Colossus ignites — Singularity!' });
      this.fx.cameraPunch(0.7);
    });
    bus.on('boss:engage', () => bus.emit('toast', { text: 'ASTRAL COLOSSUS — keeper of erased worlds' }));
    bus.on('quest:reward', ({ id, rewards }) => {
      if (rewards?.exp) this.awardXP(rewards.exp, 'quest:' + id);
      bus.emit('toast', { text: `Quest complete: ${this.quests.defs.get(id)?.title || id} (+${rewards?.exp || 0} XP)` });
    });
    bus.on('cinematic:quest-advance', ({ quest, event }) => {
      if (event === 'player:gain-control') bus.emit('toast', { text: 'Chapter 1 — A World of Many Skies' });
      if (event === 'story:shard-collected') {
        this.story.setChapter(2);
        this.quests.start('confront_colossus');
        bus.emit('toast', { text: 'The Convergence Gate opens to the north…' });
        this.dirty = true;
      }
    });
    // cinematic director uses its own bus — forward its events
    this.cinematic.bus.on('cinematic:start', (p) => bus.emit('cinematic:start', p));
    this.cinematic.bus.on('cinematic:complete', (p) => bus.emit('cinematic:complete', p));
    this.cinematic.bus.on('cinematic:quest-advance', (p) => bus.emit('cinematic:quest-advance', p));
    this.fxByBus();
  }

  // Presentation-layer sounds: forward ability audio cues.
  fxByBus() {
    this.bus.on('ability:activate', ({ heroId, abilityId, def }) => {
      if (def?.audio) this.audio.play(def.audio);
      this.progression.recordAbility(abilityId);
    });
  }

  _registerQuests() {
    const region = REGIONS[this.regionId];
    const native = region.enemies[0] || 'stormbound_sentinel';
    const landmark = this.landmarkPoint;
    this.quests.register({
      id: 'main_' + this.heroId, title: 'A World of Many Skies', prerequisites: [],
      objectives: [
        { id: 'reach_landmark', target: 1 },
        { id: 'slay_' + native, target: 3 },
        { id: 'claim_shard', target: 1 },
      ],
      rewards: { exp: 120 },
    });
    // alias lookup used by enemy:death handler
    this._mainQuestId = 'main_' + this.heroId;
    this._nativeEnemy = native;
    this.quests.register({
      id: 'confront_colossus', title: 'The Hollow Crown', prerequisites: ['first_shard'],
      objectives: [{ id: 'defeat_colossus', target: 1 }],
      rewards: { exp: 200 },
    });
    this.quests.register({
      id: 'thunder_intro', title: 'The Silent Collision', prerequisites: [],
      objectives: [{ id: 'meet_citadel', target: 1 }], rewards: { exp: 0 },
    });
    // first_shard starts immediately so the hold_shard objective is always live;
    // confront_colossus unlocks the moment it completes (cinematic onComplete).
    this.quests.register({
      id: 'first_shard', title: 'A Resonance Shard', prerequisites: [],
      objectives: [{ id: 'hold_shard', target: 1 }], rewards: { exp: 0 },
    });
    this.quests.start('thunder_intro');
    this.quests.start('main_' + this.heroId);
    this.quests.start('first_shard');
  }
  mainQuestId() { return this._mainQuestId; }

  // ------------------------------------------------------------- region build
  _buildRegion(regionId, first = false) {
    this.regionId = regionId;
    this.region = REGIONS[regionId] || REGIONS.thunderlands;
    this.terrain = new Terrain(regionId);
    this.nav = new GridNav(this.terrain.size, 6, (x, z) => this.terrain.walkable(x, z));
    this.enemies = [];
    this.npcs = [];
    this.boss = null; this.bossCtl = null; this.bossSpawned = false;
    this._hCache.clear();
    this.zones.reset();

    const T = this.terrain;
    const spawn = this.spawnPoint(regionId);
    this.spawnPos = spawn;
    if (first || true) {
      this.hero.position.set(spawn.x, T.height(spawn.x, spawn.z) + 0.1, spawn.z);
      if (first) this.hero.facing = Math.PI;
    }
    this.hero.grounded = true;
    this.hero.velocity.set(0, 0, 0);

    // shard (Thunderlands + Convergence only in the slice; other regions get their own first-shard sites)
    const shardAt = { x: -18, z: -12 };
    if (!this.shardCollected) {
      this.shard = { position: new Vec3(shardAt.x, T.height(shardAt.x, shardAt.z) + 1.6, shardAt.z), collected: false };
    } else this.shard = null;

    // landmark objective point
    const lm = this.landmarkPointFor(regionId);
    this.landmarkPoint = new Vec3(lm.x, T.height(lm.x, lm.z), lm.z);

    // gate (boss arena) to the north
    this.gatePos = new Vec3(0, T.height(0, -260), -260);
    this.bossArena = new Vec3(0, T.height(0, -300), -300);

    // enemy clusters
    const clusters = this.enemyClusters(regionId);
    for (const c of clusters) {
      const e = this.spawnEnemy(c.type, c.x, c.z);
      if (e) this.enemies.push(e);
    }

    // villagers around the settlement center
    const center = this.settlementCenter(regionId);
    for (let i = 0; i < 4; i++) {
      const a = this.rng.range(0, Math.PI * 2), r = this.rng.range(6, 26);
      const hx = center.x + Math.cos(a) * r, hz = center.z + Math.sin(a) * r;
      this.npcs.push({
        id: 'npc' + i, name: VILLAGER_NAMES[this.rng.int(0, VILLAGER_NAMES.length - 1)],
        position: new Vec3(hx, T.height(hx, hz), hz), home: new Vec3(hx, 0, hz),
        target: null, speed: this.rng.range(0.8, 1.4), lineIdx: this.rng.int(0, VILLAGER_LINES.length - 1),
        color: ['#8a7a5c', '#6b7a8a', '#7a5c6b', '#5c7a60'][i % 4], pauseT: this.rng.range(0, 3),
      });
    }
    this.weather.kind = regionId === 'crimson_wastes' ? 'ash' : regionId === 'savage_expanse' ? 'pollen' : regionId === 'neon_convergence' ? 'data' : 'storm';
    this.bus.emit('world:region-changed', { regionId, name: this.region.name });
  }

  spawnPoint(regionId) {
    const T = this.terrain || new Terrain(regionId);
    const spots = {
      thunderlands: { x: 0, z: 52 }, savage_expanse: { x: 0, z: 60 }, crimson_wastes: { x: -60, z: 60 },
      neon_convergence: { x: 0, z: 40 }, hollow_reach: { x: 0, z: 50 }, convergence: { x: 0, z: 70 },
    };
    const s = spots[regionId] || spots.thunderlands;
    return new Vec3(s.x, T.height(s.x, s.z), s.z);
  }
  landmarkPointFor(regionId) {
    const pts = {
      thunderlands: { x: 120, z: -160 }, savage_expanse: { x: -180, z: -220 }, crimson_wastes: { x: 160, z: -180 },
      neon_convergence: { x: 140, z: -200 }, hollow_reach: { x: -150, z: -190 }, convergence: { x: 0, z: -240 },
    };
    return pts[regionId] || pts.thunderlands;
  }
  settlementCenter(regionId) {
    const c = { thunderlands: { x: 0, z: 0 }, savage_expanse: { x: 30, z: 20 }, crimson_wastes: { x: -120, z: 80 }, neon_convergence: { x: 0, z: 0 }, hollow_reach: { x: -40, z: 30 }, convergence: { x: 0, z: 0 } };
    return c[regionId] || { x: 0, z: 0 };
  }
  enemyClusters(regionId) {
    const R = REGIONS[regionId];
    const out = [];
    const scatter = (type, cx, cz, n, spread) => { for (let i = 0; i < n; i++) out.push({ type, x: cx + this.rng.range(-spread, spread), z: cz + this.rng.range(-spread, spread) }); };
    if (regionId === 'thunderlands') {
      scatter('stormbound_sentinel', 90, -120, 3, 30);   // observatory route
      scatter('stormbound_sentinel', 0, -190, 2, 24);    // gate approach
      scatter('stormbound_sentinel', -60, 60, 1, 10);    // plaza patrol
    } else if (regionId === 'savage_expanse') {
      scatter('verdant_behemoth', -80, -140, 2, 30); scatter('rift_stalker', 120, -80, 3, 40);
    } else if (regionId === 'crimson_wastes') {
      scatter('crimson_furnace_beast', 100, -120, 3, 36); scatter('crimson_furnace_beast', -160, -60, 2, 30);
    } else if (regionId === 'neon_convergence') {
      scatter('neon_phantom', 80, -120, 5, 60);
    } else if (regionId === 'hollow_reach') {
      scatter('rift_stalker', -100, -140, 4, 40);
    } else {
      scatter('stormbound_sentinel', -60, -160, 2, 30); scatter('rift_stalker', 70, -180, 2, 30);
    }
    return out.filter((c) => R.enemies.includes(c.type) || regionId === 'convergence');
  }

  spawnEnemy(type, x, z) {
    const def = ENEMY_DEFS[type]; if (!def) return null;
    const gy = this.heightAt(x, z);
    const y = FLYING_TYPES.has(type) ? gy + 3.2 : gy;
    // keep spawns out of the player's face (spec: never spawn on top of player) — callers use fixed clusters
    const e = makeEnemy(type, new Vec3(x, y, z));
    e.ai.cfg.recoverTime = RECOVER_TIME[type] || 1.1;
    e.homeY = y;
    return e;
  }

  heightAt(x, z) {
    if (!this.optimizationEnabled) return this.terrain.height(x, z);
    const key = Math.round(x / 2) + '_' + Math.round(z / 2);
    let h = this._hCache.get(key);
    if (h === undefined) {
      h = this.terrain.height(x, z);
      if (this._hCache.size > 6144) this._hCache.clear();
      this._hCache.set(key, h);
    }
    return h;
  }

  travelTo(regionId) {
    if (!REGIONS[regionId]) return false;
    this._buildRegion(regionId);
    this.quests.defs.delete('main_' + this.heroId);
    this._registerQuestsLazy(regionId);
    // re-register main quest for this region if not completed in this region context
    this.camYaw = Math.PI;
    this.bus.emit('toast', { text: `Entering ${REGIONS[regionId].name}` });
    this.dirty = true;
    return true;
  }
  _registerQuestsLazy(regionId) {
    // Main quest stays the slice quest; landmark/enemy objectives re-point at this region.
    const native = REGIONS[regionId].enemies[0] || 'stormbound_sentinel';
    const id = 'main_' + this.heroId;
    if (!this.quests.completed.has(id) && !this.quests.active.has(id)) {
      this.quests.register({
        id, title: 'A World of Many Skies', prerequisites: [],
        objectives: [{ id: 'reach_landmark', target: 1 }, { id: 'slay_' + native, target: 1 }, { id: 'claim_shard', target: 1 }],
        rewards: { exp: 120 },
      });
      this.quests.start(id);
    }
    this._nativeEnemy = native;
  }

  // ------------------------------------------------------------------- xp
  awardXP(amount, source) {
    const r = this.progression.awardXP(amount, source);
    if (r?.leveledUp) {
      this.hero.level = this.progression.level;
      this.hero.maxHp += 12; this.hero.hp = clamp(this.hero.hp + 40, 0, this.hero.maxHp);
      this.bus.emit('toast', { text: `Level ${r.newLevel}! (+1 attribute point — open Progression)` });
      // Thor's ultimate (Tempest) unlocks at level 3 — gated by progression, not free at start.
      if (this.heroId === 'thor' && r.newLevel >= 3) {
        const rt = this.abilities.runtime.get('thor')?.get('thor_tempest');
        if (rt && !rt.unlocked) {
          rt.unlocked = true;
          this.bus.emit('toast', { text: '⚡ Ultimate unlocked: TEMPEST — press C' });
        }
      }
      this.bus.emit('fx:vfx', { type: 'levelup', center: this.hero.position.clone(), owner: this.hero.id });
      this.dirty = true;
    }
    return r;
  }

  // ------------------------------------------------------------------- main tick
  update(dtRaw) {
    const t0 = performance.now();
    // read accumulated mouse before input.beginFrame resets deltas
    const md = this.input.mouse || { dx: 0, dy: 0 };
    const mdx = md.dx || 0, mdy = md.dy || 0;
    if (this.input.beginFrame) this.input.beginFrame(this.time);
    if (mdx || mdy) { this.camYaw -= mdx * 0.0026; this.camPitch = clamp(this.camPitch - mdy * 0.0022, -1.05, 0.85); }

    this.fx.update(dtRaw);
    const dt = dtRaw * this.fx.getTimeScale();
    this.time += dt;
    this.playTime += dt;
    this.tickCount++;

    if (this.cinematic.playing) {
      this.cinematic.update(dtRaw);
      this._updateHeroAnim(dt, 0);
      this._finishTick(t0, dtRaw);
      return;
    }

    this._updateHero(dt);
    this._updateEnemies(dt);
    this._updateBoss(dt);
    this._updateNPCs(dt);
    this._updateWorld(dt);
    this.combat.update(dt, this.bus);
    this.abilities.update(this.hero, dt);
    this._updateRegen(dt);
    this._updateQuests(dt);

    // autosave
    this.autosaveTimer += dt;
    if (this.dirty && this.autosaveTimer > 30) {
      this.autosaveTimer = 0; this.dirty = false;
      this.save.write('autosave', this.snapshot());
      this.bus.emit('save:autosaved', {});
    }
    this._finishTick(t0, dtRaw);
  }

  _finishTick(t0, dtRaw) {
    const simMs = performance.now() - t0;
    this.perf.sampleSim(simMs);
    this.perf.fps = dtRaw > 0 ? Math.round(1 / dtRaw) : 0;
    this.perf.setCounts({
      activeAgents: this.enemies.filter((e) => e.alive).length + this.npcs.length + (this.boss && this.boss.alive ? 1 : 0),
      activePhysics: this.enemies.filter((e) => e.alive).length + 1,
      particles: this.fx.getActive().length,
    });
    if (this.tickCount % 60 === 0) this.perf.updateMem();
  }

  _updateHero(dt) {
    const h = this.hero, mv = h.def.movement, inp = this.input;
    const fwd = new Vec3(Math.sin(this.camYaw), 0, Math.cos(this.camYaw));
    const right = new Vec3(-Math.cos(this.camYaw), 0, Math.sin(this.camYaw));
    const aimDir = new Vec3(Math.sin(this.camYaw) * Math.cos(this.camPitch), Math.sin(this.camPitch), Math.cos(this.camYaw) * Math.cos(this.camPitch));

    // --- abilities (input-buffered) ---
    if (h.alive && !this.overheated) {
      if (inp.pressed('light')) this.tryActivate(this.slots.light, aimDir);
      if (inp.pressed('heavy')) this.tryActivate(this.slots.heavy, aimDir);
      if (inp.pressed('ability1')) this.tryActivate(this.slots.a1, aimDir);
      if (inp.pressed('ability2')) this.tryActivate(this.slots.a2, aimDir);
      if (inp.pressed('ability3')) this.tryActivate(this.slots.a3, aimDir);
      if (inp.pressed('ability4')) this.tryActivate(this.slots.a4, aimDir);
    }
    // dodge (shift) — stamina-gated blink with i-frames
    if (h.alive && inp.pressed('dodge') && h.stamina >= 20 && this.attackLock <= 0) {
      h.stamina -= 20; this.staminaDelay = 0.7;
      const dir = (inp.axes.moveX || inp.axes.moveY) ? this._moveVec(fwd, right) : new Vec3(Math.sin(h.facing), 0, Math.cos(h.facing));
      h.dashVelocity.copy(dir).scale(mv.dashSpeed);
      this.combat.iFrame = Math.max(this.combat.iFrame, 0.28);
      this.fx.afterimage(h);
      // perfect dodge: an enemy is mid-engage nearby
      const threat = this.enemies.some((e) => e.alive && distXZ(e.position, h.position) < 9 && (e.ai.state === 'engage' || e.ai.state === 'alert'));
      if (threat) {
        this.progression.recordDodge();
        this.fx.freezeFrame(0.14, 0.5);
        this.bus.emit('toast', { text: 'Perfect dodge!' });
        if (this.heroId === 'thor') h.resources.storm = clamp((h.resources.storm || 0) + 6, 0, 100);
      }
      this.anim.set('evade', 0.08);
      this.attackLock = Math.max(this.attackLock, 0.25);
    }

    // --- movement ---
    const moveVec = this._moveVec(fwd, right);
    const hasMove = moveVec.lengthSq() > 0.001;
    const speedCap = h.flying ? mv.airSpeed : (h.grounded ? mv.groundSpeed : mv.airSpeed);
    const accel = (h.grounded ? mv.accel : mv.airAccel) / Math.sqrt(mv.mass) * (hasMove ? 1 : 2.3);
    const targetVx = moveVec.x * speedCap, targetVz = moveVec.z * speedCap;

    if (h.flying) {
      const k = Math.min(1, dt * 6);
      h.velocity.x += (targetVx - h.velocity.x) * k;
      h.velocity.z += (targetVz - h.velocity.z) * k;
      const lift = inp.held('jump') ? 11 : (inp.held('down') ? -11 : 0);
      h.velocity.y += (lift - h.velocity.y) * Math.min(1, dt * 6);
      const gy = this.heightAt(h.position.x, h.position.z) + 1.2;
      if (h.position.y < gy) { h.position.y = gy; h.velocity.y = Math.max(0, h.velocity.y); }
    } else {
      const k = Math.min(1, accel * dt / Math.max(1, speedCap));
      h.velocity.x += (targetVx - h.velocity.x) * k * (this.attackLock > 0 && h.grounded ? 0.35 : 1);
      h.velocity.z += (targetVz - h.velocity.z) * k * (this.attackLock > 0 && h.grounded ? 0.35 : 1);
      h.velocity.y -= mv.gravity * dt;
      if (inp.pressed('jump') && h.grounded && h.alive) {
        h.velocity.y = mv.jumpVel / Math.sqrt(mv.mass);
        h.grounded = false;
        this.anim.set('jump', 0.08);
      }
    }
    // dash impulse (decays exponentially)
    h.position.x += (h.velocity.x + h.dashVelocity.x) * dt;
    h.position.z += (h.velocity.z + h.dashVelocity.z) * dt;
    h.position.y += h.velocity.y * dt;
    h.dashVelocity.scale(Math.exp(-7 * dt));
    if (h.dashVelocity.length() < 0.5) h.dashVelocity.set(0, 0, 0);

    // ground collision / landing
    const gy = this.heightAt(h.position.x, h.position.z);
    if (!h.flying) {
      if (h.position.y <= gy) {
        if (!h.grounded && h.velocity.y < -6) { this.anim.set('land', 0.1); this.attackLock = Math.max(this.attackLock, 0.22); this.fx.cameraPunch(0.18); }
        h.position.y = gy; h.velocity.y = h.grounded ? h.velocity.y : 0; h.grounded = true;
      } else h.grounded = false;
    } else h.grounded = h.position.y <= gy + 0.05;
    // world bounds
    const half = this.terrain.size / 2 - 10;
    h.position.x = clamp(h.position.x, -half, half);
    h.position.z = clamp(h.position.z, -half, half);

    // facing — turn-rate limited so rotation reads grounded (heavy heroes turn slower)
    if (hasMove || this.attackLock > 0) {
      const src = hasMove ? moveVec : aimDir;
      const target = Math.atan2(src.x, src.z);
      const rate = (mv.turnRate || 10) * (this.attackLock > 0 ? 1.5 : 1);
      const d = angleDiff(h.facing, target);
      const maxStep = rate * dt;
      h.facing += Math.abs(d) <= maxStep ? d : Math.sign(d) * maxStep;
    }

    // flight energy drain / forced landing
    if (h.flying && this.heroId === 'thor') {
      h.resources.storm = Math.max(0, (h.resources.storm || 0) - 2.2 * dt);
      if (h.resources.storm <= 0) { h.flying = false; this.bus.emit('toast', { text: 'Storm spent — touchdown.' }); }
    }
    if (h.dashVelocity.lengthSq() > 30) this.fx.energyTrail(h);

    const hSpeed = Math.hypot(h.velocity.x + h.dashVelocity.x, h.velocity.z + h.dashVelocity.z);
    this._updateHeroAnim(dt, hSpeed);
    this.heroSpeed = hSpeed;
  }

  _moveVec(fwd, right) {
    const x = this.input.axes?.moveX || 0, y = this.input.axes?.moveY || 0;
    const v = new Vec3(fwd.x * y + right.x * x, 0, fwd.z * y + right.z * x);
    if (v.lengthSq() > 1) v.normalize();
    return v;
  }

  _updateHeroAnim(dt, speed) {
    const h = this.hero;
    if (this.attackLock > 0) this.attackLock -= dt;
    if (this.hurtLock > 0) this.hurtLock -= dt;
    if (!h.alive) this.anim.set('death', 0.2);
    else if (this.hurtLock > 0) { /* hurt anim already set */ }
    else if (this.attackLock > 0) { /* attack anim already set */ }
    else if (h.flying) this.anim.set('fly', 0.25);
    else if (!h.grounded) this.anim.set('jump', 0.12);
    else if (speed > 0.6) this.anim.set(speed > h.def.movement.groundSpeed * 0.62 ? 'run' : 'walk', 0.12);
    else this.anim.set('idle', 0.18);
    this.anim.applyLocomotion(speed, h.def.movement.groundSpeed);
    this.anim.update(dt, this.bus);
    const pose = this.anim.getPose();
    h.animation = pose;
    h.state = pose.state;
  }

  tryActivate(id, aimDir) {
    const h = this.hero;
    if (!id) return false;
    // special gating
    if (this.heroId === 'red_hulk' && id === 'red_overload' && (h.resources.heat || 0) < 60) {
      this.bus.emit('toast', { text: 'Overload needs 60+ heat' }); return false;
    }
    if (this.heroId === 'red_hulk' && this.venting > 0 && id !== 'red_vent') return false;
    const ctx = {
      hero: h, bus: this.bus, fx: this.fx, combat: this.combat,
      aimDir: aimDir.clone(), position: h.position.clone(), time: this.time,
    };
    const ok = this.abilities.activate(h, id, ctx);
    if (ok) {
      this.bus.emit('ability:used', { heroId: h.id, abilityId: id });
      if (this.heroId === 'thor' && h.flying) { /* drain handled in tick */ }
      // hulk leap: big vertical + forward impulse
      if (id === 'hulk_leap') { h.velocity.y = 17; h.grounded = false; h.velocity.x += aimDir.x * 10; h.velocity.z += aimDir.z * 10; }
      if (id === 'red_charge') { h.dashVelocity.copy(aimDir); h.dashVelocity.y = 0; h.dashVelocity.normalize().scale(30); }
      if (this.heroId === 'red_hulk') { this.heatTimer = 0; }
      h.stamina = clamp(h.stamina - 4, 0, h.maxStamina); this.staminaDelay = Math.max(this.staminaDelay, 0.4);
    }
    return ok;
  }

  _updateRegen(dt) {
    const h = this.hero;
    const res = h.def.resources;
    for (const [k, v] of Object.entries(res)) {
      if (this.heroId === 'red_hulk' && k === 'heat') continue; // handled below
      if (this.heroId === 'thor' && k === 'storm' && h.flying) continue; // drains instead
      h.resources[k] = clamp((h.resources[k] || 0) + v.regen * dt, 0, h.resourceMax[k] || 100);
    }
    if (this.heroId === 'red_hulk') {
      this.heatTimer += dt;
      let heat = h.resources.heat || 0;
      if (this.venting > 0) { this.venting -= dt; heat -= 26 * dt; this.fx.energyTrail(h); }
      else if (this.overheated > 0) { this.overheated -= dt; heat -= 18 * dt; }
      else if (this.heatTimer > 1.6) heat -= 6 * dt;       // passive cooling
      else heat += 1.5 * dt;                                 // simmer while fighting
      heat = clamp(heat, 0, h.resourceMax.heat || 100);
      h.resources.heat = heat;
      if (heat >= (h.resourceMax.heat || 100) && this.overheated <= 0) {
        this.overheated = 2.4;
        this.bus.emit('toast', { text: 'OVERHEATED — venting steam!' });
        this.fx.burstLines(h.position.clone());
      }
    }
    if (this.staminaDelay > 0) this.staminaDelay -= dt;
    else h.stamina = clamp(h.stamina + 26 * dt, 0, h.maxStamina);
    if (h.alive && h.hp < h.maxHp && this.heroId === 'thor') h.hp = clamp(h.hp + 0.6 * dt, 0, h.maxHp);
  }

  _updateEnemies(dt) {
    const cfgs = this.enemies.map((e) => e.ai.cfg);
    for (const e of this.enemies) {
      if (!e.alive) { e.hitFlash = Math.max(0, e.hitFlash - dt); continue; }
      e.hitFlash = Math.max(0, e.hitFlash - dt);
      const zone = this.optimizationEnabled ? this.zones.classifyStable(e.id, e.position, this.hero.position) : 'near';
      e.zone = zone;
      let rate = 1;
      if (this.optimizationEnabled) rate = zone === 'near' ? 1 : zone === 'mid' ? 2 : zone === 'far' ? 6 : 0;
      if (rate === 0) continue;
      if (rate > 1 && this.tickCount % rate !== 0) continue;
      const sdt = dt * rate;
      e.ai.update(sdt, { player: this.hero, bus: this.bus, nav: this.nav, others: zone === 'near' ? cfgs : null, combat: this.combat });
      // ground / hover follow
      if (FLYING_TYPES.has(e.type)) {
        const gy = this.heightAt(e.position.x, e.position.z);
        const targetY = Math.max(gy + 2.4, (e.homeY || gy + 3) + Math.sin(this.time * 1.4 + e.position.x * 0.1) * 0.8);
        e.position.y += (targetY - e.position.y) * Math.min(1, sdt * 3);
      } else {
        e.position.y = this.heightAt(e.position.x, e.position.z);
      }
    }
    // spawn the Colossus when the player nears the gate (after shard claimed)
    if (!this.bossSpawned && this.shardCollected && !this.bossDefeated) {
      if (distXZ(this.hero.position, this.gatePos) < 46) this._spawnBoss();
    }
  }

  _spawnBoss() {
    const b = makeEnemy('astral_colossus', new Vec3(this.bossArena.x, this.heightAt(this.bossArena.x, this.bossArena.z) + 6.5, this.bossArena.z));
    b.homeY = b.position.y;
    this.boss = b;
    this.bossCtl = new BossController(b);
    this.bossSpawned = true;
    this.enemies.push(b);
    this.bus.emit('boss:intro', { id: b.id });
    this.bus.emit('toast', { text: 'Something ancient has noticed you.' });
  }

  _updateBoss(dt) {
    if (!this.boss || !this.bossCtl) return;
    if (!this.boss.alive) {
      // let the controller observe hp<=0 and emit boss:defeated exactly once
      this.bossCtl.update(dt, { bus: this.bus, player: this.hero, combat: this.combat, fx: this.fx });
      return;
    }
    this.bossCtl.update(dt, { bus: this.bus, player: this.hero, combat: this.combat, fx: this.fx });
    if (this.bossCtl.intro) return;
    // slow orbit at mid-range, hovering
    const phase = this.bossCtl.phase;
    const radius = phase === 1 ? 17 : phase === 2 ? 13 : 11;
    const a = this.time * (phase === 3 ? 0.22 : 0.12);
    const tx = this.hero.position.x + Math.sin(a) * radius;
    const tz = this.hero.position.z + Math.cos(a) * radius;
    const sp = phase === 3 ? 7 : 4.5;
    const dx = tx - this.boss.position.x, dz = tz - this.boss.position.z;
    const d = Math.hypot(dx, dz) || 1;
    const step = Math.min(d, sp * dt);
    this.boss.position.x += (dx / d) * step;
    this.boss.position.z += (dz / d) * step;
    const gy = this.heightAt(this.boss.position.x, this.boss.position.z);
    this.boss.position.y = gy + 6.5 + Math.sin(this.time * 0.9) * 1.0;
    this.boss.ai.facing = Math.atan2(this.hero.position.x - this.boss.position.x, this.hero.position.z - this.boss.position.z);
  }

  _updateNPCs(dt) {
    for (const n of this.npcs) {
      n.pauseT -= dt;
      if (!n.target && n.pauseT <= 0) {
        const a = this.rng.range(0, Math.PI * 2), r = this.rng.range(4, 20);
        const tx = n.home.x + Math.cos(a) * r, tz = n.home.z + Math.sin(a) * r;
        n.target = { x: tx, z: tz };
      }
      if (n.target) {
        const dx = n.target.x - n.position.x, dz = n.target.z - n.position.z;
        const d = Math.hypot(dx, dz);
        if (d < 1.2) { n.target = null; n.pauseT = this.rng.range(2, 6); }
        else { n.position.x += (dx / d) * n.speed * dt; n.position.z += (dz / d) * n.speed * dt; n.facing = Math.atan2(dx, dz); }
      }
      n.position.y = this.heightAt(n.position.x, n.position.z);
    }
    // interact: talk / collect shard
    if (this.input.pressed?.('interact') && this.hero.alive) {
      for (const n of this.npcs) {
        if (distXZ(n.position, this.hero.position) < 3.4) {
          n.lineIdx = (n.lineIdx + 1) % VILLAGER_LINES.length;
          this.bus.emit('dialogue', { name: n.name, text: VILLAGER_LINES[n.lineIdx] });
          break;
        }
      }
      if (this.shard && !this.shard.collected && distXZ(this.shard.position, this.hero.position) < 4.5) this._collectShard();
    }
  }

  _collectShard() {
    this.shard.collected = true;
    this.shardCollected = true;
    this.shard = null;
    this.awardXP(60, 'shard:first');
    this.quests.progress('first_shard', 'hold_shard', 1);
    this.quests.progress(this.mainQuestId(), 'claim_shard', 1);
    this.fx.burstLines(this.hero.position.clone());
    this.fx.inversionPulse(0.35);
    this.cinematic.play('shard_found');
    this.dirty = true;
  }

  _updateQuests(dt) {
    this._reachTimer -= dt;
    if (this._reachTimer > 0) return;
    this._reachTimer = 0.25;
    const h = this.hero.position;
    if (distXZ(h, this.landmarkPoint) < 26) {
      this.quests.progress('thunder_intro', 'meet_citadel', 1);
      this.quests.progress(this.mainQuestId(), 'reach_landmark', 1);
    }
  }

  _updateWorld(dt) {
    // weather breathing
    this.weather.storm = clamp(0.55 + Math.sin(this.time * 0.11) * 0.3 + Math.sin(this.time * 0.017) * 0.2, 0.1, 1);
    this.eventTimer -= dt;
    if (this.eventTimer <= 0) {
      this.eventTimer = 50 + this.rng.range(0, 40);
      const kinds = ['storm_anomaly', 'rift_surge'];
      const kind = kinds[this.rng.int(0, kinds.length - 1)];
      this.bus.emit('world:event', { kind, region: this.regionId });
      // storm anomaly: lightning near (not on) the player + sentinel wave (capped)
      const a = this.rng.range(0, Math.PI * 2);
      const px = this.hero.position.x + Math.sin(a) * this.rng.range(16, 26);
      const pz = this.hero.position.z + Math.cos(a) * this.rng.range(16, 26);
      this.fx.lightning(new Vec3(px, this.heightAt(px, pz) + 40, pz), new Vec3(px, this.heightAt(px, pz), pz));
      this.fx.cameraPunch(0.3);
      const alive = this.enemies.filter((e) => e.alive && !e.isBoss).length;
      if (alive < 9 && this.region.enemies.length) {
        const type = this.region.enemies[this.rng.int(0, this.region.enemies.length - 1)];
        const e = this.spawnEnemy(type, clamp(px, -500, 500), clamp(pz, -500, 500));
        if (e) { this.enemies.push(e); this.bus.emit('toast', { text: 'A guardian answers the storm surge…' }); }
      }
    }
  }

  _onBossDefeated() {
    if (this.bossDefeated) return;
    this.bossDefeated = true;
    this.progression.recordBoss();
    this.quests.progress('confront_colossus', 'defeat_colossus', 1);
    this.story.recordChoice('confront_colossus', 'stand_together', { relationship: { faction: 'stability_faction', delta: 1 } });
    this.story.setChapter(5);
    this.dirty = true;
    this.bus.emit('game:victory', { ending: this.story.computeEnding(), kills: this.kills, playTime: Math.round(this.playTime) });
    this.save.write('autosave', this.snapshot());
  }

  _onPlayerDefeated() {
    this.deaths++;
    this.bus.emit('toast', { text: 'You fall… the realms remember you.' });
  }

  respawn() {
    const h = this.hero;
    h.hp = h.maxHp; h.alive = true; h.flying = false;
    h.resources = Object.fromEntries(Object.entries(h.def.resources).map(([k]) => [k, h.resourceMax[k]]));
    h.position.copy(this.spawnPos);
    h.velocity.set(0, 0, 0); h.dashVelocity.set(0, 0, 0);
    this.anim.set('idle', 0.1);
    // reset engaged enemies to patrol
    for (const e of this.enemies) {
      if (!e.alive || e === this.boss) continue;
      e.ai.target = null;
      e.ai.setState(AIState.RETURN, this.bus);
    }
    // reset boss fight reliably
    if (this.boss && this.bossSpawned && !this.bossDefeated) {
      this.boss.hp = this.boss.maxHp; this.boss.alive = true;
      this.boss.position.set(this.bossArena.x, this.heightAt(this.bossArena.x, this.bossArena.z) + 6.5, this.bossArena.z);
      this.bossCtl = new BossController(this.boss);
      this.bus.emit('boss:reset', { id: this.boss.id });
    }
    this.camYaw = Math.PI;
  }

  unlockSkill(nodeId) {
    const def = this.hero.def;
    if (this.progression.unlock(def, nodeId)) {
      // apply simple stat effects for known nodes
      const node = def.skillTree.nodes[nodeId];
      this.bus.emit('toast', { text: `Skill unlocked: ${node.name} — ${node.desc}` });
      this.dirty = true;
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------- save/load
  snapshot() {
    const h = this.hero;
    return {
      v: 1, heroId: this.heroId, regionId: this.regionId,
      hero: {
        level: this.progression.level, hp: Math.round(h.hp), stamina: Math.round(h.stamina),
        resources: { ...h.resources }, position: { x: h.position.x, y: h.position.y, z: h.position.z },
        facing: h.facing,
      },
      progression: this.progression.snapshot(),
      quests: {
        active: Array.from(this.quests.active.entries()).map(([id, rt]) => ({ id, objectives: rt.objectives.map((o) => ({ id: o.id, current: o.current, done: o.done })) })),
        completed: Array.from(this.quests.completed), relationships: this.quests.relationships,
      },
      story: this.story.summary(),
      shardCollected: !!this.shardCollected, bossDefeated: this.bossDefeated,
      kills: this.kills, deaths: this.deaths, playTime: Math.round(this.playTime),
      config: this.config.serialize(),
    };
  }

  restore(data) {
    if (!data || data.v !== 1) return false;
    const h = this.hero;
    // region first (rebuilds world), then overlay progression
    if (data.regionId && data.regionId !== this.regionId) this.travelTo(data.regionId);
    const p = data.progression;
    if (p) {
      this.progression.level = p.level; this.progression.xp = p.xp; this.progression.xpToNext = p.xpToNext;
      this.progression.attributePoints = p.attributePoints;
      this.progression.attributes = { ...h.attributes, ...(p.attributes || {}) };
      this.progression.skills = { ...(p.skills || {}) };
      this.progression.mastery = p.mastery || this.progression.mastery;
      this.progression.awardedSources = new Set(p.awardedSources || []);
    }
    h.level = this.progression.level;
    h.hp = clamp(data.hero?.hp ?? h.maxHp, 1, h.maxHp);
    h.alive = true;
    if (data.hero?.resources) for (const k of Object.keys(h.resources)) if (data.hero.resources[k] !== undefined) h.resources[k] = data.hero.resources[k];
    if (data.hero?.position) h.position.set(data.hero.position.x, data.hero.position.y, data.hero.position.z);
    if (data.hero?.facing !== undefined) h.facing = data.hero.facing;
    h.maxHp = 100 + (this.progression.level - 1) * 12;
    h.hp = clamp(h.hp, 1, h.maxHp);
    this.shardCollected = !!data.shardCollected;
    if (this.shardCollected) this.shard = null;
    this.bossDefeated = !!data.bossDefeated;
    this.kills = data.kills || 0; this.deaths = data.deaths || 0; this.playTime = data.playTime || 0;
    const q = data.quests;
    if (q) {
      this.quests.completed = new Set(q.completed || []);
      this.quests.relationships = q.relationships || {};
      this.quests.active.clear();
      for (const a of q.active || []) {
        const def = this.quests.defs.get(a.id);
        if (!def) continue;
        const rt = { objectives: def.objectives.map((o) => ({ ...o, current: 0, done: false })), state: 'active' };
        for (const so of a.objectives || []) { const o = rt.objectives.find((x) => x.id === so.id); if (o) { o.current = so.current; o.done = so.done; } }
        this.quests.active.set(a.id, rt);
      }
    }
    if (data.story) {
      this.story.chapter = data.story.chapter || 0;
      this.story.choices = data.story.choices || [];
      this.story.relationships = data.story.relationships || {};
      this.story.flags = new Set(data.story.flags || []);
    }
    if (data.config) {
      this.config.load(data.config);
      this.fx.setQuality(this.config.settings.effectsQuality);
      this.fx.accessibility = this.config.accessibility;
      for (const [k, v] of Object.entries(this.config.audio)) this.audio.setBus(k, v);
    }
    this.dirty = false;
    this.bus.emit('save:loaded', {});
    return true;
  }

  startIntro() {
    this.cinematic.play('prologue_thor');
  }

  // Direct helpers for the benchmark/test harness (deterministic, no input needed).
  debugTeleport(x, z) {
    this.hero.position.set(x, this.heightAt(x, z) + 0.1, z);
    this.hero.velocity.set(0, 0, 0);
  }
  nearestEnemy() {
    let best = null, bd = Infinity;
    for (const e of this.enemies) { if (!e.alive) continue; const d = distXZ(e.position, this.hero.position); if (d < bd) { bd = d; best = e; } }
    return best;
  }
}

// ---------------------------------------------------------- extra hero kits
function registerHulkAbilities(sys) {
  sys.register({ id: 'hulk_slam', name: 'Titan Slam', owner: 'hulk', description: 'A bone-rattling two-fist strike.', anim: 'light', vfx: 'impact', audio: 'sfx_jab', resource: null, cost: 0, cooldown: 0.5, duration: 0.4, unlockedByDefault: true, tags: ['melee', 'light'], onActivate: (c) => { c.combat.queueHitbox(c.hero, { radius: 4.2, range: 4.6, damage: 20, kb: 15, vfx: 'impact' }); c.fx.cameraPunch(0.2); } });
  sys.register({ id: 'hulk_crash', name: 'Mountain Crash', owner: 'hulk', description: 'Overhead crash that shakes the ground.', anim: 'heavy', vfx: 'thunder_impact', audio: 'sfx_thunder', resource: 'rage', cost: 10, cooldown: 1.4, duration: 0.7, unlockedByDefault: true, tags: ['melee', 'heavy'], onActivate: (c) => { c.combat.queueHitbox(c.hero, { radius: 6.5, range: 5, damage: 52, kb: 24, vfx: 'thunder_impact', freeze: 0.07 }); c.fx.impactRing(c.hero.position, '#5fe07a'); c.fx.cameraPunch(0.5); } });
  sys.register({ id: 'hulk_quake', name: 'Seismic Quake', owner: 'hulk', description: 'Stomp the earth around you.', anim: 'heavy', vfx: 'quake', audio: 'sfx_thunder', resource: 'rage', cost: 16, cooldown: 5.0, duration: 0.8, unlockedByDefault: true, tags: ['aoe'], onActivate: (c) => { c.combat.queueHitbox(c.hero, { radius: 10, center: c.hero.position.clone(), damage: 64, kb: 28, vfx: 'quake', freeze: 0.09 }); c.fx.impactRing(c.hero.position, '#9be870'); c.fx.cameraPunch(0.8); c.fx.freezeFrame(0.07, 0.8); } });
  sys.register({ id: 'hulk_leap', name: 'Primal Leap', owner: 'hulk', description: 'Bound over canyons in a single stride.', anim: 'jump', vfx: 'afterimage', audio: 'sfx_dash', resource: 'rage', cost: 8, cooldown: 4.0, duration: 0.4, unlockedByDefault: true, tags: ['movement'], onActivate: (c) => { c.fx.afterimage(c.hero); } });
  sys.register({ id: 'hulk_wall', name: 'Living Wall', owner: 'hulk', description: 'Brace and become immovable.', anim: 'cast', vfx: 'guard', audio: 'sfx_hit', resource: 'rage', cost: 6, cooldown: 6.0, duration: 1.4, unlockedByDefault: true, tags: ['defense'], onActivate: (c) => { c.combat.iFrame = Math.max(c.combat.iFrame, 1.4); c.hero.guarding = true; setTimeoutSafe(c.hero, 'guarding', 1400); c.fx.silhouetteFlash(c.hero, 'hero'); } });
  sys.register({ id: 'hulk_rampage', name: 'Primal Rampage', owner: 'hulk', description: 'Unleash everything. The ground itself breaks.', anim: 'ultimate', vfx: 'rampage', audio: 'sfx_tempest', resource: 'rage', cost: 40, cooldown: 24, duration: 2.0, unlockedByDefault: true, tags: ['ultimate', 'aoe'], upgradeReq: { level: 3 }, onActivate: (c) => { c.combat.queueHitbox(c.hero, { radius: 15, center: c.hero.position.clone(), damage: 170, kb: 36, vfx: 'rampage', freeze: 0.12 }); c.fx.freezeFrame(0.12, 1); c.fx.cameraPunch(1); c.fx.inversionPulse(0.5); c.fx.impactRing(c.hero.position, '#3fbf5f'); } });
}
function registerRedHulkAbilities(sys) {
  // Heat is ACCUMULATED by these abilities (resource:null) and vented over time —
  // the inverse of Thor/Hulk. Overload is gated at 60+ heat in Game.tryActivate.
  sys.register({ id: 'red_punch', name: 'Furnace Fist', owner: 'red_hulk', description: 'A piston strike trailing heat.', anim: 'light', vfx: 'spark', audio: 'sfx_jab', resource: null, cost: 0, cooldown: 0.45, duration: 0.35, unlockedByDefault: true, tags: ['melee', 'light'], onActivate: (c) => { c.hero.resources.heat = clamp((c.hero.resources.heat || 0) + 4, 0, 100); c.combat.queueHitbox(c.hero, { radius: 4, range: 4.6, damage: 19, kb: 13, vfx: 'spark' }); } });
  sys.register({ id: 'red_searing', name: 'Searing Blow', owner: 'red_hulk', description: 'A white-hot overhead strike.', anim: 'heavy', vfx: 'thunder_impact', audio: 'sfx_thunder', resource: null, cost: 0, cooldown: 1.6, duration: 0.7, unlockedByDefault: true, tags: ['melee', 'heavy'], onActivate: (c) => { c.hero.resources.heat = clamp((c.hero.resources.heat || 0) + 12, 0, 100); c.combat.queueHitbox(c.hero, { radius: 6.5, range: 5, damage: 55, kb: 22, vfx: 'thunder_impact', freeze: 0.07 }); c.fx.impactRing(c.hero.position, '#ff7a3c'); c.fx.cameraPunch(0.5); } });
  sys.register({ id: 'red_meteor', name: 'Meteor Slam', owner: 'red_hulk', description: 'Leap and come down like artillery.', anim: 'heavy', vfx: 'quake', audio: 'sfx_thunder', resource: null, cost: 0, cooldown: 6.0, duration: 0.9, unlockedByDefault: true, tags: ['aoe'], onActivate: (c) => { c.hero.resources.heat = clamp((c.hero.resources.heat || 0) + 20, 0, 100); c.hero.velocity.y = 13; c.hero.grounded = false; c.combat.queueHitbox(c.hero, { radius: 11, center: c.hero.position.clone(), damage: 78, kb: 30, vfx: 'quake', freeze: 0.09 }); c.fx.cameraPunch(0.9); } });
  sys.register({ id: 'red_charge', name: 'Siege Charge', owner: 'red_hulk', description: 'A burning bull rush.', anim: 'evade', vfx: 'afterimage', audio: 'sfx_dash', resource: null, cost: 0, cooldown: 4.0, duration: 0.4, unlockedByDefault: true, tags: ['movement'], onActivate: (c) => { c.hero.resources.heat = clamp((c.hero.resources.heat || 0) + 8, 0, 100); c.fx.afterimage(c.hero); } });
  sys.register({ id: 'red_vent', name: 'Controlled Vent', owner: 'red_hulk', description: 'Shed heat in a roaring plume. Control is his weapon.', anim: 'cast', vfx: 'burst', audio: 'sfx_bolt', resource: null, cost: 0, cooldown: 3.0, duration: 0.6, unlockedByDefault: true, tags: ['utility'], onActivate: (c) => { /* venting timer applied by game via hook below */ c.bus.emit('redhulk:vent', { heroId: c.hero.id }); c.fx.burstLines(c.hero.position.clone()); } });
  sys.register({ id: 'red_overload', name: 'Thermal Overload', owner: 'red_hulk', description: 'Spend the furnace all at once.', anim: 'ultimate', vfx: 'tempest', audio: 'sfx_tempest', resource: null, cost: 0, cooldown: 20, duration: 2.2, unlockedByDefault: true, tags: ['ultimate', 'aoe'], upgradeReq: { level: 3 }, onActivate: (c) => { c.hero.resources.heat = 0; c.combat.queueHitbox(c.hero, { radius: 17, center: c.hero.position.clone(), damage: 190, kb: 38, vfx: 'tempest', freeze: 0.12 }); c.fx.freezeFrame(0.12, 1); c.fx.inversionPulse(0.5); c.fx.cameraPunch(1); } });
}

function setTimeoutSafe(obj, key, ms) {
  // guards are time-based in the tick loop for headless determinism; this only clears the flag
  // when a real timer exists (browser). Node harness clears via anim lock windows.
  if (typeof setTimeout !== 'undefined') setTimeout(() => { obj[key] = false; }, ms);
}
