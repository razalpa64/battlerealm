// Multi-phase boss controller for the Astral Colossus (Tier 5 world boss).
// Phase 1 establishes silhouette, Phase 2 shifts atmosphere/adds patterns,
// Phase 3 delivers a dramatic environmental transformation. Transitions fire
// exactly once. Defeat reliably resets via the game orchestrator. (Spec §15)
import { Vec3, distXZ } from '../core/mathx.js';

export class BossController {
  constructor(entity) {
    this.e = entity;
    this.maxHp = entity.hp;
    this.phase = 1;
    this.phaseTimer = 0;
    this.intro = true;
    this.introTime = 3.2;
    this.defeated = false;
    this.patternTimer = 2.0;
    this.activePhase = 1;
    this.environmentEventFired = false;
  }
  get hpFrac() { return this.e.hp / this.maxHp; }
  update(dt, ctx) {
    const { bus, player, combat } = ctx;
    if (this.defeated) return;
    if (this.e.hp <= 0) { this.defeated = true; bus.emit('boss:defeated', { id: this.e.id }); return; }
    if (this.intro) {
      this.introTime -= dt;
      bus.emit('boss:intro-tick', { t: this.introTime });
      if (this.introTime <= 0) { this.intro = false; bus.emit('boss:engage', { id: this.e.id }); }
      return; // boss holds pose during intro
    }
    // phase transitions (single-fire)
    if (this.phase === 1 && this.hpFrac <= 0.66) this._setPhase(2, bus);
    else if (this.phase === 2 && this.hpFrac <= 0.33) this._setPhase(3, bus);

    this.phaseTimer += dt;
    this.patternTimer -= dt;
    const dist = player ? distXZ(this.e.position, player.position) : 999;
    // keep mid-range, slowly orbiting
    if (dist > 14) this.e.ai.desiredVel.set((player.position.x - this.e.position.x), 0, (player.position.z - this.e.position.z)).normalize?.();
    if (this.patternTimer <= 0 && player) {
      this._castPattern(ctx, dist);
      this.patternTimer = this.phase === 3 ? 1.6 : this.phase === 2 ? 2.2 : 3.0;
    }
  }
  _setPhase(p, bus) {
    this.phase = p; this.phaseTimer = 0; this.patternTimer = 1.0;
    bus.emit('boss:phase', { id: this.e.id, phase: p });
    if (p === 3 && !this.environmentEventFired) {
      this.environmentEventFired = true;
      bus.emit('world:environment-event', { kind: 'convergence', region: 'convergence' });
    }
  }
  _castPattern(ctx, dist) {
    const { bus, player, combat, fx } = ctx;
    const c = this.e.position.clone();
    if (this.phase === 1) {
      combat.queueEnemyHit({ attacker: this.e.id, damage: this.e.def.damage, kb: 22, center: c.clone(), radius: this.e.def.attackRange });
      bus.emit('boss:cast', { id: this.e.id, ability: 'cosmic_cascade' });
    } else if (this.phase === 2) {
      // fragment barrage: several radial hits
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const off = new Vec3(Math.cos(a) * 10, 0, Math.sin(a) * 10);
        combat.queueEnemyHit({ attacker: this.e.id, damage: this.e.def.damage * 0.6, kb: 16, center: c.clone().add(off), radius: 6 });
      }
      fx?.burstLines(c.clone());
      bus.emit('boss:cast', { id: this.e.id, ability: 'fragment_barrage' });
    } else {
      // singularity pull + heavy strike
      const pull = Vec3.sub(player.position, c).normalize().scale(-1);
      player.velocity.addScaled(pull, 18);
      combat.queueEnemyHit({ attacker: this.e.id, damage: this.e.def.damage * 1.2, kb: 30, center: c.clone(), radius: 18, freeze: 0.08 });
      fx?.inversionPulse(0.4);
      fx?.cameraPunch(0.5);
      bus.emit('boss:cast', { id: this.e.id, ability: 'singularity' });
    }
  }
}
