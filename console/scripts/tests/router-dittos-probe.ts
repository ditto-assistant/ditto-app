/** Exercise the Router ownership tab against the simulator's real UI and mock API. */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import {
  type Child,
  onExit,
  root,
  SIM_TEST_PORTS,
  startApp,
  startMock,
  stopAll,
  waitFor,
} from "../lib/sim";

const endpointId = "00000000-0000-4000-8000-000000000116";
const mockBase = `http://localhost:${SIM_TEST_PORTS.mock}`;
const appBase = `http://localhost:${SIM_TEST_PORTS.platform}`;
const children: Child[] = [];
onExit(children);
children.push(startMock({ port: SIM_TEST_PORTS.mock, quiet: true }));
await waitFor(`${mockBase}/__sim/scenarios`);
children.push(
  startApp({ app: "platform", port: SIM_TEST_PORTS.platform, apiBase: mockBase, quiet: true }),
);
await waitFor(`${appBase}/`);

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await fetch(`${mockBase}/__sim/reset?scenario=org-owner`, { method: "POST" });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(`${appBase}/endpoints/${endpointId}?scenario=org-owner&company=personal`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByRole("tab", { name: "Dittos" }).click();
  const owner = page.getByRole("combobox", { name: "Session owner" });
  await owner.waitFor();
  await page.waitForFunction(
    () =>
      !!(document.querySelector('select[aria-label="Session owner"]') as HTMLSelectElement)?.value,
  );
  const before = await owner.inputValue();
  await page.getByRole("checkbox", { name: /Deploy bot/ }).check();
  await page.getByRole("button", { name: "Save agent access" }).click();
  await page.getByText("Router agents saved").waitFor();
  if ((await owner.inputValue()) !== before) throw new Error("Saving readers changed the writer");
  const headers = await page.evaluate(() => window.__sim.headers());
  const response = await fetch(`${mockBase}/api/v5/inference/endpoints/${endpointId}/agents`, {
    headers,
  });
  const result = await response.json();
  if (result.readScope !== "agents" || result.readAgents.length !== 1)
    throw new Error(`Reader save failed: ${JSON.stringify(result)}`);
  const outDir = join(root, ".qa", "router-dittos");
  mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: join(outDir, "owner-and-reader.png"), fullPage: true });
  console.log("Router Dittos browser probe passed");
} finally {
  await browser.close();
  stopAll(children);
}
