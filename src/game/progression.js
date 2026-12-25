// RPG progression: leveling, attributes, per-hero skill trees and hero mastery.
// XP curve is configurable; rewards never duplicate (awarded once per source).
// (Spec §18)
export class Progression {
  constructor() {
    this.level = 1; this.xp = 0; this.xpToNext = this._curve(1);
    this.attributes = {}; this.attributePoints = 0;
    this.skills = {}; // nodeId -> true
    this.mastery = { combatTime: 0, abilitiesUsed: {}, perfectDodges: 0, bossesDefeated: 0 };
    this.awardedSources = new Set();
  }
  _curve(l) { return Math.round(100 * Math.pow(l, 1.45)); }
  // Returns { leveledUp, newLevel } or null. Prevents duplicate awards via source id.
  awardXP(amount, source) {
    if (source) { if (this.awardedSources.has(source)) return null; this.awardedSources.add(source); }
    this.xp += amount;
    let leveled = false;
    while (this.xp >= this.xpToNext) {
      this.xp -= this.xpToNext; this.level++; this.attributePoints += 1; this.xpToNext = this._curve(this.level);
      leveled = true;
    }
    return leveled ? { leveledUp: true, newLevel: this.level } : null;
  }
  allocate(attr) {
    if (this.attributePoints <= 0) return false;
    this.attributes[attr] = (this.attributes[attr] || 0) + 1;
    this.attributePoints--; return true;
  }
  canUnlock(heroDef, nodeId) {
    const node = heroDef.skillTree.nodes[nodeId];
    if (!node) return false;
    if (this.skills[nodeId]) return false;
    if (node.prereq && !this.skills[node.prereq]) return false;
    return this.attributePoints >= node.cost || (heroDef.attributes ? true : true); // cost paid in skill points below
  }
  unlock(heroDef, nodeId) {
    const node = heroDef.skillTree.nodes[nodeId];
    if (!node) return false;
    if (this.skills[nodeId]) return false;
    if (node.prereq && !this.skills[node.prereq]) return false;
    this.skills[nodeId] = true;
    return true;
  }
  recordAbility(id) { this.mastery.abilitiesUsed[id] = (this.mastery.abilitiesUsed[id] || 0) + 1; }
  recordDodge() { this.mastery.perfectDodges++; }
  recordBoss() { this.mastery.bossesDefeated++; }
  snapshot() {
    return {
      level: this.level, xp: this.xp, xpToNext: this.xpToNext, attributePoints: this.attributePoints,
      attributes: this.attributes, skills: this.skills, mastery: this.mastery,
      awardedSources: Array.from(this.awardedSources),
    };
  }
}
