import path from 'node:path';
import { readJson } from '../core/paths.js';
import { jaccard, tokenize } from '../core/text.js';

export function loadInventory(root) {
  return readJson(path.join(root, 'registry', 'inventory.json'), { skills: [], rejected: [], repositories: [], counts: {} });
}

export function findSkill(root, id) {
  const inv = loadInventory(root);
  return (inv.skills || []).find((s) => s.id === id) || (inv.rejected || []).find((s) => s.id === id) || null;
}

export function compareSkills(root, ids) {
  const inv = loadInventory(root);
  const pool = [...(inv.skills || []), ...(inv.rejected || [])];
  const picked = ids.map((id) => pool.find((s) => s.id === id)).filter(Boolean);
  if (picked.length < 2) throw new Error('compare needs at least two inventoried skill ids');
  const pairs = [];
  for (let i = 0; i < picked.length; i++) {
    for (let j = i + 1; j < picked.length; j++) {
      const a = picked[i];
      const b = picked[j];
      pairs.push({
        a: a.id,
        b: b.id,
        descriptionSimilarity: Number(jaccard(tokenize(a.description || ''), tokenize(b.description || '')).toFixed(3)),
        sharedCapabilities: (a.capabilities || []).filter((c) => (b.capabilities || []).includes(c)),
        recommendation: (a.qualityScore || 0) >= (b.qualityScore || 0) ? a.id : b.id,
      });
    }
  }
  return { skills: picked.map((s) => ({ id: s.id, qualityScore: s.qualityScore, decision: s.decision, license: s.license, description: s.description })), pairs };
}

export function relationships(root) {
  return readJson(path.join(root, 'registry', 'relationships.json'), { groups: [] });
}
