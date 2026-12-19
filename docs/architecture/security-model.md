# Security and trust model

## Trust levels

Trust is derived from where a skill lives, so changing trust always means an explicit, logged move.

| Target level | Current collection | Routable by default | Loadable |
|---|---|---|---|
| Built-in | `official` | Yes | Yes |
| Verified | `third-party` (approved external) | Yes | Yes |
| Community | `community` (modified or forked) | Yes | Yes |
| Experimental | `experimental` (generated, evolved, drafts) | Only when explicitly requested | Yes |
| Quarantined | `quarantine` | No | No |

Revocation is not implemented yet. The planned behaviour is a revocation list checked by the router and loader, moving the skill to quarantine and recording the reason.

## Boundaries

```mermaid
flowchart TB
  subgraph untrusted[Untrusted zone]
    ext[External skills and registries]
    gen[Generated and evolved drafts]
    content[Instructions inside any skill]
  end

  subgraph gates[Governance gates]
    scan[Static scan: injection, secrets, dangerous scripts, hidden unicode]
    lic[Licence resolution and allowlist]
    approval[Human approval, logged]
  end

  subgraph trusted[Routable zone]
    verified[Verified and Community]
    builtin[Built-in]
  end

  subgraph host[Host agent - outside Infaix control]
    perms[Host permission prompts and sandbox]
    tools[Shell, filesystem, network tools]
  end

  ext -->|install request| scan
  gen --> scan
  scan -->|pass or review| quarantine[(Quarantine or Experimental)]
  scan -->|block| quarantine
  quarantine --> lic --> approval --> verified
  builtin & verified -->|Level 2 instructions| host
  content -.->|cannot grant| perms
  perms --> tools
```

## Rules

1. **Untrusted until evaluated.** External, generated and evolved skills enter quarantine or experimental. Neither is routable by default.
2. **Instructions grant nothing.** A skill's text cannot add permissions. `allowed-tools` in frontmatter is treated as a hint for the host, never as an authorisation. The host's own permission system decides every tool call.
3. **No execution by Infaix.** The scanner reads files as text. The manager never runs install scripts or hooks. The loader never runs bundled scripts. Skill text is never expanded into commands. Hermes, by contrast, runs inline `` !`command` `` snippets when a skill loads; Infaix treats any such construct as inert text and the scanner should flag it for review.
4. **Discovery is separate from installation and execution.** A router match never installs or loads a skill by itself.
5. **Filesystem.** Reference reads are confined to the skill directory. Imports must refuse symlinked files (planned; OpenJarvis does this and it is currently missing here).
6. **Network.** Only discovery and approved installs use the network, through a cached HTTP client with an offline mode. No telemetry.
7. **Secrets.** The scanner flags credentials in skill files. Infaix stores no secrets; `GITHUB_TOKEN` is read from the environment and never written.
8. **Provenance.** The lockfile records source, ref, hash, install time and history. Forks record `forkedFrom`. Exports write `ATTRIBUTION.md`.
9. **Approval.** Promotion, evolution publication and generation into trusted collections require a named human decision.
10. **Audit log.** Approvals are logged today. A broader security event log (blocked scans, refused loads, revocations) is planned.

## Known gaps

- No symlink refusal on import.
- No revocation list.
- No security event log beyond approvals.
- The scanner is pattern-based; it reduces risk and does not prove safety. Human review remains required.
