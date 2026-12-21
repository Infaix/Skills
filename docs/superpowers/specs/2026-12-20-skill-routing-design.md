# Skill routing, discovery and host exposure

Date: 2026-12-20
Status: approved

## Intent

The CLI and host agents should load only the skills a task needs, find a better skill when the installed set is incomplete, and keep Ponytail or Superpowers behind quarantine until a human approves them.

## Goals

- UI plus UX tasks select both the UI skill and the UX skill.
- A REST or generic coding task never selects Roblox, Godot or another engine skill.
- Naming Ponytail or a Superpowers skill returns an approval suggestion, not a silent load.
- Uncovered work searches catalogue, then GitHub, then recommends inspect or generate.
- A three-role resolve swarm searches, evaluates and recommends. It never installs.
- Cursor, OpenCode, Claude Code and InfaixCode can expose one router skill instead of the whole catalogue.

## Non-goals

- Auto-approving quarantined skills.
- Moving the user's native host skill folders.
- Adding a model or embedding dependency.
- Inventing InfaixCode tool names.

## Approaches

1. Deterministic router plus a resolve command. Chosen: matches the current zero-dependency design.
2. Always-on LLM skill picker. Rejected: costs a model turn and is less predictable.
3. Vendor an external router such as Taproot. Rejected: Infaix already has metadata routing and lazy load.

## Design

Capability matching treats `ux`, `ui design` and GitHub skill-search phrases as strong triggers. The router detects a named installed skill. Trusted named skills can be selected. Quarantined named skills become approval suggestions.

When routing leaves a capability uncovered, or the task is a skill search, discovery continues through catalogue, skills.sh and GitHub. `resolve` runs search, evaluation and recommendation as three swarm roles and returns inspect/install/generate actions. Installation still requires `approve`.

`host install` writes only the router skill into the host skill directory, with the CLI path filled in. OpenCode keeps its existing plugin. InfaixCode uses the same portable skill until a native adapter exists.
