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
