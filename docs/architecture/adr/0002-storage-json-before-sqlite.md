# ADR 0002: JSON storage now, SQLite and FTS5 only on measured need

- Status: Accepted
- Date: 2026-12-19

## Context

The brief suggests SQLite and FTS5. The current index holds 44 installed skills and 543 catalogue entries. BM25 over this metadata runs in memory in milliseconds, and Node 24 ships `node:sqlite`, so a later migration needs no new dependency.

## Decision

Keep JSON index, lockfile and JSONL logs. Reconsider SQLite with FTS5 when the catalogue exceeds roughly 10,000 skills, when execution history queries become slow, or when concurrent writers appear. The Registry interface stays the only access path so storage can change behind it.

## Consequences

- Zero dependencies and human-readable state.
- Search quality work stays in ranking, not storage.
- A migration path exists and is recorded here rather than assumed.
