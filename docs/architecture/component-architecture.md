# Component architecture

Components are grouped by the seven logical layers. Arrows show calls, not data ownership. Every component reads skill metadata through the Registry.

```mermaid
flowchart LR
  subgraph A[Interface]
    cli[CLI]
    oc[OpenCode adapter]
    api[Skill API]
  end

  subgraph B[Intelligence]
    caps[Capability extractor]
    proj[Project detector]
    search[BM25 search]
    sem[Semantic hook - optional]
    eval[Evaluator]
    router[Router: set cover, conflicts, dependencies, plan]
  end

  subgraph C[Lifecycle]
    disc[Discovery engine]
    cat[Catalogue harvester]
    mgr[Manager: install, approve, update, rollback, fork]
    gen[Generator]
    evo[Evolution]
  end

  subgraph D[Execution]
    loader[Loader]
    wf[Workflow planner, file ownership, loop controller]
  end

  subgraph E[Learning]
    fb[Feedback store]
    health[Health report]
    bench[Benchmark]
  end

  subgraph F[Governance]
    scan[Security scanner]
    lic[Licence check]
    trust[Trust by collection]
    appr[Approval and evolution logs]
  end

  subgraph G[Storage]
    reg[Registry and index]
    files[Skill collections]
    st[.infaix state]
  end

  cli --> api
  oc --> api
  api --> router & disc & mgr & gen & loader & fb & health & bench & evo
  router --> caps & proj & search & eval & disc
  search -.-> sem
  disc --> search & cat & reg
  eval --> fb
  router --> reg
  loader --> reg & trust
  mgr --> scan & lic & files & st & appr
  gen --> disc & scan & files
  evo --> fb & gen & mgr & bench & appr
  health --> reg & fb & bench
  bench --> st
  wf --> router
  reg --> files
```

## Layer responsibilities

| Layer | Components | Must not |
|---|---|---|
| Interface | CLI, OpenCode adapter, API | Contain routing or trust logic |
| Intelligence | Capabilities, project detection, search, evaluator, router | Read `SKILL.md` bodies |
| Lifecycle | Discovery, catalogue, manager, generator, evolution | Execute skill content or install scripts |
| Execution | Loader, workflow planner | Load skills the router did not select or the user did not name |
| Learning | Feedback, health, benchmark | Modify skills |
| Governance | Scanner, licence check, trust, approval logs | Be bypassed by any lifecycle path |
| Storage | Registry, collections, state | Store secrets |
