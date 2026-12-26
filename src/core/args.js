// Flags that never take a value, so they cannot swallow the next positional argument.
const BOOLEAN_FLAGS = new Set(['all', 'allow-dirty', 'allow-partial', 'accept-licence', 'yes', 'enable', 'exhaustive', 'experimental', 'force', 'help', 'inspect', 'json', 'load', 'offline', 'one-off']);
// Flags that may be followed by an explicit true/false.
const OPTIONAL_BOOLEAN = new Set(['success', 'useful', 'followed', 'tests-passed']);
// A bare one of these would read as `true` and silently become 1 or be ignored.
const VALUE_FLAGS = new Set(['budget', 'limit', 'port', 'project', 'root', 'dir', 'repetitions', 'runs', 'runner']);
const BOOLEAN_WORD = /^(true|false|yes|no)$/i;

export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      args._.push(a);
      continue;
    }
    const eq = a.indexOf('=');
    if (eq >= 0) {
      const key = a.slice(2, eq);
      const value = a.slice(eq + 1);
      args[key] = BOOLEAN_FLAGS.has(key) ? !/^(false|no)$/i.test(value) : value;
      continue;
    }
    const key = a.slice(2);
    const next = argv[i + 1];
    // `--project` names a directory, except for `profile use <id> --project` where it is a switch.
    const isSwitch = BOOLEAN_FLAGS.has(key) || (key === 'project' && args._[0] === 'profile');
    const takesNext = next !== undefined && !next.startsWith('--') && !isSwitch && (!OPTIONAL_BOOLEAN.has(key) || BOOLEAN_WORD.test(next));
    if (takesNext) {
      args[key] = next;
      i++;
    } else if (VALUE_FLAGS.has(key) && !isSwitch) throw new Error(`--${key} needs a value`);
    else args[key] = true;
  }
  return args;
}
