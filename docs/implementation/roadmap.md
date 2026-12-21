# Implementation roadmap

The repository already contains working versions of Phases 1 to 7. Each phase below therefore separates **done** from **remaining**, and gives acceptance criteria for the remaining work. Complexity is relative: S (under a day), M (a few days), L (one to two weeks).

No remaining work starts until its acceptance criteria are agreed.

## Phase 1: Skill specification, metadata and registry

- **Done.** Spec-compatible `SKILL.md`, `skill.json` sidecar, `validateSkillMeta`, collections, generated index, Level 0/1/2 projections. Symlinked skill files are refused when reading, scanning or installing a skill.
- **Done since the last audit.** Level 0 includes `version` and `trust`. Infaix fields can live in spec `metadata.infaix`, so the sidecar is optional. Inline shell constructs such as `` !`command` `` produce a scan finding.
- **Remaining.**
  - None for the previously listed specification work.
- **Dependencies.** None.
- **Acceptance criteria.**
  - `list --json` includes version and trust for every skill.
  - A skill with only `SKILL.md` and `metadata.infaix` validates.
  - A skill directory containing a symlink fails validation with a clear error.
  - A skill containing an inline shell snippet produces a scan finding and is never executed.
  - Routing decisions on `bench/tasks.json` are unchanged.
- **Tests.** Registry tests for the new fields, symlinked skill, sidecar-free skill.
- **Risks.** Changing Level 0 output affects token benchmarks; re-measure.
- **Complexity.** S.

## Phase 2: Discovery, indexing and intelligent router

- **Done.** Tiered discovery, BM25, capability taxonomy, project traits, evaluator, set cover, conflicts, dependencies, plans, "no skill" decision, cache, routing metadata, negative triggers, bounded body rerank, `ROUTE` / `AMBIGUOUS` / `NO_ROUTE`, gold routing metrics, optional FTS5.
- **Done since the last audit.** Metadata routing for approved third-party skills, well-known index discovery (`/.well-known/agent-skills/index.json`, with `/.well-known/skills/index.json` fallback), Hermes and OpenClaw layout detection in the GitHub reader.
- **Remaining.**
  - None while gold-set recall stays at 1.0. A local embedding model remains optional and unused.
- **Dependencies.** Phase 1.
- **Acceptance criteria.**
  - An ambiguous task such as "make it better" returns `AMBIGUOUS`, not a skill.
  - A well-known index is queried only after local and catalogue tiers fall short.
  - With a profile active, profile skills rank higher and an out-of-profile skill is still selected when the task requires it.
  - Routing accuracy on the benchmark suite stays at or above 95%.
- **Tests.** Router tests for `clarify`, profile boosting, profile non-exclusion; discovery test with a fake well-known index.
- **Risks.** Clarification false positives on short but clear tasks.
- **Complexity.** M.

## Phase 3: Evaluator, licence auditing and trust model

- **Done.** Ten-criterion evaluator, licence allowlist, static scanner, trust by collection, approval log.
- **Done since the last audit.** Revocation is honoured by the router and loader. Symlinked skill files are refused. Security events are logged to `.infaix/security.jsonl`.
- **Done since the last audit.** Catalogue harvest records each skill's declared licence or `undeclared`. Export copies bundled `THIRD_PARTY_NOTICES` and names the file in `ATTRIBUTION.md`.
- **Remaining.**
  - None for the previously listed licence and export work.
- **Dependencies.** Phase 1.
- **Acceptance criteria.**
  - A revoked skill is neither routed nor loadable, and the revocation is logged.
  - Catalogue refresh records each skill's declared licence or "undeclared".
  - Export of a skill containing `THIRD_PARTY_NOTICES` includes that file.
- **Tests.** Revocation, event log, catalogue licence capture, failed-refresh retention, export notices.
- **Risks.** Upstream licence fields are inconsistent; undeclared must never be treated as permissive.
- **Complexity.** M.

## Phase 4: OpenCode integration

- **Done.** Verified against OpenCode 2.6.4: plugin active, router skill registered, commands installed, native skills untouched.
- **Done since the last audit.** Optional V1 tools `infaix_feedback` and `infaix_bench` record outcomes and score recorded runs. `infaix_bench` does not call a model.
- **Remaining.**
  - Re-verify against each new OpenCode release before claiming compatibility.
- **Dependencies.** Phases 1 to 3.
- **Acceptance criteria.**
  - `opencode api GET /api/plugin` with the `x-opencode-directory` header shows the plugin active.
  - `/api/skill` lists `infaix-router` and no other Infaix skill in router mode.
- **Tests.** Existing OpenCode tests plus a documented manual host check.
- **Risks.** The V2 plugin API is young and may change.
- **Complexity.** S.

## Phase 5: Skill generator and lifecycle manager

- **Done.** Search-first generation, duplicate detection, drafts in experimental, validation, install, approve, pin, update, rollback, fork, export.
- **Done since the last audit.** GitHub installs record the resolved commit. `pin --scope project` stores a project-level version pin that the loader honours for that project only.
- **Remaining.**
  - None for the previously listed lock and pin work.
- **Dependencies.** Phases 1 and 3.
- **Acceptance criteria.**
  - Every GitHub install records the resolved commit.
  - A project pin overrides the global version for that project only.
- **Tests.** Lock entry commit, project pin precedence.
- **Risks.** Upstream force-pushes change content behind a ref; the hash check must fail loudly.
- **Complexity.** S.

## Phase 6: Workflow engine and multi-agent orchestration

- **Done.** Workflow validation with mandatory limits, per-role skill planning, file ownership, loop controller with stop conditions.
- **Done since the last audit.** Simple hybrid or parallel workflows stay single-agent. Parallel writers can use isolated git worktrees. Plans include ownership, review and merge gates.
- **Remaining.**
  - None for the previously listed swarm work.
- **Dependencies.** Phases 2 and 4.
- **Acceptance criteria.**
  - `skill-resolve` stays at three read-only roles and never installs.
  - A simple task never produces a multi-agent plan.
  - Parallel roles writing the same file are detected before work starts.
  - Every loop stops at its iteration limit in tests.
- **Tests.** Swarm gating, ownership conflicts, worktree creation and cleanup in a temporary repository.
- **Risks.** Worktrees interact with uncommitted user changes; never run on a dirty tree without consent.
- **Complexity.** L.

## Phase 7: Benchmarking, learning and skill evolution

- **Done.** Feedback store, health labels, A/B benchmark with runner injection and imported runs, gated evolution.
- **Done since the last audit.** Host traces import into feedback. `bench/runners/local.mjs` repeats suite checks without a model. `bench/runners/opencode.mjs` is the opt-in OpenCode runner. `bench compare` scores two overlapping skills.
- **Remaining.**
  - None for the previously listed benchmark and comparison work.
- **Dependencies.** Phases 3 and 5.
- **Acceptance criteria.**
  - Imported traces produce feedback entries without manual input.
  - Comparing two overlapping skills reports per-condition metrics and an inconclusive verdict when runs are insufficient.
  - Evolution cannot publish without validation, a conclusive benchmark and a named approver.
- **Tests.** Trace import, head-to-head comparison, evolution gate regression.
- **Risks.** Live benchmarks consume model time; keep them opt-in.
- **Complexity.** M.

## Phase 8: Visual management interface

- **Done.** `infaix-skills ui` serves a local interface for registry, health, quarantine, approvals and benchmarks. Writes use the same manager approval and revoke paths as the CLI.
- **Remaining.**
  - None for the first local interface.
- **Dependencies.** Phases 1 to 7 stable.
- **Acceptance criteria.** Runs locally with no network; every write action goes through the same approval paths as the CLI.
- **Tests.** API contract tests; browser checks of approval flows.
- **Risks.** Duplicating logic in the UI.
- **Complexity.** L.

## Phase 9: Additional platform adapters

- **Done.** OpenCode plugin. Portable `host install` writes only `infaix-router` for Cursor, Claude Code, OpenCode and an InfaixCode fallback path.
- **Done since the last audit.** Feedback event hooks exist per host: OpenCode uses `infaix_feedback`, and Cursor, Claude Code and InfaixCode use `feedback hook --host <host>`. Adapters do not route or change trust.
- **Remaining.** Native InfaixCode tool mapping once a live skill loader is published. A 2026-12-21 check found `skill_view` only as planned P3-03 work; the current runtime tools do not include it, so the portable fallback stays in place.
- **Dependencies.** Phase 4 patterns; host documentation checked at implementation time.
- **Acceptance criteria.** The same routing results on each host; no adapter contains routing or trust logic.
- **Tests.** Adapter contract tests with a fake host.
- **Risks.** Host APIs differ in skill loading and permissions; verify each against current official documentation.
- **Complexity.** M per adapter.

## Decisions still open

- TypeScript migration (ADR 0003).
- SQLite and FTS5 (ADR 0002).
- Whether pipeline skills (`skill.toml`) from OpenJarvis should be represented at all, given Infaix does not execute tools (ADR 0007).
