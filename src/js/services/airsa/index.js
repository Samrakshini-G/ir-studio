/** AIRSA (Adaptive Intermediate Representation Selection Algorithm) — public API for Module 4. */
export * from './counters.js';
export * from './stores.js';
export * from './convert.js';
export * from './validate.js';
export * from './workload.js';
export * from './costModel.js';
export * from './decision.js';
export * from './session.js';
export * from './experiments.js';
export * from './testPrograms.js';
export { executeTac, sameBehaviour } from './interpreter.js';
export { planReorder, STRATEGIES, reorderOpportunity } from './tacTools.js';
export const AIRSA_VERSION = '1.0';
