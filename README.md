# Infaix Skills

An intelligent skill ecosystem for AI coding agents. Instead of loading every skill into the context window, Infaix Skills discovers, evaluates and routes to the smallest set of skills a task actually needs, and loads their instructions only at execution time. When a task doesn't need a skill, it says so.

- **Registry**: lightweight metadata for 44 official skills and 42 approved third-party skills across 17 categories. New imports still enter quarantine until a human approves them.
- **Discovery**: tiered metadata search across installed skills, local skill folders, a harvested catalogue of external skills, well-known skill indexes, skills.sh and GitHub. External tiers are queried only when local results are weak.
- **Evaluator**: a 10-criterion score. Popularity is never a factor.
- **Router**: metadata-first staged retrieval, set cover, conflict and dependency resolution, context budgets, and a three-way outcome (`ROUTE`, `AMBIGUOUS`, `NO_ROUTE`). Full instructions stay unloaded until execution.
- **Generator**: drafts a new skill only when search and extension both fail, then requires approval.
- **Manager**: install into quarantine, approve, pin, update, roll back, fork and export, with attribution preserved.
- **Execution feedback**: records outcomes and queues poorly performing skills for human review. It never rewrites skills.
- **Workflows**: swarm and loop definitions with mandatory iteration limits and stop conditions. Stages can be skipped when the task does not need them. Simple tasks stay single-agent. Parallel writers can use isolated worktrees, with review before merge.
- **Library**: inventory, provenance, capability coverage, comparison groups and project profiles. Profiles boost ranking and never hide a required skill.
- **Host exposure**: OpenCode plugin plus `host install` for Cursor, Claude Code, OpenCode and a portable InfaixCode fallback. Each host gets only the router skill.

Zero runtime dependencies. Requires Node.js 20 or later.

## Quick start

```bash
npm test                                   # or: npm run check (tests, gold set, validation)
node src/cli.js coverage "Godot C#"
node src/cli.js inventory
node src/cli.js route "add a REST endpoint with integration tests" --inspect
node src/cli.js route "design the UI and UX for a settings page"
node src/cli.js resolve "find a GitHub skill for terratest module testing"
node src/cli.js route "rename this variable"        # -> NO_ROUTE
node src/cli.js host install --host cursor --scope project
node src/cli.js ui
node src/cli.js bench route                        # routing gold set
node src/cli.js search "godot multiplayer" --external never
node src/cli.js load api-design            # level 2: full instructions
npm run bench                              # token benchmark
```

`npm link` exposes the same CLI as `infaix-skills`.

## Health check

```powershell
node src/cli.js doctor
node src/cli.js relock <id>    # show local edits to an installed skill; --yes accepts them
node src/cli.js gaps           # tasks no skill matched
```

Read-only: reports a stale index, metadata errors, installed files that no longer match the lockfile, skills the security scan blocks, and host installs with no CLI path. It exits 1 on errors.

## Token cost

Measured over 35 benchmark tasks (6 of which need no skill), estimating about 4 characters per token:

| Scope | Load everything | Metadata only | Selective (average) |
|---|---|---|---|
| Installed (86 skills) | see `npm run bench` | metadata only | selective |
| Ecosystem (catalogue + installed) | see `npm run bench` | metadata only | selective |

The selective figure is router overhead plus loaded instructions. It does not grow with catalogue size. Approved third-party skills route only when the task matches their metadata. Quarantined imports are not loaded. Run `npm run bench` for the current token counts.

## Search backends

Catalogue search uses BM25 by default. `INFAIX_SEARCH=fts5` narrows candidates with a SQLite FTS5 index first (Node 22.13+ with `node:sqlite`). The index is cached in `.infaix/search-<tier>.db` and rebuilt only when the corpus changes, which cuts a cold catalogue search from about 185 ms to 45 ms. The default, `auto`, switches to FTS5 at 10,000 documents. See [ADR 0002](docs/architecture/adr/0002-storage-json-before-sqlite.md).

## Lazy loading

| Level | Content | When |
|---|---|---|
| L0 | id, name, description, version, trust | discovery |
| L1 | summary, capabilities, dependencies, cost | selection |
| L2 | full `SKILL.md`; references on demand | execution |

Each level's cost is recorded in a `TokenLedger`, and full instructions are loaded at most once per session.

## Security model

- External and generated skills are untrusted until validated. Installs go to `skills/quarantine` by default.
- Discovery, installation and execution are separate steps. A skill is never executed because the router found it relevant.
- Installation scripts are never run. Install hooks, secrets, prompt-injection patterns and dangerous commands are flagged by a static scanner, and a blocking finding forces quarantine.
- Symlinked skill files are refused on index, scan and install. Blocked scans, symlink refusals, refused loads and revocations are written to `.infaix/security.jsonl`.
- Promotion (`approve`) rescans, checks the licence and is logged to `.infaix/approvals.jsonl`.
- Feedback from a single execution never modifies a trusted skill.
- GitHub installs refuse a partial fetch (files over the size or count limits, or a truncated tree) unless `--allow-partial` is passed. For large skills, clone the repository and install the local folder.
- The local UI (`infaix-skills ui`) listens on 127.0.0.1 only and accepts writes only as same-origin JSON requests. It cannot approve into `official`.
- The GitHub token (`GITHUB_TOKEN` or `GH_TOKEN`) is sent only to `https://api.github.com`.

## Layout

```
src/            core, registry, discovery, evaluator, router, generator, manager,
                execution, workflows, security, integrations/opencode, cli.js
registry/       capabilities.json, sources.json, index.json, external-catalog.json,
                inventory.json, provenance.json, relationships.json, profiles.json
skills/         official | third-party | community | experimental | quarantine
workflows/      feature-swarm, test-repair-loop, research-refine-loop, review-improve-loop,
                software-development, bug-fixing, product-development, ui-development,
                security-review, ai-ml-development, game-development, creative-production,
                release-management
.opencode/      project plugin shim and /skills-* commands
bench/          token benchmark and routing task set
tests/          node:test suites
docs/           architecture, external ecosystem, OpenCode integration
```

## Documentation

- [Architecture](docs/architecture.md)
- [External ecosystem and resource classification](docs/external-ecosystem.md)
- [OpenCode integration](docs/opencode.md)
- [Host install](docs/hosts.md)
- [Research on external skill ecosystems](docs/research-skill-ecosystems.md)
- [Repository analysis](docs/research/repository-analysis.md) and [reuse assessment](docs/research/reuse-assessment.md)
- Architecture: [system context](docs/architecture/system-context.md), [containers](docs/architecture/container-architecture.md), [components](docs/architecture/component-architecture.md), [data flow](docs/architecture/data-flow.md), [security model](docs/architecture/security-model.md), [skill lifecycle](docs/architecture/skill-lifecycle.md), [decision records](docs/architecture/adr/)
- [Implementation roadmap](docs/implementation/roadmap.md)
- [Library expansion](docs/research/library-expansion.md)
- [Skill router research](docs/research/skill-router-research.md) and [router design](docs/architecture/skill-router.md)

## Benchmarking, health and evolution

```bash
node src/cli.js feedback --task "add unit tests for the parser" --success --tools read,edit,test
node src/cli.js feedback hook cursor-event.json --host cursor
node src/cli.js health                                   # effective / redundant / outdated / expensive / ...
node src/cli.js bench import runs.json                   # score recorded with/without-skill runs
node src/cli.js bench suite bench/skill-suite.json --runner ./my-runner.mjs --skill api-design
node src/cli.js evolve observe                           # recurring gaps and failing skills
node src/cli.js evolve propose --enable                  # drafts in skills/experimental only
node src/cli.js evolve validate <candidate> && node src/cli.js evolve benchmark <candidate> --runs runs.json
node src/cli.js evolve approve <candidate> --by cedric   # refused unless validated and benchmarked
```

A runner module exports `run({ task, condition, repetition, skill, workdir })` and returns `{ tokens, toolCalls, durationMs, model }`. The benchmark checks the task's expectations itself.

## Licence

MIT, see [LICENSE](LICENSE). Third-party skills under `skills/third-party/` keep their own licences, recorded in each `skill.json`.
