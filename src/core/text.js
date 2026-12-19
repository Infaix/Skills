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
