# Host install

Infaix keeps routing, trust and discovery in the CLI. A host adapter only exposes the `infaix-router` skill and, where the host supports it, the existing OpenCode plugin.

```bash
node src/cli.js host install --host cursor --scope project
node src/cli.js host install --host claude-code --scope project
node src/cli.js host install --host opencode --scope project
node src/cli.js host install --host infaixcode --scope project
node src/cli.js host status
```

| Host | Project path | What gets written |
|---|---|---|
| Cursor | `.cursor/skills/infaix-router/` | Router skill and host notes |
| Claude Code | `.claude/skills/infaix-router/` | Router skill and host notes |
| OpenCode | plugin shim plus `.opencode/skills/infaix-router/` | Existing plugin install and the router skill |
| InfaixCode | `.infaix/hosts/infaixcode/infaix-router/` | Portable fallback. Architecture docs mention a planned `skill_view` tool, but the current runtime does not expose a skill loader, so no native mapping is written. |

The installer fills in the CLI path. It does not register the rest of the catalogue, does not approve quarantined skills, and does not move a user's existing native skills.

Feedback stays host-neutral. OpenCode can call `infaix_feedback`. Cursor, Claude Code and InfaixCode record outcomes with `feedback` or `feedback hook --host <host> <file>`. Adapters do not route skills or change trust.

If a host currently advertises every native skill on every turn, move rarely used skills out of that always-on folder yourself and leave selection to the router.
