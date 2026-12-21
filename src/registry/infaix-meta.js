const toList = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);

// Spec `metadata` is a string map. Infaix fields live in `metadata.infaix` as
// JSON, or as dotted keys such as `infaix.category`, so a sidecar stays optional.
export function readInfaixMetadata(fm = {}) {
  const bag = fm.metadata && typeof fm.metadata === 'object' && !Array.isArray(fm.metadata) ? fm.metadata : {};
  let parsed = {};
  const raw = bag.infaix;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) parsed = { ...raw };
  else if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
  }
  for (const [key, value] of Object.entries(bag)) {
    if (key.startsWith('infaix.') && key.length > 7) parsed[key.slice(7)] = value;
  }
  for (const field of ['tags', 'capabilities', 'platforms', 'dependencies', 'conflicts', 'aliases', 'keywords', 'useWhen', 'notWhen']) {
    if (parsed[field] !== undefined) parsed[field] = toList(parsed[field]);
  }
  return parsed;
}

export function declaredLicence(value) {
  const text = String(value || '').trim();
  return text || 'undeclared';
}
