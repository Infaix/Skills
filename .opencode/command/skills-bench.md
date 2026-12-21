---
description: Score recorded skill benchmark runs without calling a model
---

Score recorded benchmark runs for the work just completed. $ARGUMENTS

Call `infaix_bench` with a JSON payload `{ "skill": "<id>", "suite": "<name>", "runs": [ ... ] }` using the same run records as `bench import`. Do not start a live model run from this command.
