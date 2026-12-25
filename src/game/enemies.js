// Original monster roster for Battleworld. Each family has a distinct silhouette,
// movement style, ability set, reward table and journal entry (Spec §14). No Marvel
// likenesses are used; these are original creatures authored for the prototype.
import { Vec3 } from '../core/mathx.js';
import { EnemyAI } from './ai.js';

export const ENEMY_DEFS = {
  stormbound_sentinel: {
    id: 'stormbound_sentinel', name: 'Stormbound Sentinel', tier: 2,
    silhouette: 'Floating ancient stone guardian wreathed in blue-white storm energy.',
    hp: 140, speed: 5.5, damage: 14, detectRange: 38, attackRange: 7, attackCd: 1.8, knockback: 10,
    color: '#9fd0ff', accent: '#3fa9ff',
    abilities: ['storm_lance'], rewards: { exp: 45, items: ['asgardian_shard'] },
    journal: 'A guardian of the Thunderlands, animated by the same storm that birthed the Fracture. Its core hums with erased memories.',
  },
  verdant_behemoth: {
    id: 'verdant_behemoth', name: 'Verdant Behemoth', tier: 3,
    silhouette: 'Moss-armored colossus with giant limbs and slow, weighty motion.',
    hp: 320, speed: 3.2, damage: 26, detectRange: 44, attackRange: 9, attackCd: 2.6, knockback: 18,
    color: '#7fcf6a', accent: '#d9f2a6',
    abilities: ['bramble_slam'], rewards: { exp: 90, items: ['verdant_heart'] },
    journal: 'The Expanse remembers it as a mountain that learned to walk. It shelters smaller creatures from the Fracture.',
  },
  rift_stalker: {
    id: 'rift_stalker', name: 'Rift Stalker', tier: 2,
    silhouette: 'Quadruped of purple energy with brief afterimages and unnatural gait.',
    hp: 110, speed: 9.0, damage: 12, detectRange: 50, attackRange: 6, attackCd: 1.4, knockback: 8,
    color: '#c08bff', accent: '#7a3cff',
    abilities: ['phase_lunge'], rewards: { exp: 50, items: ['rift_dust'] },
    journal: 'Born where two realities overlap. It hunts by folding space; you only see it a half-second too late.',
  },
  crimson_furnace_beast: {
    id: 'crimson_furnace_beast', name: 'Crimson Furnace Beast', tier: 3,
    silhouette: 'Dark mineral plates with a glowing internal core and thermal distortion.',
    hp: 300, speed: 4.5, damage: 24, detectRange: 40, attackRange: 8, attackCd: 2.2, knockback: 14,
    color: '#ff7043', accent: '#ffca28',
    abilities: ['magma_burst'], rewards: { exp: 85, items: ['core_ember'] },
    journal: 'The Wastes forged it from slag and grief. Its core is a memory of a sun that never existed.',
  },
  neon_phantom: {
    id: 'neon_phantom', name: 'Neon Phantom', tier: 2,
    silhouette: 'Luminous ethereal silhouette of fragmented light and digital distortion.',
    hp: 95, speed: 7.5, damage: 11, detectRange: 46, attackRange: 6, attackCd: 1.5, knockback: 6,
    color: '#66f0ff', accent: '#ff66d8',
    abilities: ['data_shred'], rewards: { exp: 48, items: ['neon_shard'] },
    journal: 'A ghost in the Neon Convergence. It is what a deleted citizen becomes when nobody remembers their name.',
  },
  astral_colossus: {
    id: 'astral_colossus', name: 'Astral Colossus', tier: 5, boss: true,
    silhouette: 'A world-scale being of floating cosmic stone with rotating fragments.',
    hp: 2600, speed: 3.0, damage: 40, detectRange: 200, attackRange: 16, attackCd: 2.0, knockback: 26,
    color: '#b9a3ff', accent: '#e7d6ff',
    abilities: ['cosmic_cascade', 'fragment_barrage', 'singularity'], rewards: { exp: 800, items: ['resonance_shard'] },
    journal: 'The living proof of the Archivist’s thesis: every erased reality became a single stone in this colossus.',
  },
};

let _eid = 0;
export function makeEnemy(defId, position) {
  const def = ENEMY_DEFS[defId];
  if (!def) throw new Error('Unknown enemy ' + defId);
  const id = def.boss ? 'boss_' + defId : 'e' + (_eid++);
  const pos = position ? position.clone() : new Vec3(0, 0, 0);
  const cfg = {
    id, position: pos, damage: def.damage, speed: def.speed, detectRange: def.detectRange,
    attackRange: def.attackRange, attackCd: def.attackCd, knockback: def.knockback,
  };
  const ai = new EnemyAI(cfg);
  ai.home = pos.clone();
  return {
    def, id, position: pos, hp: def.hp, maxHp: def.hp, alive: true,
    ai, type: defId, color: def.color, accent: def.accent, name: def.name, tier: def.tier,
    isBoss: !!def.boss, hitFlash: 0, lastDamage: 0,
  };
}
