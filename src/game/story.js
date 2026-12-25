// Original story structure and choice tracking. The Fracture of Battleworld is an
// original narrative; the requested Marvel-movie tie-in is intentionally left
// configurable until a specific film/ending is supplied (Spec §2). (Spec §3)
export const CHAPTERS = [
  { id: 0, title: 'Prologue — The Silent Collision', summary: 'Across Battleworld, skies begin changing. The player chooses a hero and meets the Fracture.' },
  { id: 1, title: 'A World of Many Skies', summary: 'Explore the starting region, meet companions, and find the first Resonance Shard.' },
  { id: 2, title: 'The Broken Kingdoms', summary: 'Travel between domains; factions clash over the future of Battleworld.' },
  { id: 3, title: 'The Hollow Crown', summary: 'The Archivist emerges, offering a restored world by erasing all but one reality.' },
  { id: 4, title: 'Worlds at the Gate', summary: 'Regions overlap. Persuade key characters to stand together.' },
  { id: 5, title: 'The Last Horizon', summary: 'Enter the Convergence and confront the Archivist\'s vision.' },
];

export const THE_ARCHIVIST = {
  name: 'The Archivist', role: 'Original antagonist',
  motive: 'Believes Battleworld is an unstable mistake; seeks to overwrite every fragment with a single chosen reality to "save" existence.',
  vision: 'A restored world without the pain of the Fracture — at the cost of every erased people now living in the realms.',
};

export class StoryTracker {
  constructor() { this.chapter = 0; this.choices = []; this.relationships = {}; this.flags = new Set(); }
  setChapter(n) { this.chapter = n; }
  recordChoice(questId, optionId, effects) {
    this.choices.push({ questId, optionId });
    if (effects?.relationship) { const { faction, delta } = effects.relationship; this.relationships[faction] = (this.relationships[faction] || 0) + delta; }
    if (effects?.flag) this.flags.add(effects.flag);
  }
  // Endings are derived from accumulated choices, not a last-second dialogue pick.
  computeEnding() {
    const r = this.relationships;
    const stability = (r['stability_faction'] || 0);
    const independence = (r['independence_faction'] || 0);
    const memory = (r['memory_keepers'] || 0);
    if (memory > stability && memory > independence) return 'preserve_memories';
    if (independence > stability) return 'independent_futures';
    return 'stabilize_realms';
  }
  summary() {
    return {
      chapter: this.chapter, choices: this.choices, relationships: this.relationships,
      ending: this.computeEnding(), flags: Array.from(this.flags),
    };
  }
}

export const ENDINGS = {
  stabilize_realms: { id: 'stabilize_realms', title: 'The Stabilized Crown', text: 'The realms hold. The Fracture seals, and each kingdom keeps what it is.' },
  independent_futures: { id: 'independent_futures', title: 'Many Tomorrows', text: 'The realms are set loose to become their own worlds, for better or worse.' },
  preserve_memories: { id: 'preserve_memories', title: 'The Hollow Remembered', text: 'The lost are honored in a new memory-realm woven into the living world.' },
};
