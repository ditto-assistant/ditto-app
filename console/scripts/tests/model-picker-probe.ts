/**
 * Model picker probe: drives every place the developer console asks for a
 * model — the New endpoint dialog, and the endpoint's Settings (default model,
 * alias targets, model route targets) — against the mock API, in real Chrome.
 *
 * It exists because these used to be free-text boxes that wanted an exact
 * `provider/model` id, and because the picker's popup has to work inside the
 * console's native modal <dialog>: anything outside the dialog is inert and
 * painted beneath it, which no jsdom test can see.
 *
 *   bun run scripts/tests/model-picker-probe.ts
 *   bun run scripts/tests/model-picker-probe.ts -- --headed
 *
 * Screenshots land in .qa/model-picker/. Exits non-zero when a model field is
 * a text input again, when the popup is covered or inert, when Escape closes
 * the surrounding dialog, or when the chosen id is not what gets saved.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type Page } from "playwright";
import {
  type Child,
  buildApp,
  onExit,
  root,
  SIM_TEST_PORTS,
  serveBuiltApp,
  startMock,
  stopAll,
  waitFor,
} from "../lib/sim";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: { headed: { type: "boolean", default: false } },
  allowPositionals: true,
});

/** The endpoint the simulator fixtures always provide: one alias, one route. */
const ENDPOINT_ID = "00000000-0000-4000-8000-000000000116";

const outDir = join(root, ".qa", "model-picker");
mkdirSync(outDir, { recursive: true });

const mockBase = `http://localhost:${SIM_TEST_PORTS.mock}`;
const appBase = `http://localhost:${SIM_TEST_PORTS.platform}`;
const children: Child[] = [];
onExit(children);
children.push(startMock({ port: SIM_TEST_PORTS.mock, quiet: true }));
await waitFor(`${mockBase}/__sim/scenarios`);
await buildApp({ app: "platform", apiBase: mockBase, quiet: true });
children.push(serveBuiltApp({ app: "platform", port: SIM_TEST_PORTS.platform, quiet: true }));
await waitFor(`${appBase}/`);

const problems: string[] = [];
const check = (ok: boolean, message: string) => {
  if (!ok) problems.push(message);
  console.log(`  ${ok ? "ok  " : "FAIL"} ${message}`);
};

/** Open a picker by its accessible name and wait for the popup's search box. */
async function openPicker(page: Page, name: string) {
  await page.getByRole("combobox", { name, exact: true }).click();
  const search = page.getByRole("combobox", { name: `Search models for ${name}` });
  await search.waitFor({ state: "visible", timeout: 5_000 });
  return search;
}

/**
 * The popup must be the topmost thing at its own centre: not painted beneath a
 * modal dialog, not clipped by one, and not made inert by it.
 */
async function popupOnTop(page: Page) {
  return page.evaluate(() => {
    const popup = document.querySelector(".model-picker-popup");
    if (!popup) return { ok: false, why: "no popup" };
    const r = popup.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const inViewport =
      r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
    return {
      ok: Boolean(hit && popup.contains(hit)) && inViewport && !popup.closest("[inert]"),
      why: `hit=${hit?.className ?? "none"} rect=${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} viewport=${innerWidth}x${innerHeight}`,
    };
  });
}

const textInputsLabelled = (page: Page, label: RegExp) =>
  page.evaluate(
    (source) =>
      Array.from(document.querySelectorAll("label.field")).filter(
        (field) =>
          new RegExp(source, "i").test(field.querySelector(":scope > span")?.textContent ?? "") &&
          field.querySelector("input[type=text], input:not([type])"),
      ).length,
    label.source,
  );

const browser = await chromium.launch({ channel: "chrome", headless: !values.headed });
try {
  for (const viewport of [
    { name: "desktop", width: 1440, height: 1000 },
    { name: "phone", width: 375, height: 812 },
  ]) {
    console.log(`\n${viewport.name} ${viewport.width}x${viewport.height}`);
    await fetch(`${mockBase}/__sim/reset?scenario=org-owner`, { method: "POST" });
    const page = await browser.newPage({ viewport });

    // --- New endpoint dialog -------------------------------------------------
    await page.goto(`${appBase}/endpoints?scenario=org-owner&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByTestId("new-endpoint").first().click();
    const dialog = page.locator("dialog.dialog[open]");
    await dialog.waitFor();
    check(
      (await textInputsLabelled(page, /default model/)) === 0,
      "New endpoint: Default model is a picker, not a text input",
    );
    const trigger = page.getByRole("combobox", { name: "Default model", exact: true });
    await page.waitForFunction(
      () =>
        document
          .querySelector("[data-testid=create-endpoint-model] button")
          ?.getAttribute("aria-busy") === "false",
    );
    check(
      /GPT-5\.6 Luna/.test((await trigger.textContent()) ?? ""),
      "New endpoint: the default shows by name, not as a bare id",
    );
    let search = await openPicker(page, "Default model");
    const top = await popupOnTop(page);
    check(top.ok, `New endpoint: popup is on top of the modal dialog (${top.why})`);
    check(
      await search.evaluate((el) => el === document.activeElement),
      "New endpoint: the search box has focus on open",
    );
    await page.screenshot({ path: join(outDir, `${viewport.name}-create-open.png`) });
    await page.keyboard.press("Escape");
    check(await dialog.isVisible(), "New endpoint: Escape closes the picker, not the dialog");
    search = await openPicker(page, "Default model");
    await search.fill("haiku");
    await page.keyboard.press("Enter");
    check(
      (await trigger.getAttribute("data-value")) === "anthropic/claude-haiku-4.5",
      "New endpoint: type + Enter picks anthropic/claude-haiku-4.5",
    );
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(`Probe ${viewport.name}`);
    const created = page.waitForRequest(
      (r) => r.method() === "POST" && r.url().endsWith("/api/v5/inference/endpoints"),
    );
    await page.getByTestId("create-endpoint").click();
    const body = JSON.parse((await created).postData() ?? "{}") as { model?: string };
    check(
      body.model === "anthropic/claude-haiku-4.5",
      `New endpoint: the POST carries the picked model (got ${JSON.stringify(body.model)})`,
    );

    // --- Endpoint settings -----------------------------------------------------
    await page.goto(
      `${appBase}/endpoints/${ENDPOINT_ID}?tab=settings&scenario=org-owner&company=personal`,
      {
        waitUntil: "domcontentloaded",
      },
    );
    await page.getByRole("combobox", { name: "Default model", exact: true }).waitFor();
    check(
      (await textInputsLabelled(page, /default model/)) === 0,
      "Settings: Default model is a picker, not a text input",
    );
    // Scoped to its panel: Settings also holds one picker per request type
    // under Request routing.
    const pickers = await page.locator("#endpoint-settings-model .model-picker").count();
    check(pickers === 3, `Settings: default, alias and route targets are pickers (${pickers})`);
    const requestPickers = await page.locator("#endpoint-settings-requests .model-picker").count();
    check(requestPickers === 6, `Settings: one picker per request type (${requestPickers})`);
    const targetInputs = await page.getByRole("textbox", { name: /target$/ }).count();
    check(targetInputs === 0, `Settings: no free-text alias/route targets (${targetInputs})`);

    search = await openPicker(page, "Model routes target");
    const settingsTop = await popupOnTop(page);
    check(settingsTop.ok, `Settings: popup is fully visible (${settingsTop.why})`);
    await search.fill("opus 5.5");
    await page.screenshot({ path: join(outDir, `${viewport.name}-route-target.png`) });
    await page
      .locator('.model-picker-option[data-model-id="anthropic/claude-opus-5.5"]')
      .first()
      .click();
    const route = page.getByRole("combobox", { name: "Model routes target", exact: true });
    check(
      (await route.getAttribute("data-value")) === "anthropic/claude-opus-5.5",
      "Settings: clicking an option sets the route target",
    );
    const saved = page.waitForRequest(
      (r) => r.method() === "PATCH" && r.url().includes(`/inference/endpoints/${ENDPOINT_ID}`),
    );
    await page.getByRole("button", { name: "Save model & routing" }).click();
    const patch = JSON.parse((await saved).postData() ?? "{}") as {
      modelRoutes?: Record<string, string>;
    };
    check(
      patch.modelRoutes?.["claude-opus-4-1"] === "anthropic/claude-opus-5.5",
      `Settings: the PATCH carries the picked route target (got ${JSON.stringify(patch.modelRoutes)})`,
    );

    // Failover has its own opt-in and cap; choosing a cheaper fallback model
    // must persist through the real mock API and a fresh page load.
    const allowFailover = page.getByRole("switch", { name: "Allow failover" });
    check(!(await allowFailover.isChecked()), "Failover: defaults to off");
    await page.locator("label.switch").filter({ has: allowFailover }).click();
    search = await openPicker(page, "Fallback model");
    await search.fill("haiku");
    await page.keyboard.press("Enter");
    await page.getByRole("spinbutton", { name: "Fallback request limit (USD)" }).fill("0.25");
    const fallbackSaved = page.waitForRequest(
      (r) => r.method() === "PATCH" && r.url().includes(`/inference/endpoints/${ENDPOINT_ID}`),
    );
    const fallbackResponse = page.waitForResponse(
      (r) =>
        r.request().method() === "PATCH" && r.url().includes(`/inference/endpoints/${ENDPOINT_ID}`),
    );
    await page.getByRole("button", { name: "Save model & routing" }).click();
    const fallbackPatch = JSON.parse((await fallbackSaved).postData() ?? "{}");
    check(
      fallbackPatch.failover?.enabled === true &&
        fallbackPatch.failover.model === "anthropic/claude-haiku-4.5" &&
        fallbackPatch.failover.maxCostUsd === 0.25,
      "Failover: save carries opt-in, cheaper model and USD cap",
    );
    await fallbackResponse;
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("combobox", { name: "Default model", exact: true }).waitFor();
    check(
      await page.getByRole("switch", { name: "Allow failover" }).isChecked(),
      "Failover: opt-in survives reload",
    );
    check(
      (await page
        .getByRole("combobox", { name: "Fallback model", exact: true })
        .getAttribute("data-value")) === "anthropic/claude-haiku-4.5",
      "Failover: chosen model survives reload",
    );
    check(
      (await page
        .getByRole("spinbutton", { name: "Fallback request limit (USD)" })
        .inputValue()) === "0.25",
      "Failover: cap survives reload",
    );
    await page
      .getByTestId("endpoint-failover-settings")
      .screenshot({ path: join(outDir, `${viewport.name}-failover.png`) });

    const cap = page.getByRole("spinbutton", { name: "Fallback request limit (USD)" });
    await cap.fill("1000001");
    check(
      await page.getByText(/Set a request limit from 0.000001 to 1,000,000/).isVisible(),
      "Failover: above-maximum limit has an inline error",
    );
    await cap.fill("0");
    const enabled = page.getByRole("switch", { name: "Allow failover" });
    await page.locator("label.switch").filter({ has: enabled }).click();
    await page.locator("label.switch").filter({ has: enabled }).click();
    check(
      (await cap.inputValue()) === "0.25",
      "Failover: disabling a zero draft restores the saved cap",
    );
    await cap.fill("");
    check((await cap.inputValue()) === "", "Failover: a cleared limit stays blank during editing");
    await page.locator("label.switch").filter({ has: enabled }).click();
    const disabledSaved = page.waitForRequest(
      (r) => r.method() === "PATCH" && r.url().includes(`/inference/endpoints/${ENDPOINT_ID}`),
    );
    const disabledResponse = page.waitForResponse(
      (r) =>
        r.request().method() === "PATCH" && r.url().includes(`/inference/endpoints/${ENDPOINT_ID}`),
    );
    await page.getByRole("button", { name: "Save model & routing" }).click();
    const disabledPatch = JSON.parse((await disabledSaved).postData() ?? "{}");
    check(
      disabledPatch.failover?.enabled === false && disabledPatch.failover.maxCostUsd === 0.25,
      "Failover: disabling after clearing retains the saved cap",
    );
    await disabledResponse;

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    check(overflow <= 0, `no horizontal page scroll (${overflow}px)`);
    await page.close();
  }
} finally {
  await browser.close();
  stopAll(children);
}

if (problems.length > 0) {
  console.error("\nmodel picker probe FAILED");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`\nmodel picker probe clean · screenshots in ${outDir}`);
