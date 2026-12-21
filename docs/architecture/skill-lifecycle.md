# Skill lifecycle

```mermaid
stateDiagram-v2
  [*] --> Discovered: metadata found in local, catalogue or external search
  Discovered --> Quarantined: install requested; fetched, scanned, licence resolved
  [*] --> Experimental: generated or evolved draft
  Quarantined --> Verified: approve after rescan and licence check
  Quarantined --> Community: approve a modified copy
  Experimental --> BuiltIn: approve a generated skill
  Experimental --> Community: approve a fork
  Verified --> Community: fork and modify
  Verified --> Quarantined: revoke
  Community --> Quarantined: revoke
  Verified --> Verified: update (pinned versions stay), rollback on failure
  Quarantined --> [*]: uninstall with backup
  Verified --> [*]: uninstall with backup
```

## Stages

| Stage | Entry condition | Exit condition | Evidence kept |
|---|---|---|---|
| Discovered | Metadata match | User requests install, or nothing | Search cache |
| Quarantined | Install completed | Approval or uninstall | Lockfile entry, scan verdict, licence status |
| Experimental | Generator or evolution created it | Validation, benchmark and approval | Candidate record, validation checks, benchmark verdict |
| Verified or Community | Approval by a named person | Update, fork, revoke, uninstall | Approval log line |
| Built-in | Ships with the repository or approved generation | Repository change | Git history |

## Versioning

- Versions come from the skill sidecar, spec `metadata.infaix`, or frontmatter. The sidecar is optional when `metadata.infaix` carries the Infaix fields.
- Updates are refused for pinned skills unless forced. The previous version is backed up before replacement.
- Rollback restores a backup by version.
- GitHub installs record the resolved commit in the lockfile.
- `pin --scope project [--version v]` stores a project-level version pin in `<project>/.infaix/pins.json`. The loader honours that pin for the project only.

## Project profiles

A profile names preferred capabilities and platforms for a project, for example Planet 0 (Roblox, Luau, Rojo), InfaixCode or Infaix Studio. Profiles boost matching skills during ranking. They never exclude skills outside the profile, so discovery still finds them when the task needs them.

## Separation of knowledge

- **General skill knowledge** lives in skill collections.
- **Project-specific knowledge** belongs in project profiles and project instruction files, not in shared skills.
- **Agent-specific knowledge** belongs in adapters, such as the OpenCode plugin, not in skills.
