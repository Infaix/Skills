# Research: external skill ecosystems

Source inspection on 2026-12-19 of shallow clones. No code was copied into this repository. All four projects are Python applications, while Infaix Skills is a zero-dependency Node.js library, so direct reuse would mean importing a whole runtime. The useful parts are algorithms and policies, reimplemented here and credited below.

| Project | Commit | Licence | Runtime and notable dependencies | What it is |
|---|---|---|---|---|
| [modelscope/ultron](https://github.com/modelscope/ultron) | `c6bdc73` | Apache-2.0 | Python; optional DashScope and sentence-transformers; SQLite storage | Shared memory, skill and harness hub |
| [open-jarvis/OpenJarvis](https://github.com/open-jarvis/OpenJarvis) | `4faf0f1` | Apache-2.0 | Python plus Rust; large dependency set | Local-first personal AI runtime |
| [bertrandmbanwi/Jarvis](https://github.com/bertrandmbanwi/Jarvis) | `d17d396` | MIT | Python; voice, browser and desktop automation | Single-user assistant with 109+ tools |
| [codewithnitish01/OpenUltron](https://github.com/codewithnitish01/OpenUltron) | `997ff41` | Apache-2.0, with NOTICE naming OpenJarvis | Same package metadata as OpenJarvis (`name = "OpenJarvis"`) | Derivative of OpenJarvis |

**OpenUltron is a fork of OpenJarvis.** Across `skills/`, `learning/`, `evals/`, `traces/` and `tools/`, 95 skill-related files are identical to OpenJarvis once the package name is substituted. The remaining differences are renames, plus two regressions relevant here: the importer no longer runs `InjectionScanner` or refuses a symlinked `SKILL.md`, and `tools/skill_manage.py` drops the Windows path and reserved-name checks. Findings below therefore apply to both, and OpenJarvis is the safer reference.

## Findings by topic

### modelscope/ultron

- **SkillHub and storage.** Skills live in SQLite with `slug`, `version`, `owner_id`, `parent_version`, `source_type`, categories and an embedding. Retrieval hydrates metadata only, never bodies or scripts. This matches our Level 0/1 split.
- **Semantic search** (`skill_retriever.py`). Embeds the query, optionally expands it through an LLM intent analyser, and scores every skill by cosine similarity with a linear scan. There is no lexical stage first.
- **Taxonomy** (`taxonomy.py`, `skill_catalog.py`). A fixed list of about 35 category slugs with keyword maps. Categories are assigned by an LLM constrained to the slug list, falling back to keyword hit counts, returning 1 to 3 labels.
- **Knowledge-to-skill generation and evolution** (`skill_cluster.py`, `skill_evolution.py`). Memories are assigned to the nearest cluster centroid above cosine 0.75. At 5 members a cluster is "crystallised" by an LLM. Gates: at least 150 tokens, at least 2 of 3 structure checks (steps, trigger words, failure handling), and LLM faithfulness of at least 0.8 with no contradiction. Re-crystallisation happens after 3 new members and publishes only when a structure score beats the previous version. Every attempt is logged with old and new scores. Without an LLM, verification is skipped and passes.
- **Provenance.** `owner_id`, `source_type`, `parent_version`, `cluster_id` and `evolution_count` are stored per version.

### OpenJarvis

- **SkillManager** (`skills/manager.py`). Scans paths in precedence order, first name wins, validates the dependency graph and drops skills in cycles instead of failing discovery, then applies optimisation overlays.
- **Discovery and installation.** Sources resolve a skill to a local path; the importer parses, translates tool names, and scans for injection and secrets. OpenJarvis refuses symlinked `SKILL.md` files.
- **Hermes and OpenClaw importers** (`skills/sources/`). Both `git clone` the whole upstream repository into a cache, then walk `skills/<category>/<skill>/SKILL.md` (Hermes) or `skills/<owner>/<skill>/SKILL.md` (OpenClaw).
- **Optimisation** (`learning/agents/skill_optimizer.py`, `skills/overlay.py`). Traces are bucketed by skill; a skill needs at least 20 traces. DSPy or GEPA produces a rewritten description and few-shot examples, written to a sidecar `optimized.toml` that overrides the skill at load time.
- **Trace analysis** (`learning/agents/skill_discovery.py`). Mines tool-call subsequences of length 2 to 4 that appear at least 3 times with average outcome of at least 0.5.
- **Benchmarking** (`evals/skill_benchmark.py`). A sweep over 4 conditions (`no_skills`, `skills_on`, DSPy-optimised, GEPA-optimised), several seeds and a task set. It reports mean and standard deviation of pass rate, per-task results, tokens, runtime and invocation counts, and deltas between conditions. Scoring uses an LLM judge.
- **Trust tiers** (`skills/security.py`). bundled, workspace, indexed (signed and listed) and unreviewed, plus a list of dangerous capabilities.

### bertrandmbanwi/Jarvis

- **Catalogue and loading** (`jarvis/core/skills.py`, 128 lines). Two skill folders, the user's copy winning on a name clash. Only names and descriptions enter the prompt, and the block is stable so it caches. `use_skill` loads the body on demand, capped at 20,000 characters, and lists reference files; `read_skill_file` is confined to the skill folder. Bundled scripts are never executed. The catalogue is re-read only when a file's modification time changes.
- **Override priority.** User skills override bundled skills by name.
- **Permissions** (`permissions.py`). Every tool declares capabilities, a risk level and whether it requires confirmation. This governs tools, not skills.
- **Token cost.** The whole catalogue's descriptions go into every prompt. There is no routing, so cost grows linearly with the catalogue.

### OpenUltron

Adds a voice assistant and a desktop "Pilot" mode on top of OpenJarvis. It contains no skill-system changes beyond the rename and the removed checks noted above.

## Classification

| Idea | Decision | Where it landed |
|---|---|---|
| Metadata-only retrieval, bodies loaded on demand | Already implemented; confirmed by Ultron and Jarvis | Registry levels L0 to L2 |
| On-demand load that never executes bundled scripts, reference reads confined to the skill folder | Adapted | `src/execution/loader.js`; quarantine is refused outright |
| User copy overrides bundled copy | Adapted as collection precedence | Registry trust by collection |
| First-seen precedence and dropping dependency cycles instead of failing | Architectural inspiration | Manager and router already resolve per skill |
| Trust tiers from provenance and signatures | Adapted earlier as collections; signature verification is a possible future addition | `src/core/schema.js` |
| Evolution gates: minimum evidence, structure checks, publish only if better, full history | Adapted without the LLM dependency; verification that is skipped never counts as a pass | `src/evolution/evolution.js` |
| Threshold clustering of related records | Adapted with token Jaccard instead of embeddings, so no model is required | `clusterExecutions` |
| Tool-sequence mining | Adapted as a review signal only; a sequence never becomes a skill automatically | `evolve observe` |
| Provenance fields (`parent_version`, `source_type`) | Adapted earlier | Lockfile, `forkedFrom`, `evolution` block in candidate `skill.json` |
| Condition × repetition × task benchmark with mean, spread and deltas | Adapted; deterministic checks replace the LLM judge, and imported runs are supported | `src/benchmark/benchmark.js` |
| Sidecar overlays that rewrite a skill's description at load time | Architectural inspiration only. Silent rewrites of trusted skills are not allowed, so optimisations become reviewable forks | Evolution improvement forks |
| Fixed taxonomy with LLM or keyword category assignment | Implemented independently earlier (capability taxonomy); keyword-count assignment is weaker than our weighted capabilities | `registry/capabilities.json` |
| Embedding every skill and scanning linearly | Rejected for now: needs a model or an embedding dependency, and BM25 over metadata is sufficient. A semantic hook remains available as a last resort | `DiscoveryEngine` |
| `git clone` of whole upstream repositories to import skills | Rejected: conflicts with metadata-first discovery and no full downloads. Hermes and OpenClaw layouts can be added later through the existing ranged GitHub reader | none |
| DSPy/GEPA optimisation | Rejected: heavy Python dependencies and model calls; out of scope for a zero-dependency library | none |
| Loading every skill description into each prompt (Jarvis) | Rejected: measured at about 35K tokens for the 587-skill ecosystem versus about 650 with routing | benchmark |
| Per-tool permission and confirmation (Jarvis) | Out of scope: the host agent owns tool permissions | none |

## Licence and attribution

Nothing from these repositories is vendored, so no licence text needs to be carried. If code is ever adapted directly, Apache-2.0 sources require keeping the licence, the copyright notice and, for OpenUltron, its NOTICE; MIT sources require keeping the copyright and permission notice. Algorithms described here are credited to their projects.
