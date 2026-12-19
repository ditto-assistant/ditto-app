/** Product handlers stay private; scenario-sim owns runs, faults and controls. */
import { Simulator, defineScenario, route, type SetupContext } from "@omniaura/scenario-sim";
import { createBaseState, type MockState } from "./fixtures";
import { DEFAULT_SCENARIO, resolveScenario, scenarios, scenarioList } from "./scenarios";
import { handleConsoleRequest } from "./routes";
import { reconcileWorld } from "./worldInvariants";
import { routes as sharedRoutes } from "./definitions/routes.gen";

const worlds = new WeakMap<object, MockState>();
/** scenario-sim's clock starts every run at 2026-01-01T00:00:00Z (VIRTUAL_EPOCH). */
const VIRTUAL_EPOCH = Date.parse("2026-01-01T00:00:00Z");
/** Mid-month, far from any boundary: the default world clock (see Scenario.clockAt). */
export const DEFAULT_CLOCK_AT = "2026-01-15T12:00:00Z";
/** How far a scenario's world clock runs ahead of the run's virtual clock. */
export const clockOffsetFor = (name: string) =>
  Date.parse(scenarios.find((s) => s.name === name)?.clockAt ?? DEFAULT_CLOCK_AT) - VIRTUAL_EPOCH;
const shellPaths = [
  "/api/v5/auth/session",
  "/api/v5/auth/session/switch",
  "/api/v5/features",
  "/api/v5/entitlements",
  "/api/v5/companies",
  // The developer console's Terms gate stands in front of the shell, so its
  // reads are shell reads: error-api is about panels, not about the gate.
  "/api/v2/terms-of-service",
  ...["uid-pat", "uid-pat-personal"].map((uid) => `/api/v2/users/${uid}/tos-status`),
];

function snapshot(ctx: SetupContext, world: MockState) {
  for (const [key, value] of Object.entries(world)) {
    if (typeof value === "function") continue;
    const prior = ctx.state.get("world", key);
    if (prior && JSON.stringify(prior.value) === JSON.stringify(value)) continue;
    ctx.state.upsert("world", { id: key, value: structuredClone(value) });
  }
}

export function createConsoleSimulator() {
  const sim = new Simulator({
    defaultScenario: resolveScenario(
      process.env.MOCK_ANON === "1" ? "signed-out" : process.env.MOCK_SCENARIO,
    ).name,
    requestLatency: "replace",
    scenarios: scenarios.map((scenario) =>
      defineScenario({
        name: scenario.name,
        label: scenario.label,
        description: scenario.description,
        qa: scenario.qa,
        faults: { latencyMs: scenario.latencyMs, failMode: scenario.fail, shellPaths },
        setup(ctx) {
          const offset = clockOffsetFor(scenario.name);
          // Derived sums (an endpoint's spend covers its reviews) after the
          // scenario's own changes: worldInvariants.ts.
          const world = reconcileWorld(
            scenario.build(createBaseState(() => ctx.clock.wall() + offset)),
            ctx.clock.wall() + offset,
          );
          worlds.set(ctx.state, world);
          snapshot(ctx, world);
        },
        routes: [
          ...Object.values(sharedRoutes),
          route.any("/*", async (ctx) => {
            const world = worlds.get(ctx.state)!;
            const response = await handleConsoleRequest(ctx.request, world);
            if (!["GET", "HEAD", "OPTIONS"].includes(ctx.method)) snapshot(ctx, world);
            return response;
          }),
        ],
      }),
    ),
  });
  const handle = sim.handle.bind(sim);
  // Compatibility aliases for existing QA scripts. Explicit run IDs always win.
  sim.handle = async (request, options) => {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    if (origin) {
      const local = (host: string) => ["localhost", "127.0.0.1", "[::1]"].includes(host);
      const caller = URL.canParse(origin) ? new URL(origin) : null;
      if (
        !caller ||
        caller.origin !== origin ||
        !["https:", "http:"].includes(caller.protocol) ||
        (caller.hostname !== url.hostname && !(local(caller.hostname) && local(url.hostname)))
      )
        return new Response(null, { status: 403 });
    }
    if (request.method === "OPTIONS") return handle(request, options);
    // Keep the original streaming request body intact across the Node/Bun
    // adapter. Re-wrapping a live Request can stall its body on Bun.
    const headers = request.headers;
    const name = resolveScenario(
      headers.get("x-sim-scenario") ??
        url.searchParams.get("__scenario") ??
        cookie(request, "sim_scenario") ??
        sim.defaultScenario,
    ).name;
    if (!headers.has("x-sim-run") && !cookie(request, "sim_run") && !url.searchParams.has("__run"))
      headers.set("x-sim-run", name);
    const run =
      headers.get("x-sim-run") ?? cookie(request, "sim_run") ?? url.searchParams.get("__run")!;
    headers.set("x-sim-scenario", name);
    const effective = request;
    const reply = (body: unknown, extra: Record<string, string> = {}) =>
      Response.json(body, {
        headers: {
          "access-control-allow-origin": request.headers.get("origin") ?? "*",
          "access-control-allow-credentials": "true",
          vary: "origin",
          ...extra,
        },
      });
    if (url.pathname === "/__sim/scenarios")
      return reply({ default: DEFAULT_SCENARIO, scenarios: scenarioList() });
    if (url.pathname === "/__sim/scenario" && request.method === "POST") {
      const selected = resolveScenario(url.searchParams.get("name") ?? name).name;
      return reply(
        { scenario: selected },
        { "set-cookie": `sim_scenario=${selected}; Path=/; SameSite=Lax` },
      );
    }
    if (url.pathname === "/__sim/reset" && url.searchParams.has("scenario")) {
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const requested = url.searchParams.get("scenario")!.trim();
      const target = requested === "empty" ? resolveScenario(requested).name : requested;
      for (const existing of sim.api.runs())
        if (target === "all" || existing.scenario === target) sim.api.deleteRun(existing.id);
      return reply({ reset: target });
    }
    if (
      url.pathname === "/__sim/state" &&
      !url.searchParams.has("run") &&
      !url.searchParams.has("collection")
    ) {
      const active = await sim.runFor(effective, url);
      const world = worlds.get(active.state)!;
      const latency = headers.get("x-sim-latency") ?? cookie(request, "sim_latency");
      const fail = headers.get("x-sim-fail") ?? cookie(request, "sim_fail");
      return reply({
        ...sim.api.state(run),
        scenario: active.scenario.name,
        latencyMs: latency === null ? active.faults.latencyMs : Number(latency),
        fail: fail ?? active.faults.failMode,
        signedIn: world.signedIn,
        // The run's virtual clock. Fixture timestamps follow it (not the
        // browser's), so screens that window by "now" read it from here.
        now: (() => {
          const clock = (active as { clock?: { wall(): number } }).clock;
          return clock
            ? new Date(clock.wall() + clockOffsetFor(active.scenario.name)).toISOString()
            : null;
        })(),
        counts: {
          companies: world.companies.length,
          apps: world.apps.length,
          endpoints: world.endpoints.length,
        },
      });
    }
    // The control plane and requests must refer to the same lazily-created run.
    if (!sim.getRun(run)) await sim.runFor(effective, url);
    return handle(effective, options);
  };
  return sim;
}

function cookie(request: Request, name: string) {
  const value = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(name + "="));
  return value ? decodeURIComponent(value.slice(name.length + 1)) : null;
}

if (import.meta.main) {
  const { serveSimulator } = await import("@omniaura/scenario-sim/server");
  const server = await serveSimulator(createConsoleSimulator(), {
    port: Number(process.env.MOCK_API_PORT ?? 3400),
    host: process.env.MOCK_API_HOST ?? "localhost",
  });
  console.log(`mock Ditto API listening on ${server.url}`);
}
