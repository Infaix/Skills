# Library expansion: discovery, inventory and import

Date: 2026-12-19

This pass expands the existing Infaix catalogue. It does not replace the registry, collections, router or approval gates.

## Method

- Listed repositories and six awesome lists were checked. Linked GitHub repositories were extracted from those READMEs: 704 unique repositories.
- 40 repositories were reviewed from sparse clones. Only `SKILL.md`, licence files and README files were checked out for discovery. Scripts were listed from the git tree and were not executed.
- Canonical copies were kept. Agent-folder mirrors, translations, fixtures and test oracles were rejected.
- A skill entered `registry/external-catalog.json` only when the resolved licence was on the allowlist and the review decision was REUSE.
- Thirteen high-value skills were installed into `skills/quarantine`. On 2026-12-20 they were approved into `skills/third-party` and now route from task metadata.
- Trail of Bits (`CC-BY-SA-4.0`), Remotion (no licence) and Angular (frontmatter claims MIT, repository LICENSE absent) were inventoried and not copied.
- `kaomei/stickman-video-director` matches `doorlessai/stickman-video-director` byte for byte and was rejected as a mirror.
- Offensive operational skills from `j4flmao/agent-skills` were rejected and excluded from the searchable catalogue.

## Incomplete brief URLs

| Requested URL | Finding |
|---|---|
| `https://github.com` | Not a repository. |
| `https://github.com/robotics` | Organisation page exists. No skill collection was assumed. |
| `https://github.com/godotengine` | Organisation page exists. Godot skills were taken from reviewed skill repositories, not from the engine org by default. |
| `https://github.com/Roblox` | Organisation page exists. Roblox skills were taken from reviewed skill repositories. |
| `https://github.com/anthropics` | Organisation page. Skills come from `anthropics/skills`. |
| `https://github.com/semia-dev` | 404. |
| `https://github.com/andrej-karpathy` | 404 for that path. No skill repository was inferred. |
| Awesome GameDev Agent Skills | `gamedev-skills/awesome-gamedev-agent-skills`, Apache-2.0. |
| Stickman Video Director | `doorlessai/stickman-video-director`, MIT. |
| agent-sprite-forge | `0x0funky/agent-sprite-forge`, MIT. |
| video-shotcraft | `Vincentwei1021/video-shotcraft`, Apache-2.0. |
| claude-animated-shorts | `mromidev/claude-animated-shorts`, MIT. |

## Storage

The catalogue is still JSON and BM25. It is larger, and still below the SQLite threshold in ADR 0002. Embeddings remain optional and unused.

## Trust

Catalogue entries are untrusted suggestions. Quarantined installs cannot be routed or loaded. A skill cannot raise its own trust: trust still comes from the collection directory. Revocation moves a non-official skill back to quarantine and blocks approval and loading. Approved third-party skills route from task metadata. New imports still enter quarantine until a human approves them.
