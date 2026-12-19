/**
 * Skill loading, kept separate from routing. Routing decides; loading is an
 * explicit act by the agent or user for skills the router selected (or the
 * user named). Loading never executes anything inside a skill: bundled
 * scripts are returned as references only.
 */
export class SkillLoader {
  constructor({ registry }) {
    this.registry = registry;
  }

  load(id, { ref } = {}) {
    const meta = this.registry.get(id);
    if (!meta) throw new Error(`Unknown skill "${id}"`);
    if (meta.collection === 'quarantine') throw new Error(`Skill "${id}" is quarantined; approve it before loading.`);
    if (ref) return this.registry.loadReference(id, ref);
    const loaded = this.registry.loadFull(id);
    return { ...loaded, executes: false };
  }

  loadPlan(routeResult) {
    const ids = [...new Set([...(routeResult.dependencies || []).filter((d) => !d.missing).map((d) => d.dependency), ...routeResult.selected.map((s) => s.id)])];
    return ids.map((id) => this.load(id));
  }
}
