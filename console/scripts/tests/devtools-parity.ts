import { chromium } from "playwright";
import {
  buildApp,
  serveBuiltApp,
  startMock,
  waitFor,
  stopAll,
  onExit,
  assertPortsAvailable,
  type Child,
} from "../lib/sim";
const children: Child[] = [];
onExit(children);
const apiBase = "http://localhost:3468";
const browser = await chromium.launch({ channel: "chrome", headless: true });

async function assertSharedLauncher(page: import("playwright").Page, scenario: string) {
  if ((await page.locator('[data-testid="sim-banner"]').count()) !== 0)
    throw new Error("legacy SimulatorBanner rendered");
  const launcher = page.locator(".sp-fab").first();
  await launcher.waitFor({ state: "visible", timeout: 5000 });
  const text = (await launcher.textContent()) ?? "";
  if (!text.includes("Devtools") || !text.includes(`Simulator: ${scenario}`))
    throw new Error(`shared launcher label mismatch: ${text}`);
  const geometry = await launcher.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return {
      corner: (el as HTMLElement).dataset.corner,
      top: rect.top,
      right: window.innerWidth - rect.right,
      width: rect.width,
      height: rect.height,
    };
  });
  if (geometry.corner !== "top-right")
    throw new Error(`shared launcher did not default top-right: ${JSON.stringify(geometry)}`);
  if (geometry.top < 8 || geometry.right < 8 || geometry.width < 40 || geometry.height < 28)
    throw new Error(`shared launcher geometry invalid: ${JSON.stringify(geometry)}`);
}

async function assertCollapsedDoesNotBlockMobileControls(page: import("playwright").Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(100);
  const hit = await page.evaluate(() => {
    const control = document.querySelector<HTMLElement>('[data-testid="mobile-more"]');
    const drawer = document.querySelector(".sp-drawer");
    if (!control) return { ok: false, reason: "mobile-more missing" };
    const rect = control.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const top = document.elementFromPoint(x, y);
    return {
      ok: Boolean(top?.closest('[data-testid="mobile-more"]')),
      reason: top ? (top as HTMLElement).outerHTML.slice(0, 120) : "no element",
      drawerOpen: Boolean(drawer),
    };
  });
  if (!hit.ok || hit.drawerOpen)
    throw new Error(`collapsed shared launcher blocked mobile controls: ${JSON.stringify(hit)}`);
}

async function assertCornerPersistence(page: import("playwright").Page) {
  await page.evaluate(() => window.__SOLID_PULSE__!.run("panel.open", { tab: "scenarios" }));
  await page.selectOption('[data-command="panel.pin"]', "bottom-left");
  await page.waitForFunction(
    async () =>
      (await window.__SOLID_PULSE__!.run("panel.status")).ok &&
      (
        (await window.__SOLID_PULSE__!.run("panel.status")) as {
          ok: true;
          value: { corner: string };
        }
      ).value.corner === "bottom-left",
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__SOLID_PULSE__ && !!window.__sim);
  const status = await page.evaluate(() => window.__SOLID_PULSE__!.run("panel.status"));
  if (!status.ok || (status.value as { corner?: string }).corner !== "bottom-left")
    throw new Error(`panel corner did not persist: ${JSON.stringify(status)}`);
  await page.evaluate(() => window.__SOLID_PULSE__!.run("panel.pin", { corner: "top-right" }));
  await page.evaluate(() => window.__SOLID_PULSE__!.run("panel.close"));
}

try {
  await assertPortsAvailable([3468, 3168, 3268]);
  children.push(startMock({ port: 3468, quiet: true }));
  await waitFor(apiBase + "/__sim/scenarios");
  // Exercise real streaming request bodies, not only in-process Request objects.
  const post = (path: string, body: unknown) =>
    fetch(apiBase + path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-sim-run": "http-parity" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3000),
    });
  const selected = await post("/__sim/select", { run: "http-parity", scenario: "personal" });
  if (selected.status !== 200 || (await selected.json()).scenario !== "personal")
    throw new Error("HTTP scenario selection failed");
  const created = await post("/api/v5/chat-agents", { name: "HTTP body survived" });
  if (created.status !== 201 || (await created.json()).name !== "HTTP body survived")
    throw new Error("HTTP CRUD request body was lost");
  console.log("real HTTP selection and CRUD bodies preserved");
  for (const [app, port] of [
    ["admin", 3168],
    ["platform", 3268],
  ] as const) {
    await buildApp({ app, apiBase, quiet: true });
    children.push(serveBuiltApp({ app, port, quiet: true }));
    await waitFor("http://localhost:" + port);
    const page = await browser.newPage();
    page.on("pageerror", (error) => console.error(app + ": pageerror", error));
    console.log(app + ": loading built simulator");
    await page.goto("http://localhost:" + port + "/?scenario=org-owner&company=personal");
    await page.waitForFunction(() => !!window.__SOLID_PULSE__ && !!window.__sim);
    await assertSharedLauncher(page, "org-owner");
    await assertCollapsedDoesNotBlockMobileControls(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await assertCornerPersistence(page);
    console.log(app + ": devtools ready");
    const opened = await page.evaluate(() =>
      window.__SOLID_PULSE__!.run("panel.open", { tab: "scenarios" }),
    );
    if (!opened.ok) throw new Error(JSON.stringify(opened));
    const panelStatus = await page.evaluate(() => window.__SOLID_PULSE__!.run("panel.status"));
    if (
      !panelStatus.ok ||
      !(panelStatus.value as { tabs?: string[] }).tabs?.includes("scenarios") ||
      (panelStatus.value as { tabs?: string[] }).tabs?.filter((tab) => tab === "scenarios")
        .length !== 1
    )
      throw new Error(`Scenarios tab missing/duplicated: ${JSON.stringify(panelStatus)}`);
    const scenarioCommands = await page.evaluate(() =>
      window
        .__SOLID_PULSE__!.run("commands")
        .then((r) =>
          r.ok
            ? (r.value as Array<{ name: string }>).filter((spec) =>
                spec.name.startsWith("scenario."),
              )
            : [],
        ),
    );
    for (const spec of scenarioCommands) {
      if ((await page.locator(`[data-command="${spec.name}"]`).count()) === 0)
        throw new Error(`scenario command has no generated panel control: ${spec.name}`);
    }
    await page.locator('select[data-command="scenario.select"]').selectOption("personal");
    console.log(app + ": selected personal");
    await page
      .waitForFunction(async () => (await window.__sim!.state()).scenario === "personal")
      .catch(async (error) => {
        console.error(
          await page.evaluate(async () => ({
            run: window.__sim!.run,
            scenario: window.__sim!.scenario,
            state: await window.__sim!.state(),
            status: await window.__SOLID_PULSE__!.run("scenario.status"),
          })),
        );
        throw error;
      });
    await page.waitForFunction(() =>
      document.querySelector(".sp-fab")?.textContent?.includes("personal"),
    );
    const state = await page.evaluate(async () => {
      const result = await window.__SOLID_PULSE__!.run("scenario.state");
      return { result, run: window.__sim!.run, world: await window.__sim!.state() };
    });
    if (!state.result.ok || state.world.counts.companies !== 1)
      throw new Error(JSON.stringify(state));
    const cli = Bun.spawnSync([
      "bun",
      "node_modules/@omniaura/scenario-sim/dist/cli.js",
      "status",
      "--url",
      apiBase + "/__sim",
      "--run",
      state.run,
      "--json",
    ]);
    const status = JSON.parse(cli.stdout.toString());
    if (cli.exitCode !== 0 || status.scenario !== "personal")
      throw new Error(cli.stderr.toString());
    await page.locator('input[aria-label="Latency milliseconds"]').fill("400");
    await page.locator('select[aria-label="Failure mode"]').selectOption("data");
    await page.getByRole("button", { name: "Apply faults", exact: true }).click();
    await page.waitForFunction(async () => {
      const inPage = (await window.__sim!.state()) as { latencyMs?: number; fail?: string };
      const headers = window.__sim!.headers();
      const status = await window.__SOLID_PULSE__!.run("scenario.status");
      return (
        inPage.latencyMs === 400 &&
        inPage.fail === "data" &&
        headers["X-Sim-Latency"] === undefined &&
        headers["X-Sim-Fail"] === undefined &&
        status.ok &&
        (status.value as { faults?: { latencyMs?: number; failMode?: string } }).faults
          ?.latencyMs === 400 &&
        (status.value as { faults?: { latencyMs?: number; failMode?: string } }).faults
          ?.failMode === "data"
      );
    });
    await page.evaluate(() => window.__sim!.setFail("all", { reload: false }));
    await page.waitForFunction(async () => {
      const inPage = (await window.__sim!.state()) as { fail?: string };
      const headers = window.__sim!.headers();
      const status = await window.__SOLID_PULSE__!.run("scenario.status");
      return (
        inPage.fail === "all" &&
        headers["X-Sim-Fail"] === undefined &&
        status.ok &&
        (status.value as { faults?: { failMode?: string } }).faults?.failMode === "all"
      );
    });
    await page.getByRole("button", { name: "Step clock", exact: true }).click();
    console.log(app + ": stepped clock");
    await page.waitForFunction(async () => {
      const r = await window.__SOLID_PULSE__!.run("scenario.status");
      return r.ok && (r.value as { clock: { mode: string } }).clock.mode === "manual";
    });
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    console.log(app + ": reset run");
    await page.waitForFunction(async () => {
      const r = await window.__SOLID_PULSE__!.run("scenario.status");
      const state = await window.__sim!.state();
      const headers = window.__sim!.headers();
      return (
        r.ok &&
        (r.value as { clock: { mode: string } }).clock.mode === "realtime" &&
        headers["X-Sim-Fail"] === undefined &&
        headers["X-Sim-Latency"] === undefined &&
        state.fail === "off" &&
        state.latencyMs === 0 &&
        (window.__sim!.fail ?? "off") === "off"
      );
    });
    console.log(app + ": panel select/state/step/reset and CLI status agree on run " + state.run);
    await page.evaluate(() => window.__sim!.setFail("all", { reload: false }));
    await page.waitForFunction(async () => (await window.__sim!.state()).fail === "all");
    const navigation = page.waitForEvent("framenavigated", {
      predicate: (frame) => frame === page.mainFrame(),
    });
    await page.evaluate(() => {
      void window.__sim!.setFail(null);
    });
    await navigation;
    await page.waitForFunction(
      async () =>
        !!window.__SOLID_PULSE__ && !!window.__sim && (await window.__sim.state()).fail === "off",
    );
    const cliFaults = Bun.spawnSync([
      "bun",
      "node_modules/@omniaura/scenario-sim/dist/cli.js",
      "faults",
      "failMode=data",
      "--url",
      apiBase + "/__sim",
      "--run",
      state.run,
      "--json",
    ]);
    if (cliFaults.exitCode !== 0) throw new Error(cliFaults.stderr.toString());
    // Fault updates can reload this tab. Poll through the new document bootstrap
    // rather than throwing from the test while the simulator global is absent.
    await page.waitForFunction(() => window.__sim?.fail === "data");
    await page.evaluate(() => window.__sim!.reset({ reload: false }));
    await page.waitForFunction(
      async () =>
        (await window.__sim!.state()).fail === "off" && (window.__sim!.fail ?? "off") === "off",
    );
    console.log(app + ": default-reload clear, CLI fault sync and compatibility reset agree");
    await page.evaluate(() => {
      void window.__sim!.setFail("all", { reload: false });
      window.__sim!.setScenario("org-owner", { reload: false });
    });
    await page.waitForFunction(async () => {
      const state = await window.__sim!.state();
      return state.scenario === "org-owner" && state.fail === "all" && window.__sim!.fail === "all";
    });
    await page.evaluate(() => window.__sim!.setFail(null, { reload: false }));
    await page.waitForFunction(async () => (await window.__sim!.state()).fail === "off");
    console.log(app + ": queued fault followed by scenario switch preserves legacy override");
    const faultReload = page.waitForEvent("framenavigated", {
      predicate: (frame) => frame === page.mainFrame(),
    });
    await page.evaluate(() => {
      void window.__sim!.setFail("all");
    });
    await faultReload;
    await page.waitForLoadState("load");
    await page.waitForFunction(
      async () =>
        !!window.__SOLID_PULSE__ && !!window.__sim && (await window.__sim.state()).fail === "all",
    );
    const scenarioReload = page.waitForEvent("framenavigated", {
      predicate: (frame) => frame === page.mainFrame(),
    });
    await page.evaluate(() => {
      window.__sim!.setScenario("personal");
    });
    await scenarioReload;
    await page.waitForLoadState("load");
    await page.waitForFunction(
      async () =>
        !!window.__SOLID_PULSE__ &&
        !!window.__sim &&
        (await window.__sim.state()).scenario === "personal" &&
        (await window.__sim!.state()).fail === "all",
    );
    console.log(app + ": explicit legacy fault survives both default reloads");
    await page.close();
  }
} finally {
  await browser.close();
  stopAll(children);
}
