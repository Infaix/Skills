import { resolveRoot } from './core/paths.js';
import { TokenLedger } from './core/tokens.js';
import { Registry } from './registry/registry.js';
import { DiscoveryEngine } from './discovery/engine.js';
import { SkillRouter } from './router/router.js';
import { SkillGenerator } from './generator/generator.js';
import { SkillManager } from './manager/manager.js';
import { FeedbackStore } from './execution/feedback.js';
import { SkillLoader } from './execution/loader.js';
import { SkillEvolution } from './evolution/evolution.js';
import { SkillHealth } from './optimization/health.js';
import { SkillBenchmark } from './benchmark/benchmark.js';

// Every module shares one registry and one metadata specification; modules are
// constructed independently so any of them can be used without the others.
export function createEcosystem({ root, projectDir = process.cwd(), offline = false, semantic, http } = {}) {
  const resolved = resolveRoot(root);
  const ledger = new TokenLedger();
  const registry = new Registry({ root: resolved, ledger });
  const discovery = new DiscoveryEngine({ registry, projectDir, offline, semantic, http });
  const feedback = new FeedbackStore({ root: resolved });
  const router = new SkillRouter({ registry, discovery, feedback });
  const generator = new SkillGenerator({ registry, discovery, router });
  const manager = new SkillManager({ registry, github: discovery.github });
  const loader = new SkillLoader({ registry });
  const benchmark = new SkillBenchmark({ root: resolved });
  const health = new SkillHealth({ registry, feedback, benchmark });
  const evolution = new SkillEvolution({ registry, feedback, generator, manager });
  return { root: resolved, ledger, registry, discovery, router, generator, manager, feedback, loader, benchmark, health, evolution };
}

export { Registry, DiscoveryEngine, SkillRouter, SkillGenerator, SkillManager, FeedbackStore, TokenLedger };
export { SkillLoader, SkillEvolution, SkillHealth, SkillBenchmark };
export { bm25Search } from './discovery/search.js';
export { evaluateSkill, renderReport } from './evaluator/evaluator.js';
export { scanSkillDir, scanFiles, checkLicence } from './security/scanner.js';
export { extractCapabilities, isTrivialTask } from './router/capabilities.js';
export { planWorkflow, loadWorkflow, listWorkflows, LoopController, FileOwnership } from './workflows/engine.js';
export { estimateTokens } from './core/tokens.js';
