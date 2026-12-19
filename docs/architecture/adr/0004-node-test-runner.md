# ADR 0004: Use the built-in Node test runner

- Status: Accepted
- Date: 2026-12-19

## Context

The brief suggests Vitest. The suite uses `node:test`, runs in about 3 seconds and needs no dependency.

## Decision

Keep `node:test`. Adopt Vitest only if a feature needs capabilities the built-in runner lacks.

## Consequences

- Tests run anywhere Node runs, with nothing to install.
