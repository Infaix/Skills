# OpenCode integration

Verified against OpenCode 2.6.4 on Windows.

## How it plugs in

OpenCode V2 loads local plugins from `<project>/.opencode/plugins/*.js` and global ones from `~/.config/opencode/plugins/*.js`. A plugin's default export must be `{ id, setup }` (or `{ id, effect }`). `src/integrations/opencode/plugin.js` exports:

```js
export default { id: 'infaix-skills', server: InfaixSkillsPlugin, setup };
export { InfaixSkillsPlugin };   // V1 entry; V1 treats every named export as a plugin
```

- **V2 (`setup`).** Registers skills through `ctx.skill.transform(draft => draft.add({ id, name, description, path, content }))`, falling back to `draft.source({ type: 'embedded', ... })` on older hosts. In the default `router` mode, only `infaix-router` is registered: a small skill that tells the agent to run the router first and then load the selected skills once. Its `{{INFAIX_CLI}}` placeholder is replaced with `node "<absolute path>/src/cli.js"`. The `installed` mode registers every routable installed skill instead.
- **V1 (`server`).** Returns a `config` hook and tools: `infaix_route`, `infaix_search`, `infaix_load`, `infaix_evaluate`, `infaix_generate` (asks for permission through `ctx.ask`), `infaix_feedback` and `infaix_bench`. The tools need `@opencode-ai/plugin`, an optional peer dependency that is loaded dynamically. `infaix_bench` scores recorded runs only; it does not call a model.

Native agents, commands and skills are left untouched. The plugin adds entries and never replaces or removes any.

## Installing

This repository already contains a project-scoped shim at `.opencode/plugins/infaix-skills.js` and the commands `/skills-route`, `/skills-search`, `/skills-generate`, `/skills-feedback` and `/skills-bench` in `.opencode/command/`.

For another project, or globally:

```bash
node src/cli.js opencode install --scope project --dir <project>
node src/cli.js opencode install --scope global      # writes to ~/.config/opencode
node src/cli.js opencode status
```

The installer writes a one-line shim that re-exports this repository's plugin, and copies the commands. It never edits `opencode.json`.

## Verifying in the host

The background service is shared across directories, and the `opencode api` CLI targets the home directory unless you pass the `x-opencode-directory` header. The `location[directory]` query parameter is ignored.

```powershell
$h = "x-opencode-directory:D:\Infaix\Infaix-Projects\Skills"
opencode api GET /api/plugin -H $h     # infaix-skills: source local, status active
opencode api GET /api/skill  -H $h     # includes infaix-router
```

Observed result on 2026-12-21 with OpenCode 2.6.4: `infaix-skills` is active as a local plugin, and `infaix-router` is registered (3,589 characters, with the CLI path filled in). Other native skills from the user's skill directories remain visible to the host.

`opencode api --standalone` exits before asynchronous plugin setup finishes. If the background service will not start, `opencode serve` can host the same API for verification.

## Notes on this machine

- `~/.opencode/opencode.json` (which references `@dietrichgebert/ponytail`) is a leftover from a V1 install. V2 reads `~/.config/opencode`, where ponytail 5.4.0 is active as a package plugin.
- The host already exposes about 263 native skills from the user's skill directories. Their descriptions alone come to about 97K characters (roughly 24K tokens) per session. The plugin can't remove native skills. Cutting that cost means moving rarely used skills out of the native directories and into a folder listed in `registry/sources.json`, where the router can still find them on demand.
