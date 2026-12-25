// Playable heroes. Each hero is a DISTINCT runtime with separate movement physics,
// resource model, animation states, ability set and progression tree — never a
// recolored shared controller (Spec §4, "do not create three characters that share
// one generic controller with different colors").
import { Vec3 } from '../core/mathx.js';

export const HERO_DEFS = {
  thor: {
    id: 'thor', name: 'Thor', title: 'The Thunderbound', startingRegion: 'thunderlands',
    description: 'A mythic heir of Asgard wielding storm-forged power and supernatural flight.',
    color: '#5aa9ff', accent: '#ffd166',
    movement: { groundSpeed: 9.5, airSpeed: 12, accel: 98, airAccel: 44, jumpVel: 14, gravity: 26, mass: 1.0, flight: true, dashSpeed: 38, turnRate: 12 },
    resources: { storm: { max: 100, regen: 8 } },
    abilityIds: ['thor_jab', 'thor_hammer', 'thor_dash', 'thor_strike', 'thor_flight', 'thor_tempest'],
    attributes: { vitality: 12, strength: 10, agility: 9, endurance: 10, focus: 12, cosmic: 14 },
    skillTree: {
      branches: ['Storm Manifestation', 'Thunder Movement', 'Divine Defense'],
      nodes: {
        storm1: { name: 'Storm Surge', branch: 'Storm Manifestation', cost: 1, prereq: null, desc: '+15% lightning damage' },
        storm2: { name: 'Chain Tempest', branch: 'Storm Manifestation', cost: 2, prereq: 'storm1', desc: 'Lightning strikes chain to 2 targets' },
        move1: { name: 'Gale Step', branch: 'Thunder Movement', cost: 1, prereq: null, desc: '+20% dash distance' },
        move2: { name: 'Sustained Flight', branch: 'Thunder Movement', cost: 2, prereq: 'move1', desc: 'Flight costs 40% less storm' },
        def1: { name: 'Aegis of Asgard', branch: 'Divine Defense', cost: 1, prereq: null, desc: '+25% damage reduction while airborne' },
      },
    },
    motivation: 'Thor senses the Fracture tearing old oaths and seeks to hold the realms together before a forgotten king is resurrected.',
  },
  hulk: {
    id: 'hulk', name: 'Hulk', title: 'The Savage Heart', startingRegion: 'savage_expanse',
    description: 'A force of pure mass and momentum. Hulk smashes first and asks later.',
    color: '#3fbf5f', accent: '#9be870',
    movement: { groundSpeed: 7.5, airSpeed: 8, accel: 88, airAccel: 40, jumpVel: 18, gravity: 22, mass: 3.2, flight: false, dashSpeed: 26, turnRate: 8.5 },
    resources: { rage: { max: 100, regen: 6 } },
    abilityIds: ['hulk_slam', 'hulk_leap', 'hulk_quake', 'hulk_wall', 'hulk_rampage'],
    attributes: { vitality: 16, strength: 16, agility: 6, endurance: 14, focus: 5, cosmic: 4 },
    skillTree: {
      branches: ['Physical Mastery', 'Primal Movement', 'Unstoppable'],
      nodes: {
        phys1: { name: 'Dense Muscle', branch: 'Physical Mastery', cost: 1, prereq: null, desc: '+15% melee damage' },
        phys2: { name: 'Mountain Stance', branch: 'Physical Mastery', cost: 2, prereq: 'phys1', desc: 'Take 20% less knockback' },
        mov1: { name: 'Leaping Mass', branch: 'Primal Movement', cost: 1, prereq: null, desc: '+25% leap distance' },
        unst1: { name: 'Unstoppable', branch: 'Unstoppable', cost: 1, prereq: null, desc: 'Rage builds faster in combat' },
      },
    },
    motivation: 'Hulk just wants to be left alone — but the Savage Expanse keeps remembering a home that was erased, and it will not stop calling.',
  },
  red_hulk: {
    id: 'red_hulk', name: 'Red Hulk', title: 'The Crimson General', startingRegion: 'crimson_wastes',
    description: 'A military mind wrapped in volcanic heat. His power is a furnace that must be managed.',
    color: '#ff5a3c', accent: '#ffb24a',
    movement: { groundSpeed: 8.5, airSpeed: 9, accel: 100, airAccel: 45, jumpVel: 15, gravity: 24, mass: 2.4, flight: false, dashSpeed: 30, turnRate: 10 },
    resources: { heat: { max: 100, regen: -4 } }, // heat accumulates, must vent
    abilityIds: ['red_punch', 'red_vent', 'red_charge', 'red_meteor', 'red_overload'],
    attributes: { vitality: 14, strength: 13, agility: 8, endurance: 12, focus: 9, cosmic: 6 },
    skillTree: {
      branches: ['Thermal Control', 'Heavy Assault', 'Command'],
      nodes: {
        th1: { name: 'Heat Sink', branch: 'Thermal Control', cost: 1, prereq: null, desc: 'Heat vents 30% faster' },
        th2: { name: 'Plasma Core', branch: 'Thermal Control', cost: 2, prereq: 'th1', desc: 'Max heat +30' },
        as1: { name: 'Siege Mode', branch: 'Heavy Assault', cost: 1, prereq: null, desc: '+15% heavy damage' },
        cm1: { name: 'Tactical Calm', branch: 'Command', cost: 1, prereq: null, desc: 'Venting restores stamina' },
      },
    },
    motivation: 'Red Hulk believes the realms need order, not gods. He will secure the Wastes and decide the Fracture’s end on his own terms.',
  },
};

// Build a live runtime hero from a definition.
export function makeHero(defId, level = 1) {
  const def = HERO_DEFS[defId];
  if (!def) throw new Error('Unknown hero ' + defId);
  const res = {};
  for (const [k, v] of Object.entries(def.resources)) res[k] = v.max;
  return {
    id: def.id, def, name: def.name, title: def.title, color: def.color, accent: def.accent,
    level, xp: 0,
    position: new Vec3(0, 0, 0), velocity: new Vec3(0, 0, 0), facing: 0,
    resources: res, resourceMax: Object.fromEntries(Object.entries(def.resources).map(([k, v]) => [k, v.max])),
    hp: 100, maxHp: 100, stamina: 100, maxStamina: 100,
    flying: false, grounded: true, dashVelocity: new Vec3(),
    state: 'idle', lastAbilityId: null, lastAbilityTime: -10,
    abilityIds: def.abilityIds,
    attributes: { ...def.attributes },
    skills: {},
    animation: { clip: 'idle', time: 0, blend: 1, speed: 1 },
    alive: true,
  };
}
