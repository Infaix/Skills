# Architecture

```
task ──► Router ──► capabilities ──► Discovery ──► Evaluator ──► set cover ──► plan
           │                            │                                     │
           └─ trivial? → "none"         └─ tiers: installed → local →          └─ Loader (L2, explicit)
                                           catalogue → well-known → skills.sh → GitHub

execution records ──► Feedback ──► Evolution (optional) ──► draft ──► validate ──► benchmark ──► approve
                          │
                          ├──► Health (labels)
                          └──► Benchmark (with vs without skill)
```

## Modules

Each module is a separate class with its own file, and all of them share one `Registry` and the metadata specification in `src/core/schema.js`. `createEcosystem` wires them together, but any module can be constructed alone.

| Responsibility | Module |
|---|---|
| Skill discovery (sources and tiers) | `DiscoveryEngine`, `src/discovery/engine.js` |
| Skill search (ranking) | `bm25Search`, `src/discovery/search.js` |
| Skill evaluation | `evaluateSkill`, `src/evaluator/evaluator.js` |
| Skill selection | `SkillRouter`, `src/router/router.js` |
| Skill loading | `SkillLoader`, `src/execution/loader.js` |
| Skill generation | `SkillGenerator`, `src/generator/generator.js` |
| Skill evolution | `SkillEvolution`, `src/evolution/evolution.js` |
| Skill optimisation (health labels) | `SkillHealth`, `src/optimization/health.js` |
| Skill benchmarking | `SkillBenchmark`, `src/benchmark/benchmark.js` |
| Installation and management | `SkillManager`, `src/manager/manager.js` |
| Inventory, coverage and profiles | `src/inventory`, `src/coverage`, `src/profiles` |
| Skill execution records | `FeedbackStore`, `src/execution/feedback.js` |

The router and the health report read metadata only. Full `SKILL.md` content is read by the loader, and only for skills that were explicitly selected.

`createEcosystem({ root, projectDir, offline, semantic, http })` in `src/index.js` wires every component to one registry root. All state (HTTP cache, backups, lockfile, feedback, approvals and security logs) lives in `<root>/.infaix/`.

## Registry (`src/registry`)

`indexer.js` reads only the head of each `SKILL.md` (frontmatter) plus an optional `skill.json` sidecar, and derives `contextTokens` from file sizes without reading bodies. `registry/index.json` is the generated result (`npm run index`).

Sidecar fields: `category`, `tags`, `capabilities`, `platforms`, `dependencies`, `conflicts`, `version`, `summary`, `references`, `source`. A skill's collection directory determines its trust:

| Collection | Trust | Routable by default |
|---|---|---|
| official | trusted | yes |
| third-party | approved | yes |
| community | approved-modified | yes |
| experimental | experimental | only with `--experimental` |
| quarantine | untrusted | never |

## Capability taxonomy (`registry/capabilities.json`, `src/router/capabilities.js`)

There are about 47 capabilities. Each has a category, a phase (research, design, implement, test, review, deliver) and strong (weight 2) and weak (weight 1) keywords. A capability activates when its score reaches 2.

Precision rules:

- **Longest-match shadowing across capabilities.** "SQL injection" claims its span, so "sql" can't also trigger database development.
- **Stem de-duplication.** "test" and "tests" count once.
- **Generic capabilities** (for example `feature-implementation`) never justify loading a skill on their own.
- **Trivial-task patterns** (renames, typos, one-line edits) short-circuit to `decision: "none"`.

## Discovery (`src/discovery`)

`DiscoveryEngine.search` walks the tiers in order and stops as soon as 3 results cover at least 50% of the query terms. Search is BM25 over metadata fields, weighted name/id 3, tags/capabilities 2.5, category 1.5, description 1.

- `external: "auto" | "never" | "always"`. `--offline` skips network tiers entirely.
- **Well-known** reads `/.well-known/agent-skills/index.json`, then `/.well-known/skills/index.json`, from configured origins. Origins default to empty, so this tier stays idle until an origin is added.
- **skills.sh** returns ids and install counts but no descriptions. Install counts are displayed but never scored.
- **GitHub** uses the unauthenticated REST API (or `GITHUB_TOKEN`) and ranged `raw.githubusercontent.com` requests for the first 4 KB of a `SKILL.md`. Repositories are never cloned or downloaded in full.
- **Semantic fallback** runs only when the best coverage is below 0.34, and only if `semantic` is enabled.
- All HTTP responses are cached with a TTL in `.infaix/cache`.

## Evaluator (`src/evaluator/evaluator.js`)

| Criterion | Weight |
|---|---|
| relevance | 0.20 |
| coverage | 0.20 |
| quality (structure heuristics) | 0.10 |
| project compatibility | 0.10 |
| security | 0.10 |
| agent compatibility | 0.08 |
| licence | 0.07 |
| dependencies | 0.05 |
| maintenance | 0.05 |
| context overhead | 0.05 |

Hard rejects: a blocking security finding, or an engine mismatch with the detected project (for example a Unity skill in a Godot project). Execution feedback adjusts the score by at most ±0.1, and only after 3 recorded runs.

## Router (`src/router/router.js`)

`route(task, opts)`:

1. Trivial check, then capability extraction. Project engine traits can activate a specialist capability when the task is about that project. If no non-generic capability is found, the outcome is `NO_ROUTE`, or `AMBIGUOUS` when the task is underspecified.
2. Metadata search, negative-trigger rejection, evaluation, and a bounded body check of the shortlist only.
3. Greedy weighted set cover within a token budget, which yields the smallest set covering the capabilities.
4. Conflict and overlap resolution. A user-selected skill (`--select`) always wins; `--disable` removes skills before selection.
5. Dependency resolution (for example `test-repair-loop` pulls in `root-cause-debugging`).
6. A plan ordered by phase: `single`, `parallel` (same phase), `sequential`, or `hybrid`.

The result reports `outcome` (`ROUTE`, `AMBIGUOUS`, `NO_ROUTE`), `selected`, `rejected` with reasons, `uncovered` capabilities, budget, suggestions, and token costs. `decision` remains `skills` or `none`. Nothing is installed or executed. See [skill router](architecture/skill-router.md).

## Generator (`src/generator/generator.js`)

`generate(need)` follows a fixed order:

1. Search for an existing skill. If found, recommend using or extending it, or evaluating an external candidate.
2. Refuse one-off tasks (`--one-off`).
3. Reject near-duplicates (Jaccard similarity ≥ 0.55).
4. Otherwise write a draft to `skills/experimental/<id>`: `SKILL.md`, `skill.json`, `references/checklist.md` and `tests/routing.json`, with status `pending-approval`.

`validate(id)` runs the routing tests, checks for TODO markers and runs the security scan before a draft can be approved.

## Manager (`src/manager/manager.js`)

Accepted specs are `github:owner/repo/path@ref`, a catalogue id, or a local directory.

- `install` places the skill in quarantine by default. Installing straight into a trusted collection requires a passing scan and a compatible licence, resolved from the frontmatter, then the upstream `skill.json`, then the repository licence.
- `approve` rescans, checks the licence and moves the skill into a trusted collection.
- `uninstall` keeps a backup; official skills can't be uninstalled.
- `pin`, `update` and `rollback` use the lockfile and backups.
- `fork` copies a skill to `experimental` and records `forkedFrom`.
- `export` writes `ATTRIBUTION.md`.

The lockfile records the source, ref, commit and content hash.

## Execution feedback (`src/execution/feedback.js`)

Outcomes are appended to `.infaix/feedback.jsonl`: success, usefulness, whether instructions were followed, tests passed, unnecessary skills and better alternatives. A skill enters the review queue after at least 5 runs with a success rate below 50%, or when it was marked unnecessary in most runs. An outcome nobody stated is stored as unknown and never affects ranking or review. The store never edits skills.

To record which skills each Claude Code session loaded, opt in by adding a `SessionEnd` hook that runs `node <repo>/src/integrations/feedback-hook.js`. It stores the first prompt (up to 300 characters) locally.

## Workflows (`src/workflows`, `workflows/`)

A workflow declares roles, each with capabilities and task phases, plus a loop policy. `validateWorkflow` rejects any loop without `maxIterations` and a `stopWhen`.

- `planWorkflow` computes the skills per role from the role's capabilities plus the task capabilities in that role's phases, so each agent loads only what it needs.
- `FileOwnership` gives each file a single writer, preventing conflicting edits in a swarm.
- `LoopController` stops on success, on no progress, at the iteration limit or when the budget is exhausted.

Shipped workflows: `feature-swarm` (researcher, architect, developer, tester, reviewer, coordinator), `test-repair-loop`, `research-refine-loop`, `review-improve-loop` and `skill-resolve`.

## Loading (`src/execution/loader.js`)

`SkillLoader.load` is the only path to Level 2 content. It refuses quarantined skills, loads a single reference on request, and never executes anything bundled with a skill.

## Benchmarking (`src/benchmark/benchmark.js`)

A suite lists fixed tasks with machine-checkable expectations (`file-exists`, `file-contains`, `command-succeeds`). The runner is injected, so this module never calls a model. The benchmark evaluates the checks itself rather than trusting the runner.

- Conditions are `without-skill`, `with-skill` and optionally `with-optimized-skill`, each repeated at least 3 times.
- Metrics per condition: completion rate and its standard deviation, test success, quality, relevance, tokens, tool calls, unnecessary tool calls, duration, models and conflicts.
- The verdict is `better`, `worse`, `neutral`, `no-benefit-costly`, or `inconclusive` when there are too few runs. A gain must exceed both 10% and the run-to-run spread.
- Recorded runs can be imported and scored with the same analysis (`bench import`).

## Health (`src/optimization/health.js`)

Using metadata and aggregated feedback only, each skill is labelled `effective`, `redundant`, `outdated`, `expensive`, `incompatible`, `needs-improvement`, `neutral` or `unproven`. Effectiveness and improvement labels need at least 5 runs. When two skills overlap, only the less-preferred one is labelled redundant. The report never edits skills.

## Evolution (`src/evolution/evolution.js`)

Evolution is optional and off by default.

1. `observe` clusters execution records by task similarity. A cluster needs at least 3 runs.
2. Recurring successful tasks with no skill become a `gap`, unless an installed skill already covers their capabilities, in which case the finding is a `routing-miss`. Skills that keep failing become `outdated`. Recurring tool sequences are reported for review only.
3. `propose --enable` creates drafts in `experimental`: generated skills for gaps, and forks for outdated skills. Original skills are never modified.
4. `validate` runs routing tests and requires no TODO markers, a non-blocking security scan and, for improvements, at most 25% token growth.
5. `benchmark` attaches a with/without comparison from recorded runs.
6. `approve --by <name>` requires passing validation and a conclusive benchmark that is not worse. It then publishes through the manager's normal approval, which rescans and checks the licence.
