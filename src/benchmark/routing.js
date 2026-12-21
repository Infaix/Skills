const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const round = (n) => Number(n.toFixed(3));

function dcg(rels) {
  return rels.reduce((s, rel, i) => s + rel / Math.log2(i + 2), 0);
}

export function scoreRoutingCase(task, result) {
  const selected = (result.selected || []).filter((s) => s.reason !== 'dependency').map((s) => s.id);
  const ranked = (result.inspector?.considered || [])
    .slice()
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .map((c) => c.id);
  const relevant = new Set(task.expect || []);
  const outcome = result.outcome || (result.decision === 'none' ? 'NO_ROUTE' : 'ROUTE');

  const hitAt = (k) => {
    if (task.none) return outcome === 'NO_ROUTE' || result.decision === 'none' ? 1 : 0;
    const pool = ranked.length ? ranked.slice(0, k) : selected.slice(0, k);
    return [...relevant].some((id) => pool.includes(id) || selected.includes(id)) ? 1 : 0;
  };
  const precisionAt = (k) => {
    if (task.none) return selected.length === 0 ? 1 : 0;
    const pool = (ranked.length ? ranked : selected).slice(0, k);
    if (!pool.length) return 0;
    return pool.filter((id) => relevant.has(id)).length / pool.length;
  };
  const first = ranked.findIndex((id) => relevant.has(id));
  const mrr = task.none ? (selected.length === 0 ? 1 : 0) : first < 0 ? (selected.some((id) => relevant.has(id)) ? 1 : 0) : 1 / (first + 1);
  const gains = (ranked.length ? ranked : selected).slice(0, 5).map((id) => (relevant.has(id) ? 1 : 0));
  const ideal = [...relevant].slice(0, 5).map(() => 1);
  const ndcg = task.none ? (selected.length === 0 ? 1 : 0) : ideal.length ? dcg(gains) / (dcg(ideal) || 1) : 0;
  const missing = [...relevant].filter((id) => !selected.includes(id));
  const forbidden = (task.forbid || []).filter((id) => selected.includes(id));
  const falsePositive = task.none ? selected.length > 0 : selected.some((id) => !relevant.has(id) && !(task.allow || []).includes(id));
  const outcomeOk = !task.outcome || task.outcome === outcome || (task.outcome === 'ROUTE' && outcome === 'AMBIGUOUS' && missing.length === 0);

  return {
    id: task.id || task.task,
    selected,
    outcome,
    recall1: hitAt(1),
    recall3: hitAt(3),
    recall5: hitAt(5),
    precision3: precisionAt(3),
    precision5: precisionAt(5),
    mrr,
    ndcg,
    falsePositive,
    noRouteOk: task.none ? selected.length === 0 && result.decision === 'none' : null,
    ambiguityOk: task.outcome === 'AMBIGUOUS' ? outcome === 'AMBIGUOUS' : null,
    missing,
    forbidden,
    passed: missing.length === 0 && forbidden.length === 0 && (!task.none || result.decision === 'none') && outcomeOk,
    tokens: result.tokens?.estimatedExecution ?? result.tokens?.routerOverhead ?? 0,
    contextTokens: (result.tokens?.routerOverhead || 0) + (result.tokens?.estimatedExecution || 0),
  };
}

export function summariseRouting(cases, extras = {}) {
  const skillCases = cases.filter((c) => c.noRouteOk === null);
  const noneCases = cases.filter((c) => c.noRouteOk !== null);
  const ambCases = cases.filter((c) => c.ambiguityOk !== null);
  return {
    tasks: cases.length,
    passed: cases.filter((c) => c.passed).length,
    accuracy: round(cases.filter((c) => c.passed).length / (cases.length || 1)),
    recallAt1: round(mean(skillCases.map((c) => c.recall1))),
    recallAt3: round(mean(skillCases.map((c) => c.recall3))),
    recallAt5: round(mean(skillCases.map((c) => c.recall5))),
    precisionAt3: round(mean(skillCases.map((c) => c.precision3))),
    precisionAt5: round(mean(skillCases.map((c) => c.precision5))),
    mrr: round(mean(cases.map((c) => c.mrr))),
    ndcg: round(mean(cases.map((c) => c.ndcg))),
    falsePositiveRate: round(cases.filter((c) => c.falsePositive).length / (cases.length || 1)),
    noRouteAccuracy: noneCases.length ? round(noneCases.filter((c) => c.noRouteOk).length / noneCases.length) : null,
    ambiguityAccuracy: ambCases.length ? round(ambCases.filter((c) => c.ambiguityOk).length / ambCases.length) : null,
    meanContextTokens: round(mean(cases.map((c) => c.contextTokens))),
    llmCalls: 0,
    ...extras,
  };
}
