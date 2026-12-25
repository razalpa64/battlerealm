// Combat resolution: player hitboxes, enemy hits, knockback, i-frames and hitstop.
// Keeps gameplay authoritative; presentation (VFX/audio) is event-driven. (Spec §9)
import { Vec3, distXZ } from '../core/mathx.js';

const PLAYER_RADIUS = 1.6;
const ENEMY_RADIUS = 2.2;

export class CombatSystem {
  constructor({ bus, fx, getPlayer, getEnemies }) {
    this.bus = bus; this.fx = fx;
    this.getPlayer = getPlayer; this.getEnemies = getEnemies;
    this.pendingPlayerHits = [];
    this.pendingEnemyHits = [];
    this.iFrame = 0;
    this.freezeRemaining = 0; // hitstop time scale handled by fx director
  }
  // Player melee/ability hitbox. Center defaults to a point in front of the hero.
  queueHitbox(hero, opt) {
    const fwd = new Vec3(Math.sin(hero.facing), 0, Math.cos(hero.facing));
    const center = opt.center ? opt.center.clone() : hero.position.clone().addScaled(fwd, (opt.range || 4) * 0.5);
    this.pendingPlayerHits.push({
      center, radius: opt.radius || 3, damage: opt.damage || 10, kb: opt.kb || 0,
      vfx: opt.vfx, freeze: opt.freeze || 0, life: opt.life || 0.18, owner: hero.id, hitSet: new Set(),
    });
    if (opt.vfx) this.bus.emit('fx:vfx', { type: opt.vfx, center, owner: hero.id });
  }
  queueEnemyHit(opt) {
    this.pendingEnemyHits.push({ ...opt, center: opt.center.clone(), life: opt.life || 0.2, hitPlayer: false });
    this.bus.emit('fx:vfx', { type: 'enemy_attack', center: opt.center, owner: opt.attacker });
  }
  update(dt, bus) {
    if (this.iFrame > 0) this.iFrame -= dt;
    const player = this.getPlayer();
    const enemies = this.getEnemies();

    // player -> enemies
    for (let i = this.pendingPlayerHits.length - 1; i >= 0; i--) {
      const h = this.pendingPlayerHits[i];
      h.life -= dt;
      for (const e of enemies) {
        if (!e.alive || h.hitSet.has(e.id)) continue;
        if (distXZ(h.center, e.position) <= h.radius + ENEMY_RADIUS && Math.abs(e.position.y - h.center.y) < 8) {
          this._damageEnemy(e, h, bus);
          h.hitSet.add(e.id);
        }
      }
      if (h.life <= 0) this.pendingPlayerHits.splice(i, 1);
    }
    // enemies -> player
    for (let i = this.pendingEnemyHits.length - 1; i >= 0; i--) {
      const h = this.pendingEnemyHits[i];
      h.life -= dt;
      if (!h.hitPlayer && player.alive && this.iFrame <= 0) {
        if (distXZ(h.center, player.position) <= h.radius + PLAYER_RADIUS && Math.abs(player.position.y - h.center.y) < 10) {
          this._damagePlayer(player, h, bus);
          h.hitPlayer = true;
        }
      }
      if (h.life <= 0) this.pendingEnemyHits.splice(i, 1);
    }
  }
  _damageEnemy(e, h, bus) {
    e.hp -= h.damage; e.hitFlash = 0.2; e.lastDamage = h.damage;
    const dir = Vec3.sub(e.position, h.center); dir.y = 0; dir.normalize();
    e.ai.vel.addScaled(dir, h.kb);
    if (h.freeze) this.fx?.freezeFrame(h.freeze, 0.7);
    bus.emit('enemy:damage', { id: e.id, amount: h.damage, hpFrac: Math.max(0, e.hp / e.maxHp) });
    if (e.hp <= 0 && e.alive) {
      e.alive = false; e.ai.alive = false;
      bus.emit('enemy:death', { id: e.id, type: e.type, position: e.position.clone(), rewards: e.def.rewards });
    }
  }
  _damagePlayer(player, h, bus) {
    player.hp -= h.damage; this.iFrame = 0.6;
    const dir = Vec3.sub(player.position, h.center); dir.y = 0; dir.normalize();
    player.velocity.addScaled(dir, h.kb);
    player.state = 'hurt';
    if (h.freeze) this.fx?.freezeFrame(h.freeze, 0.5);
    bus.emit('player:hit', { amount: h.damage, hpFrac: Math.max(0, player.hp / player.maxHp) });
    if (player.hp <= 0) { player.hp = 0; player.alive = false; bus.emit('player:defeated', {}); }
  }
}
