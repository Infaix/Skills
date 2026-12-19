# Container architecture

Infaix Skills runs as one local process library with a CLI. There are no services. Adapters are thin and host-specific; the core has no dependency on any agent or model provider.

```mermaid
flowchart TB
  subgraph hosts[Hosts]
    oc[OpenCode plugin and commands]
    cli[CLI: infaix-skills]
    future[Future adapters: Claude Code, InfaixCode]
  end

  subgraph core[Infaix Skills core - one Node.js process]
    api[Skill API: createEcosystem]
    intel[Intelligence: capabilities, search, evaluator, router]
    life[Lifecycle: discovery, manager, generator, evolution]
    exec[Execution support: loader, workflows]
    learn[Learning: feedback, health, benchmark]
    gov[Governance: scanner, licence, trust, approvals]
  end

  subgraph storage[Local storage]
    skills[(skills/ collections)]
    registry[(registry/*.json)]
    state[(.infaix: lock, cache, backups, logs)]
  end

  ext[External sources over HTTPS]

  oc --> api
  cli --> api
  future -.-> api
  api --> intel & life & exec & learn
  intel --> gov
  life --> gov
  intel --> registry
  life --> skills & state
  exec --> skills
  learn --> state
  life --> ext
```

## Containers

| Container | Responsibility | Technology today |
|---|---|---|
| Core library | All logic, exposed through `createEcosystem` | Node.js ESM, no runtime dependencies |
| CLI | Human and script access to every module | `src/cli.js` |
| OpenCode adapter | Registers the router skill, commands and optional tools | `src/integrations/opencode` |
| Skill collections | Skill files grouped by trust | `skills/<collection>/<id>/` |
| Registry | Capability taxonomy, sources, generated index, external catalogue | JSON |
| State | Lockfile, HTTP cache, backups, feedback, approvals, benchmarks, evolution candidates | JSON, JSONL, files under `.infaix/` |

SQLite and FTS5 are deferred until the JSON index shows measured limits (ADR 0002).
