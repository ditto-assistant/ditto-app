import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import {
  startApp,
  startMock,
  stopAll,
  waitFor,
  assertPortsAvailable,
  onExit,
  type Child,
} from "../lib/sim";
const children: Child[] = [];
const dependency = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"))
  .devDependencies["@omniaura/solid-pulse"];
console.log(
  JSON.stringify({
    pulseDependency: dependency,
    consoleHead: Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim(),
    startedAt: new Date().toISOString(),
  }),
);
onExit(children);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await assertPortsAvailable([3488, 3288]);
  children.push(startMock({ port: 3488, quiet: true }));
  await waitFor("http://localhost:3488/__sim/scenarios");
  children.push(
    startApp({ app: "platform", port: 3288, apiBase: "http://localhost:3488", quiet: true }),
  );
  await waitFor("http://localhost:3288");
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto("http://localhost:3288/?scenario=org-owner&company=personal");
  await page.waitForFunction(() => !!window.__SOLID_PULSE__);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Performance.enable");
  await page.evaluate(async () => {
    const p = window.__SOLID_PULSE__!;
    const run = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await p.run(name, args);
      if (!result.ok) throw new Error(name + ": " + JSON.stringify(result));
    };
    for (const name of [
      "solid",
      "dom",
      "flash",
      "network",
      "query",
      "queryOverlay",
      "verboseComputations",
      "captureBodies",
    ])
      await run("features.set", { name, on: true });
    await run("filters.set", { kinds: "", component: "", text: "" });
    await run("panel.open", { tab: "pulse" });
    await run("record.start");
  });
  const rounds = [];
  for (let wave = 0; wave < 8; wave++) {
    const before = await cdp.send("Performance.getMetrics");
    const time = await page.evaluate(async () => {
      const p = window.__SOLID_PULSE__!;
      const start = performance.now();
      for (let i = 0; i < 5000; i++)
        p.bus.emit("net.ws.message", {
          id: 1,
          dir: "in",
          n: i,
          type: "stress",
          preview: "x".repeat(2000),
        });
      return performance.now() - start;
    });
    await page.waitForTimeout(1100);
    await cdp.send("HeapProfiler.collectGarbage");
    const after = await cdp.send("Performance.getMetrics");
    const metric = (m: any, n: string) => m.metrics.find((x: any) => x.name === n)?.value ?? 0;
    const sample = {
      wave,
      emitMs: time,
      layoutCount: metric(after, "LayoutCount") - metric(before, "LayoutCount"),
      layoutMs: 1000 * (metric(after, "LayoutDuration") - metric(before, "LayoutDuration")),
      heap: metric(after, "JSHeapUsedSize"),
      ...(await page.evaluate(() => ({
        rows: document.querySelectorAll(".sp-ev").length,
        buffer: window.__SOLID_PULSE__!.bus.buffer.size,
        bytes: window.__SOLID_PULSE__!.bus.bytes,
        recordings: window.__SOLID_PULSE__!.bus.listRecordings(),
      }))),
    };
    rounds.push(sample);
    if (sample.rows <= 0 || sample.buffer <= 0 || sample.bytes <= 0)
      throw new Error("capture did not exercise the visible log: " + JSON.stringify(sample));
    if (sample.layoutCount > 100 || sample.rows > 150 || sample.bytes > 4 * 1024 * 1024)
      throw new Error("capture exceeded bounds: " + JSON.stringify(sample));
  }
  if (rounds.at(-1)!.heap - rounds[0]!.heap > 8 * 1024 * 1024)
    throw new Error("retained heap grew across sustained capture: " + JSON.stringify(rounds));
  if (
    rounds.at(-1)!.recordings.length !== 1 ||
    !rounds.at(-1)!.recordings.every((r) => !r.active && r.stopReason === "bytes")
  )
    throw new Error("recording did not stop at budget");
  console.log(JSON.stringify({ cpuThrottle: 4, eventsPerWave: 5000, waves: rounds }, null, 2));
  await page.evaluate(async () => {
    const result = await window.__SOLID_PULSE__!.run("panel.open", { tab: "query" });
    if (!result.ok) throw new Error(JSON.stringify(result));
  });
  await page.getByRole("textbox", { name: "Filter queries by query key" }).waitFor();
  await page.waitForTimeout(1000);
  const beforeIdle = await page.evaluate(() => window.__SOLID_PULSE__!.bus.nextSeq);
  await page.waitForTimeout(4000);
  const idleEvents = await page.evaluate(
    (since) => window.__SOLID_PULSE__!.bus.list({ since, limit: 2000 }),
    beforeIdle,
  );
  if (idleEvents.length > 100)
    throw new Error("idle query devtools feedback: " + JSON.stringify(idleEvents));
  console.log("idle Query tab: " + idleEvents.length + " events in 4 seconds");
} finally {
  await browser.close();
  stopAll(children);
}
