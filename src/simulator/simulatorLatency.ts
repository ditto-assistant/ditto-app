/**
 * Network latency and the request log now live in `@heyditto/sim-runtime`
 * (`?simLatency=`, `?simSlow=`, `window.__dittoSimRequests`). This module keeps
 * the import path every mock and probe already uses.
 */
export * from "@heyditto/sim-runtime/latency"
