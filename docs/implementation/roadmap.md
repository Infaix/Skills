# Implementation roadmap

The repository already contains working versions of Phases 1 to 7. Each phase below therefore separates **done** from **remaining**, and gives acceptance criteria for the remaining work. Complexity is relative: S (under a day), M (a few days), L (one to two weeks).

No remaining work starts until its acceptance criteria are agreed.

## Phase 1: Skill specification, metadata and registry

- **Done.** Spec-compatible `SKILL.md`, `skill.json` sidecar, `validateSkillMeta`, collections, generated index, Level 0/1/2 projections.
- **Remaining.**
  - Add `version` and `trust` to Level 0.
  - Mirror Infaix fields into the spec `metadata` map so the sidecar becomes optional.
  - Refuse symlinked files when reading a skill.
  - Flag inline shell constructs such as `` !`command` `` during scanning.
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

- **Done.** Tiered discovery, BM25, capability taxonomy, project traits, evaluator, set cover, conflicts, dependencies, plans, "no skill" decision, cache.
- **Remaining.**
  - Clarification result when the task has no detectable deliverable.
  - Well-known index discovery tier (`/.well-known/agent-skills`).
  - Hermes and OpenClaw layouts in the GitHub reader.
  - Optional project profiles that boost, never exclude.
- **Dependencies.** Phase 1.
- **Acceptance criteria.**
  - An ambiguous task such as "make it better" returns `clarify`, not a skill.
  - A well-known index is queried only after local and catalogue tiers fall short.
  - With a profile active, profile skills rank higher and an out-of-profile skill is still selected when the task requires it.
  - Routing accuracy on the benchmark suite stays at or above 95%.
- **Tests.** Router tests for `clarify`, profile boosting, profile non-exclusion; discovery test with a fake well-known index.
- **Risks.** Clarification false positives on short but clear tasks.
- **Complexity.** M.

## Phase 3: Evaluator, licence auditing and trust model

- **Done.** Ten-criterion evaluator, licence allowlist, static scanner, trust by collection, approval log.
- **Remaining.**
  - Revocation list honoured by router and loader.
  - Security event log.
  - Per-skill licence records for catalogue entries, since Vercel, Anthropic and Hermes licence per skill.
  - Copy bundled third-party notices on export.
- **Dependencies.** Phase 1.
- **Acceptance criteria.**
  - A revoked skill is neither routed nor loadable, and the revocation is logged.
  - Catalogue refresh records each skill's declared licence or "undeclared".
  - Export of a skill containing `THIRD_PARTY_NOTICES` includes that file.
- **Tests.** Revocation, event log, catalogue licence capture, export notices.
- **Risks.** Upstream licence fields are inconsistent; undeclared must never be treated as permissive.
- **Complexity.** M.

## Phase 4: OpenCode integration

- **Done.** Verified against OpenCode 2.6.4: plugin active, router skill registered, commands installed, native skills untouched.
- **Remaining.**
  - Re-verify against each new OpenCode release before claiming compatibility.
  - Optional tools for feedback and benchmark recording.
- **Dependencies.** Phases 1 to 3.
- **Acceptance criteria.**
  - `opencode api GET /api/plugin` with the `x-opencode-directory` header shows the plugin active.
  - `/api/skill` lists `infaix-router` and no other Infaix skill in router mode.
- **Tests.** Existing OpenCode tests plus a documented manual host check.
- **Risks.** The V2 plugin API is young and may change.
- **Complexity.** S.

## Phase 5: Skill generator and lifecycle manager

- **Done.** Search-first generation, duplicate detection, drafts in experimental, validation, install, approve, pin, update, rollback, fork, export.
- **Remaining.**
  - Commit hash in every lock entry.
  - Project-level version pins.
- **Dependencies.** Phases 1 and 3.
- **Acceptance criteria.**
  - Every GitHub install records the resolved commit.
  - A project pin overrides the global version for that project only.
- **Tests.** Lock entry commit, project pin precedence.
- **Risks.** Upstream force-pushes change content behind a ref; the hash check must fail loudly.
- **Complexity.** S.

## Phase 6: Workflow engine and multi-agent orchestration

- **Done.** Workflow validation with mandatory limits, per-role skill planning, file ownership, loop controller with stop conditions.
- **Remaining.**
  - Worktree isolation for parallel writers.
  - Merge and review gates.
  - A cost check that refuses a swarm for simple tasks.
- **Dependencies.** Phases 2 and 4.
- **Acceptance criteria.**
  - A simple task never produces a multi-agent plan.
  - Parallel roles writing the same file are detected before work starts.
  - Every loop stops at its iteration limit in tests.
- **Tests.** Swarm gating, ownership conflicts, worktree creation and cleanup in a temporary repository.
- **Risks.** Worktrees interact with uncommitted user changes; never run on a dirty tree without consent.
- **Complexity.** L.

## Phase 7: Benchmarking, learning and skill evolution

- **Done.** Feedback store, health labels, A/B benchmark with runner injection and imported runs, gated evolution.
- **Remaining.**
  - Trace importers for host session logs.
  - A reference runner for one host so live benchmarks can be repeated.
  - Controlled comparison of two skills that cover the same capability.
- **Dependencies.** Phases 3 and 5.
- **Acceptance criteria.**
  - Imported traces produce feedback entries without manual input.
  - Comparing two overlapping skills reports per-condition metrics and an inconclusive verdict when runs are insufficient.
  - Evolution cannot publish without validation, a conclusive benchmark and a named approver.
- **Tests.** Trace import, head-to-head comparison, evolution gate regression.
- **Risks.** Live benchmarks consume model time; keep them opt-in.
- **Complexity.** M.

## Phase 8: Visual management interface

- **Done.** Nothing.
- **Remaining.** A local, read-mostly interface for registry, health, approvals and benchmarks, calling the same API.
- **Dependencies.** Phases 1 to 7 stable.
- **Acceptance criteria.** Runs locally with no network; every write action goes through the same approval paths as the CLI.
- **Tests.** API contract tests; browser checks of approval flows.
- **Risks.** Duplicating logic in the UI.
- **Complexity.** L.

## Phase 9: Additional platform adapters

- **Done.** OpenCode only.
- **Remaining.** Claude Code adapter, then InfaixCode, then others. Each adapter only registers the router entry point and maps host events to feedback.
- **Dependencies.** Phase 4 patterns; host documentation checked at implementation time.
- **Acceptance criteria.** The same routing results on each host; no adapter contains routing or trust logic.
- **Tests.** Adapter contract tests with a fake host.
- **Risks.** Host APIs differ in skill loading and permissions; verify each against current official documentation.
- **Complexity.** M per adapter.

## Decisions still open

- TypeScript migration (ADR 0003).
- SQLite and FTS5 (ADR 0002).
- Whether pipeline skills (`skill.toml`) from OpenJarvis should be represented at all, given Infaix does not execute tools (ADR 0007).
