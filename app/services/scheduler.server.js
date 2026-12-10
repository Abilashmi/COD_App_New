// Test harness stub. BRIX Convert's scheduler runs analytics reconciliation and
// daily overage billing (analytics-aggregator.server.js, billing.server.js).
// Neither is part of the COD module, and billing must never run from a test
// app, so this standalone COD app starts no jobs.
export function initScheduler() {}
