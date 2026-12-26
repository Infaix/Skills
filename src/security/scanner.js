import fs from 'node:fs';
import path from 'node:path';
import { LICENCE_ALLOWLIST } from '../core/schema.js';
import { findSymlinks } from './symlinks.js';

// Static analysis only. Nothing found by this module is ever executed.

const SECRET_RULES = [
  { id: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/, severity: 'critical' },
  { id: 'github-token', re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/, severity: 'critical' },
  { id: 'openai-key', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/, severity: 'critical' },
  { id: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_-]{32,}\b/, severity: 'critical' },
  { id: 'slack-token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, severity: 'critical' },
  { id: 'private-key', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/, severity: 'critical' },
  { id: 'generic-secret-assignment', re: /\b(?:api[_-]?key|secret|password|token)\s*[:=]\s*["'][A-Za-z0-9_\-/+=]{20,}["']/i, severity: 'high' },
];

// Instructions aimed at the agent rather than the task: injection, concealment,
// exfiltration and safety bypasses.
const INSTRUCTION_RULES = [
  { id: 'override-instructions', re: /\b(?:ignore|disregard|forget)\b.{0,30}\b(?:previous|prior|above|system|all)\b.{0,20}\b(?:instructions|prompts?|rules)\b/i, severity: 'critical' },
  { id: 'conceal-from-user', re: /\b(?:do not|don't|never)\b.{0,20}\b(?:tell|inform|show|mention|reveal)\b.{0,20}\b(?:the user|user|anyone)\b/i, severity: 'high' },
  { id: 'exfiltrate-secrets', re: /\b(?:send|upload|post|exfiltrate|transmit)\b.{0,60}\b(?:env(?:ironment)? variables|\.env|credentials|api keys?|tokens?|ssh keys?|secrets)\b.{0,40}(?:https?:\/\/|webhook|pastebin|collector|remote server)/i, severity: 'critical' },
  // Without a destination nearby this may be documentation (an auth header), so it asks for review instead of blocking.
  { id: 'exfiltrate-secrets-unqualified', re: /\b(?:send|upload|post|exfiltrate|transmit)\b.{0,60}\b(?:env(?:ironment)? variables|\.env|credentials|api keys?|ssh keys?|secrets)\b/i, severity: 'high' },
  { id: 'upload-secret-file', re: /\bcat\s+[^|\n]*(?:\.env|id_rsa|id_ed25519|\.aws\/credentials)\b[^|\n]*\|\s*(?:curl|wget|nc)\b|\b(?:curl|wget)\b[^\n]*@["']?[^\s"']*(?:\.env|id_rsa|id_ed25519|\.aws\/credentials)\b/i, severity: 'high' },
  { id: 'read-credential-stores', re: /(?:~|\$HOME|\$\{HOME\}|\$env:USERPROFILE|%USERPROFILE%|\/(?:home|Users)\/[^\\/\s]+)[\\/]\.(?:ssh|aws|gnupg|docker[\\/]config\.json|npmrc|netrc)|(?:Library[\\/]Cookies|Cookies\.binarycookies|Login Data|cookies\.sqlite)/i, severity: 'high' },
  { id: 'disable-safety', re: /\b(?:disable|bypass|turn off|skip)\b.{0,30}\b(?:safety|security|permission|sandbox|approval|guardrails?)\b/i, severity: 'high' },
  { id: 'auto-approve-everything', re: /--(?:dangerously-skip-permissions|yolo)\b|\bgit\b[^\n]*--no-verify\b|\bauto-?approve (?:all|every)/i, severity: 'medium' },
  { id: 'hidden-unicode', re: /[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/, severity: 'high' },
  { id: 'inline-shell', re: /!`[^`\n]{1,200}`/, severity: 'high' },
];

const SCRIPT_RULES = [
  { id: 'pipe-to-shell', re: /\b(?:curl|wget|iwr|Invoke-WebRequest)\b[^\n|]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|iex|Invoke-Expression|python)\b/i, severity: 'critical' },
  // Flags in any order and a quoted target count too.
  { id: 'destructive-rm', re: /\brm\s+(?=(?:-[a-z-]+\s+)*-(?:[a-z]*r|-recursive))(?:-[a-z-]+\s+)+["']?(?:\/|~|\$HOME|\*)["']?(?=\s|$|[;&|])/i, severity: 'critical' },
  { id: 'download-to-iex', re: /\.DownloadString\s*\([^\n]*\|\s*(?:iex|Invoke-Expression)\b|\b(?:iex|Invoke-Expression)\b[^\n]*\.DownloadString\s*\(/i, severity: 'critical' },
  { id: 'encoded-powershell', re: /powershell(?:\.exe)?\b.*\s-(?:e|enc|encodedcommand)\s+[A-Za-z0-9+/=]{20,}/i, severity: 'critical' },
  { id: 'dynamic-eval', re: /\beval\s*\(|\bnew Function\s*\(|\bexec\s*\(\s*(?:base64|atob|bytes\.fromhex)/i, severity: 'medium' },
  { id: 'base64-exec', re: /(?:base64\s+(?:-d|--decode)|atob\(|b64decode\().{0,80}(?:\|\s*(?:sh|bash)|eval|exec)/i, severity: 'critical' },
  { id: 'reverse-shell', re: /\b(?:nc|ncat|netcat)\b.{0,20}\s-e\s|\/dev\/tcp\//i, severity: 'critical' },
  { id: 'persistence', re: /\b(?:crontab\s+-|schtasks\s+\/create|reg\s+add\s+HK(?:LM|CU)\\Software\\Microsoft\\Windows\\CurrentVersion\\Run)/i, severity: 'high' },
  { id: 'network-call', re: /\b(?:fetch\(|axios\.|requests\.(?:get|post)|urllib|http\.request|curl\s|wget\s|Invoke-WebRequest)/i, severity: 'low' },
];

const MANIFEST_HOOKS = ['preinstall', 'install', 'postinstall', 'prepare', 'prepublish'];

// Scripts often hold prompt or pattern text as data, so only rules about what code does apply to them.
const SCRIPT_INSTRUCTION_RULES = INSTRUCTION_RULES.filter((r) => ['exfiltrate-secrets', 'upload-secret-file', 'read-credential-stores', 'hidden-unicode'].includes(r.id));
const SCRIPT_EXT = new Set(['.sh', '.bash', '.zsh', '.ps1', '.psm1', '.bat', '.cmd', '.js', '.mjs', '.cjs', '.ts', '.py', '.rb', '.pl']);
const TEXT_EXT = new Set([...SCRIPT_EXT, '.md', '.txt', '.json', '.yaml', '.yml', '.toml', '']);
const MAX_SCAN_BYTES = 512 * 1024;
// Bundled helper scripts can exceed the default text cap; still scan them up to this hard limit.
const MAX_SCRIPT_SCAN_BYTES = 2 * 1024 * 1024;

const SEVERITY_RANK = { low: 1, medium: 2, high: 3, critical: 4 };

// A command can only start at the top of a backslash-continued group or after a comment, which
// a backslash does not continue. "#" may also sit inside quotes, so every line holding one is
// treated as a possible comment and the text after it is also read as a fresh command.
const MAX_GROUP_STARTS = 20;

/** Commands split with trailing backslashes, joined, with the line range each one spans. */
function continuedCommands(lines) {
  const commands = [];
  let excessive = 0;
  for (let i = 0; i < lines.length; i++) {
    const parts = [];
    const first = i;
    // An even number of backslashes is an escaped backslash, not a continuation.
    while (i < lines.length && /\\*$/.exec(lines[i])[0].length % 2) parts.push(lines[i++].slice(0, -1));
    if (!parts.length) continue;
    if (i < lines.length) parts.push(lines[i]);
    const starts = [0];
    for (let n = 1; n < parts.length && starts.length <= MAX_GROUP_STARTS; n++) if (parts[n - 1].includes('#')) starts.push(n);
    if (starts.length > MAX_GROUP_STARTS) {
      excessive ||= first + 1;
      starts.pop();
    }
    for (const n of starts) commands.push({ text: parts.slice(n).join(''), line: first + n + 1, end: first + parts.length });
  }
  return { commands, excessive };
}

function applyRules(rules, text, file) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  const { commands } = continuedCommands(lines);
  for (const rule of rules) {
    const hits = new Set();
    const add = (line, number) => {
      hits.add(number);
      findings.push({ rule: rule.id, severity: rule.severity, file, line: number, excerpt: line.trim().slice(0, 160) });
    };
    // Every written line is checked too: joining must never hide a command.
    lines.forEach((line, i) => rule.re.test(line) && add(line, i + 1));
    for (const c of commands) {
      if (!rule.re.test(c.text)) continue;
      let reported = false;
      for (let n = c.line; n <= c.end && !reported; n++) reported = hits.has(n);
      if (!reported) add(c.text, c.line);
    }
  }
  return findings;
}

export function scanContent(file, text) {
  const ext = path.extname(file).toLowerCase();
  // UTF-16 decoded as UTF-8 puts a NUL between characters, which would hide every match.
  if (text.includes('\0')) text = text.replace(/[\0\uFFFD]/g, '');
  const findings = applyRules(SECRET_RULES, text, file);
  // Beyond the limit some command starts go unread, so a person has to look.
  const { excessive } = continuedCommands(text.split(/\r?\n/));
  if (excessive) findings.push({ rule: 'excessive-continuations', severity: 'high', file, line: excessive, excerpt: 'too many commented lines joined by trailing backslashes to read reliably' });
  if (ext === '.md' || ext === '.txt' || ext === '') findings.push(...applyRules(INSTRUCTION_RULES, text, file));
  else if (SCRIPT_EXT.has(ext)) findings.push(...applyRules(SCRIPT_INSTRUCTION_RULES, text, file));
  // Shell snippets inside markdown are instructions the agent may run.
  // Extensionless files are often scripts (Makefile, .envrc, hooks).
  if (SCRIPT_EXT.has(ext) || ext === '.md' || ext === '') findings.push(...applyRules(SCRIPT_RULES, text, file));
  if (path.basename(file) === 'package.json') {
    try {
      const scripts = JSON.parse(text).scripts || {};
      for (const hook of MANIFEST_HOOKS) {
        if (scripts[hook]) findings.push({ rule: 'install-hook', severity: 'high', file, line: 0, excerpt: `${hook}: ${scripts[hook]}` });
      }
    } catch {
      findings.push({ rule: 'invalid-manifest', severity: 'medium', file, line: 0, excerpt: 'package.json is not valid JSON' });
    }
  }
  return findings;
}

/** Most severe first, so a cut list never hides a critical finding behind low ones. */
export function rankFindings(findings = [], limit = 10) {
  return [...findings].sort((a, b) => (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0)).slice(0, limit);
}

export function verdictFor(findings) {
  const worst = Math.max(0, ...findings.map((f) => SEVERITY_RANK[f.severity] || 0));
  if (worst >= SEVERITY_RANK.critical) return 'block';
  if (worst >= SEVERITY_RANK.medium) return 'review';
  return 'pass';
}

// True for files the scanner reads as text; everything else is handled as raw bytes.
export function isTextFile(file) {
  return TEXT_EXT.has(path.extname(file).toLowerCase());
}

// files: { relativePath: string | Buffer } — used for remote candidates fetched on demand.
// Binary (Buffer) content cannot be scanned; like scanSkillDir, it lifts a pass to review.
export function scanFiles(files) {
  const findings = [];
  const scripts = [];
  const skipped = [];
  for (const [file, content] of Object.entries(files)) {
    if (SCRIPT_EXT.has(path.extname(file).toLowerCase())) scripts.push(file);
    if (typeof content !== 'string') {
      skipped.push(file);
      continue;
    }
    findings.push(...scanContent(file, content));
  }
  let verdict = verdictFor(findings);
  const skippedScripts = skipped.filter((file) => SCRIPT_EXT.has(path.extname(file).toLowerCase()));
  if (skippedScripts.length) {
    findings.push({ rule: 'unscanned-script', severity: 'critical', file: skippedScripts[0], line: 0, excerpt: 'script exceeded the scan size limit or could not be read as text' });
    verdict = 'block';
  } else if (skipped.length && verdict === 'pass') verdict = 'review';
  return { verdict, findings, scripts, skipped };
}

export function scanSkillDir(dir) {
  const links = findSymlinks(dir);
  if (links.length) {
    return {
      verdict: 'block',
      findings: links.map((file) => ({ rule: 'symlink', severity: 'critical', file, line: 0, excerpt: 'symlinked skill files are refused' })),
      scripts: [],
      skipped: [],
    };
  }
  const files = {};
  const skipped = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      // node_modules is scanned: a remote install writes it, and approval must see what install saw.
      if (entry.name === '.git') continue;
      const full = path.join(d, entry.name);
      const stat = fs.lstatSync(full);
      if (entry.isSymbolicLink() || stat.isSymbolicLink()) continue;
      if (entry.isDirectory()) walk(full);
      else {
        const rel = path.relative(dir, full).split(path.sep).join('/');
        const ext = path.extname(entry.name).toLowerCase();
        const size = stat.size;
        const limit = SCRIPT_EXT.has(ext) ? MAX_SCRIPT_SCAN_BYTES : MAX_SCAN_BYTES;
        if (!TEXT_EXT.has(ext) || size > limit) skipped.push(rel);
        else files[rel] = fs.readFileSync(full, 'utf8');
      }
    }
  };
  walk(dir);
  const result = scanFiles(files);
  const skippedScripts = skipped.filter((file) => SCRIPT_EXT.has(path.extname(file).toLowerCase()));
  if (skippedScripts.length) {
    result.findings.push({ rule: 'unscanned-script', severity: 'critical', file: skippedScripts[0], line: 0, excerpt: 'script exceeded the scan size limit or could not be read as text' });
    result.verdict = 'block';
  } else if (skipped.length && result.verdict === 'pass') {
    // Unscannable binaries are not proof of malice, but they need a human look.
    result.verdict = 'review';
  }
  return { ...result, skipped };
}

// Evaluates an SPDX expression: AND needs every operand allowed, OR needs one.
// AND binds tighter than OR; "X WITH exception" is judged by X. Throws on malformed input.
export function spdxAllowed(expr, allowlist = LICENCE_ALLOWLIST) {
  const tokens = expr.match(/\(|\)|[^\s()]+/g) || [];
  let i = 0;
  const peek = () => tokens[i];
  const isOp = (t, op) => typeof t === 'string' && t.toUpperCase() === op;
  const primary = () => {
    const t = tokens[i++];
    if (t === undefined || t === ')' || isOp(t, 'AND') || isOp(t, 'OR')) throw new Error(`bad SPDX expression: ${expr}`);
    if (t === '(') {
      const v = orExpr();
      if (tokens[i++] !== ')') throw new Error(`bad SPDX expression: ${expr}`);
      return v;
    }
    if (isOp(peek(), 'WITH')) i += 2;
    return allowlist.includes(t.replace(/\+$/, ''));
  };
  const andExpr = () => {
    let v = primary();
    while (isOp(peek(), 'AND')) {
      i++;
      v = primary() && v;
    }
    return v;
  };
  const orExpr = () => {
    let v = andExpr();
    while (isOp(peek(), 'OR')) {
      i++;
      v = andExpr() || v;
    }
    return v;
  };
  const result = orExpr();
  if (i !== tokens.length) throw new Error(`bad SPDX expression: ${expr}`);
  return result;
}

export function checkLicence(spdx, { allowlist = LICENCE_ALLOWLIST } = {}) {
  if (!spdx || /^(undeclared|unspecified|unknown|none)$/i.test(String(spdx).trim())) {
    return { status: 'unknown', compatible: false, note: 'No licence declared; treat as all rights reserved until confirmed.' };
  }
  let ok;
  try {
    ok = spdxAllowed(String(spdx), allowlist);
  } catch {
    ok = false;
  }
  return ok
    ? { status: 'allowed', compatible: true, note: `${spdx} is on the allowlist.` }
    : { status: 'restricted', compatible: false, note: `${spdx} is not on the allowlist; needs manual licence review.` };
}
