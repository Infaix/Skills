import { tokenize } from '../core/text.js';

const indexes = new WeakMap();

function documentText(doc) {
  const fields = ['id', 'name', 'description', 'category', 'subcategory', 'tags', 'capabilities', 'aliases', 'keywords', 'useWhen'];
  return fields
    .map((field) => {
      const value = doc[field];
      return Array.isArray(value) ? value.join(' ') : value || '';
    })
    .join(' ');
}

async function sqlite() {
  try {
    return await import('node:sqlite');
  } catch {
    return null;
  }
}

export async function ftsAvailable() {
  const mod = await sqlite();
  if (!mod) return false;
  try {
    const db = new mod.DatabaseSync(':memory:');
    db.exec('CREATE VIRTUAL TABLE t USING fts5(body)');
    db.close();
    return true;
  } catch {
    return false;
  }
}

function ftsQuery(query) {
  const terms = [...new Set(tokenize(query))].filter((t) => t.length > 1).slice(0, 12);
  if (!terms.length) return null;
  return terms.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
}

/**
 * Optional FTS5 candidate retrieval. Ranking still goes through BM25 so
 * coverage semantics stay stable. Returns null when SQLite FTS5 is unavailable.
 */
export async function ftsCandidates(docs, query, { limit = 40 } = {}) {
  if (!docs.length) return [];
  const mod = await sqlite();
  if (!mod) return null;
  let index = indexes.get(docs);
  if (!index) {
    const db = new mod.DatabaseSync(':memory:');
    db.exec('CREATE VIRTUAL TABLE skills USING fts5(body, tokenize = "porter")');
    const insert = db.prepare('INSERT INTO skills(rowid, body) VALUES (?, ?)');
    docs.forEach((doc, i) => insert.run(i + 1, documentText(doc)));
    index = { db, search: db.prepare('SELECT rowid FROM skills WHERE skills MATCH ? LIMIT ?') };
    indexes.set(docs, index);
  }
  const match = ftsQuery(query);
  if (!match) return [];
  try {
    return index.search.all(match, limit).map((row) => docs[Number(row.rowid) - 1]).filter(Boolean);
  } catch {
    return [];
  }
}
