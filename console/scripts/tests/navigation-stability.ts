/**
 * Navigation stability: moving around a console must not interrupt the page.
 *
 *   bun run test:navigation                        # both apps, default scenarios
 *   bun run test:navigation -- --app platform --scenario org-owner
 *
 * Boots the mock and each app's simulator build (see buildApp in lib/sim.ts
 * for why not a dev server), visits every QA route of each scenario once to
 * fill the cache, then revisits every route twice with client-side
 * navigation: warm (cache fresh) and stale (cache marked stale, so each query
 * refetches in the background, as after staleTime). Mock latency is raised so
 * a loading state that shows at all shows long enough to be seen.
 *
 * A revisit fails on any loading indicator inserted into the page, any
 * component remounted after a response landed, any detached DOM, or any
 * disposal of the shell. See scripts/lib/navigation-probe.ts for how each is
 * detected and AGENTS.md "Navigation stability" for the rules that keep them
 * from coming back.
 *
 * Ports: QA_PORT_OFFSET + 3459/3159/3259, like the simulator smoke. Run
 * built-browser harnesses serially: they share dist/simulator.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { type NavigationProbeResult, probeNavigation } from "../lib/navigation-probe";
import {
  type AppName,
  APPS,
  assertPortsAvailable,
  buildApp,
  type Child,
  consoleOf,
  loadScenarios,
  onExit,
  resolveRoutes,
  root,
  serveBuiltApp,
  SIM_TEST_PORTS,
  startMock,
  stopAll,
  waitFor,
} from "../lib/sim";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    app: { type: "string" },
    scenario: { type: "string" },
    latency: { type: "string", default: "250" },
    headed: { type: "boolean", default: false },
  },
  strict: false,
});

/**
 * Routes whose revisit is allowed to show a loading state, each with the
 * reason. Keep this short: an entry here is a known interruption.
 */
const ALLOWED: Record<string, string> = {};

const DEFAULT_SCENARIOS = ["org-owner", "personal"];
const apps: AppName[] = values.app
  ? (String(values.app).split(",") as AppName[]).filter((a) => APPS.includes(a))
  : [...APPS];
const wanted = new Set(values.scenario ? String(values.scenario).split(",") : DEFAULT_SCENARIOS);
const scenarios = (await loadScenarios()).filter((s) => wanted.has(s.name));
if (apps.length === 0 || scenarios.length === 0) {
  console.error("nothing selected: check --app / --scenario");
  process.exit(2);
}
const latency = Number(values.latency);
const outDir = join(process.env.QA_OUTPUT_DIR || join(root, "..", "console-qa"), "navigation");
mkdirSync(outDir, { recursive: true });

await assertPortsAvailable([SIM_TEST_PORTS.mock, ...apps.map((app) => SIM_TEST_PORTS[app])]);
const children: Child[] = [];
onExit(children);
const mockBase = `http://localhost:${SIM_TEST_PORTS.mock}`;
children.push(startMock({ port: SIM_TEST_PORTS.mock, quiet: true }));
await waitFor(`${mockBase}/__sim/scenarios`);
for (const app of apps) {
  await buildApp({ app, apiBase: mockBase, quiet: true });
  children.push(serveBuiltApp({ app, port: SIM_TEST_PORTS[app], quiet: true }));
  await waitFor(`http://localhost:${SIM_TEST_PORTS[app]}/`);
}

type Failure = { app: AppName; scenario: string; pass: string } & NavigationProbeResult;
const failures: Failure[] = [];
const report: string[] = [];
let inspected = 0;
let focusLanded = 0;
let focusOnHeading = 0;
const browser = await chromium.launch({ channel: "chrome", headless: !values.headed });
try {
  for (const app of apps) {
    const consoleName = consoleOf[app];
    for (const scenario of scenarios) {
      const routes = [
        ...new Set(await resolveRoutes(scenario.qa.routes[consoleName], mockBase, scenario.name)),
      ].filter((route) => !route.startsWith("/join/"));
      await fetch(`${mockBase}/__sim/reset?scenario=${scenario.name}`, { method: "POST" });
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addInitScript(
        ({ key, workspace }) => localStorage.setItem(key, JSON.stringify(workspace)),
        {
          key: `ditto:console:${consoleName}:workspace:uid-pat`,
          workspace: scenario.qa.workspace[consoleName],
        },
      );
      const page = await context.newPage();
      const base = `http://localhost:${SIM_TEST_PORTS[app]}`;
      await page.goto(`${base}/?scenario=${scenario.name}&latency=${latency}`, {
        waitUntil: "domcontentloaded",
      });
      await page.waitForFunction(
        () =>
          Boolean(
            (window as { __consoleRouter?: unknown }).__consoleRouter &&
            (window as { __SOLID_PULSE__?: unknown }).__SOLID_PULSE__ &&
            document.querySelector("#main"),
          ),
        undefined,
        { timeout: 30_000 },
      );
      const settleMs = latency * 3 + 400;
      // Fill the cache: the first visit may load. Twice, because a route can
      // move the workspace (an organization's app selects that organization),
      // and the revisits below replay this exact order.
      for (let fill = 0; fill < 2; fill += 1)
        for (const route of routes)
          await page.evaluate(probeNavigation, { route, stale: false, settleMs });
      for (const pass of ["warm", "stale"] as const) {
        for (const route of routes) {
          // Arrive from elsewhere so the route's page really mounts again.
          const away = route === routes[0] ? routes[1] : routes[0];
          if (away) await page.evaluate(probeNavigation, { route: away, stale: false, settleMs });
          const result = await page.evaluate(probeNavigation, {
            route,
            stale: pass === "stale",
            settleMs,
          });
          inspected += 1;
          const bad =
            result.error ||
            (!ALLOWED[route] && result.loading.length) ||
            result.remountAfterResponse.length ||
            result.detach.length ||
            result.shell.length ||
            result.focusProblem;
          if (!result.focusProblem) focusLanded += 1;
          if (result.focused.includes("page heading")) focusOnHeading += 1;
          const line = `${bad ? "FAIL" : "ok  "} ${app} ${scenario.name} ${pass} ${route}`;
          report.push(line, ...describe(result));
          if (bad) {
            failures.push({ app, scenario: scenario.name, pass, ...result });
            console.log(line);
            for (const detail of describe(result)) console.log(detail);
          }
        }
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
  stopAll(children);
}

function describe(result: NavigationProbeResult) {
  return [
    result.error ? `     error: ${result.error}` : "",
    result.loading.length ? `     loading shown: ${result.loading.join(", ")}` : "",
    result.remountAfterResponse.length
      ? `     remounted after a response: ${result.remountAfterResponse.join(", ")}`
      : "",
    result.detach.length ? `     detached: ${result.detach.join(" | ")}` : "",
    result.shell.length ? `     shell disposed: ${result.shell.join(", ")}` : "",
    result.focusProblem ? `     focus: ${result.focusProblem}` : "",
    ...result.fetches.map((fetch) => `       fetch ${fetch}`),
  ].filter(Boolean);
}

const summary = `navigation stability: revisits inspected=${inspected} failures=${failures.length} focus-in-new-page=${focusLanded} on-its-h1=${focusOnHeading} (apps=${apps.join(",")} scenarios=${scenarios.map((s) => s.name).join(",")} latency=${latency}ms)`;
report.push(summary);
writeFileSync(join(outDir, "report.txt"), report.join("\n") + "\n");
console.log(summary);
if (inspected === 0 || failures.length > 0) process.exit(1);
