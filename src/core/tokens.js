// Token accounting. Uses the common ~4 characters per token approximation so
// measurements are deterministic and dependency-free; relative comparisons
// between loading strategies are what matter for the benchmarks.

export const CHARS_PER_TOKEN = 4;

export function estimateTokens(value) {
  if (value == null) return 0;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export const tokensFromBytes = (bytes) => Math.ceil((bytes || 0) / CHARS_PER_TOKEN);

export class TokenLedger {
  constructor() {
    this.entries = [];
  }

  record(level, label, tokens) {
    this.entries.push({ level, label, tokens, at: Date.now() });
    return tokens;
  }

  total(level) {
    return this.entries
      .filter((e) => level === undefined || e.level === level)
      .reduce((sum, e) => sum + e.tokens, 0);
  }

  summary() {
    const byLevel = {};
    for (const e of this.entries) byLevel[e.level] = (byLevel[e.level] || 0) + e.tokens;
    return { total: this.total(), byLevel, operations: this.entries.length };
  }

  reset() {
    this.entries = [];
  }
}
