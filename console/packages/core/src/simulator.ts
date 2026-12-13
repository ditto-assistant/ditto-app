/**
 * Simulator mode: the console runs against `tools/mock-api` with a stub
 * identity and deterministic scenarios, no Firebase and no real backend.
 *
 * Enabled by `bun run simulator[:admin|:platform]`, which starts Vite with
 * `--mode simulator` and `VITE_SIMULATOR=true`. Everything in here is
 * tree-shaken from production builds because `isSimulator()` folds to `false`.
 *
 * Per tab state lives in `sessionStorage` so two tabs can run two scenarios
 * against the same mock. The mock world (the run id) is shared, though: a
 * new tab on the same scenario joins the last run started for it (kept in
 * `localStorage`), so two tabs see each other's saves as they would on one
 * backend. Switching scenario or resetting starts a new shared run. It is
 * seeded from the URL:
 *
 *   ?scenario=<name>     pick a scenario (see GET /__sim/scenarios)
 *   ?latency=<ms>        add latency to every mock response
 *   ?fail=off|data|all   make the mock answer 503 (data spares the shell calls)
 *
 * and exposed to agents as `window.__sim`.
 */

import { queryClient } from "./query-client";
import { createMutable } from "solid-js/store";

export const SIMULATOR_SCENARIO_PARAM = "scenario";
export const DEFAULT_SIMULATOR_API_BASE = "http://localhost:3450";
export const DEFAULT_SIMULATOR_SCENARIO = "org-owner";

export type SimulatorFailMode = "off" | "data" | "all";

export type SimulatorScenario = {
  name: string;
  label: string;
  description: string;
  latencyMs?: number;
  fail?: SimulatorFailMode;
};

export type SimulatorControls = {
  run: string;
  /** Exercise background refresh or pending/reset without navigating. */
  refreshQueries: (
    mode?: "refetch" | "reset",
  ) => Promise<{ queries: number; observedFetching: boolean }>;
  /**
   * Cache controls for the navigation-stability audit: `stale` marks every
   * cached query stale without refetching (the next mount refetches in the
   * background, as it would after staleTime), `clear` empties the cache (a
   * cold visit).
   */
  cache: (mode: "stale" | "clear") => Promise<number>;
  /** The app's QueryClient, for probes that compare cached data identity. */
  queryClient: typeof queryClient;
  /** Active scenario name for this tab. */
  scenario: string;
  /** Latency override in ms, or null to use the scenario default. */
  latencyMs: number | null;
  /** Failure mode override, or null to use the scenario default. */
  fail: SimulatorFailMode | null;
  /** Scenario catalogue, once fetched from the mock. */
  scenarios: SimulatorScenario[];
  apiBase: string;
  /** Switch scenario; reloads the tab unless `reload: false`. */
  setScenario: (name: string, options?: { reload?: boolean; preserveRun?: boolean }) => void;
  /** Override latency (null clears the override); reloads unless `reload: false`. */
  setLatency: (ms: number | null, options?: { reload?: boolean }) => void;
  /** Override the failure mode (null clears the override); reloads unless `reload: false`. */
  setFail: (mode: SimulatorFailMode | null, options?: { reload?: boolean }) => void;
  /** Rebuild the active scenario's fixtures on the mock and reload. */
  reset: (options?: { reload?: boolean }) => Promise<void>;
  /** The mock's view of this tab: scenario, effective latency/fail, signed-in flag, counts. */
  state: () => Promise<Record<string, unknown>>;
  /** Fetch the scenario catalogue. */
  listScenarios: () => Promise<SimulatorScenario[]>;
  /** Headers `fetchDitto` attaches so the mock serves this tab's scenario. */
  headers: () => Record<string, string>;
  /** Failed requests this tab has seen (method, path, status), newest last. */
  failures: Array<{ method: string; path: string; status: number; at: string }>;
};

export type SimulatorRunStatus = {
  scenario?: unknown;
  faults?: {
    latencyMs?: unknown;
    failMode?: unknown;
  };
};

declare global {
  interface Window {
    __sim?: SimulatorControls;
  }
}

const STORAGE = {
  scenario: "ditto:sim:scenario",
  /** The scenario last chosen in any tab (localStorage): a new tab starts there. */
  lastScenario: "ditto:sim:scenario:last",
  latency: "ditto:sim:latency",
  fail: "ditto:sim:fail",
  run: "ditto:sim:run",
} as const;

/**
 * Where a `?scenario=` load lands in each console when the URL has no
 * `?company=`. It is persisted, so later plain reloads stay there. A person
 * opening `?scenario=org-member` sees the organization where they are a
 * member, not their own account. Harnesses that want a specific workspace
 * name it with `?company=` (id or `personal`), which always wins.
 */
const SIMULATOR_LANDING_WORKSPACE: Record<string, Record<string, string>> = {
  // The owner's team, not their personal account: that is where the review,
  // members and billing worlds live. Probes that want Personal pass ?company=personal.
  "org-owner": {
    developer: "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002",
  },
  "org-member": {
    developer: "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002",
    admin: "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002",
  },
  "empty-org": {
    developer: "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f00ee",
    admin: "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f00ee",
  },
};

/** The landing organization id for this console in the active scenario, if any. */
export function simulatorLandingCompany(console: string): string | null {
  if (!isSimulator()) return null;
  return SIMULATOR_LANDING_WORKSPACE[getSimulatorScenario()]?.[console] ?? null;
}

/** True only for `vite --mode simulator` / `VITE_SIMULATOR=true` builds. */
export function isSimulator() {
  return import.meta.env.MODE === "simulator" || import.meta.env.VITE_SIMULATOR === "true";
}

export function getSimulatorAPIBase() {
  return import.meta.env.VITE_SIMULATOR_API_BASE || DEFAULT_SIMULATOR_API_BASE;
}

function readSession(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string | null) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // storage unavailable
  }
}

/** The run a scenario's tabs share (localStorage: every tab of this origin). */
const sharedRunKey = (scenario: string) => `${STORAGE.run}:${scenario}`;
/**
 * This tab's run for a scenario (sessionStorage), keyed by scenario like the
 * shared slot: a tab that switches to another scenario never carries its old
 * world there, nor writes it into that scenario's shared slot.
 */
const tabRunKey = sharedRunKey;

function readShared(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeShared(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage unavailable: this tab keeps its own run
  }
}

function parseFail(value: string | null): SimulatorFailMode | null {
  return value === "off" || value === "data" || value === "all" ? value : null;
}

function parseLatency(value: string | null) {
  if (value === null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : null;
}

/**
 * Seed this tab's controls from the URL, then from sessionStorage, then from
 * the build default. Called once before the app boots.
 */
export function hydrateSimulatorControls(search = window.location.search) {
  const params = new URLSearchParams(search);
  const scenario = params.get(SIMULATOR_SCENARIO_PARAM)?.trim();
  if (scenario) {
    writeSession(STORAGE.scenario, scenario);
    writeShared(STORAGE.lastScenario, scenario);
  } else if (!readSession(STORAGE.scenario)) {
    // A new tab (a link opened with Ctrl+click has no sessionStorage) keeps
    // the world its opener chose, not the build default: a member's link
    // must not open as the owner.
    const last = readShared(STORAGE.lastScenario);
    if (last) writeSession(STORAGE.scenario, last);
  }
  if (params.has("latency")) {
    const latency = parseLatency(params.get("latency"));
    writeSession(STORAGE.latency, latency === null ? null : String(latency));
  }
  if (params.has("fail")) writeSession(STORAGE.fail, parseFail(params.get("fail")));
  return {
    scenario:
      readSession(STORAGE.scenario) ||
      import.meta.env.VITE_SIMULATOR_SCENARIO ||
      DEFAULT_SIMULATOR_SCENARIO,
    latencyMs: parseLatency(readSession(STORAGE.latency)),
    fail: parseFail(readSession(STORAGE.fail)),
  };
}

export function getSimulatorScenario() {
  return (
    readSession(STORAGE.scenario) ||
    import.meta.env.VITE_SIMULATOR_SCENARIO ||
    DEFAULT_SIMULATOR_SCENARIO
  );
}

/** Headers that tell the mock which scenario and fault settings this tab uses. */
export function simulatorHeaders(): Record<string, string> {
  if (!isSimulator()) return {};
  const headers: Record<string, string> = { "X-Sim-Scenario": getSimulatorScenario() };
  const run = readSession(tabRunKey(getSimulatorScenario()));
  if (run) headers["X-Sim-Run"] = run;
  const latency = parseLatency(readSession(STORAGE.latency));
  if (latency !== null) headers["X-Sim-Latency"] = String(latency);
  const fail = parseFail(readSession(STORAGE.fail));
  if (fail) headers["X-Sim-Fail"] = fail;
  return headers;
}

/** The stub bearer token the mock accepts in place of a Firebase ID token. */
export function simulatorToken(provider: string) {
  return `simulator:${provider}`;
}

/** Clear legacy per-request fault headers so run-scoped scenario-sim faults win. */
export function clearSimulatorRequestFaultOverrides() {
  writeSession(STORAGE.latency, null);
  writeSession(STORAGE.fail, null);
  if (window.__sim) {
    window.__sim.latencyMs = null;
    window.__sim.fail = null;
  }
}

/** Reflect scenario-sim run status in the compatibility object and launcher label. */
export function syncSimulatorControlsFromStatus(status: SimulatorRunStatus) {
  const sim = window.__sim;
  if (!sim) return;
  if (typeof status.scenario === "string" && status.scenario) sim.scenario = status.scenario;
  const faults = status.faults;
  if (!faults) return;
  const latency = Number(faults.latencyMs);
  sim.latencyMs = Number.isFinite(latency) && latency > 0 ? Math.round(latency) : null;
  sim.fail = parseFail(typeof faults.failMode === "string" ? faults.failMode : null);
}

/** Record a failed request for `window.__sim.failures` and the console. */
export function reportSimulatorFailure(method: string, path: string, status: number) {
  const entry = { method, path, status, at: new Date().toISOString() };
  window.__sim?.failures.push(entry);
  console.warn(`[sim] ${method} ${path} → ${status}`);
}

/** Reload with `?scenario=` removed so sessionStorage stays the source of truth. */
export function reloadClean() {
  const url = new URL(window.location.href);
  url.searchParams.delete(SIMULATOR_SCENARIO_PARAM);
  url.searchParams.delete("latency");
  url.searchParams.delete("fail");
  window.location.replace(url.toString());
}

/** Install `window.__sim` for agents and the in-app banner. Idempotent. */
export function installSimulatorControls(): SimulatorControls {
  if (window.__sim) return window.__sim;
  const initial = hydrateSimulatorControls();
  const run =
    readSession(tabRunKey(initial.scenario)) ??
    readShared(sharedRunKey(initial.scenario)) ??
    crypto.randomUUID();
  writeSession(tabRunKey(initial.scenario), run);
  if (!readShared(sharedRunKey(initial.scenario))) writeShared(sharedRunKey(initial.scenario), run);
  const apiBase = getSimulatorAPIBase();
  const controls = createMutable<SimulatorControls>({
    run,
    refreshQueries: async (mode = "refetch") => {
      const queries = queryClient.getQueryCache().findAll({ type: "active" }).length;
      let observedFetching = false;
      const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
        if (event.query.state.fetchStatus === "fetching") observedFetching = true;
      });
      try {
        if (mode === "reset") await queryClient.resetQueries();
        else await queryClient.refetchQueries({ type: "active" });
        return { queries, observedFetching };
      } finally {
        unsubscribe();
      }
    },
    cache: async (mode) => {
      const count = queryClient.getQueryCache().getAll().length;
      if (mode === "clear") queryClient.clear();
      else await queryClient.invalidateQueries({ refetchType: "none" });
      return count;
    },
    queryClient,
    scenario: initial.scenario,
    latencyMs: initial.latencyMs,
    fail: initial.fail,
    scenarios: [],
    apiBase,
    failures: [],
    headers: simulatorHeaders,
    setScenario(name, options) {
      writeSession(STORAGE.scenario, name);
      writeShared(STORAGE.lastScenario, name);
      controls.scenario = name;
      // Preserve the synchronous compatibility API; the next request creates
      // a fresh isolated run, including when callers suppress the reload.
      if (!options?.preserveRun) {
        controls.run = crypto.randomUUID();
        writeShared(sharedRunKey(name), controls.run);
      }
      // This tab keeps its run under the new scenario's key; a preserved run
      // stays this tab's own and is never offered to other tabs of `name`.
      writeSession(tabRunKey(name), controls.run);
      console.info(`[sim] scenario → ${name}`);
      if (options?.reload !== false) reloadClean();
    },
    setLatency(ms, options) {
      writeSession(STORAGE.latency, ms === null ? null : String(ms));
      controls.latencyMs = ms;
      console.info(`[sim] latency → ${ms === null ? "scenario default" : `${ms}ms`}`);
      if (options?.reload !== false) reloadClean();
    },
    setFail(mode, options) {
      writeSession(STORAGE.fail, mode);
      controls.fail = mode;
      console.info(`[sim] fail → ${mode ?? "scenario default"}`);
      if (options?.reload !== false) reloadClean();
    },
    async reset(options) {
      const response = await fetch(`${apiBase}/__sim/reset`, {
        method: "POST",
        headers: { "content-type": "application/json", ...simulatorHeaders() },
        body: JSON.stringify({ run: controls.run }),
      });
      if (!response.ok) throw new Error(`simulator reset failed: ${response.status}`);
      console.info(`[sim] reset ${controls.scenario}`);
      if (options?.reload !== false) reloadClean();
    },
    async state() {
      const response = await fetch(`${apiBase}/__sim/state`, { headers: simulatorHeaders() });
      return (await response.json()) as Record<string, unknown>;
    },
    async listScenarios() {
      const response = await fetch(`${apiBase}/__sim/scenarios`);
      const data = (await response.json()) as { scenarios: SimulatorScenario[] };
      controls.scenarios = data.scenarios;
      return data.scenarios;
    },
  });
  window.__sim = controls;
  console.info(
    `[sim] simulator on · scenario ${controls.scenario} · mock ${apiBase} · window.__sim for controls`,
  );
  return controls;
}
