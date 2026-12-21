# ADR 0005: Deterministic routing first, models last

- Status: Accepted
- Date: 2026-12-19

## Context

Skill Router delegates routing to the model through prompt instructions. Ultron embeds every skill. Both add cost or a model dependency.

## Decision

Route with capability extraction, project traits, BM25 over metadata and a weighted evaluator. Inspect full skill text only for a bounded shortlist. Use semantic retrieval only when lexical coverage is poor and a hook is configured. Never call a model during routing by default. The router answers `ROUTE`, `AMBIGUOUS` or `NO_ROUTE`. Generation is never triggered by one failed local search.

## Consequences

- Routing costs about 270 tokens and no model calls.
- Unusual phrasing can be missed; the semantic hook and user selection cover that.
