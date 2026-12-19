# External ecosystem

Findings from harvesting the approved sources on 2026-12-19 (`npm run catalog:refresh`). Only metadata is stored, in `registry/external-catalog.json`. No external skill is installed or trusted automatically.

## Resource classification

`classify <owner/repo>` (`src/discovery/sources/github.js`, `classifyTree`) reads the git tree once and counts the resource kinds it finds:

| Repository | Licence | Skills | Plugins | Agents | Prompts | Instructions | Tools | Commands | Workflows | Harvested |
|---|---|---|---|---|---|---|---|---|---|---|
| anthropics/skills | none at repo level | 20 | 1 | 3 | 0 | 0 | 0 | 0 | 0 | 20 |
| obra/superpowers | MIT | 15 | 12 | 0 | 11 | 2 | 4 | 0 | 0 | 15 |
| vercel-labs/agent-skills | none at repo level | 9 | 0 | 0 | 0 | 2 | 0 | 0 | 0 | 9 |
| DietrichGebert/ponytail | MIT | 14 | 16 | 0 | 0 | 2 | 14 | 7 | 0 | 7 |
| github/awesome-copilot | MIT | 496 | 118 | 229 | 0 | 206 | 7 | 0 | 8 | 492 |

**Notes per source:**

- **anthropics/skills.** Each skill declares its own licence. Several document skills are source-available rather than open source, so `approve` asks for explicit licence acceptance.
- **obra/superpowers.** Ships a dual V1/V2 OpenCode plugin. Its skills follow the same `SKILL.md` format, so they need no adapter.
- **vercel-labs/agent-skills.** Also published to skills.sh.
- **DietrichGebert/ponytail.** Contains per-platform copies of the same skills. Only the canonical `skills/` paths are harvested (`include: "^skills/"`), which is why 14 skill files become 7 entries.
- **github/awesome-copilot.** Mixed content. Skills are harvested. Agents (`*.agent.md`) and instructions (`*.instructions.md`) are classified but not routed, because they are always-on prompts rather than on-demand skills and would need an adapter that converts them into a skill with an explicit trigger.

## Adapters

| Source | Adapter | What it reads |
|---|---|---|
| Local folders (`~/.config/opencode/skills`, `~/.claude/skills`, `~/.agents/skills`, project `.opencode`/`.claude`/`.agents`) | `indexer.scanDirectory` | frontmatter head and `skill.json` |
| Approved GitHub repositories | `GitHubSource.harvest` | tree plus a ranged 4 KB read per `SKILL.md` |
| Any GitHub repository | `GitHubSource.searchRepos` and `skillMeta` | search API and ranged reads |
| skills.sh | `SkillsShSource.search` and `resolve` | search API (id, source, installs); descriptions resolved via GitHub only on demand |

## Observations that shaped the design

- **Popularity is a weak signal.** skills.sh install counts track age and marketing more than fitness for a task, so the evaluator does not score them.
- **Descriptions are the routing surface.** Many external skills have long trigger-style descriptions (the anthropics `academy-guide` description alone runs to several hundred characters). Loading every description is still about 35K tokens for the 587-skill ecosystem, which is why the router works from capabilities and BM25 rather than putting all descriptions into the prompt.
- **Large collections contain near-duplicates.** The generator's duplicate check and the router's set cover both work against this.
- **Install hooks exist in the wild** (`postinstall`, setup scripts). The scanner flags them, and the manager never runs them.
