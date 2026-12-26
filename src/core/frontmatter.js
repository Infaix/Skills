// Minimal YAML-subset parser for SKILL.md frontmatter. Handles the shapes used by
// agent skills in the wild: scalars, quoted strings, block scalars (| and >),
// inline lists, dash lists and one level of nested maps. Not a general YAML parser.

const FRONTMATTER_RE = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;

const unquote = (value) => {
  const m = value.match(/^(["'])([\s\S]*)\1$/);
  if (!m) return value;
  if (m[1] === "'") return m[2].replace(/''/g, "'");
  try {
    return JSON.parse(value); // decodes \" \\ \n, which stringifyFrontmatter writes
  } catch {
    return m[2]; // hand-written, for example a Windows path with single backslashes
  }
};

const parseScalar = (raw) => {
  const value = raw.trim();
  if (value === '') return '';
  if (value.startsWith('[') && value.endsWith(']')) {
    return value
      .slice(1, -1)
      .split(',')
      .map((v) => unquote(v.trim()))
      .filter(Boolean);
  }
  if (value === 'true') return true;
  if (value === 'false') return false;
  // "1.10", "2.0" and "007" stay strings: converting them would change what was written.
  if (/^-?(0|[1-9]\d*)(\.\d*[1-9])?$/.test(value)) return Number(value);
  return unquote(value);
};

export function parseFrontmatter(text) {
  const match = String(text ?? '').match(FRONTMATTER_RE);
  if (!match) return { data: {}, body: String(text ?? ''), hasFrontmatter: false };

  const lines = match[1].split(/\r?\n/);
  const data = {};
  let i = 0;

  const indentOf = (line) => line.match(/^\s*/)[0].length;

  const readBlock = (baseIndent, folded) => {
    const collected = [];
    while (i < lines.length && (lines[i].trim() === '' || indentOf(lines[i]) > baseIndent)) {
      collected.push(lines[i].trim());
      i++;
    }
    while (collected.length && collected[collected.length - 1] === '') collected.pop();
    return folded ? collected.join(' ').replace(/\s+/g, ' ').trim() : collected.join('\n');
  };

  const readNested = (baseIndent) => {
    const first = lines[i];
    if (first.trim().startsWith('- ')) {
      const list = [];
      while (i < lines.length && indentOf(lines[i]) > baseIndent && lines[i].trim().startsWith('- ')) {
        list.push(parseScalar(lines[i].trim().slice(2)));
        i++;
      }
      return list;
    }
    const map = {};
    while (i < lines.length && (lines[i].trim() === '' || indentOf(lines[i]) > baseIndent)) {
      const line = lines[i];
      i++;
      if (!line.trim()) continue;
      const idx = line.indexOf(':');
      if (idx < 0) continue;
      const key = line.slice(0, idx).trim();
      map[key] = parseScalar(line.slice(idx + 1));
    }
    return map;
  };

  while (i < lines.length) {
    const line = lines[i];
    i++;
    if (!line.trim() || line.trim().startsWith('#') || /^\s/.test(line)) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim();
    const rest = line.slice(idx + 1).trim();

    if (/^[|>][+-]?$/.test(rest)) {
      data[key] = readBlock(0, rest.startsWith('>'));
    } else if (rest === '' && i < lines.length && indentOf(lines[i]) > 0) {
      data[key] = readNested(0);
    } else if (rest === '' && i < lines.length && lines[i].startsWith('- ')) {
      data[key] = readNested(-1);
    } else {
      let value = rest;
      // Quoted value that continues on following indented lines.
      if (/^["']/.test(value) && !new RegExp(`${value[0]}\\s*$`).test(value.slice(1))) {
        while (i < lines.length && indentOf(lines[i]) > 0) {
          value += ` ${lines[i].trim()}`;
          i++;
        }
      } else {
        while (i < lines.length && lines[i].trim() && indentOf(lines[i]) > 0 && !lines[i].trim().startsWith('- ')) {
          value += ` ${lines[i].trim()}`;
          i++;
        }
      }
      data[key] = parseScalar(value);
    }
  }

  return { data, body: match[2], hasFrontmatter: true };
}

export function stringifyFrontmatter(data) {
  const fmt = (v) => {
    if (Array.isArray(v)) return `[${v.map((x) => JSON.stringify(String(x))).join(', ')}]`;
    const s = String(v);
    return /[:#\n"'{}[\],&*!|>%@`]/.test(s) || s !== s.trim() || (typeof v === 'string' && typeof parseScalar(s) !== 'string') || /^[-?] /.test(s) ? JSON.stringify(s) : s;
  };
  const out = ['---'];
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || value === null) continue;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      out.push(`${key}:`);
      for (const [k, v] of Object.entries(value)) out.push(`  ${k}: ${fmt(v)}`);
    } else {
      out.push(`${key}: ${fmt(value)}`);
    }
  }
  out.push('---');
  return out.join('\n');
}
