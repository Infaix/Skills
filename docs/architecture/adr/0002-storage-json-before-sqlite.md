# ADR 0002: JSON storage now, SQLite and FTS5 only on measured need

- Status: Accepted
- Date: 2026-12-19

## Context

The brief suggests SQLite and FTS5. The index now holds 57 installed skills and 2,662 catalogue entries. On this machine, BM25 over the catalogue averaged 15.73 ms and an optional FTS5 candidate pass averaged 27.14 ms. Node 24 ships `node:sqlite`, and Node 20 does not, so making SQLite mandatory would also narrow the supported runtime.

## Decision

Keep JSON index, lockfile and JSONL logs as the default. Offer FTS5 as an optional candidate narrower behind `INFAIX_SEARCH=fts5` when `node:sqlite` is present. Reconsider making SQLite the default when the catalogue exceeds roughly 10,000 skills, when execution history queries become slow, or when concurrent writers appear. The Registry interface stays the only access path so storage can change behind it.

## Consequences

- Zero dependencies and human-readable state.
- Search quality work stays in ranking, not storage.
- A migration path exists and is recorded here rather than assumed.

## Update 2026-12-21: persistent FTS5 index

The 2026-12-19 figures were warm averages inside one process. Every CLI call is a new process, so cold-start cost decides what users feel. Measured on this machine with 2,662 catalogue entries, one catalogue search through `DiscoveryEngine.search` in a fresh process:

| Backend | Search time |
|---|---|
| BM25 (index built each run) | about 185 ms |
| FTS5 narrowing with an on-disk index | about 45 ms |

Two problems were fixed on the way:

- The FTS5 candidate query had no `ORDER BY rank`, so it kept the first matching rows by row id rather than the best ones. Top-5 agreement with BM25 over 20 sample queries was 39%. With ranking and a pool of 400 candidates it is 89%. The rest comes from BM25 computing term rarity over the narrowed pool.
- The in-memory FTS5 index was rebuilt in every process. It is now stored in `.infaix/search-<tier>.db`, keyed by a fingerprint of the corpus text, and rebuilt only when the corpus changes.

The routing gold set gives identical results with either backend (recall@1 1.0, precision@3 0.887), because routing over installed skills stays below the 200-document floor where narrowing applies.

Decision, unchanged in substance: BM25 stays the default, because its ranking is what the gold set and catalogue search are tuned on. `INFAIX_SEARCH=auto` (the default) switches to FTS5 narrowing once a corpus reaches 10,000 documents (`FTS_AUTO_THRESHOLD`). `INFAIX_SEARCH=fts5` opts in at any size, and `INFAIX_SEARCH=bm25` disables it. JSON remains the source of truth; the SQLite file is a disposable cache. Node 20 has no `node:sqlite`, so it always uses BM25.
