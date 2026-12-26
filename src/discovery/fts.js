import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { tokenize } from '../core/text.js';

// Bump when documentText or the table layout changes, so cached databases rebuild.
const SCHEMA_VERSION = 1;
// ADR 0002: FTS5 narrowing becomes the automatic default only past this many documents.
export const FTS_AUTO_THRESHOLD = 10000;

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

let sqliteModule;
async function sqlite() {
  if (sqliteModule !== undefined) return sqliteModule;
  try {
    sqliteModule = await import('node:sqlite');
  } catch {
    sqliteModule = null;
  }
  return sqliteModule;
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

/** Chooses the candidate backend: an explicit INFAIX_SEARCH wins, otherwise FTS5 only at scale. */
export function chooseBackend(requested, corpusSize) {
  if (requested === 'fts5' || requested === 'bm25') return requested;
  return corpusSize >= FTS_AUTO_THRESHOLD ? 'fts5' : 'bm25';
}

function ftsQuery(query) {
  const terms = [...new Set(tokenize(query))].filter((t) => t.length > 1).slice(0, 12);
  if (!terms.length) return null;
  return terms.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
}

// Content fingerprint: the rowid of document i is i + 1, so order is part of it.
export function corpusFingerprint(texts) {
  const hash = crypto.createHash('sha256');
  hash.update(`v${SCHEMA_VERSION}\0${texts.length}\0`);
  for (const t of texts) {
    hash.update(t);
    hash.update('\0');
  }
  return hash.digest('hex');
}

function fill(db, texts) {
  db.exec('DROP TABLE IF EXISTS skills; DROP TABLE IF EXISTS meta;');
  db.exec('CREATE VIRTUAL TABLE skills USING fts5(body, tokenize = "porter")');
  db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)');
  const insert = db.prepare('INSERT INTO skills(rowid, body) VALUES (?, ?)');
  texts.forEach((text, i) => insert.run(i + 1, text));
}

// Opens (or builds) the on-disk index. Returns { db, rebuilt } or null if the file can't be used.
function openPersistent(mod, file, texts, fingerprint) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new mod.DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    let current = null;
    try {
      current = db.prepare("SELECT value FROM meta WHERE key = 'fingerprint'").get()?.value || null;
    } catch {
      current = null; // first run or an older layout
    }
    if (current === fingerprint) return { db, rebuilt: false };
    db.exec('BEGIN IMMEDIATE');
    try {
      fill(db, texts);
      db.prepare("INSERT INTO meta (key, value) VALUES ('fingerprint', ?)").run(fingerprint);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return { db, rebuilt: true };
  } catch {
    db.close();
    return null;
  }
}

/**
 * Optional FTS5 candidate retrieval. Ranking still goes through BM25 so
 * coverage semantics stay stable. Returns null when SQLite FTS5 is unavailable
 * or the query has no indexable term, so the caller searches the whole corpus.
 *
 * With `cacheFile`, the index is kept on disk and reused by later processes
 * while the corpus fingerprint is unchanged; otherwise it lives in memory for
 * this process only.
 */
export async function ftsCandidates(docs, query, { limit = 40, cacheFile } = {}) {
  if (!docs.length) return [];
  const mod = await sqlite();
  if (!mod) return null;
  let index = indexes.get(docs);
  if (!index) {
    const texts = docs.map(documentText);
    let opened = null;
    if (cacheFile) opened = openPersistent(mod, cacheFile, texts, corpusFingerprint(texts));
    let db = opened?.db;
    if (!db) {
      db = new mod.DatabaseSync(':memory:');
      fill(db, texts);
    }
    index = { db, rebuilt: opened ? opened.rebuilt : true, persistent: Boolean(opened), search: db.prepare('SELECT rowid FROM skills WHERE skills MATCH ? ORDER BY rank LIMIT ?') };
    indexes.set(docs, index);
  }
  const match = ftsQuery(query);
  if (!match) return null;
  try {
    return index.search.all(match, limit).map((row) => docs[Number(row.rowid) - 1]).filter(Boolean);
  } catch {
    return [];
  }
}

/** For tests and benchmarks: how the index for `docs` was obtained in this process. */
export function ftsIndexInfo(docs) {
  const index = indexes.get(docs);
  return index ? { persistent: index.persistent, rebuilt: index.rebuilt } : null;
}

/** Closes the index held for `docs` (needed before deleting an on-disk index on Windows). */
export function closeFtsIndex(docs) {
  const index = indexes.get(docs);
  if (!index) return;
  index.db.close();
  indexes.delete(docs);
}
