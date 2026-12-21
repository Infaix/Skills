const STOPWORDS = new Set(
  'a an and are as at be but by can do for from has have how i in into is it its me my of on or our please should so that the their them then there these this to use using want we what when where which will with would you your need help make'.split(
    ' ',
  ),
);

export function normalize(text) {
  return ` ${String(text ?? '')
    .toLowerCase()
    .replace(/[_/\\]+/g, ' ')
    .replace(/[^a-z0-9+#.\- ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
}

// Light suffix stripping; enough to match "tests"/"testing"/"tested".
export function stem(word) {
  if (word.length <= 4) return word.replace(/s$/, '');
  return word
    .replace(/(ies)$/, 'y')
    .replace(/(ing|ed|es|s)$/, '')
    .replace(/(ation)$/, 'ate');
}

export function tokenize(text, { keepStopwords = false } = {}) {
  return normalize(text)
    .split(/[\s\-]+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t && (keepStopwords || !STOPWORDS.has(t)))
    .map(stem);
}

export function containsPhrase(normalizedText, phrase) {
  const p = normalize(phrase).trim();
  if (!p) return false;
  if (p.includes(' ')) return normalizedText.includes(` ${p} `) || normalizedText.includes(` ${p}`);
  const re = new RegExp(`(^|[\\s\\-])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(s|es|ing|ed)?(?=$|[\\s\\-.,])`);
  return re.test(normalizedText);
}

export function jaccard(a, b) {
  const A = new Set(a);
  const B = new Set(b);
  if (!A.size && !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

/** " Did you mean "x"?" for the closest candidate, or an empty string. */
export function didYouMean(value, candidates) {
  const input = String(value || '').toLowerCase();
  if (!input) return '';
  let best = null;
  for (const c of candidates) {
    const d = editDistance(input, String(c).toLowerCase());
    if (!best || d < best.d) best = { c, d };
  }
  return best && best.d <= Math.max(2, Math.floor(input.length / 4)) ? ` Did you mean "${best.c}"?` : '';
}
