# ADR 0003: Keep JavaScript; add type checking without a build step

- Status: Proposed
- Date: 2026-12-19

## Context

The brief suggests TypeScript. The working implementation is JavaScript with 69 tests and no build step. OpenCode loads the plugin directly as a JavaScript file.

## Decision

Do not rewrite to TypeScript now. Add JSDoc types and `tsc --checkJs --noEmit` in CI-style validation. Revisit TypeScript if adapters multiply or contributors need stricter contracts. Manifest validation stays in code; Zod or JSON Schema is only worth adding if manifests are accepted from untrusted external tools.

## Consequences

- Existing behaviour and tests are preserved.
- Type errors can be caught without changing runtime files.
- A later TypeScript migration remains possible module by module.
