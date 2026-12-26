# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### 2026-12-27

- Added: `relock <id>` shows local edits to an installed skill, and `--yes` accepts them into the lockfile. It is a dry run by default, refuses blocked scans and hand-made promotions, and backs up the lockfile.
- Added: `gaps` lists tasks no skill matched. They are logged in `.infaix/gaps.jsonl` with secrets redacted; `INFAIX_GAP_LOG=0` turns this off.
- Added: an opt-in Claude Code `SessionEnd` hook (`src/integrations/feedback-hook.js`) that records the first prompt and the skills loaded, with outcome unknown.
- Changed: feedback without a stated result is stored as unknown and does not affect ranking. It used to count as a failure.
- Changed: `worktrees-clean` keeps worktrees holding uncommitted or unmerged work. It used to force-delete them.
- Changed: the routing benchmark's recall@k now looks only at the first k skills, so recall@1 reads 0.905 instead of 0.984 for the same routing.
- Changed: catalogue search prefers strong matches over long descriptions that happen to contain every query word. The router skill is about 9% shorter.
- Fixed: routing understands symptom wording ("stutters", "failing login test", "inject SQL"); confidence ignored the chosen skill's score when a dependency came first; dependencies could load after the skill needing them.
- Changed: route results are cached in memory only; writing the disk cache cost more than it saved.
- Fixed: a failed reinstall, rollback or move could lose a skill; a corrupt lockfile was overwritten as empty; JSON state files are now written atomically.
- Fixed: catalogue refresh dropped skills after a failed fetch; search synonyms never matched stemmed words; quoted frontmatter values kept their escape characters.
- Security: an upstream `generated: true` skipped the licence check; fork, reinstall and rollback bypassed revocation; the scanner missed UTF-16 files, split commands, `node_modules` and extensionless scripts. The lockfile hash and symlink check now cover `node_modules` too.

### 2026-12-22

- Added: when the router picks nothing, it offers up to three "possibly relevant" skills for the agent to judge. Nothing is loaded, and messages under five words get no list.

- Fixed: everyday phrasings ("dockerize this", "takes 8 seconds to load", "which library should we pick") now reach the right skill; taxonomy entries can declare regex `patterns`.
- Fixed: "user profiles" no longer loads performance profiling, and polishing a UI no longer loads the code review loop.
- Fixed: index rebuilds reused records for unchanged skills, so indexing changes never applied; trigger phrases were cut at 12.

- Added: `doctor` command, and "did you mean" hints for unknown commands and skill ids.
- Fixed: cached routes ignored `disable`, revocation and profile changes.
- Fixed: boolean CLI flags swallowed the next argument (`route --json <task>`), `--flag=a=b` was truncated, and `profile use <id> --project` crashed.
- Fixed: a project-pinned older version loaded without a security scan.
- Fixed: `route --load` printed `undefined` or "already loaded" for a skill the loader refused.
- Fixed: a torn line broke the security log; `generate` with an unusable name wrote into the collection root; search results stayed cached after the registry changed.
- Changed: routing selection moved to `src/router/select.js` and argument parsing to `src/core/args.js`.

### Security

- Local UI: write endpoints refuse cross-site requests (Origin check and a
  required JSON content type), requests addressed to another host (DNS
  rebinding), approvals into `official`, and bodies over 64 KB.
- OpenCode `infaix_load` now goes through the skill loader, so quarantined,
  revoked and project-pinned skills are handled the same way as `infaix-skills load`.
- The GitHub token is sent only to `https://api.github.com`, never to a URL that
  merely contains that string.
- Licence checks evaluate SPDX expressions: `AND` needs every term on the
  allowlist, `OR` needs one.
- Load and `route --load` refuse a skill whose live scan is `block`.
- Reference reads stay inside the skill directory.
- Evaluate scores use the live scan, and critical findings are not truncated
  away by earlier low-severity hits.
- The local UI escapes skill metadata and defaults approval to `third-party`.
- GitHub fetches pin to a resolved commit and encode the ref.
- `taste` is quarantined because upstream has no LICENSE file.
- Scripts between 512 KB and 2 MB are scanned instead of skipped, so a large
  helper such as `impeccable`'s `live-browser.js` does not become unloadable.

### Fixed

- Installing from a local folder or from GitHub copies binary files (images,
  fonts, models) byte for byte instead of re-encoding them as UTF-8.
- `install --force` keeps a backup of the replaced copy in the lock history and
  refuses to replace an official skill.
- `update` validates the upstream copy before removing the installed one, and
  restores the previous version if writing fails.
- `rollback` updates the lock's content hash and commit, so a later `update`
  works.
- A skill whose name has no ASCII letters needs `--as` instead of being written
  into the collection root.
- GitHub installs and updates refuse to proceed when files were left out by the
  size or count limits or by a truncated tree listing; `--allow-partial` opts in.
- A corrupt HTTP cache entry is refetched instead of failing the request.
- Trivial-looking tasks still route when they name an approved skill or match
  its `useWhen` triggers.
- FTS5 candidate narrowing now orders by relevance (`ORDER BY rank`); it kept
  the first matching rows before. Top-5 agreement with BM25 rose from 39% to 89%.

### Added

- 15 approved Unity and Unreal skills from
  `gamedev-skills/awesome-gamedev-agent-skills` (Apache-2.0), filling the engine
  gaps in the capability taxonomy.
- Persistent FTS5 index in `.infaix/search-<tier>.db`, reused across processes
  while the corpus is unchanged. `INFAIX_SEARCH=auto` (default) switches to it
  at 10,000 documents; cold catalogue search drops from about 185 ms to 45 ms.
  See ADR 0002.

- 13 approved third-party skills with routing metadata: hallmark, last30days,
  humanizer, impeccable, reverse-engineer-anything, scrapling-official,
  diagram-design and six ponytail sub-skills. `taste` is quarantined until a
  LICENSE is confirmed.
- MIT licence for the repository.
- CI on Linux and Windows with Node 20 and 22: tests, routing gold set,
  metadata validation and a package-contents check.
- `npm run check` runs the same gates locally.

### Changed

- `npm test` uses `tests/run.js`, which works on Node 20 and on Windows shells.
- The routing benchmark exits non-zero when a gold case fails.
- The npm package no longer ships `registry/index.json`; it is rebuilt from the
  installed skills on first use.

## [0.1.0] - 2026-12-21

### Added

- Skill registry, discovery, evaluator, router, generator, manager, workflows,
  benchmarking, local UI, OpenCode plugin and host adapters for Cursor, Claude
  Code and InfaixCode.
