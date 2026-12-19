import { assertShellLayout } from "../lib/shell-layout";
/**
 * Simulator smoke test: boots the mock API and both consoles in simulator mode
 * (Vite dev servers, stub identity), then drives real Chrome across every
 * scenario × key route and fails on uncaught errors, failed requests,
 * unexpected 4xx/5xx, missing shared launcher or a wrong scenario.
 *
 *   bun run test:simulator                      # both apps, all scenarios
 *   bun run test:simulator -- --app admin --scenario personal,org-member
 *
 * Screenshots land in .qa/simulator/. Ports: mock 3459, admin 3159, platform
 * 3259 so it can run next to a live `bun run simulator`.
 */
import { assertSimulatorStability } from "../lib/stability";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type Page } from "playwright";
import type { SimulatorControls } from "../../packages/core/src/simulator";
import {
  assertPortsAvailable,
  type AppName,
  APPS,
  type Child,
  consoleOf,
  loadScenarios,
  onExit,
  resolveRoutes,
  root,
  SIM_TEST_PORTS,
  slugify,
  buildApp,
  serveBuiltApp,
  startMock,
  stopAll,
  waitFor,
} from "../lib/sim";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    app: { type: "string" },
    scenario: { type: "string" },
    headed: { type: "boolean", default: false },
  },
  strict: false,
});

declare global {
  interface Window {
    __sim?: SimulatorControls;
  }
}

const outDir = join(process.env.QA_OUTPUT_DIR || join(root, "..", "console-qa"), "simulator");
mkdirSync(outDir, { recursive: true });

const apps: AppName[] = values.app
  ? (String(values.app).split(",") as AppName[]).filter((a) => APPS.includes(a))
  : [...APPS];
const allScenarios = await loadScenarios();
const wanted = values.scenario ? new Set(String(values.scenario).split(",")) : null;
const scenarios = allScenarios.filter((s) => !wanted || wanted.has(s.name));
if (scenarios.length === 0 || apps.length === 0) {
  console.error("nothing selected: check --app / --scenario");
  process.exit(2);
}

const mockBase = `http://localhost:${SIM_TEST_PORTS.mock}`;
type Finding = { app: string; scenario: string; route: string; kind: string; detail: string };
const findings: Finding[] = [];
const notes: string[] = [];
let checks = 0;

/** The `?company=` value for a scenario's QA workspace. */
function workspaceParam(workspace: { kind: string; companyId?: string } | undefined) {
  return workspace?.kind === "company" && workspace.companyId ? workspace.companyId : "personal";
}

async function settle(page: Page, slow: boolean) {
  await page
    .waitForLoadState("networkidle", { timeout: slow ? 15_000 : 8_000 })
    .catch(() => undefined);
  await page
    .waitForFunction(
      () => document.querySelectorAll(".skeleton, .spinner").length === 0,
      undefined,
      { timeout: slow ? 8_000 : 4_000 },
    )
    .catch(() => undefined);
  await page.waitForTimeout(200);
}

async function readSharedLauncher(page: Page) {
  return page
    .locator(".sp-fab")
    .first()
    .evaluate((el) => ({
      text: el.textContent ?? "",
      hidden: (el as HTMLButtonElement).hidden,
      corner: (el as HTMLElement).dataset.corner ?? "",
      visible: Boolean(el.getClientRects().length),
    }))
    .catch((error: Error) => ({ error: error.message }));
}

async function onboardingTemplateLayoutFinding(page: Page, expectedStatus: string) {
  const card = page.getByTestId("template-google-docs-notion");
  if ((await card.count()) !== 1) return "template card missing";
  const geometry = await card.evaluate((node) => {
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    };
    const rows = [...node.querySelectorAll(".onboarding-requirement")];
    return {
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      heading: box(node.querySelector(".onboarding-template-body > strong")!),
      rows: rows.map((row) => {
        const label = row.querySelector(".onboarding-requirement-copy strong")!;
        const icon = row.querySelector(".onboarding-requirement-icon")!;
        const status = row.querySelector(".onboarding-requirement-copy small")!;
        const style = getComputedStyle(label);
        return {
          row: box(row),
          label: box(label),
          icon: box(icon),
          text: label.textContent,
          status: status.textContent,
          display: style.display,
          visibility: style.visibility,
        };
      }),
    };
  });
  const valid =
    !geometry.overflow &&
    geometry.heading.width > 100 &&
    geometry.rows.length === 2 &&
    geometry.rows.every(
      (row) =>
        row.text &&
        row.status === expectedStatus &&
        row.label.width > 20 &&
        row.label.height > 0 &&
        row.display !== "none" &&
        row.visibility !== "hidden" &&
        row.label.left >= row.icon.right &&
        row.label.right <= row.row.right + 1 &&
        row.label.top >= row.row.top &&
        row.label.bottom <= row.row.bottom,
    );
  return valid ? null : JSON.stringify(geometry);
}

await assertPortsAvailable([SIM_TEST_PORTS.mock, ...apps.map((app) => SIM_TEST_PORTS[app])]);
const children: Child[] = [];
onExit(children);
children.push(startMock({ port: SIM_TEST_PORTS.mock, quiet: true }));
await waitFor(`${mockBase}/__sim/scenarios`);
// Built assets, not a dev server: see buildApp's comment in scripts/lib/sim.ts
// for the measured reason (1921 of 2129 requests per page were lucide-solid
// icon modules, which exhausts Chrome's sockets under CI load).
for (const app of apps) {
  await buildApp({ app, apiBase: mockBase, quiet: true });
  children.push(serveBuiltApp({ app, port: SIM_TEST_PORTS[app], quiet: true }));
  await waitFor(`http://localhost:${SIM_TEST_PORTS[app]}/`);
}

const browser = await chromium.launch({ channel: "chrome", headless: !values.headed });
try {
  for (const app of apps) {
    const consoleName = consoleOf[app];
    const appBase = `http://localhost:${SIM_TEST_PORTS[app]}`;
    for (const scenario of scenarios) {
      // Fresh fixtures per scenario so earlier runs' mutations do not leak.
      await fetch(`${mockBase}/__sim/reset?scenario=${scenario.name}`, { method: "POST" });
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        colorScheme: "light",
      });
      const page = await context.newPage();
      const add = (kind: string, detail: string, route = page.url()) => {
        findings.push({ app, scenario: scenario.name, route, kind, detail });
      };
      const routeLogs: string[] = [];
      const expectedStatus = (status: number) =>
        (scenario.qa.expectsErrors && status >= 500) ||
        (scenario.qa.expectsLogin && status === 401);
      page.on("console", (message) => {
        const text = message.text();
        if (text.startsWith("[sim] route ")) routeLogs.push(text);
        else if (message.type() === "error") {
          // Chrome logs every non-2xx resource; only unexpected statuses count.
          const status = Number(/status of (\d{3})/.exec(text)?.[1] ?? 0);
          if (!status || !expectedStatus(status)) add("console.error", text);
        }
      });
      page.on("pageerror", (error) => add("pageerror", error.message));
      page.on("requestfailed", (request) => {
        if (!request.url().includes("localhost") || request.url().includes("mock-trace")) return;
        void request.response().then((response) => {
          // Chromium reports 204 fetches as aborted after the response landed.
          if (response) return;
          add(
            "requestfailed",
            `${request.method()} ${request.url()} ${request.failure()?.errorText ?? ""}`,
          );
        });
      });
      page.on("response", (response) => {
        if (!response.url().startsWith(mockBase) || response.status() < 400) return;
        const path = new URL(response.url()).pathname;
        if (!expectedStatus(response.status()))
          add(`http ${response.status()}`, `${response.request().method()} ${path}`);
      });
      // Seed the workspace before boot; the scenario itself travels in the URL.
      await page.addInitScript(
        ({ key, workspace }) => {
          localStorage.setItem(key, JSON.stringify(workspace));
        },
        {
          key: `ditto:console:${consoleName}:workspace:uid-pat`,
          workspace: scenario.qa.workspace[consoleName],
        },
      );

      const routes = await resolveRoutes(scenario.qa.routes[consoleName], mockBase, scenario.name);
      let errorStates = 0;
      let draftPages = 0,
        scrollPages = 0,
        deepLinks = 0,
        endpointDetails = 0,
        endpointTabs = 0,
        endpointSections = 0,
        activityViews = 0;
      for (const route of routes) {
        checks += 1;
        const url = new URL(route, appBase);
        url.searchParams.set("scenario", scenario.name);
        // Name the workspace explicitly: a ?scenario= load otherwise lands in
        // that scenario's landing workspace, not the one seeded above.
        if (!url.searchParams.has("company"))
          url.searchParams.set("company", workspaceParam(scenario.qa.workspace[consoleName]));
        await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
        await settle(page, Boolean(scenario.qa.expectsSlow));

        const legacyBannerCount = await page.getByTestId("sim-banner").count();
        if (legacyBannerCount)
          add(
            "legacy-banner",
            `${legacyBannerCount} legacy SimulatorBanner node(s) rendered`,
            route,
          );
        const launcher = await readSharedLauncher(page);
        if ("error" in launcher)
          add("devtools-launcher", `shared launcher missing: ${launcher.error}`, route);
        else if (launcher.hidden || !launcher.visible)
          add("devtools-launcher", `shared launcher hidden: ${JSON.stringify(launcher)}`, route);
        else if (launcher.corner !== "top-right")
          add("devtools-launcher", `shared launcher corner ${launcher.corner}`, route);
        else if (!launcher.text.includes(`Simulator: ${scenario.name}`))
          add("devtools-launcher", `shared launcher says "${launcher.text.trim()}"`, route);

        const sim = await page
          .evaluate(() => window.__sim?.state())
          .catch((error: Error) => ({ error: error.message }));
        if (!sim || (sim as { scenario?: string }).scenario !== scenario.name)
          add("sim-hook", `window.__sim.state() → ${JSON.stringify(sim)}`, route);

        const text = await page.evaluate(() => document.body.innerText);
        if (text.includes("Nothing here.")) add("not-found", "route rendered the 404 view", route);
        // The developer home is first-run setup only for a new personal account
        // whose shared onboarding profile is unfinished; everyone else lands on
        // the overview.
        if (
          consoleName === "developer" &&
          new URL(route, appBase).pathname === "/" &&
          !scenario.qa.expectsLogin &&
          !scenario.qa.expectsErrors &&
          !scenario.qa.expectsSlow
        ) {
          checks += 1;
          const expected =
            scenario.qa.gate?.developer === "terms"
              ? "terms-screen"
              : scenario.name === "new-developer"
                ? "developer-get-started"
                : "developer-impact";
          if (!(await page.getByTestId(expected).count()))
            add("developer-home", `expected [data-testid=${expected}]`, route);
        }
        const loginVisible = await page.getByTestId("login-screen").count();
        if (scenario.qa.expectsLogin && !loginVisible)
          add("login-missing", "expected the login screen", route);
        if (!scenario.qa.expectsLogin && loginVisible)
          add("login-unexpected", "login screen rendered", route);
        const errbox = await page.locator(".errbox").count();
        errorStates += errbox;
        if (errbox && !scenario.qa.expectsErrors) {
          const detail = await page.locator(".errbox").first().textContent();
          add("error-state", (detail ?? "").trim().slice(0, 160), route);
        }
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        if (overflow > 1) add("horizontal-overflow", `${overflow}px`, route);
        if (route === "/templates" && scenario.name === "personal") {
          for (const width of [1280, 390]) {
            await page.setViewportSize({ width, height: 900 });
            const finding = await onboardingTemplateLayoutFinding(page, "Needs setup in Ditto");
            if (finding)
              add("onboarding-template-layout", `unresolved at ${width}px: ${finding}`, route);
            checks += 1;
          }
          await page.setViewportSize({ width: 1440, height: 900 });
          await page.route("**/api/v5/onboarding/journeys", async (request) => {
            if (request.request().method() !== "GET") return request.fallback();
            await request.fulfill({
              contentType: "application/json",
              body: JSON.stringify({
                journeys: [
                  {
                    id: "connected-template",
                    templateId: "google-docs-notion",
                    stage: "ready",
                    requirements: [
                      {
                        id: "google-docs",
                        label: "Connect Google Docs",
                        status: "connected",
                        accounts: [],
                      },
                      { id: "notion", label: "Connect Notion", status: "connected", accounts: [] },
                    ],
                  },
                ],
              }),
            });
          });
          await page.reload({ waitUntil: "domcontentloaded" });
          await settle(page, false);
          const connectedFinding = await onboardingTemplateLayoutFinding(page, "Connected");
          if (connectedFinding)
            add("onboarding-template-layout", `connected: ${connectedFinding}`, route);
          checks += 1;
          await page.unroute("**/api/v5/onboarding/journeys");
        }
        if (scenario.name === "org-owner") {
          const probe = async (target: string) => {
            checks += 2;
            try {
              const stability = await assertSimulatorStability(page);
              if (stability.some((result) => result.input)) draftPages++;
              if (stability.some((result) => result.scrollContainers > 0)) scrollPages++;
              for (const result of stability) {
                if (result.failures.length)
                  add(`stability-${result.mode}`, result.failures.join(", "), target);
              }
            } catch (error) {
              add("stability-probe", String(error), target);
            }
          };
          await probe(route);
          if (app === "platform" && /^\/endpoints\/[^/?]+/.test(route)) {
            endpointDetails += 1;
            for (const name of ["Connect", "Behavior", "Access & spend", "Activity"]) {
              const tab = page.getByRole("tab", { name, exact: true });
              await tab.click();
              await settle(page, false);
              if ((await tab.getAttribute("aria-selected")) !== "true")
                add("endpoint-tab", `${name} was not selected`, route);
              endpointTabs += 1;
              await probe(`${route}#${name}`);
              // Settings and Tools moved inside the job they serve. Exercise
              // each section so a passing tab sweep cannot skip their editors.
              const sections =
                name === "Behavior"
                  ? ["Model & routing", "Prompt", "Tools", "Memory", "Advanced"]
                  : name === "Access & spend"
                    ? ["Who can use it", "Budget & billing", "Data & recording"]
                    : [];
              for (const section of sections) {
                const sectionButton = page
                  .getByRole("navigation", { name: `${name} sections`, exact: true })
                  .getByRole("button", { name: section, exact: true });
                await sectionButton.click();
                await settle(page, false);
                if ((await sectionButton.getAttribute("aria-current")) !== "true")
                  add("endpoint-section", `${name} / ${section} was not selected`, route);
                if (section === "Model & routing") {
                  // Provider options still live behind a disclosure, now in
                  // Behavior's Model & routing section rather than Settings.
                  await page
                    .locator("#endpoint-settings-model")
                    .getByRole("button", { name: "Show", exact: true })
                    .click();
                  await page
                    .getByRole("textbox", { name: "Provider options (JSON)", exact: true })
                    .waitFor({ state: "visible" });
                }
                endpointSections += 1;
                await probe(`${route}#${name}/${section}`);
              }
              // Activity's views report what happened; controls live in the
              // other three tabs. Keep the view sweep and legacy links below.
              if (name !== "Activity") continue;
              for (const view of [
                "Savings & health",
                "Sessions & traces",
                "Providers",
                "Models seen",
                "Sub-agents",
                "Traffic",
              ]) {
                const viewButton = page.getByRole("button", { name: view, exact: true });
                await viewButton.click();
                await settle(page, false);
                if ((await viewButton.getAttribute("aria-pressed")) !== "true")
                  add("endpoint-activity", `${view} was not selected`, route);
                activityViews += 1;
                await probe(`${route}#${view}`);
              }
            }
            // A link written against a section that no longer exists resolves
            // to the one that absorbed it. Nothing fails when this breaks —
            // an unknown ?tab= just opens Connect — so it is asserted here.
            for (const [retired, view] of [
              ["sessions", "Sessions & traces"],
              ["providers", "Providers"],
              ["models", "Models seen"],
              ["traffic", "Traffic"],
              ["subagents", "Sub-agents"],
            ]) {
              const deep = new URL(route, appBase);
              deep.searchParams.set("scenario", scenario.name);
              deep.searchParams.set("company", workspaceParam(scenario.qa.workspace[consoleName]));
              deep.searchParams.set("tab", retired);
              await page.goto(deep.toString(), { waitUntil: "domcontentloaded" });
              await settle(page, false);
              const selected = await page
                .getByRole("tab", { name: "Activity", exact: true })
                .getAttribute("aria-selected");
              const pressed = await page
                .getByRole("button", { name: view, exact: true })
                .getAttribute("aria-pressed");
              if (selected !== "true" || pressed !== "true")
                add(
                  "deep-link",
                  `?tab=${retired} → Activity selected=${selected}, ${view} pressed=${pressed}`,
                  route,
                );
              deepLinks += 1;
            }
          }
        }
        await page.screenshot({
          path: join(outDir, `${app}-${scenario.name}-${slugify(route)}.png`),
          fullPage: true,
        });
      }
      if (scenario.name === "org-owner") {
        // A sweep that inspected nothing passes silently, so the counts are
        // asserted and then printed beside the verdict. The deep links are the
        // endpoint detail's retired ?tab= values, so only the developer
        // console has any to check — asserting a floor for admin fails a
        // console that has no endpoints rather than catching anything.
        const wantDeepLinks = app === "platform" ? 3 : 0;
        if (draftPages < 3 || scrollPages < 2 || deepLinks < wantDeepLinks)
          add(
            "stability-coverage",
            `Insufficient targets: ${draftPages} draft pages, ${scrollPages} scrolled pages, ${deepLinks} retired deep links (wanted ${wantDeepLinks})`,
          );
        if (
          app === "platform" &&
          (endpointDetails === 0 ||
            endpointTabs !== endpointDetails * 4 ||
            endpointSections !== endpointDetails * 8 ||
            activityViews !== endpointDetails * 6)
        )
          add(
            "endpoint-coverage",
            `${endpointDetails} endpoints, ${endpointTabs} tabs, ${endpointSections} sections, ${activityViews} Activity views`,
          );
        notes.push(
          `${app} stability: ${draftPages} draft pages, ${scrollPages} scrolled pages, ${deepLinks} retired deep links, delayed refetch and reset verified; ${endpointDetails} endpoints, ${endpointTabs} tabs, ${endpointSections} sections, ${activityViews} Activity views`,
        );
      }
      // Panels without an ErrorState render blank on 503 — worth a look, not a failure.
      if (scenario.qa.expectsErrors && errorStates === 0)
        notes.push(
          `${app} · ${scenario.name}: no .errbox rendered on any route — panels go blank on 503`,
        );
      if (routeLogs.length === 0) add("route-log", "no [sim] route console lines observed");

      if (scenario.name === "org-owner") {
        for (const finding of await assertShellLayout(page)) add("shell-layout", finding);
      }

      // Stub sign-in: the login screen must get the user in without Firebase.
      if (scenario.qa.expectsLogin) {
        checks += 1;
        await page
          .getByTestId("sign-in-google")
          .click()
          .catch((error: Error) => add("sign-in", `no sign-in-google button: ${error.message}`));
        await settle(page, false);
        if (await page.getByTestId("login-screen").count())
          add("sign-in", "still on the login screen after the stub sign-in");
        await page.screenshot({ path: join(outDir, `${app}-${scenario.name}-signed-in.png`) });
        await fetch(`${mockBase}/__sim/reset?scenario=${scenario.name}`, { method: "POST" });
      }
      await context.close();
    }

    // window.__sim: switching scenario without reload changes what the mock serves.
    checks += 1;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(`${appBase}/?scenario=org-owner&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await settle(page, false);
    const switched = await page.evaluate(async () => {
      window.__sim!.setScenario("personal", { reload: false });
      const state = (await window.__sim!.state()) as {
        scenario: string;
        counts: { companies: number };
      };
      window.__sim!.setLatency(250, { reload: false });
      const headers = window.__sim!.headers();
      return { ...state, headers };
    });
    if (switched.scenario !== "personal" || switched.counts.companies !== 1)
      findings.push({
        app,
        scenario: "org-owner",
        route: "/",
        kind: "sim-hook",
        detail: `setScenario did not take: ${JSON.stringify(switched)}`,
      });
    if (switched.headers["X-Sim-Latency"] !== "250")
      findings.push({
        app,
        scenario: "org-owner",
        route: "/",
        kind: "sim-hook",
        detail: `setLatency header missing: ${JSON.stringify(switched.headers)}`,
      });
    await context.close();
  }
} finally {
  await browser.close();
  stopAll(children);
}

const report = findings
  .map((f) => `${f.app} · ${f.scenario} · ${f.route} · ${f.kind}: ${f.detail}`)
  .join("\n");
await Bun.write(
  join(outDir, "report.txt"),
  [report || "clean", ...notes.map((n) => `note: ${n}`)].join("\n") + "\n",
);
for (const note of notes) console.log(`note: ${note}`);
if (findings.length > 0) {
  console.error(
    `simulator smoke: ${findings.length} finding(s) across ${checks} checks\n${report}`,
  );
  process.exit(1);
}
console.log(
  `simulator smoke clean · ${apps.length} app(s) × ${scenarios.length} scenario(s), ${checks} checks · screenshots in ${outDir}`,
);
process.exit(0);
