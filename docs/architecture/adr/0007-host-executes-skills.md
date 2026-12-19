# ADR 0007: The host executes; Infaix loads and records

- Status: Accepted
- Date: 2026-12-19

## Context

OpenJarvis executes `skill.toml` pipelines through its own tool executor and capability checks. Infaix Skills targets many hosts, each with its own tools and permission prompts.

## Decision

Infaix Skills does not execute tools or skill scripts. It selects skills, loads instructions and references, plans workflows, and records outcomes. Permissions stay with the host. Skill text can never grant permissions.

## Consequences

- One permission model per host, not two competing ones.
- Pipeline skills from OpenJarvis can be read as instructions but are not executed by Infaix.
