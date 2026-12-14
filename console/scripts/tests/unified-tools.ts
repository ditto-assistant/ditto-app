/** Real dev-server acceptance for optional Solid Grab + floating panel geometry.
 * Built-simulator scenario/CRUD parity remains in devtools-parity.ts. */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  assertPortsAvailable,
  onExit,
  root,
  startApp,
  startMock,
  stopAll,
  waitFor,
  type Child,
} from "../lib/sim";

const offset = Number(process.env.QA_PORT_OFFSET || 0);
const mockPort = 3478 + offset;
const mockBase = `http://localhost:${mockPort}`;
const children: Child[] = [];
onExit(children);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const out = join(root, ".qa", "unified-tools");
mkdirSync(out, { recursive: true });
let geometries = 0;
try {
  await assertPortsAvailable([mockPort, 3178 + offset, 3278 + offset]);
  children.push(startMock({ port: mockPort, quiet: true }));
  await waitFor(mockBase + "/__sim/scenarios");
  for (const [app, port] of [
    ["admin", 3178 + offset],
    ["platform", 3278 + offset],
  ] as const) {
    children.push(startApp({ app, port, apiBase: mockBase, quiet: true }));
    await waitFor("http://localhost:" + port);
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto("http://localhost:" + port + "/?scenario=org-owner&company=personal");
    await page.waitForFunction(() => !!window.__SOLID_PULSE__ && !!window.__SOLID_GRAB__);
    const run = (name: string, args = {}) =>
      page.evaluate(({ name, args }) => window.__SOLID_PULSE__!.run(name, args), { name, args });
    await page.locator(".sp-fab").click();
    await page.locator('[data-tab="grab"]').waitFor();
    if (await page.locator('[data-tab="solid-grab"]').count())
      throw new Error("duplicate Inspect tab");
    if (await page.locator('.solid-grab-badge:visible, [data-testid="sim-banner"]').count())
      throw new Error("separate tool UI remains");
    for (const width of [390, 860, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const corner of ["top-left", "top-right", "bottom-left", "bottom-right"]) {
        await page.locator('[data-command="panel.pin"]').selectOption(corner);
        const r = await page.locator(".sp-drawer").boundingBox();
        if (
          !r ||
          r.width < 100 ||
          r.height < 100 ||
          r.x < 0 ||
          r.y < 0 ||
          r.x + r.width > width + 1 ||
          r.y + r.height > 901
        )
          throw new Error(JSON.stringify({ app, width, corner, r }));
        if (
          (corner.endsWith("left") ? r.x : width - r.x - r.width) > 14 ||
          (corner.startsWith("top") ? r.y : 900 - r.y - r.height) > 14
        )
          throw new Error("wrong corner");
        geometries++;
      }
    }
    await run("panel.pin", { corner: "top-left" });
    const header = await page.locator(".sp-head b").boundingBox();
    if (!header) throw new Error("missing drag handle");
    await page.mouse.move(header.x + 10, header.y + 8);
    await page.mouse.down();
    await page.mouse.move(header.x + 110, header.y + 108, { steps: 5 });
    await page.mouse.up();
    const dragged = await run("panel.status");
    if (!dragged.ok || !(dragged.value as { floating?: unknown }).floating)
      throw new Error("drag did not float panel");
    await page.reload();
    await page.waitForFunction(() => !!window.__SOLID_PULSE__);
    await run("panel.open");
    const restored = await run("panel.status");
    if (
      !restored.ok ||
      JSON.stringify((restored.value as { floating: unknown }).floating) !==
        JSON.stringify((dragged.value as { floating: unknown }).floating)
    )
      throw new Error("drag position lost on reload");
    await run("panel.pin", { corner: "top-left" });
    await page.locator('[data-tab="grab"]').click();
    await page.evaluate(() => {
      const a = document.createElement("a");
      a.id = "grab-acceptance";
      a.href = "#grab-must-not-navigate";
      a.innerHTML = '<svg width="80" height="40"><path d="M0 0H80V40H0Z" fill="blue" /></svg>';
      a.style.cssText = "position:fixed;bottom:20px;left:20px;z-index:10000;background:white";
      document.body.append(a);
    });
    await page.getByRole("button", { name: "Pick element", exact: true }).click();
    await page.locator("#grab-acceptance path").click();
    const picked = await run("grab.status");
    if (
      !picked.ok ||
      (picked.value as { picking: boolean }).picking ||
      (await page.evaluate(() => location.hash))
    )
      throw new Error("SVG pick navigated or failed to finish");
    await page.locator("#grab-acceptance path").click();
    if ((await page.evaluate(() => location.hash)) !== "#grab-must-not-navigate")
      throw new Error("next normal click was swallowed");
    await page.evaluate(() => document.querySelector("#grab-acceptance")!.remove());
    await page.evaluate(() => {
      history.replaceState(null, "", location.pathname + location.search);
      const card = document.createElement("a");
      card.id = "grab-cross-target";
      card.href = "#cross-target-activated";
      card.style.cssText =
        "display:flex;position:fixed;bottom:20px;left:20px;width:200px;height:60px;z-index:10000;background:white";
      card.innerHTML =
        '<span id="grab-first" style="width:100px">First</span><span id="grab-second" style="width:100px">Second</span>';
      document.body.append(card);
    });
    await page.getByRole("button", { name: "Pick element", exact: true }).click();
    const first = await page.locator("#grab-first").boundingBox();
    const second = await page.locator("#grab-second").boundingBox();
    if (!first || !second) throw new Error("missing cross-target fixture");
    await page.mouse.move(first.x + 20, first.y + 20);
    await page.mouse.down();
    await page.mouse.move(second.x + 20, second.y + 20);
    await page.mouse.up();
    if (await page.evaluate(() => location.hash))
      throw new Error("cross-target pick activated ancestor");
    await page.locator("#grab-second").click();
    if ((await page.evaluate(() => location.hash)) !== "#cross-target-activated")
      throw new Error("cross-target next click suppressed");
    await page.evaluate(() => document.querySelector("#grab-cross-target")!.remove());
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: join(out, app + "-" + width + ".png") });
    }
    await page.evaluate(() => window.__SOLID_GRAB__!.destroy());
    await page.waitForFunction(async () => {
      const status = await window.__SOLID_PULSE__!.run("panel.status");
      return status.ok && !window.__SOLID_PULSE__!.controller.has("grab.status");
    });
    if ((await run("grab.status")).ok) throw new Error("removed tool command remains");
    await run("panel.close");
    if ((await page.locator(".sp-fab:visible").count()) !== 1)
      throw new Error("launcher count is not one");
    await page.close();
  }
  console.log(
    "unified tools: " +
      geometries +
      " corner geometries; both apps drag/reload, SVG/cross-target pick, next click, detach passed",
  );
} finally {
  await browser.close();
  stopAll(children);
}
