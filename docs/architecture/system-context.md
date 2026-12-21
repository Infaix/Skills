# System context

Infaix Skills is an independent skill ecosystem. Agents reach it through adapters. It discovers skills from external sources but never trusts, installs or runs them without an explicit decision.

Solid boxes are Infaix-owned. Everything outside the Infaix boundary is external.

```mermaid
flowchart LR
  user([User])
  admin([Administrator])

  subgraph agents[Agent environments - external except InfaixCode]
    opencode[OpenCode]
    claude[Claude Code]
    infaixcode[InfaixCode - Infaix-owned, future adapter]
    other[Other compatible agents]
  end

  subgraph infaix[Infaix Skills - modular monolith]
    api[Skill API, CLI and adapters]
    core[Registry, router, lifecycle, governance, learning]
    api --> core
  end

  subgraph sources[Skill sources - external]
    skillssh[skills.sh]
    github[GitHub repositories]
    wellknown[Well-known skill indexes]
    collections[Ultron, OpenJarvis, Superpowers, Anthropic, Vercel, Hermes, OpenClaw collections]
  end

  subgraph models[AI models - external or local]
    local[Local models]
    cloud[Cloud models]
  end

  subgraph tools[Project environment - external]
    mcp[Project tools and MCP servers]
    tests[Test and benchmark runners]
  end

  user -->|tasks| opencode & claude & infaixcode & other
  admin -->|approve, revoke, configure| api
  opencode -->|route, load, feedback| api
  claude -.->|future adapter| api
  infaixcode -.->|future adapter| api
  other -.->|future adapter| api

  core -->|metadata queries| skillssh & github & wellknown
  github --- collections
  core -->|approved installs only| github

  opencode & claude & infaixcode & other -->|inference| local & cloud
  opencode & claude & infaixcode & other -->|tool calls| mcp
  core -->|benchmark suites| tests
  tests -->|results| core
```

## Relationships

| From | To | Data |
|---|---|---|
| Agent | Infaix Skills | Task text, route and load requests, execution feedback |
| Infaix Skills | Agent | Routing decision, Level 2 instructions for selected skills only |
| Administrator | Infaix Skills | Approvals, revocations, pins, source configuration |
| Infaix Skills | External sources | Metadata queries; file downloads only when an install is requested |
| Agent | Models | Inference. Infaix Skills itself makes no model calls unless a semantic or generation hook is configured |
| Infaix Skills | Benchmark runner | Suite tasks; the runner executes them and Infaix checks the results |

The OpenCode plugin is the native adapter. Cursor, Claude Code and InfaixCode use `host install` to expose only `infaix-router`. InfaixCode stays on the portable fallback until a live skill tool is published.
