# Skill router

The router chooses the smallest installed skill set that covers a task. It reads metadata first. It opens a skill body only for a shortlist, and only to score that shortlist. It does not load instructions into the agent context unless the caller asks.

## Pipeline

```mermaid
flowchart TD
  task[User task] --> trivial{Trivial or no capability?}
  trivial -->|yes, clear| none[NO_ROUTE]
  trivial -->|underspecified| amb[AMBIGUOUS]
  trivial -->|no| caps[Stage A: capabilities and project traits]
  caps --> lex[Stage B: BM25 over routing metadata]
  lex --> fts{Optional FTS5 and corpus over 200?}
  fts -->|yes| narrow[Narrow candidates, then BM25]
  fts -->|no| eval[Evaluate trust, compatibility, quality, cost]
  narrow --> eval
  eval --> neg[Drop negative-trigger matches]
  neg --> sem{Semantic hook and weak lexical coverage?}
  sem -->|yes| rrf[Stage D: reciprocal rank fusion]
  sem -->|no| short[Shortlist top candidates per capability]
  rrf --> short
  short --> body[Stage E: read shortlisted bodies only]
  body --> cover[Minimum set cover under the context budget]
  cover --> decide{Stage F}
  decide --> route[ROUTE]
  decide --> amb
  decide --> none
  route --> suggest{Uncovered capability?}
  none --> suggest
  suggest -->|yes| discover[Catalogue, well-known, skills.sh and GitHub search, then inspect or generate]
  suggest -->|no| done[Return decision, reasons, budget]
```

## Retrieval and ranking

Stage A uses deterministic rules: trivial-task patterns, the capability taxonomy, named installed skills, metadata triggers (`useWhen`, aliases, skill id), and one project engine trait when the task mentions a gameplay object and the project has exactly one engine. Official skills route from capabilities. Approved third-party skills route only when the task matches their metadata, so a broad imported description cannot load on every coding task. A named quarantined skill is reported as an approval suggestion and is never selected. Dependent skills listed in `dependencies` load with the skill that needs them.

Stage B searches id, name, aliases, tags, capabilities, keywords, triggers, category and description. Synonyms may raise a BM25 score. Coverage still counts only the original query terms, so tier cut-offs stay stable. Negative triggers reject a candidate when the task contains the forbidden phrase.

Stage C is optional. FTS5 can narrow a large corpus when `INFAIX_SEARCH=fts5` and SQLite FTS5 is available. A semantic hook runs only when the best lexical coverage is below 0.34. Neither path calls a paid API, and neither is required.

Stage D uses reciprocal rank fusion with `k = 60` when both lexical and semantic rankings exist. Fusion is rank-based, so the two scores do not need a shared scale.

Stage E re-scores at most two candidates per required capability. The body overlap bonus is capped at 0.03. A high overlap is evidence, not proof. The body is not recorded as Level 2 context.

The evaluator still scores relevance, coverage, quality, compatibility, dependencies, maintenance, licence, security and context cost. Trust and security can reject a skill. Routing confidence is reported separately and never grants permission to load a quarantined or revoked skill.

## Minimum context and budget

Selection is greedy set cover. A skill is added only when it covers a capability that is still open. Near-duplicate capability sets are penalised, and a skill whose coverage is already provided by a higher-scoring skill is dropped. Specialists receive a small boost when the task names their capability. Dependencies are added after coverage and do not count as extra coverage.

The default budget is 16,000 tokens of full `SKILL.md` text. Metadata-matched and named skills are dropped when they do not fit, unless the user selected them explicitly. The result reports metadata tokens, full skill tokens, reference tokens, remaining budget, and any skill dropped because it did not fit. References stay lazy. If the only skill for a required capability exceeds the budget, the capability stays uncovered and the drop is reported.

## Outcomes

| Outcome | Meaning |
|---|---|
| `ROUTE` | A skill or a small ordered set covers the task |
| `AMBIGUOUS` | The task is underspecified, or the top candidates are too close |
| `NO_ROUTE` | No skill is required, or no installed skill is suitable |

`decision` remains `skills` or `none` for existing callers. `outcome` carries the three-way result. An ambiguous near-tie still names the leading candidate so a caller can inspect it, and the reason asks for confirmation before loading.

## Caches

- BM25 indexes are cached per corpus array.
- Discovery caches a search result for the same query and options.
- Route results are cached in memory and in `.infaix/cache/routes.json`, keyed by task, options, index generation, catalogue size, taxonomy version, router version and feedback stats.
- Index rebuild reuses a skill record when its SHA-256 fingerprint of `SKILL.md` and `skill.json` has not changed.

## Inspector

`route --inspect` reports the task, detected capabilities, retrieval method, candidate count, scores, body match, selection and rejection reasons, budget, tokens, outcome and confidence.
