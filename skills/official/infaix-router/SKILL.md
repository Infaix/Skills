---
name: infaix-router
description: Use at the start of any non-trivial task to find out which Infaix skills (if any) apply, then load only those. Also use to search for, evaluate, generate or give feedback on skills.
---

# Infaix Skill Router

You have access to a large skill catalogue, but only a few skills fit any one task. Do not browse or load skills speculatively. Ask the router.

## When to use

- At the start of a task that involves a specific technology, discipline or workflow (testing, Godot, RAG, CI, security review, and so on).
- When the user asks which skill to use, or asks for a skill that does not exist yet.

Skip the router for trivial edits, questions about the code in front of you, or conversation.

## Procedure

1. Route the task. Prefer the `infaix_route` tool. If it is not available, run:
   `{{INFAIX_CLI}} route "<task in one sentence>"`
   Add `--select a,b` for skills the user named and `--disable a,b` for skills they ruled out.
2. Read the decision.
   - `none`: proceed with your normal abilities. Do not load skills.
   - `skills`: follow the plan order. Steps marked parallel can be handed to separate subagents.
3. Load each selected skill exactly once: `infaix_load` with the id, or `{{INFAIX_CLI}} load <id>`. Load a reference (`--ref <name>`) only when a step needs it.
4. Suggestions under "external" are not installed. Never install or run them yourself. Mention them to the user with the evaluate command: `{{INFAIX_CLI}} inspect <id>`.
5. If the router reports uncovered capabilities and suggests generation, generate a skill only when the need will recur: `{{INFAIX_CLI}} generate "<capability>"`. Generated skills stay experimental until a human approves them.
6. After the task, record the outcome once: `infaix_feedback`, or
   `{{INFAIX_CLI}} feedback --task "..." --skills a,b --success true --useful true`

## Other commands

- `search "<query>"`: metadata search across installed, local and external sources.
- `show <id>`: one-paragraph summary and dependencies, without the full instructions.
- `workflow plan feature-swarm "<task>"`: per-role skill selection for multi-agent work.

## Rules

- Never load every skill, never load a skill twice, never load unrelated categories.
- Discovery is not approval: a skill found by search is never executed until installed and approved.
