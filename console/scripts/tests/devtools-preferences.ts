/** Browser regression: durable settings, native Query UI and one Inspect tab. */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import {
  buildApp,
  serveBuiltApp,
  startApp,
  startMock,
  waitFor,
  stopAll,
  onExit,
  assertPortsAvailable,
  type Child,
} from "../lib/sim";
const children: Child[] = [];
onExit(children);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const built = process.argv.includes("--built");
const apiBase = "http://localhost:3487";
mkdirSync(".qa/preferences", { recursive: true });
let checks = 0;
try {
  await assertPortsAvailable([3487, 3187, 3287]);
  children.push(startMock({ port: 3487, quiet: true }));
  await waitFor(apiBase + "/__sim/scenarios");
  for (const [app, port] of [
    ["admin", 3187],
    ["platform", 3287],
  ] as const) {
    if (built) {
      await buildApp({ app, apiBase, quiet: true });
      children.push(serveBuiltApp({ app, port }));
    } else children.push(startApp({ app, port, apiBase, quiet: true }));
    const url = "http://localhost:" + port;
    await waitFor(url);
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const run = (name: string, args = {}) =>
      page.evaluate(({ name, args }) => window.__SOLID_PULSE__!.run(name, args), { name, args });
    await page.goto(url + "/?scenario=org-owner&company=personal");
    await page.waitForFunction(() => !!window.__SOLID_PULSE__);
    await run("panel.open");
    const featureNames = [
      "solid",
      "dom",
      "flash",
      "network",
      "query",
      "queryOverlay",
      "verboseComputations",
      "captureBodies",
    ];
    for (const name of featureNames) await page.locator('[data-feature="' + name + '"]').check();
    await page.locator('[data-arg="component"]').fill("PersistedComponent");
    await page.locator('[data-arg="component"]').press("Tab");
    await run("filters.set", { kinds: "net,query", text: "persisted-filter" });
    await run("panel.pin", { corner: "bottom-left" });
    await page.locator('[data-tab="query"]').click();
    const native = page.locator('[data-slot="query-devtools"] .tsqd-parent-container');
    await native.waitFor({ state: "visible" });
    await page.getByRole("textbox", { name: "Filter queries by query key" }).waitFor();
    await page.getByRole("textbox", { name: "Filter queries by query key" }).fill("companies");
    await page
      .locator('[data-slot="query-devtools"]')
      .getByRole("button", { name: /\["companies"\]/ })
      .click();
    await page.getByText("Query Details", { exact: true }).waitFor();
    checks++;
    for (const width of [390, 860, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const box = await native.boundingBox();
      const drawer = await page.locator(".sp-drawer").boundingBox();
      if (
        !box ||
        !drawer ||
        box.width < 100 ||
        box.height < 100 ||
        box.x < drawer.x ||
        box.x + box.width > drawer.x + drawer.width + 1
      )
        throw new Error("native panel overflow: " + JSON.stringify({ box, drawer }));
      await page.screenshot({
        path: ".qa/preferences/" + app + "-" + (built ? "built" : "dev") + "-" + width + ".png",
      });
      checks++;
    }
    for (const target of ["reload", "/inbox", "reload"]) {
      if (target === "reload") await page.reload();
      else await page.goto(url + target + "?scenario=org-owner&company=personal");
      await page.waitForFunction(() => !!window.__SOLID_PULSE__);
      const state = await run("status");
      const panel = await run("panel.status");
      if (!state.ok || !panel.ok) throw new Error("missing persisted runtime");
      const s = state.value as {
        features: Record<string, boolean>;
        filters: { text: string; component: string; kinds: string[] };
      };
      const p = panel.value as { open: boolean; tab: string; corner: string; tabs: string[] };
      if (
        !featureNames.every((n) => s.features[n]) ||
        s.filters.text !== "persisted-filter" ||
        s.filters.component !== "PersistedComponent" ||
        s.filters.kinds.join(",") !== "net,query"
      )
        throw new Error("settings lost: " + JSON.stringify(s));
      if (
        !p.open ||
        p.tab !== "query" ||
        p.corner !== "bottom-left" ||
        p.tabs.includes("solid-grab") ||
        p.tabs.includes("tanstack")
      )
        throw new Error("view lost/duplicated: " + JSON.stringify(p));
      await page.getByRole("textbox", { name: "Filter queries by query key" }).waitFor();
      checks++;
    }
    await run("panel.tab", { name: "grab" });
    if (!built) {
      await page
        .locator('[data-slot="inspect-tools"] [data-command="grab.pick"]')
        .waitFor({ state: "visible" });
      if (await page.getByRole("button", { name: "Pick element (click)", exact: true }).isVisible())
        throw new Error("duplicate picker");
    }
    await run("panel.close");
    await page.reload();
    await page.waitForFunction(() => !!window.__SOLID_PULSE__);
    if ((await page.locator(".sp-fab:visible").count()) !== 1)
      throw new Error("closed preference lost");
    if (errors.length) throw new Error("browser errors: " + errors.join("\n"));
    checks++;
    await page.close();
  }
  console.log(
    "devtools preferences: " +
      checks +
      " checks passed (" +
      (built ? "built simulator" : "dev server") +
      ")",
  );
} finally {
  await browser.close();
  stopAll(children);
}
