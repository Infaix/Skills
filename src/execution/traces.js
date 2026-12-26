function lastUserText(record) {
  const messages = record.messages || record.turns || [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i] || {};
    const role = msg.role || msg.author;
    if (role === 'user' || role === 'human') return msg.content || msg.text || msg.prompt || '';
  }
  return '';
}

export function parseTraceRecords(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];
  try {
    const data = JSON.parse(text);
    if (Array.isArray(data)) return data;
    const list = data.traces || data.runs || data.events || data.sessions;
    return Array.isArray(list) ? list : [data];
  } catch {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    // A torn or corrupt line costs that record only; a file with no JSON at all is still an error.
    const records = lines.flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
    if (!records.length) throw new Error('No JSON trace records found');
    return records;
  }
}

export function traceToFeedback(record, { host } = {}) {
  if (!record || typeof record !== 'object') return null;
  const task = record.task || record.prompt || record.query || record.user || lastUserText(record);
  if (!task) return null;
  const skills = record.skills || record.skillIds || (record.skill ? [record.skill] : []);
  return {
    task: String(task),
    skills: Array.isArray(skills) ? skills : [skills],
    succeeded: record.succeeded ?? record.success ?? record.ok ?? record.passed ?? null,
    useful: record.useful ?? null,
    followed: record.followed ?? null,
    testsPassed: record.testsPassed ?? record.tests_passed ?? null,
    toolSequence: record.tools || record.toolSequence,
    notes: record.notes || host || record.host || undefined,
  };
}

export function importTraces(raw, opts = {}) {
  return parseTraceRecords(raw).map((record) => traceToFeedback(record, opts)).filter(Boolean);
}
