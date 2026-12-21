# Repository analysis

Audit date: 2026-12-19. Each repository was shallow-cloned and inspected at the commit shown. Statements below come from the files listed under "Inspected". Where something was only read in documentation, or not examined, it says so. Nothing here relies on a README alone unless marked.

The existing Infaix Skills repository was audited first. It is a working modular monolith in JavaScript (30 modules under `src/`), with 69 passing tests. The gap analysis at the end compares it with the target architecture.

## Identity checks

Similarly named projects are not assumed to be related.

| Name used in the brief | Verified repository | Owner | Commit | Relationship |
|---|---|---|---|---|
| OpenJarvis | `open-jarvis/OpenJarvis` | OpenJarvis authors, Stanford Hazy Research and Scaling Intelligence Lab (per OpenUltron's NOTICE) | `4faf0f1` | Original |
| OpenUltron | `codewithnitish01/OpenUltron` | Nitish | `997ff41` | Derivative of OpenJarvis. NOTICE states this. Package metadata still says `name = "OpenJarvis"` |
| ModelScope Ultron | `modelscope/ultron` | ModelScope Contributors | `c6bdc73` | Unrelated to OpenUltron despite the shared name |
| Skill Router | `qiusheng182/skill-router` | qiusheng182 | `c626cf1` | Independent; a single skill plus scripts |
| Vercel Skills CLI | `vercel-labs/skills` | Vercel, Inc. | `97dc068` | Installer CLI (`npx skills`) |
| Vercel Agent Skills | `vercel-labs/agent-skills` | Vercel | `18e8440` | Skill collection |
| Superpowers | `obra/superpowers` | obra | `522986d` | Methodology skills plus host plugins |
| Anthropic Skills | `anthropics/skills` | Anthropic | `c82f95b` | Skill collection plus a spec pointer |
| Hermes | `NousResearch/hermes-agent` | Nous Research | `44b51db9` | Agent with a bundled skill library |
| OpenClaw skills | `openclaw/agent-skills` | openclaw | `0b8c152` | The URL OpenJarvis uses, `openclaw/skills`, returned "Repository not found" on 2026-12-19 |

## Findings

### Agent Skills specification

Inspected: `anthropics/skills/spec/agent-skills-spec.md`, which now only points to https://agentskills.io/specification; the specification page itself.

- **Verified.** A skill is a directory with `SKILL.md`: YAML frontmatter and a Markdown body. Required fields are `name` (max 64 characters, lowercase, must match the directory) and `description` (max 1024). Optional: `license`, `compatibility`, `metadata` (string map), `allowed-tools` (experimental).
- **Verified.** Progressive disclosure is part of the spec: metadata at startup, the body on activation, resources on demand. Recommended body size is under 500 lines or 5,000 tokens.
- **Implication.** Infaix metadata beyond the spec belongs in the spec's `metadata` map or a sidecar, so skills stay portable.

### OpenJarvis

Inspected: `src/openjarvis/skills/{manager,loader,importer,overlay,executor,security,dependency}.py`, `skills/sources/{hermes,openclaw,github}.py`, `learning/agents/{skill_discovery,skill_optimizer}.py`, `evals/skill_benchmark.py`, `traces/`.

- **Format.** `SKILL.md`, optional `skill.toml` pipelines, and `metadata.openjarvis`.
- **Discovery.** `SkillManager.discover` scans paths in order; the first name wins. Dependency cycles are pruned rather than failing discovery.
- **Loading.** All skills appear as a catalogue in the system prompt. Bodies load on invocation through `SkillTool`.
- **Execution.** `SkillExecutor` runs `skill.toml` steps through a tool executor and checks declared capabilities. Instruction-only skills are returned as text.
- **Installation.** Hermes, OpenClaw and GitHub resolvers `git clone` entire repositories into a cache. Scripts are skipped unless `--with-scripts`.
- **Security.** Trust tiers: bundled, workspace, indexed (signed), unreviewed. Dangerous capabilities are `shell:execute`, `network:listen` and `filesystem:write`. The importer scans for injection and secrets and refuses symlinked `SKILL.md`.
- **Benchmarking.** Conditions × seeds × tasks on PinchBench, with an LLM judge; mean and standard deviation of pass rate, tokens and runtime.
- **Evolution.** Tool-sequence mining (length 2 to 4, frequency at least 3). DSPy/GEPA write description overlays.
- **Weaknesses.** The full catalogue is always in the prompt. Cloning whole repositories is heavy. Overlay descriptions change behaviour without a visible skill change. Signing infrastructure is required for the indexed tier.

### OpenUltron

Inspected: NOTICE, `pyproject.toml`, README, a file-by-file diff of skill-related modules against OpenJarvis, and the user guide page https://codewithnitish01.github.io/OpenUltron/user-guide/skills/.

- **Verified.** 95 skill-related files are identical to OpenJarvis after renaming the package. The guide still documents `~/.openjarvis/` paths and `skill:cli`.
- **Verified regressions.** The importer drops the injection scanner and the symlink refusal; `skill_manage.py` drops Windows path checks.
- **Conclusion.** Use OpenJarvis as the reference, not OpenUltron.

### ModelScope Ultron

Inspected: `ultron/services/skill/{skill_retriever,skill_catalog,skill_cluster,skill_evolution,taxonomy}.py`, `ultron/core/{db_skill,embeddings}.py`, `ultron/config.py`, `pyproject.toml`.

- **Storage.** SQLite rows with slug, version, owner, parent version, source type and embedding.
- **Search.** Cosine similarity over every skill embedding, with optional LLM query expansion. No lexical stage.
- **Taxonomy.** About 35 fixed categories; LLM assignment constrained to the list, with a keyword fallback.
- **Evolution.** Centroid clustering at cosine 0.75; crystallisation at 5 members; quality, faithfulness and "publish only if better" gates; full evolution log. Verification is skipped, and passes, when no LLM is configured.
- **Dependencies.** Optional DashScope and sentence-transformers.
- **Weaknesses.** Requires embeddings and benefits from a hosted model. Evolution without an LLM loses its faithfulness gate.

### Skill Router (`qiusheng182/skill-router`)

Inspected: `SKILL.md`, `scripts/{scan-skills.ps1,token_budget.py,apply_candidate.py,practice_runner.py}`, file listing of `scripts/` and `references/`.

- **Verified.** No LICENSE file exists in the repository. Only README mentions of "license" concern bypass tooling, not the project's own licence.
- **Approach.** A priority skill that tells the agent to clarify the task, detect the active provider, scan only that provider's roots (`scan-skills.ps1` knows Claude, OpenCode, Codex, Cursor, Gemini and Windsurf paths), shortlist, and ask the user when confidence is below 0.9.
- **Context control.** `token_budget.py` sets `disable-model-invocation` in other skills' frontmatter so only the router stays visible. `skill_context.py` builds a query-scoped section pack under a token budget.
- **Lifecycle.** Learning and experience stores, practice suites that compare versions, candidate validation, and apply with snapshot and path containment (`ensure_within_skill`). Default policy is propose-only.
- **Strengths.** Provider-aware roots, a clarification gate, approval-gated edits, version comparison.
- **Weaknesses.** Routing is prompt instructions executed by the agent, so it costs a model turn and is not deterministic. Rewriting frontmatter of installed skills mutates third-party files. No licence.

### Vercel Skills CLI

Inspected: `LICENSE`, `src/sources/{git,wellknown,skills-sh}.ts`, `src/lock/local.ts`, `src/security/audit.ts`.

- **Verified.** MIT, Copyright 2026 Vercel, Inc. TypeScript.
- **Sources.** Git repositories (via `simple-git`, with protocol restrictions and submodule controls), skills.sh, and RFC 8615 well-known indexes at `/.well-known/agent-skills` and `/.well-known/skills`.
- **Lockfile.** `skills-lock.json` v2 records source, ref, commit, version and a SHA-256 of installed files; entries are timestamp-free so branches merge cleanly.
- **Security.** Delegates risk assessment to skills.sh partner audits (Agent Trust Hub, Socket, Snyk) over the network.
- **Weakness for Infaix.** Installation clones repositories. Remote audit needs a network service. No routing.

### Vercel Agent Skills

Inspected: every `skills/*/SKILL.md` frontmatter, repository root listing.

- **Verified.** No repository-level licence file. Four skills declare `license: MIT` in frontmatter. Five declare no licence: `deploy-to-vercel`, `vercel-cli-with-tokens`, `vercel-optimize`, `web-design-guidelines`, `writing-guidelines`.
- **Format.** Spec frontmatter plus `metadata.author` and `metadata.version`.

### Superpowers

Inspected: `LICENSE`, `.opencode/plugins/superpowers.js`, `skills/test-driven-development/SKILL.md`, plugin directory listing.

- **Verified.** MIT. 15 skills. Plugin manifests exist for many hosts, including `.opencode`, `.claude-plugin`, `.codex-plugin`, `.cursor-plugin` and `.hermes-plugin`.
- **OpenCode plugin.** Dual V1/V2, no dependencies. Registers the skills directory and injects bootstrap context on session hooks.
- **Weakness for Infaix.** Skills are a fixed methodology set. Bootstrap injection adds context on every request.

### Anthropic Skills

Inspected: each skill's `LICENSE.txt`, `THIRD_PARTY_NOTICES.md`, repository root.

- **Verified.** No repository-level licence. 19 skills carry Apache-2.0 text. `doc-coauthoring` has only `SKILL.md` and no licence file. Third-party notices list BSD-2-Clause components bundled inside skills (for example imageio).
- **Implication.** Licence must be resolved per skill, and bundled components can carry separate notices.

### Hermes Agent

Inspected: `LICENSE` (MIT, Copyright 2025 Nous Research, via the GitHub API), sparse checkout of `skills/`.

- **Verified.** 43 `SKILL.md` files under `skills/<category>/<skill>/`. Frontmatter extends the spec with `version`, `author`, `license`, `platforms`, `metadata.hermes.tags`, `related_skills` and `prerequisites`.
- **Inspected on the follow-up pass:** `agent/skill_utils.py`, `agent/skill_preprocessing.py`. Skills are filtered by `platforms`, environment and app availability. A `skills.disabled` list, plus per-platform disabled lists, hides skills. Skill text can contain `${HERMES_SKILL_DIR}` tokens and inline shell snippets written as `` !`command` ``. `run_inline_shell` executes those snippets with `bash -c` when the skill is loaded, unless the host refuses the `skill_inline_shell` feature. Output is capped at 4,000 characters.
- **Security implication.** Loading a skill can run shell commands before the agent or user has reviewed them. Infaix must never expand skill text into commands (see the security model).
- **Not inspected.** `agent/skill_commands.py` (1,074 lines) and `agent/skill_bundles.py`.

### OpenClaw

Inspected: `openclaw/agent-skills` `LICENSE` (MIT), `skills/*/SKILL.md` listing.

- **Verified.** 10 skills in a flat `skills/<skill>/SKILL.md` layout, not the `skills/<owner>/<skill>/` layout OpenJarvis's resolver expects.
- See "OpenClaw runtime" below for the runtime inspection.

### Earlier inspection: bertrandmbanwi/Jarvis

Inspected on 2026-12-19: `jarvis/core/skills.py`, `jarvis/core/permissions.py`, `LICENSE` (MIT). Names and descriptions go into the prompt; `use_skill` loads bodies on demand; scripts are never executed; tools carry risk levels and confirmation flags. Documented in `docs/research-skill-ecosystems.md`.

### OpenClaw runtime

Inspected: `openclaw/openclaw` at `a11f4cf53` (MIT), files `src/agents/embedded-agent-runner/skills-prompt.ts`, `src/agents/harness/host-skills.ts`, `src/agents/installed-skill-catalog.ts`, and the pin shape in `src/agents/harness/host-capability.skill-pins.test.ts`.

- **Verified.** Skill entries are resolved per run from a snapshot, with sandbox-aware workspace mapping. Host skill libraries are selected explicitly. A pin is `{ skillId, revision, name, ownerProfileId }`, which ties a skill revision to an owner profile.
- **Verified.** Instruction bodies are capped at 256 KiB and a prompt lists at most 1,024 skills.
- **Not inspected.** The rest of `src/skills/`, including eligibility and snapshot code.
- **Not inspected.** `VoltAgent/awesome-openclaw-skills` (MIT), a third-party list.

### Orchestration frameworks

These were checked for identity through the GitHub API. LangGraph and CrewAI were cloned; Microsoft Agent Framework was identified only.

- **LangGraph** (`langchain-ai/langgraph`, `a17c5dc`, MIT). Inspected `libs/langgraph/langgraph/graph/state.py`. `StateGraph` nodes read and write shared state, reducers merge values written by parallel nodes, `add_conditional_edges` routes on state, and `compile(interrupt_before=...)` supports pausing for review. This is a general graph runtime with a Python dependency tree, not a skill system.
- **CrewAI** (`crewAIInc/crewAI`, `a991e3c`, MIT per the licence file, though the GitHub API reported NOASSERTION). Inspected `lib/crewai/src/crewai/process.py`: processes are `sequential` or `hierarchical`. The package also contains flow, memory, MCP and knowledge modules, which were not inspected.
- **Microsoft Agent Framework** (`microsoft/agent-framework`, MIT). Identified only; source not inspected.

## Not examined

Execution-trace analysis systems beyond OpenJarvis traces and Ultron memories. SkillClaw (`AMAP-ML/SkillClaw`, MIT), which Ultron's evolution code cites for its verification and publication gates, was identified but not inspected. Microsoft Agent Framework source. These remain open questions rather than assumed capabilities.

## Infaix Skills today

| Area | Present | Gap against the target |
|---|---|---|
| Format | `SKILL.md` plus `skill.json` sidecar, validated by `validateSkillMeta` | `skill.json` duplicates fields that the spec allows in `metadata`; Level 0 omits version and trust |
| Storage | JSON index, JSON lockfile, JSONL logs, file cache | No SQLite or FTS5; acceptable at current scale, revisit on measured need |
| Routing | Capability taxonomy, BM25, evaluator, set cover, conflicts, dependencies, "no skill" decision, metadata gates for approved third-party skills | Semantic retrieval is only an optional hook |
| Lifecycle | Quarantine install, approve, pin, update, rollback, fork, export, revocation, project pins | Commit hashes are recorded on new GitHub installs |
| Security | Static scanner, licence allowlist, trust by collection, approval log, symlink refusal, security event log | Scanner remains pattern-based |
| Learning | Feedback, health labels, A/B benchmark, gated evolution, trace import, local runner, skill comparison | Live host benchmarks stay opt-in |
| Integrations | OpenCode plugin plus host install for Cursor, Claude Code, OpenCode and an InfaixCode fallback | Native InfaixCode tool names are unpublished |
| Language and tests | JavaScript, `node:test`, zero runtime dependencies | Brief suggests TypeScript, Vitest, Zod; see ADR 0003 and ADR 0004 |
