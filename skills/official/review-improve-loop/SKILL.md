---
name: review-improve-loop
description: Use when polishing finished work through bounded rounds of independent review followed by targeted fixes, until no blocking findings remain.
---

# Review and Improve Loop

## When to use

- Before handing off significant work, or when the user asks to "review and improve" code.

## Loop contract

- Maximum rounds: 3.
- Stop when a review round reports no blocking findings.
- Stop on no progress: a round fixes nothing new or reintroduces a previous finding.
- Only blocking and should-fix findings are addressed in the loop; nits are listed, not chased.

## Procedure

1. Review the full diff using the `code-review` procedure. If a subagent is available, make the reviewer a separate agent that did not write the code, with read-only access.
2. Triage findings: blocking, should-fix, nit. Discard findings without evidence.
3. Fix blocking items first, then should-fix items, each as a small focused change. Run tests after each.
4. Start the next round by reviewing only what changed plus anything the fixes touch.
5. Apply the stop rules. Report the final state: findings fixed, findings deferred with reasons, test results.

## Validation

- Tests pass after the final round.
- Every deferred finding is listed with a reason.
