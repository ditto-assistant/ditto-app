import { assertShellLayout } from "./lib/shell-layout";
/**
 * Chrome QA harness for both consoles.
 *
 * 1. starts the mock API, 2. serves each built console (dist/client) as an SPA,
 * 3. drives real Google Chrome through Playwright across every mock scenario ×
 *    its key routes at a desktop and a phone viewport, 4. screenshots every
 *    page into .qa/<scenario>/ and fails on console errors, failed requests,
 *    unexpected 4xx/5xx, rendered error states or horizontal overflow.
 *
 *   bun run build && bun run qa
 *   bun run qa -- --scenario org-owner,personal --console admin
 *
 * Scenarios are selected with the mock's `sim_scenario` cookie, so the
 * production build needs no simulator code. The `slow-api` and `error-api`
 * scenarios expect skeletons / 503s and only fail on crashes and layout.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type Page } from "playwright";
import type { ConsoleName } from "../tools/mock-api/scenarios";
import { loadScenarios, resolveRoutes, root, slugify, waitFor } from "./lib/sim";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: { scenario: { type: "string" }, console: { type: "string" } },
  strict: false,
});

const outDir = join(process.env.QA_OUTPUT_DIR || join(root, "..", "console-qa"), "production");
mkdirSync(outDir, { recursive: true });

const portOffset = Number(process.env.QA_PORT_OFFSET || 0);
const MOCK_PORT = 3499 + portOffset;
const mockBase = `http://localhost:${MOCK_PORT}`;
const viewports = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
];

const consoles: Array<{ name: ConsoleName; dist: string; port: number }> = [
  { name: "admin", dist: join(root, "apps/admin/dist/client"), port: 3591 + portOffset },
  { name: "developer", dist: join(root, "apps/platform/dist/client"), port: 3592 + portOffset },
];
const selectedConsoles = values.console
  ? consoles.filter((c) => String(values.console).split(",").includes(c.name))
  : consoles;
const allScenarios = await loadScenarios();
const scenarios = values.scenario
  ? allScenarios.filter((s) => String(values.scenario).split(",").includes(s.name))
  : allScenarios;
if (scenarios.length === 0 || selectedConsoles.length === 0) {
  console.error("nothing selected: check --scenario / --console");
  process.exit(2);
}

function serveSPA(dir: string, port: number) {
  const index = readFileSync(join(dir, "index.html"));
  const types: Record<string, string> = {
    ".js": "text/javascript",
    ".css": "text/css",
    ".svg": "image/svg+xml",
    ".ttf": "font/ttf",
    ".json": "application/json",
    ".html": "text/html",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".webmanifest": "application/manifest+json",
  };
  return Bun.serve({
    port,
    fetch(request) {
      let path: string;
      try {
        path = decodeURIComponent(new URL(request.url).pathname);
      } catch {
        return new Response(null, { status: 400 });
      }
      if (path.includes("\0") || path.split(/[\\/]/).includes(".."))
        return new Response(null, { status: 400 });
      const file = join(dir, path);
      if (path !== "/" && existsSync(file) && statSync(file).isFile()) {
        const ext = path.slice(path.lastIndexOf("."));
        return new Response(Bun.file(file), {
          headers: { "content-type": types[ext] ?? "application/octet-stream" },
        });
      }
      return new Response(index, { headers: { "content-type": "text/html" } });
    },
  });
}

type Finding = {
  scenario: string;
  console: string;
  route: string;
  viewport: string;
  kind: string;
  detail: string;
};
const findings: Finding[] = [];
let pages = 0;

async function settle(page: Page, slow: boolean) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  // Wait until no skeletons remain (queries resolved) or give up.
  await page
    .waitForFunction(
      () => document.querySelectorAll(".skeleton, .spinner").length === 0,
      undefined,
      { timeout: slow ? 8000 : 4000 },
    )
    .catch(() => undefined);
  await page.waitForTimeout(250);
}

async function run() {
  let bundlesInspected = 0;
  const scan = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isDirectory()) scan(file);
      else if (entry.name.endsWith(".js")) {
        bundlesInspected++;
        if (
          /__SOLID_PULSE__|__SOLID_GRAB__|data-solid-pulse|solid-grab-badge|tsqd-parent-container|Filter queries by query key/.test(
            readFileSync(file, "utf8"),
          )
        )
          throw new Error("production bundle includes developer runtime: " + file);
      }
    }
  };
  for (const console_ of selectedConsoles) scan(console_.dist);
  if (bundlesInspected === 0) throw new Error("no production JavaScript bundles inspected");
  console.log(
    "production developer-runtime exclusion: " + bundlesInspected + " JavaScript bundles inspected",
  );
  const mock = Bun.spawn(["bun", "run", join(root, "tools/mock-api/server.ts")], {
    env: { ...process.env, MOCK_API_PORT: String(MOCK_PORT) },
    stdout: "ignore",
    stderr: "inherit",
  });
  const servers: ReturnType<typeof serveSPA>[] = [];
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    await waitFor(`${mockBase}/__sim/scenarios`);
    for (const c of selectedConsoles) servers.push(serveSPA(c.dist, c.port));
    browser = await chromium.launch({ channel: "chrome", headless: true });
    for (const scenario of scenarios) {
      const qa = scenario.qa;
      const expectedStatus = (status: number) =>
        (qa.expectsErrors && status >= 500) || (qa.expectsLogin && status === 401);
      const shots = join(outDir, scenario.name);
      mkdirSync(shots, { recursive: true });
      for (const console_ of selectedConsoles) {
        const routes = await resolveRoutes(qa.routes[console_.name], mockBase, scenario.name);
        for (const viewport of viewports) {
          // Fresh fixtures for every pass so earlier clicks do not leak.
          await fetch(`${mockBase}/__sim/reset?scenario=${scenario.name}`, { method: "POST" });
          const context = await browser.newContext({
            viewport: { width: viewport.width, height: viewport.height },
            isMobile: "isMobile" in viewport ? viewport.isMobile : false,
            hasTouch: "hasTouch" in viewport ? viewport.hasTouch : false,
            deviceScaleFactor: "deviceScaleFactor" in viewport ? viewport.deviceScaleFactor : 1,
            colorScheme: "light",
          });
          // The mock reads the scenario from this cookie (same-site: localhost).
          await context.addCookies([{ name: "sim_scenario", value: scenario.name, url: mockBase }]);
          const page = await context.newPage();
          const add = (kind: string, detail: string, route = page.url()) =>
            findings.push({
              scenario: scenario.name,
              console: console_.name,
              route,
              viewport: viewport.name,
              kind,
              detail,
            });
          page.on("console", (message) => {
            if (message.type() !== "error") return;
            const status = Number(/status of (\d{3})/.exec(message.text())?.[1] ?? 0);
            if (!status || !expectedStatus(status)) add("console.error", message.text());
          });
          page.on("pageerror", (error) => add("pageerror", error.message));
          page.on("requestfailed", (request) => {
            if (request.url().includes("mock-trace")) return;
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
            if (response.status() < 400 || !response.url().startsWith(mockBase)) return;
            if (expectedStatus(response.status())) return;
            add(
              `http ${response.status()}`,
              `${response.request().method()} ${new URL(response.url()).pathname}`,
            );
          });
          // Seed the API base + workspace before the app boots.
          await page.addInitScript(
            ({ apiBase, key, workspace }) => {
              localStorage.setItem("ditto:dev-api-base-url", apiBase);
              localStorage.setItem(key, JSON.stringify(workspace));
            },
            {
              apiBase: mockBase,
              key: `ditto:console:${console_.name}:workspace:uid-pat`,
              workspace: qa.workspace[console_.name],
            },
          );

          for (const route of routes) {
            pages += 1;
            await page.goto(`http://localhost:${console_.port}${route}`, {
              waitUntil: "domcontentloaded",
            });
            await settle(page, Boolean(qa.expectsSlow));
            const devtools = await page.evaluate(() => ({
              pulse: !!window.__SOLID_PULSE__,
              grab: !!window.__SOLID_GRAB__,
              simulator: !!window.__sim,
              widgets: document.querySelectorAll(
                '[data-solid-pulse], .solid-grab-badge, [data-testid="sim-banner"]',
              ).length,
            }));
            if (devtools.pulse || devtools.grab || devtools.simulator || devtools.widgets)
              add("production-devtools-leak", JSON.stringify(devtools), route);
            const overflow = await page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
            );
            if (overflow > 1)
              add("horizontal-overflow", `${overflow}px wider than viewport`, route);
            const text = await page.evaluate(() => document.body.innerText);
            if (text.includes("Nothing here."))
              add("not-found", "route rendered the 404 view", route);
            const loginVisible = (await page.getByTestId("login-screen").count()) > 0;
            if (qa.expectsLogin && !loginVisible)
              add("login-missing", "expected the login screen", route);
            if (!qa.expectsLogin && loginVisible)
              add("login-unexpected", "login screen rendered", route);
            const gated = qa.gate?.[console_.name] === "terms";
            const termsVisible = (await page.getByTestId("terms-screen").count()) > 0;
            if (gated && !termsVisible)
              add("terms-missing", "expected the Terms of Service gate", route);
            if (!gated && termsVisible)
              add("terms-unexpected", "Terms of Service gate rendered", route);
            if (!qa.expectsErrors) {
              const errorBox = await page.evaluate(() =>
                Array.from(document.querySelectorAll(".errbox"))
                  .map((e) => e.textContent?.trim() ?? "")
                  .join(" | "),
              );
              if (errorBox) add("error-state", errorBox.slice(0, 200), route);
            }
            await page.screenshot({
              path: join(shots, `${console_.name}-${viewport.name}-${slugify(route)}.png`),
              fullPage: true,
            });
          }

          if (viewport.name === "desktop" && !qa.expectsErrors && !qa.expectsSlow) {
            // Appearance: every kit theme in both modes must apply to <html> and render
            // without errors. Screenshots land beside the route shots for eyeballing.
            await page.goto(`http://localhost:${console_.port}${routes[0] ?? "/"}`, {
              waitUntil: "domcontentloaded",
            });
            await settle(page, false);
            const trigger = page.getByTestId("appearance-trigger").first();
            if ((await trigger.count()) === 0) {
              add("appearance-missing", "no appearance trigger in the top bar", routes[0] ?? "/");
            } else {
              for (const mode of ["light", "dark"] as const) {
                for (const theme of ["carbon", "parchment", "signal", "vermilion", "tide"]) {
                  await trigger.click();
                  await page.getByTestId(`mode-${mode}`).click();
                  await page.getByTestId(`theme-${theme}`).click();
                  await page.waitForTimeout(80);
                  const applied = await page.evaluate(() => ({
                    theme: document.documentElement.getAttribute("data-ditto-theme"),
                    mode: document.documentElement.getAttribute("data-ditto-mode"),
                  }));
                  if (applied.theme !== theme || applied.mode !== mode)
                    add(
                      "appearance",
                      `picked ${theme}/${mode}, html has ${JSON.stringify(applied)}`,
                    );
                  await page.keyboard.press("Escape");
                  await page.screenshot({
                    path: join(shots, `${console_.name}-theme-${theme}-${mode}.png`),
                  });
                }
              }
              // Back to the console default so later passes are not tinted by this one.
              await trigger.click();
              const reset = page.getByTestId("appearance-reset");
              if ((await reset.count()) > 0) await reset.click();
              await page.keyboard.press("Escape");
            }
          }

          if (qa.dittosRoute && !qa.expectsErrors && !qa.expectsSlow && !qa.gate?.[console_.name]) {
            // Interaction smoke: a Ditto row's actions menu, then the Keys panel inline.
            await page.goto(`http://localhost:${console_.port}${qa.dittosRoute[console_.name]}`, {
              waitUntil: "domcontentloaded",
            });
            await settle(page, false);
            await page
              .getByRole("button", { name: /^Actions for Ditto$/ })
              .first()
              .click();
            await page.waitForTimeout(200);
            await page.screenshot({
              path: join(shots, `${console_.name}-${viewport.name}-dittos-menu.png`),
            });
            // Developer offers Keys; Admin (people and access) offers Access first. A
            // plain member sees every panel disabled, so pick the first enabled one.
            const panelItem = page.getByRole("menuitemcheckbox", { disabled: false }).first();
            if ((await panelItem.count()) > 0) {
              await panelItem.click();
              await settle(page, false);
              await page.screenshot({
                path: join(shots, `${console_.name}-${viewport.name}-dittos-panel.png`),
                fullPage: true,
              });
            } else {
              await page.keyboard.press("Escape");
            }
            // Row click (name/avatar, not the menu) opens the Ditto's detail page.
            await page
              .getByRole("list", { name: "Spaces" })
              .getByRole("link", { name: "Open Ditto", exact: true })
              .click();
            await page.waitForURL(/\/dittos\/[^/?]+$/, { timeout: 4000 });
            await settle(page, false);
            await page.screenshot({
              path: join(shots, `${console_.name}-${viewport.name}-dittos-open.png`),
              fullPage: true,
            });
            // People picker: typing into the grant input must suggest directory
            // members instantly and mark outside accounts External.
            const picker = page.getByRole("combobox", { name: "Email or @handle" });
            if ((await picker.count()) > 0) {
              await picker.fill("sa");
              const listbox = page.getByRole("listbox", { name: /Email or @handle/ });
              await listbox.waitFor({ timeout: 4000 });
              // The directory answers first; the global search lands after a debounce.
              // Either way at least one suggestion must show up for "sa".
              const firstOption = listbox.getByRole("option").first();
              const suggested = await firstOption
                .waitFor({ timeout: 4000 })
                .then(() => true)
                .catch(() => false);
              if (!suggested) {
                findings.push({
                  scenario: scenario.name,
                  console: console_.name,
                  viewport: viewport.name,
                  route: page.url(),
                  kind: "people-picker",
                  detail: `no suggestions for 'sa' (listbox: ${JSON.stringify(await listbox.textContent())})`,
                });
              }
              await page.screenshot({
                path: join(shots, `${console_.name}-${viewport.name}-dittos-picker.png`),
                fullPage: true,
              });
              await page.keyboard.press("Escape");
            }
          }

          if (!qa.expectsLogin && !qa.gate?.[console_.name]) {
            // Interaction smoke: open the context switcher and the mobile menu.
            await page.goto(`http://localhost:${console_.port}/`, {
              waitUntil: "domcontentloaded",
            });
            await settle(page, Boolean(qa.expectsSlow));
            await page
              .getByTestId("context-switcher")
              .click()
              .catch(() => undefined);
            await page.waitForTimeout(200);
            await page.screenshot({
              path: join(shots, `${console_.name}-${viewport.name}-switcher.png`),
            });
            await page.keyboard.press("Escape");
            const accountMenu = page.getByTestId("account-menu").first();
            if ((await accountMenu.count()) > 0) {
              await accountMenu.click();
              await page.waitForTimeout(120);
              await page.screenshot({
                path: join(shots, `${console_.name}-${viewport.name}-account.png`),
              });
              await page.keyboard.press("Escape");
            }
            if (viewport.name === "mobile") {
              await page.keyboard.press("Escape");
              await page.getByTestId("open-menu").click();
              await page.waitForTimeout(250);
              await page.screenshot({
                path: join(shots, `${console_.name}-${viewport.name}-menu.png`),
              });
            }
          } else if (qa.expectsLogin && (await page.getByTestId("sign-in-google").count()) === 0) {
            // Production builds sign in through Firebase; only the simulator can stub it.
            add("sign-in", "login screen has no provider buttons", "/");
          }
          if (scenario.name === "org-owner" && viewport.name === "desktop") {
            await page.keyboard.press("Escape");
            for (const finding of await assertShellLayout(page)) add("shell-layout", finding, "/");
          }
          await context.close();
        }
      }
    }
  } finally {
    try {
      await browser?.close();
    } finally {
      mock.kill();
      for (const server of servers) server.stop(true);
    }
  }

  const report = findings
    .map(
      (f) => `${f.scenario} · ${f.console} · ${f.viewport} · ${f.route} · ${f.kind}: ${f.detail}`,
    )
    .join("\n");
  await Bun.write(join(outDir, "report.txt"), report || "clean\n");
  if (findings.length > 0) {
    console.error(`QA found ${findings.length} issue(s) across ${pages} page loads:\n${report}`);
    process.exit(1);
  }
  console.log(
    `QA clean · ${scenarios.length} scenario(s) × ${selectedConsoles.length} console(s), ${pages} page loads · screenshots in ${outDir}`,
  );
}

await run();
