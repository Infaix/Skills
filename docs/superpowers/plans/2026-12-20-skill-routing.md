# Skill routing and host exposure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make skill routing, gap discovery and host exposure functional for the CLI and for Cursor, OpenCode, Claude Code and InfaixCode.

**Architecture:** Keep deterministic capability routing. Add named-skill and gap handling, a non-installing resolve swarm, and a host installer that exposes only `infaix-router`.

**Tech Stack:** Node.js 20+, `node:test`, existing Infaix CLI.

**Spec:** `docs/superpowers/specs/2026-12-20-skill-routing-design.md`

## Global Constraints

- Zero runtime dependencies.
- Quarantined skills are never routed or loaded.
- Discovery never installs.
- Do not invent InfaixCode APIs.
- Do not commit unless asked.

## Review Focus

- `design the UI and UX for a settings page` selects both UI and UX skills.
- `add a REST endpoint with integration tests` still forbids Roblox and Godot skills.
- `use ponytail to keep the implementation minimal` suggests approval and does not load `ponytail`.
- `find a GitHub skill for terratest module testing` searches beyond installed skills.
- Host install writes only the router skill.

---

### Task 1: Capability and named-skill routing

**Files:**
- Modify: `registry/capabilities.json`
- Modify: `src/router/router.js`
- Test: `tests/core.test.js`
- Test: `tests/router-pipeline.test.js`

- [ ] Add failing tests for UI+UX, GitHub skill search, REST engine exclusion, and named quarantined Ponytail.
- [ ] Update taxonomy and router named-skill handling.
- [ ] Re-run the new tests and the gold routing suite.

### Task 2: Resolve swarm

**Files:**
- Create: `src/router/resolve.js`
- Create: `workflows/skill-resolve.json`
- Modify: `src/router/router.js`
- Modify: `src/cli.js`
- Test: `tests/resolve.test.js`

- [ ] Add failing tests for GitHub gap search and resolve recommendations.
- [ ] Implement `resolveSkills` and `infaix-skills resolve`.
- [ ] Confirm resolve never installs.

### Task 3: Host-portable router

**Files:**
- Modify: `skills/official/infaix-router/SKILL.md`
- Create: `skills/official/infaix-router/references/hosts.md`
- Create: `src/integrations/hosts.js`
- Modify: `src/cli.js`
- Test: `tests/hosts.test.js`

- [ ] Add failing tests for Cursor, Claude Code and InfaixCode host install.
- [ ] Write host notes and installer.
- [ ] Rebuild the registry index and run `npm test`.
