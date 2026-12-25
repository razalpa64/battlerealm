// Reusable data-driven quest system. Objectives, prerequisites, rewards, failure
// conditions, completion state and choice-driven relationship effects. (Spec §20)
import { EventBus } from '../core/events.js';

export class QuestSystem {
  constructor() {
    this.bus = new EventBus();
    this.defs = new Map();
    this.active = new Map();   // id -> runtime { objectives, state }
    this.completed = new Set();
    this.relationships = {};    // faction -> value
  }
  register(def) {
    this.defs.set(def.id, def);
    return def;
  }
  canStart(id) {
    const def = this.defs.get(id);
    if (!def) return false;
    if (this.completed.has(id) || this.active.has(id)) return false;
    for (const p of def.prerequisites || []) if (!this.completed.has(p)) return false;
    return true;
  }
  start(id) {
    if (!this.canStart(id)) return false;
    const def = this.defs.get(id);
    const rt = { objectives: def.objectives.map((o) => ({ ...o, current: 0, done: false })), state: 'active' };
    this.active.set(id, rt);
    this.bus.emit('quest:start', { id, title: def.title });
    return true;
  }
  progress(id, objectiveId, amount = 1) {
    const rt = this.active.get(id); if (!rt) return;
    const o = rt.objectives.find((x) => x.id === objectiveId); if (!o || o.done) return;
    o.current = Math.min(o.target, o.current + amount);
    if (o.current >= o.target) o.done = true;
    this.bus.emit('quest:progress', { id, objectiveId, current: o.current, target: o.target });
    if (rt.objectives.every((x) => x.done)) this.complete(id);
  }
  complete(id) {
    const def = this.defs.get(id); if (!def) return;
    this.active.delete(id); this.completed.add(id);
    if (def.rewards) this.bus.emit('quest:reward', { id, rewards: def.rewards });
    this.bus.emit('quest:complete', { id, title: def.title });
  }
  recordChoice(questId, optionId, effects) {
    // effects: { relationship: { faction, delta }, flag: string }
    if (effects?.relationship) {
      const { faction, delta } = effects.relationship;
      this.relationships[faction] = (this.relationships[faction] || 0) + delta;
    }
    this.bus.emit('quest:choice', { questId, optionId, effects });
  }
  getActive() { return Array.from(this.active.entries()).map(([id, rt]) => ({ id, title: this.defs.get(id).title, objectives: rt.objectives })); }
  getCompleted() { return Array.from(this.completed); }
  snapshot() { return { active: this.getActive(), completed: this.getCompleted(), relationships: this.relationships }; }
}
