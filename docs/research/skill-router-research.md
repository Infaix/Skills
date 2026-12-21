# Skill router research and reuse decisions

Research date: 2026-12-19. Sources are the public READMEs, licence files, and, for SkillRouter, the paper abstract and evaluation protocol. No third-party code was copied. Infaix Skills remains a zero-dependency Node.js library, so Python, Rust, C++ and model runtimes were treated as design references only.

`eejd/py-skill-router` publishes the same SkillRouter README as `zhengyanzhao1997/SkillRouter`. It is recorded as a mirror, not as an independent design.

## Existing router audit

| Area | Status | Evidence |
|---|---|---|
| Routing logic | Present | Capability extraction, installed-tier search, evaluation, set cover, conflicts, dependencies, phase plan |
| Skill valuator | Present | Ten weighted criteria; popularity is not scored |
| Discovery | Present | Installed, local, catalogue, skills.sh, GitHub; external tiers only when local results are weak |
| Metadata | Partial, now extended | Index already stored id, name, description, category, capabilities, trust, version, source, token estimates. Aliases, keywords, triggers, negative triggers, fingerprints and quality estimates are now generated |
| Registry | Present | Level 0/1/2; bodies load only on explicit load |
| Search | Present | In-memory field-weighted BM25 with a WeakMap index cache |
| SQLite / FTS5 | Optional, not default | `node:sqlite` FTS5 works on this Node 24 runtime. Catalogue BM25 is faster than the FTS5 candidate pass, so BM25 stays the default |
| Embeddings | Hook only | Semantic ranking runs only when a caller supplies a hook and lexical coverage is poor |
| Loader | Present | Quarantine and revoked skills cannot be loaded; scripts are not executed |
| Generator | Present | Generation is suggested only after discovery finds nothing suitable |
| Evaluation | Present | Skill evaluator and with/without-skill benchmark. Routing metrics are now separate |
| Caching | Partial, now extended | HTTP cache and BM25 WeakMap existed. Route cache, discovery cache, fingerprints and incremental index reuse are now present |
| OpenCode | Present | Plugin calls the same router; the router does not import OpenCode |

Nothing in the audit justified a second registry, a second evaluator, or a second loader.

## Repository comparison

| Project | What it actually does | Useful idea | Decision | Licence |
|---|---|---|---|---|
| zhengyanzhao1997/SkillRouter | Retrieve-and-rerank over ~80K skills with 0.6B encoder and 0.6B reranker. Finding: metadata alone is not enough when skills overlap; full skill text is the decisive rerank signal. Hit@1 74% on 75 queries | Bounded body inspection after a metadata shortlist | INSPIRE the shortlist-then-inspect stage. REJECT mandatory models | MIT |
| eejd/py-skill-router | Mirror of SkillRouter | None beyond the original | REJECT as a separate source | MIT |
| changchangidea-oss/SkillRadar | Offline registry, static safety gate, top-3 routing, technology-specific evidence, popularity separated from trust | Safety gate before recommendation; explainable match evidence; do not fill a gap with an unrelated skill | INSPIRE | MIT |
| coderdoctor97/Skill-Router | Deterministic router with `route` / `ambiguous` / `no_route`, `use_when` / `not_when`, fingerprint cache, gold benchmark | Three-way decision, negative boundaries, fingerprint invalidation | INSPIRE | MIT |
| Mane087/skill-router | Deterministic MCP ranker over local skill catalogues; reasons attached to each hit; MCP adapter separate from ranking | Explainable deterministic ranking; keep the host adapter outside the ranker | INSPIRE. REJECT the MCP server as a required process | MIT |
| AshwinUgale/toolpicker | BM25 + optional embeddings, RRF, token-budget packing | Hybrid retrieval and budget packing | INSPIRE | MIT |
| williamliu-ai/fidx | Local SQLite FTS5 + vectors, RRF, no LLM in the query path | One-file hybrid index | INSPIRE. Do not vendor the Python/ONNX stack | MIT + AI attribution |
| skilld-dev/retriv | JS hybrid search, RRF, code-aware tokenisation | RRF and identifier tokenisation | INSPIRE. REJECT as a dependency | Check upstream; README badge points at harlan-zw/retriv |
| ashray-00/sqlite-hybrid-search | C++ FTS5 + HNSW, RRF k=60, explained scores | Rank fusion and an explained score trail | INSPIRE. REJECT native bindings | MIT |
| aurelio-labs/semantic-router | Embedding routes with calibrated confidence | Confidence is separate from the decision | INSPIRE. REJECT paid or mandatory embedding routes | MIT |
| AgentParadise/semrouter | File-based embedding classifier; risk policy stays outside the router | Keep routing confidence separate from security approval | INSPIRE | Check crate licence before any future reuse |
| agentskills/agentskills | `SKILL.md` progressive disclosure | Discovery, activation, execution | ADAPT, already the Infaix L0/L1/L2 model | Apache-2.0 |
| numman-ali/openskills | Universal skill loader | Loader, not a router | INSPIRE the loader boundary already present | Apache-2.0 |
| FrancyJGLisboa/agent-skills-platform | Skill authoring and governed marketplace | Lifecycle, not routing | REJECT as a router component | MIT |
| imMamdouhaboammar/agent-skill-observatory | Discovery, spec validation, static audit, explainable scoring | Explainable catalogue scoring | INSPIRE | Apache-2.0 |
| vercel-labs/skills | Installer CLI for skills.sh | Installation, not routing | INSPIRE lockfile/provenance already used elsewhere | MIT |
| affaan-m/everything-claude-code | Large skill and agent collection | Catalogue content already inventoried; not a router | ADAPT content only through the existing quarantine path | Previously reviewed; do not relicense |
| tsvelovskiysv/claude-skill-router | Semantic catalogue router, MMR diversity, trust rating, on-demand fetch | Diversity so near-duplicate skills are not all loaded | INSPIRE overlap suppression. REJECT embeddings as the default | MIT |
| qiusheng182/skill-router | Clarification gate, smallest skill chain, context packs | Ask when the task is underspecified; load the smallest chain | INSPIRE | Earlier review found no licence file; do not copy |

Additional repositories were considered only where they changed a decision. SkillsBench and the SkillRouter evaluation protocol informed the gold-set metrics. They are benchmarks, not runtime dependencies.

## What was reused, adapted, or left out

- Reused inside Infaix: capability taxonomy, BM25, evaluator, set cover, trust gates, lazy loader, tiered discovery.
- Adapted: routing metadata, negative triggers, three-way outcomes, bounded body overlap, RRF when a semantic hook returns results, optional FTS5 candidate narrowing, route and discovery caches, gold routing metrics, inspector fields.
- Left out: mandatory local models, background index services, paid embedding APIs, reading every `SKILL.md` during candidate discovery, and treating a similarity score as permission to load or execute a skill.

## Measurement that decided storage

Before this change, in-memory BM25 over 2,662 catalogue skills averaged 6.84 ms, and a full route over the 35-task suite averaged 10.38 ms. After the change, catalogue BM25 averaged 15.73 ms and the FTS5 candidate pass averaged 27.14 ms on the same machine. The 41-task gold set scored 41/41, with Recall@3 1.0, MRR 0.988, no-route accuracy 1.0, ambiguity accuracy 1.0, mean context 672 tokens, 26.44 ms average route latency, and zero LLM calls. ADR 0002 still holds: JSON plus BM25 remains the default until the catalogue is much larger or queries become slow. FTS5 is available behind `INFAIX_SEARCH=fts5` when `node:sqlite` exists.
