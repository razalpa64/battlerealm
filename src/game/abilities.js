// Data-driven fictional ability framework.
// Heroes/animals/enemies NEVER hard-code ability logic into their controllers;
// each ability is a definition (anim ref, vfx profile, audio cue, resource cost,
// cooldown, duration, tags, upgrade reqs) and an optional onActivate(ctx) that
// emits gameplay/VFX/audio events through the shared bus. (Spec §11)
//
// ctx = { hero, bus, fx, combat, aimDir, position, dt }
export class AbilitySystem {
  constructor() {
    this.defs = new Map();
    this.runtime = new Map(); // heroId -> Map<abilityId, runtime>
  }
  register(def) { this.defs.set(def.id, def); return def; }
  // Attach a hero's ability set; auto-unlocks those flagged unlocked:true.
  attach(hero) {
    const r = new Map();
    for (const id of hero.abilityIds) {
      const def = this.defs.get(id);
      if (!def) continue;
      r.set(id, { id, cooldownRemaining: 0, level: 1, unlocked: !!def.unlockedByDefault });
    }
    this.runtime.set(hero.id, r);
    return r;
  }
  canActivate(hero, id) {
    const rt = this.runtime.get(hero.id)?.get(id);
    const def = this.defs.get(id);
    if (!rt || !def || !rt.unlocked) return false;
    if (rt.cooldownRemaining > 0) return false;
    if (def.resource) {
      const have = hero.resources[def.resource] ?? 0;
      if (have < def.cost) return false;
    }
    return true;
  }
  activate(hero, id, ctx) {
    if (!this.canActivate(hero, id)) return false;
    const def = this.defs.get(id);
    const rt = this.runtime.get(hero.id).get(id);
    if (def.resource) hero.resources[def.resource] -= def.cost;
    rt.cooldownRemaining = def.cooldown;
    hero.lastAbilityId = id;
    hero.lastAbilityTime = ctx.time;
    // emit activation signals for presentation layers
    ctx.bus.emit('ability:activate', { heroId: hero.id, abilityId: id, def });
    if (def.anim) ctx.bus.emit('anim:trigger', { heroId: hero.id, clip: def.anim, blend: def.blend ?? 0.15 });
    if (def.onActivate) def.onActivate({ ...ctx, def, rt });
    return true;
  }
  update(hero, dt) {
    const r = this.runtime.get(hero.id);
    if (!r) return;
    for (const rt of r.values()) {
      if (rt.cooldownRemaining > 0) rt.cooldownRemaining = Math.max(0, rt.cooldownRemaining - dt);
      // regen resource for sustained abilities
    }
  }
  getRuntime(hero, id) { return this.runtime.get(hero.id)?.get(id); }
  snapshot(hero) {
    const out = {};
    const r = this.runtime.get(hero.id);
    if (r) for (const [k, v] of r) out[k] = { cd: v.cooldownRemaining, lvl: v.level, unlocked: v.unlocked };
    return out;
  }
}

// ---- Ability definitions (Thor vertical slice) -------------------------------
export function registerThorAbilities(sys) {
  sys.register({ id: 'thor_jab', name: 'Storm Jab', owner: 'thor', description: 'A quick lightning-charged strike.', anim: 'light', vfx: 'spark', audio: 'sfx_jab', resource: null, cost: 0, cooldown: 0.35, duration: 0.3, unlockedByDefault: true, tags: ['melee', 'light'], onActivate: (c) => { c.combat.queueHitbox(c.hero, { radius: 3.2, range: 4.0, damage: 14, kb: 6, vfx: 'spark' }); } });
  sys.register({ id: 'thor_hammer', name: 'Thunder Clap', owner: 'thor', description: 'A heavy two-handed smash with thunder shockwave.', anim: 'heavy', vfx: 'thunder_impact', audio: 'sfx_thunder', resource: 'storm', cost: 10, cooldown: 3.0, duration: 0.6, unlockedByDefault: true, tags: ['melee', 'heavy'], onActivate: (c) => { c.combat.queueHitbox(c.hero, { radius: 6.0, range: 5.0, damage: 42, kb: 16, vfx: 'thunder_impact', freeze: 0.06 }); c.fx.freezeFrame(0.05, 0.6); c.fx.impactRing(c.hero.position, '#3fa9ff'); } });
  sys.register({ id: 'thor_dash', name: 'Storm Dash', owner: 'thor', description: 'Blink forward leaving an electric afterimage.', anim: 'evade', vfx: 'afterimage', audio: 'sfx_dash', resource: 'storm', cost: 5, cooldown: 4.0, duration: 0.3, unlockedByDefault: true, tags: ['movement'], onActivate: (c) => { c.hero.dashVelocity = c.aimDir.clone().scale(38); c.fx.afterimage(c.hero); } });
  sys.register({ id: 'thor_strike', name: 'Lightning Strike', owner: 'thor', description: 'Call a bolt from the storm to a targeted point.', anim: 'cast', vfx: 'lightning', audio: 'sfx_bolt', resource: 'storm', cost: 18, cooldown: 6.0, duration: 0.8, unlockedByDefault: true, tags: ['ranged', 'elemental'], onActivate: (c) => { const p = c.hero.position.clone().addScaled(c.aimDir, 16); c.fx.burstLines(p); c.fx.lightning(c.hero.position, p); c.combat.queueHitbox(c.hero, { radius: 5, center: p, damage: 36, kb: 12, vfx: 'lightning' }); } });
  sys.register({ id: 'thor_flight', name: 'Stormflight', owner: 'thor', description: 'Channel storm energy to take flight.', anim: 'fly', vfx: 'energy_trail', audio: 'sfx_flight', resource: 'storm', cost: 4, cooldown: 0, duration: 0, unlockedByDefault: true, tags: ['movement', 'toggle'], onActivate: (c) => { c.hero.flying = !c.hero.flying; } });
  sys.register({ id: 'thor_tempest', name: 'Tempest', owner: 'thor', description: 'Unleash a realm-shaking tempest. (Signature)', anim: 'ultimate', vfx: 'tempest', audio: 'sfx_tempest', resource: 'storm', cost: 50, cooldown: 30, duration: 2.5, unlockedByDefault: false, tags: ['ultimate', 'aoe'], upgradeReq: { level: 8 }, onActivate: (c) => { c.fx.freezeFrame(0.12, 0.9); c.fx.inversionPulse(0.5); c.fx.cameraPunch(0.6); c.combat.queueHitbox(c.hero, { radius: 22, center: c.hero.position.clone(), damage: 120, kb: 30, vfx: 'tempest', freeze: 0.1 }); } });
  return sys;
}
