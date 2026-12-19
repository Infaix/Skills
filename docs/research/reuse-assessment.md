# Reuse assessment

Decisions use four labels: **REUSE** (legally and safely reusable directly), **ADAPT** (useful but needs changes), **INSPIRE** (pattern worth implementing independently), **REJECT**.

No component is marked REUSE. Every inspected implementation is Python, PowerShell or a TypeScript application with its own dependencies, while Infaix Skills is a zero-dependency Node.js library. Copying code would also import those runtimes. Permissive licences would allow reuse with notices, but compatibility rules it out. No third-party code is present in this repository, so no third-party notices are required today.

Licences were checked from licence files or, where noted, the GitHub API. "Unverified" means no licence file was found.

| Project | Component | Existing approach | Proposed Infaix approach | Decision | Licence |
|---|---|---|---|---|---|
| Agent Skills spec | `SKILL.md` format and progressive disclosure | Frontmatter plus body; metadata, instructions, resources loaded in stages | Keep `SKILL.md` spec-compliant; Infaix fields in `metadata` or sidecar | ADAPT (format, not code) | Spec text: licence not verified |
| OpenJarvis | SkillManager precedence and cycle pruning | First path wins; cyclic skills dropped | Keep per-collection precedence; report cycles and drop only the cyclic edge | INSPIRE | Apache-2.0 |
| OpenJarvis | Trust tiers and capability declarations | bundled, workspace, indexed, unreviewed; declared capabilities enforced at execution | Map to Built-in, Verified, Community, Experimental, Quarantined; capability declarations advisory because Infaix does not execute tools | INSPIRE | Apache-2.0 |
| OpenJarvis | Importer checks | Injection and secret scan, refuse symlinks, skip scripts by default | Keep the existing scanner; add symlink refusal on import | INSPIRE | Apache-2.0 |
| OpenJarvis | Source resolvers | Full `git clone` of Hermes, OpenClaw, GitHub | Ranged metadata reads; fetch files only on approved install | REJECT (clone strategy) | Apache-2.0 |
| OpenJarvis | Benchmark sweep | Conditions × seeds × tasks, LLM judge | Already implemented with deterministic checks and a user-supplied runner | INSPIRE (done) | Apache-2.0 |
| OpenJarvis | Trace mining | Tool subsequences by frequency and outcome | Review signal only; never auto-creates skills | INSPIRE (done) | Apache-2.0 |
| OpenJarvis | DSPy/GEPA overlays | Model-optimised descriptions applied at load | Improvement forks reviewed by a human | REJECT | Apache-2.0 |
| OpenUltron | Skill modules | Renamed OpenJarvis with weaker import checks | None | REJECT | Apache-2.0 plus NOTICE |
| ModelScope Ultron | Evolution gates | Evidence threshold, structure checks, publish only if better, history | Already implemented without the LLM dependency | INSPIRE (done) | Apache-2.0 |
| ModelScope Ultron | Embedding retrieval | Linear cosine scan over all skills | Optional semantic hook after lexical search; embeddings only if measured need | INSPIRE | Apache-2.0 |
| ModelScope Ultron | SQLite skill store with provenance columns | Slug, version, owner, parent version, source type | Provenance already in lockfile; SQLite deferred (ADR 0002) | INSPIRE | Apache-2.0 |
| Skill Router | Provider root detection | Known skill roots per host, env overrides | Add host roots to `registry/sources.json` with the same idea | INSPIRE | Unverified: no LICENSE file; do not copy |
| Skill Router | Clarification gate | Ask before routing when the task is unclear | Router returns `clarify` when no capability and no clear deliverable | INSPIRE | Unverified |
| Skill Router | Hide other skills via frontmatter edits | Writes `disable-model-invocation` into installed skills | Never modify third-party skill files; control exposure through the adapter | REJECT | Unverified |
| Skill Router | Query-scoped section packs | Load selected sections under a token budget | Later: section-level Level 2 loading, implemented independently | INSPIRE | Unverified |
| Skill Router | Snapshot, contain, approve before applying edits | Candidate changes confined to the skill folder | Manager already backs up and requires approval | INSPIRE | Unverified |
| Vercel Skills CLI | Lockfile with commit and content hash | `skills-lock.json` v2 | Existing `.infaix/infaix.lock.json` already records source, ref and hash; add commit where missing | INSPIRE | MIT |
| Vercel Skills CLI | Well-known registry discovery | `/.well-known/agent-skills/index.json` | Add as a discovery tier after skills.sh | INSPIRE | MIT |
| Vercel Skills CLI | Remote partner audits | Network calls to skills.sh audit API | Keep local static scanning; remote audit optional and off by default | REJECT as default | MIT |
| Vercel Agent Skills | Skill content | Spec-compliant skills | Catalogue metadata only; install requires licence acceptance per skill | ADAPT (content, per skill) | Mixed: 4 MIT, 5 undeclared, no repo licence |
| Superpowers | Dual V1/V2 OpenCode plugin | Registers a skills directory, injects bootstrap context | Keep the existing plugin that registers only the router skill | INSPIRE | MIT |
| Anthropic Skills | Skill content | Spec-compliant skills, bundled third-party code | Per-skill licence check; preserve bundled notices on export | ADAPT (content, per skill) | Mixed: 19 Apache-2.0, `doc-coauthoring` undeclared |
| Hermes | Skill metadata extensions | `platforms`, `prerequisites`, `related_skills` | Map `platforms` to compatibility; treat `related_skills` as non-binding hints | INSPIRE | MIT (repository); per-skill `license` field present |
| OpenClaw | `openclaw/agent-skills` content | Flat `skills/<skill>/` | Catalogue through the GitHub reader after licence check | ADAPT (content) | MIT |
| OpenClaw | Resolver layout in OpenJarvis | `skills/<owner>/<skill>/` | Do not rely on it; the layout differs from the current repository | REJECT | n/a |
| Jarvis (bertrandmbanwi) | On-demand load, no script execution, confined reference reads | `use_skill`, `read_skill_file` | Already implemented in the loader | INSPIRE (done) | MIT |
| Hermes | Platform, environment and disabled-skill filters | Skills hidden by OS, environment or config | Compatibility filtering already uses platforms; add a user disable list | INSPIRE | MIT |
| Hermes | Inline shell expansion in skill text | `` !`command` `` runs with `bash -c` when the skill loads | Never execute anything while loading a skill | REJECT | MIT |
| OpenClaw runtime | Skill pins with revision and owner profile | `{ skillId, revision, name, ownerProfileId }` | Project profiles pin skill id and version | INSPIRE | MIT |
| LangGraph | Conditional edges, reducers, interrupts before nodes | Compiled state graph | Workflow plans keep stages, merge gates and stop conditions; no graph runtime dependency | INSPIRE | MIT |
| CrewAI | Sequential and hierarchical processes | Process enum on a crew | Sequential, parallel and hybrid workflow modes already planned | INSPIRE | MIT (licence file) |
| Jarvis (bertrandmbanwi) | Full catalogue in every prompt | All descriptions always loaded | Router exposes one entry skill | REJECT | MIT |

## Attribution rules if code is reused later

- **Apache-2.0** (OpenJarvis, OpenUltron, ModelScope Ultron, Apache-licensed Anthropic skills): include the licence, retain copyright notices, and for OpenUltron retain its NOTICE. Mark modified files.
- **MIT** (Vercel Skills CLI, Superpowers, Hermes, OpenClaw agent-skills, Jarvis): retain the copyright and permission notice.
- **Undeclared** (Skill Router, five Vercel skills, `doc-coauthoring`): treat as all rights reserved. Do not copy or redistribute; metadata-only discovery remains possible.
- **Bundled components** inside a skill keep their own notices. Export already writes `ATTRIBUTION.md`; it should also copy any `THIRD_PARTY_NOTICES` file found in the skill.

## Unresolved

- The licence of the Agent Skills specification text.
- Per-skill licences for Hermes skills other than the one sampled (`apple-notes` declares MIT).
- Transitive licences of the Vercel CLI dependency tree, relevant only if its code were ever reused.
