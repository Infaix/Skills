# ADR 0006: Trust by location, promotion only by approval

- Status: Accepted
- Date: 2026-12-19

## Context

External and generated skills are untrusted until validated. OpenJarvis uses trust tiers and signatures; Skill Router edits installed skills after approval.

## Decision

A skill's collection determines its trust. Imports land in quarantine, generated and evolved skills in experimental. Promotion requires a rescan, a licence check and a named approver, and is logged. Infaix never edits third-party skill files in place; changes happen on forks. Revocation will move a skill back to quarantine.

## Consequences

- Trust changes are visible in the file system and the log.
- Signature verification can be added later as an input to approval.
