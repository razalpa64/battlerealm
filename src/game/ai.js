// Enemy/boss AI: a readable finite-state machine (not omniscient) with perception,
// navigation, separation (no stacking), recovery windows and event-driven transitions.
// States: idle, patrol, alert, engage, defend, evade, recover, reposition, retreat,
// returnPatrol, encounterComplete. (Spec §12, §13)
import { Vec3, distXZ, angleDiff, clamp } from '../core/mathx.js';

export const AIState = {
  IDLE: 'idle', PATROL: 'patrol', ALERT: 'alert', ENGAGE: 'engage', DEFEND: 'defend',
  EVADE: 'evade', RECOVER: 'recover', REPOSITION: 'reposition', RETREAT: 'retreat',
  RETURN: 'returnPatrol', COMPLETE: 'encounterComplete',
};

export class EnemyAI {
  constructor(cfg) {
    this.cfg = cfg; // { tier, detectRange, attackRange, speed, damage, abilities, recoverTime }
    this.state = AIState.PATROL;
    this.stateTime = 0;
    this.target = null;
    this.path = [];
    this.pathIdx = 0;
    this.recoverTimer = 0;
    this.attackCd = 0;
    this.home = new Vec3();
    this.facing = 0;
    this.desiredVel = new Vec3();
    this.vel = new Vec3();
    this.alive = true;
  }
  setState(s, bus) {
    if (s === this.state) return;
    this.state = s; this.stateTime = 0;
    bus?.emit('ai:state', { id: this.cfg.id, state: s });
  }
  // perception: distance + a coarse line-of-sight proxy (no terrain raycast needed for slice)
  perceive(player) {
    if (!player || !player.alive) return null;
    const d = distXZ(this.cfg.position, player.position);
    return d <= this.cfg.detectRange ? player : null;
  }
  update(dt, ctx) {
    const { player, bus, nav, others } = ctx;
    this.stateTime += dt;
    if (this.attackCd > 0) this.attackCd -= dt;
    if (this.recoverTimer > 0) { this.recoverTimer -= dt; if (this.recoverTimer <= 0 && this.state === AIState.RECOVER) this.setState(AIState.ENGAGE, bus); }

    const seen = this.perceive(player);
    if (!this.target && seen) { this.target = seen; this.setState(AIState.ALERT, bus); }
    if (this.target && !this.target.alive) { this.target = null; this.setState(AIState.RETURN, bus); }

    const pos = this.cfg.position;
    const toPlayer = this.target ? Vec3.sub(this.target.position, pos) : null;
    const dist = toPlayer ? toPlayer.length() : Infinity;

    switch (this.state) {
      case AIState.PATROL:
        this._patrol(dt, nav);
        break;
      case AIState.ALERT:
        this.facing = Math.atan2(toPlayer.x, toPlayer.z);
        if (this.stateTime > 0.5) this.setState(AIState.ENGAGE, bus);
        break;
      case AIState.ENGAGE: {
        if (dist <= this.cfg.attackRange && this.attackCd <= 0) { this._attack(ctx); this.setState(AIState.RECOVER, bus); }
        else if (dist < this.cfg.attackRange * 1.6) this._strafe(dt, toPlayer);
        else this._chase(dt, nav, toPlayer);
        break;
      }
      case AIState.DEFEND:
        if (this.stateTime > 1.2) this.setState(AIState.ENGAGE, bus);
        break;
      case AIState.RECOVER:
        // hold position; recovery window respects spacing (spec: respect recovery periods)
        this.desiredVel.scale(0.8);
        break;
      case AIState.REPOSITION:
        this._chase(dt, nav, toPlayer); break;
      case AIState.EVADE:
        this._flee(dt, toPlayer);
        if (this.stateTime > 1.0) this.setState(AIState.ENGAGE, bus);
        break;
      case AIState.RETURN:
        this._moveTo(dt, nav, this.home);
        if (distXZ(pos, this.home) < 3) this.setState(AIState.PATROL, bus);
        break;
    }
    this._separate(others);
    // integrate
    this.vel.x = clamp(this.vel.x + (this.desiredVel.x - this.vel.x) * Math.min(1, dt * 8), -this.cfg.speed, this.cfg.speed);
    this.vel.z = clamp(this.vel.z + (this.desiredVel.z - this.vel.z) * Math.min(1, dt * 8), -this.cfg.speed, this.cfg.speed);
    pos.x += this.vel.x * dt; pos.z += this.vel.z * dt;
    if (toPlayer && this.state !== AIState.RECOVER) this.facing = Math.atan2(toPlayer.x, toPlayer.z);
  }
  _patrol(dt, nav) {
    if (!this.path.length) { const a = Vec3.sub(this.home, this.cfg.position); if (a.length() > 6) this.path = nav?.requestPath(this.cfg.id, this.cfg.position.x, this.cfg.position.z, this.home.x, this.home.z) || []; else this.desiredVel.scale(0.9); }
    this._followPath(dt);
  }
  _moveTo(dt, nav, target) {
    if (nav && this.stateTime % 0.4 < dt) this.path = nav.requestPath(this.cfg.id, this.cfg.position.x, this.cfg.position.z, target.x, target.z) || [];
    if (!this.path.length) {
      const dx = target.x - this.cfg.position.x, dz = target.z - this.cfg.position.z;
      const d = Math.hypot(dx, dz) || 1;
      this.desiredVel.set((dx / d) * this.cfg.speed, 0, (dz / d) * this.cfg.speed);
    } else this._followPath(dt);
  }
  _chase(dt, nav, toPlayer) {
    if (nav && this.stateTime % 0.4 < dt) this.path = nav.requestPath(this.cfg.id, this.cfg.position.x, this.cfg.position.z, this.target.position.x, this.target.position.z) || [];
    if (!this.path.length) { const d = toPlayer.clone().normalize(); this.desiredVel.set(d.x * this.cfg.speed, 0, d.z * this.cfg.speed); }
    else this._followPath(dt);
  }
  _strafe(dt, toPlayer) {
    const perp = new Vec3(-toPlayer.z, 0, toPlayer.x).normalize();
    const side = Math.sin(this.stateTime * 2) > 0 ? 1 : -1;
    this.desiredVel.set(perp.x * this.cfg.speed * 0.6 * side, 0, perp.z * this.cfg.speed * 0.6 * side);
  }
  _flee(dt, toPlayer) {
    const away = toPlayer.clone().normalize().scale(-1);
    this.desiredVel.set(away.x * this.cfg.speed, 0, away.z * this.cfg.speed);
  }
  _followPath(dt) {
    if (this.pathIdx >= this.path.length) { this.desiredVel.scale(0.9); return; }
    const wp = this.path[this.pathIdx];
    const dx = wp.x - this.cfg.position.x, dz = wp.z - this.cfg.position.z;
    const d = Math.hypot(dx, dz);
    if (d < 2) { this.pathIdx++; return; }
    this.desiredVel.set((dx / d) * this.cfg.speed, 0, (dz / d) * this.cfg.speed);
  }
  _attack(ctx) {
    this.attackCd = this.cfg.attackCd ?? 2.0;
    this.recoverTimer = this.cfg.recoverTime ?? 1.1; // recovery window before re-engaging
    const hit = { attacker: this.cfg.id, damage: this.cfg.damage, kb: this.cfg.knockback ?? 8, center: this.cfg.position.clone(), radius: this.cfg.attackRange };
    ctx.combat.queueEnemyHit(hit);
    ctx.bus.emit('enemy:attack', { id: this.cfg.id });
  }
  _separate(others) {
    if (!others) return;
    let px = 0, pz = 0;
    for (const o of others) {
      if (o === this.cfg) continue;
      const dx = this.cfg.position.x - o.position.x, dz = this.cfg.position.z - o.position.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < 36 && d2 > 0.001) { const inv = 1 / Math.sqrt(d2); px += dx * inv; pz += dz * inv; }
    }
    this.desiredVel.x += px * 2; this.desiredVel.z += pz * 2;
  }
}
