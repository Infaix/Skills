---
description: Select the minimal set of Infaix skills for a task, then load only those
---

Route skills for this task: $ARGUMENTS

1. Call the `infaix_route` tool with the task. If that tool is unavailable, load the `infaix-router` skill and run the route command it documents.
2. If the decision is `none`, say so in one line and do the task without skills.
3. Otherwise load each selected skill once (native `skill` tool if it is listed there, else `infaix_load`), follow the plan order, and load references only when a step needs them.
4. Never install or run suggested external skills; list them for my approval instead.
