---
description: Generate a new experimental skill when no existing skill covers a recurring need
---

Capability needed: $ARGUMENTS

1. Search first (`infaix_search` with external "auto"). If an existing skill covers it, recommend that instead and stop.
2. If this is a one-off task, say so and stop: one-off work does not need a skill.
3. Otherwise call `infaix_generate`, then replace every TODO in the generated SKILL.md with a concrete, verifiable procedure.
4. Run the `validate <id>` command from the `infaix-router` skill and report the result. The skill stays in `skills/experimental` until I approve it.
