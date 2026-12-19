# Infaix Skills

An intelligent skill ecosystem for AI coding agents. Instead of loading every skill into the context window, Infaix Skills discovers, evaluates and routes to the smallest set of skills a task actually needs, and loads their instructions only at execution time. When a task doesn't need a skill, it says so.

- **Registry**: lightweight metadata for 44 official skills across 17 categories.
- **Discovery**: tiered metadata search across installed skills, local skill folders, a harvested catalogue of 543 external skills, skills.sh and GitHub. External tiers are queried only when local results are weak.
- **Evaluator**: a 10-criterion score. Popularity is never a factor.
- **Router**: capability extraction, set cover, conflict and dependency resolution, and phase-ordered plans (single, parallel, sequential or hybrid), including a "no skill needed" decision.
- **Generator**: drafts a new skill only when search and extension both fail, then requires approval.
- **Manager**: install into quarantine, approve, pin, update, roll back, fork and export, with attribution preserved.
- **Execution feedback**: records outcomes and queues poorly performing skills for human review. It never rewrites skills.
- **Workflows**: swarm and loop definitions with mandatory iteration limits and stop conditions.
- **OpenCode integration**: a native V2 plugin with a V1 fallback.

Zero runtime dependencies. Requires Node.js 20 or later.

## Quick start

```bash
npm test                                   # 60 tests
node src/cli.js route "add a REST endpoint with integration tests"
node src/cli.js route "rename this variable"        # -> no skill needed
node src/cli.js search "godot multiplayer" --external never
node src/cli.js load api-design            # level 2: full instructions
npm run bench                              # token benchmark
```

`npm link` exposes the same CLI as `infaix-skills`.

## Token cost

Measured over 35 benchmark tasks (6 of which need no skill), estimating about 4 characters per token:

| Scope | Load everything | Metadata only | Selective (average) |
|---|---|---|---|
| Installed (44 skills) | 17,800 | 2,382 | 654 |
| Ecosystem (587 skills) | 1,307,679 | 35,242 | 654 |

The selective figure is router overhead (274 tokens) plus loaded instructions (380). It doesn't grow with the size of the catalogue: savings against loading everything are 96.3% for the installed set and 99.95% for the full ecosystem.

## Lazy loading

| Level | Content | When |
|---|---|---|
| L0 | id, name, one-line description | discovery |
| L1 | summary, capabilities, dependencies, cost | selection |
| L2 | full `SKILL.md`; references on demand | execution |

Each level's cost is recorded in a `TokenLedger`, and full instructions are loaded at most once per session.

## Security model

- External and generated skills are untrusted until validated. Installs go to `skills/quarantine` by default.
- Discovery, installation and execution are separate steps. A skill is never executed because the router found it relevant.
- Installation scripts are never run. Install hooks, secrets, prompt-injection patterns and dangerous commands are flagged by a static scanner, and a blocking finding forces quarantine.
- Promotion (`approve`) rescans, checks the licence and is logged to `.infaix/approvals.jsonl`.
- Feedback from a single execution never modifies a trusted skill.

## Layout

```
src/            core, registry, discovery, evaluator, router, generator, manager,
                execution, workflows, security, integrations/opencode, cli.js
registry/       capabilities.json, sources.json, index.json, external-catalog.json
skills/         official | third-party | community | experimental | quarantine
workflows/      feature-swarm, test-repair-loop, research-refine-loop, review-improve-loop
.opencode/      project plugin shim and /skills-* commands
bench/          token benchmark and routing task set
tests/          node:test suites
docs/           architecture, external ecosystem, OpenCode integration
```

## Documentation

- [Architecture](docs/architecture.md)
- [External ecosystem and resource classification](docs/external-ecosystem.md)
- [OpenCode integration](docs/opencode.md)
- [Research on external skill ecosystems](docs/research-skill-ecosystems.md)
- [Repository analysis](docs/research/repository-analysis.md) and [reuse assessment](docs/research/reuse-assessment.md)
- Architecture: [system context](docs/architecture/system-context.md), [containers](docs/architecture/container-architecture.md), [components](docs/architecture/component-architecture.md), [data flow](docs/architecture/data-flow.md), [security model](docs/architecture/security-model.md), [skill lifecycle](docs/architecture/skill-lifecycle.md), [decision records](docs/architecture/adr/)
- [Implementation roadmap](docs/implementation/roadmap.md)

## Benchmarking, health and evolution

```bash
node src/cli.js feedback --task "add unit tests for the parser" --success --tools read,edit,test
node src/cli.js health                                   # effective / redundant / outdated / expensive / ...
node src/cli.js bench import runs.json                   # score recorded with/without-skill runs
node src/cli.js bench suite bench/skill-suite.json --runner ./my-runner.mjs --skill api-design
node src/cli.js evolve observe                           # recurring gaps and failing skills
node src/cli.js evolve propose --enable                  # drafts in skills/experimental only
node src/cli.js evolve validate <candidate> && node src/cli.js evolve benchmark <candidate> --runs runs.json
node src/cli.js evolve approve <candidate> --by cedric   # refused unless validated and benchmarked
```

A runner module exports `run({ task, condition, repetition, skill, workdir })` and returns `{ tokens, toolCalls, durationMs, model }`. The benchmark checks the task's expectations itself.
