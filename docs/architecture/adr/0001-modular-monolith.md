# ADR 0001: Modular monolith with a host-independent core

- Status: Accepted
- Date: 2026-12-19

## Context

Infaix Skills must serve OpenCode first and later Claude Code, InfaixCode and other agents. It must work locally without paid services.

## Decision

Build one Node.js library with internal modules for each logical layer, a CLI, and thin host adapters. The core never imports host or model-provider SDKs. Adapters translate host APIs to the core.

## Consequences

- No services, queues or databases to operate.
- Adapters can be added without changing routing or governance.
- Scaling limits are those of a local process, which is sufficient for skill metadata.
