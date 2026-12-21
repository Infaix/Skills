# Data flow

## Skill discovery and routing

```mermaid
sequenceDiagram
  actor Agent
  participant Router
  participant Caps as Capability extractor
  participant Proj as Project detector
  participant Disc as Discovery engine
  participant Reg as Registry
  participant Eval as Evaluator
  participant Ext as External sources

  Agent->>Router: route(task)
  Router->>Caps: extract capabilities
  Router->>Proj: detect project traits
  alt trivial or no specialised capability
    Router-->>Agent: decision "none"
  else capabilities found
    Router->>Disc: search installed metadata (Level 0)
    Disc->>Reg: read index
    Router->>Eval: score shortlisted candidates (Level 1)
    Router->>Router: set cover, conflicts, dependencies, plan
    opt capabilities uncovered and external allowed
      Router->>Disc: search local, catalogue, well-known, skills.sh
      Disc->>Ext: metadata query (cached)
      Disc-->>Router: candidates to inspect, never auto-installed
    end
    Router-->>Agent: selected skills, plan, token estimate
  end
  Agent->>Reg: load selected skills (Level 2) via Loader
```

The router never reads skill bodies. External results are suggestions; importing one is a separate, approved step.

## Skill import and approval

```mermaid
sequenceDiagram
  actor Admin
  participant CLI
  participant Mgr as Manager
  participant GH as GitHub source
  participant Scan as Scanner
  participant Lic as Licence check
  participant Q as skills/quarantine
  participant Log as approvals log

  Admin->>CLI: install github:owner/repo/path
  CLI->>Mgr: install(spec)
  Mgr->>GH: fetch skill files
  Mgr->>Scan: static scan
  Mgr->>Lic: resolve licence (frontmatter, skill.json, repository)
  Mgr->>Q: write files, record provenance and hash
  Mgr-->>Admin: installed in quarantine, scan verdict
  Admin->>CLI: approve id --to community
  CLI->>Mgr: approve(id)
  Mgr->>Scan: rescan
  Mgr->>Lic: recheck; undeclared licence needs explicit acceptance
  alt scan blocks
    Mgr-->>Admin: refused, stays quarantined
  else passes
    Mgr->>Mgr: move to target collection
    Mgr->>Log: append approval
    Mgr-->>Admin: approved
  end
```

## Skill generation

```mermaid
flowchart TD
  need[Recurring need] --> search[Search installed, local, catalogue]
  search -->|existing skill covers| use[Recommend use, extend or evaluate external]
  search -->|one-off task| stop[Refuse: do it directly]
  search -->|nothing suitable| dup{Near-duplicate?}
  dup -->|yes| stop2[Reject as duplicate]
  dup -->|no| draft[Write draft to experimental with metadata, SKILL.md, references, routing tests]
  draft --> checks[Routing tests, TODO check, security scan, licence]
  checks -->|fail| draft
  checks -->|pass| bench[Benchmark against baseline]
  bench -->|inconclusive or worse| draft
  bench -->|not worse| approve{Human approval}
  approve -->|yes| promote[Manager approve moves it to a trusted collection]
  approve -->|no| keep[Stays experimental or is rejected]
```

## Skill execution

Infaix Skills does not execute skills. The host agent does, using its own tools and permissions.

```mermaid
sequenceDiagram
  actor Agent
  participant Loader
  participant Reg as Registry
  participant Host as Host tools
  participant FB as Feedback

  Agent->>Loader: load(selected skill)
  Loader->>Reg: trust check; refuse quarantine
  Reg-->>Loader: SKILL.md (once per session)
  Loader-->>Agent: instructions; scripts listed, never executed
  opt a step needs a reference
    Agent->>Loader: load(skill, ref)
    Loader-->>Agent: that reference only
  end
  Agent->>Host: perform the task under host permissions
  Agent->>Agent: verify result against skill validation steps
  Agent->>FB: record outcome, tests, tokens, tool sequence
```

## Workflow and swarm orchestration

```mermaid
flowchart TD
  task[Task] --> size{Simple task?}
  size -->|yes| single[Single agent, router decides skills]
  size -->|no| wf[Load workflow definition]
  wf --> valid{maxIterations and stopWhen present?}
  valid -->|no| reject[Reject workflow]
  valid -->|yes| plan[Per role: route only capabilities in the role's phases]
  plan --> stages[Run stages: sequential, parallel or hybrid]
  stages --> own[File ownership: one writer per path]
  own --> gate[Merge and review gate]
  gate --> loop{Loop controller}
  loop -->|validation passed| done[Finish]
  loop -->|no progress, iteration limit or budget| stop[Stop and report]
  loop -->|retry allowed| stages
```

Parallel writers can be isolated in git worktrees. File ownership still detects overlapping claims before work starts, and merge waits for the review gate.

## Evolution and benchmarking feedback loop

```mermaid
flowchart LR
  runs[Execution records] --> cluster[Cluster similar tasks, at least 3 runs]
  cluster --> gap{Finding}
  gap -->|covered by installed skill| miss[Routing miss: fix routing]
  gap -->|no skill covers| draftNew[Draft new skill in experimental]
  gap -->|skill keeps failing| fork[Fork skill in experimental]
  draftNew --> validate[Static validation]
  fork --> validate
  validate --> bench[Benchmark with vs without, repeated]
  bench -->|better or neutral| approve{Human approval}
  bench -->|worse or inconclusive| hold[Keep as draft]
  approve --> publish[Publish through manager]
  publish --> runs
  runs --> health[Health labels: effective, redundant, outdated, expensive, incompatible, needs improvement]
  health --> cluster
```
