import { inferCapabilities, inferCategory } from '../../router/capabilities.js';

const INDEX_PATHS = ['/.well-known/agent-skills/index.json', '/.well-known/skills/index.json'];

function originUrl(origin) {
  return String(origin || '').replace(/\/+$/, '');
}

export class WellKnownSource {
  constructor({ http, origins = [] } = {}) {
    this.http = http;
    this.origins = origins.map(originUrl).filter(Boolean);
  }

  async search() {
    const docs = [];
    for (const origin of this.origins) {
      let index = null;
      let indexUrl = null;
      for (const suffix of INDEX_PATHS) {
        const url = `${origin}${suffix}`;
        try {
          index = await this.http.get(url, { json: true });
          indexUrl = url;
          if (Array.isArray(index?.skills)) break;
        } catch {
          index = null;
        }
      }
      if (!index || !Array.isArray(index.skills)) continue;
      for (const skill of index.skills) {
        // The name becomes part of the skill id, so it must not look like a path.
        if (typeof skill?.name !== 'string' || !skill.name || /[\\/]|\.\./.test(skill.name)) continue;
        const meta = {
          id: `${origin}/${skill.name}`,
          name: skill.name,
          description: String(skill.description || '').trim(),
          tags: [],
          platforms: ['generic'],
          kind: 'skill',
          source: {
            type: 'well-known',
            origin,
            index: indexUrl,
            url: skill.url || null,
            digest: skill.digest || null,
            artifactType: skill.type || null,
          },
          license: skill.license || null,
          version: skill.version || null,
          trust: 'untrusted',
          installed: false,
        };
        meta.capabilities = inferCapabilities(meta);
        meta.category = inferCategory(meta);
        docs.push(meta);
      }
    }
    return docs;
  }
}
