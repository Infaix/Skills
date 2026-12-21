# Ledger: skill routing and host exposure

## Setup

- Spec: `docs/superpowers/specs/2026-12-20-skill-routing-design.md`
- Plan: `docs/superpowers/plans/2026-12-20-skill-routing.md`
- Ruling: implement inline in this worktree — the user asked to build now and did not ask for a new branch — cost if wrong: changes land on the current checkout.
- Ruling: do not approve ponytail or Superpowers — quarantine stays unroutable until an explicit approve — cost if wrong: those skills stay unavailable until approved.
- Ruling: "push and build" means finish the implementation, not git push — the user did not ask to publish a remote branch.

## Task 1

- Tests written first and observed failing for UI+UX, GitHub skill search, and quarantined ponytail.
- Taxonomy now treats `ux`, `design the ui` and GitHub skill-search phrases as strong triggers.
- Named quarantined skills return approval suggestions and are never selected.

## Task 2

- `resolve` runs search, evaluate and recommend, and never installs.
- Gap search hydrates skills.sh descriptions, then falls back to GitHub only when nothing matches.
- Unrelated catalogue hits are dropped.

## Task 3

- `host install` writes only `infaix-router` for Cursor, Claude Code, OpenCode and the InfaixCode fallback.
- Project install completed in this repository.

## Verification

- `npm test`: 103/103.
- Gold routing: 45/45.
- Live CLI: UI+UX selects both skills; REST excludes engines; ponytail stays quarantined; resolve recommends inspect, never install.
