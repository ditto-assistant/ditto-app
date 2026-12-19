import { chromium } from "playwright";
import {
  assertPortsAvailable,
  buildApp,
  serveBuiltApp,
  startMock,
  stopAll,
  waitFor,
  type Child,
} from "../lib/sim";

const children: Child[] = [];
const offset = Number(process.env.QA_PORT_OFFSET || 0);
const mockPort = 3477 + offset;
const browser = await chromium.launch({ channel: "chrome" });
try {
  await assertPortsAvailable([mockPort, 3177 + offset, 3277 + offset]);
  children.push(startMock({ port: mockPort, quiet: true }));
  const apiBase = `http://localhost:${mockPort}`;
  await waitFor(apiBase + "/__sim/scenarios");
  for (const app of ["admin", "platform"] as const) {
    const port = (app === "admin" ? 3177 : 3277) + offset;
    await buildApp({ app, apiBase, quiet: true });
    children.push(serveBuiltApp({ app, port, quiet: true }));
    await waitFor(`http://localhost:${port}`);
    const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
    await page.goto(`http://localhost:${port}/?scenario=org-owner&company=personal`);
    const trigger = page.getByTestId("open-menu");
    for (const width of [390, 860]) {
      await page.setViewportSize({ width, height: 900 });
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: "Menu", exact: true });
      await dialog.waitFor();
      const focus = () =>
        page.evaluate(() => ({
          tag: document.activeElement?.tagName,
          label: document.activeElement?.getAttribute("aria-label"),
          text: document.activeElement?.textContent?.slice(0, 70),
          focused: document.hasFocus(),
        }));
      console.log(app, width, "initial", await focus());
      const close = dialog.getByRole("button", { name: "Close", exact: true });
      await close.focus();
      // Non-tabbable trailing controls must not become the wrapping target.
      await dialog.evaluate((el) => {
        for (const kind of ["hidden", "disabled", "inert", "negative", "invisible"]) {
          const button = document.createElement("button");
          button.textContent = kind;
          button.dataset.focusFixture = kind;
          if (kind === "hidden") button.hidden = true;
          if (kind === "disabled") button.disabled = true;
          if (kind === "inert") button.inert = true;
          if (kind === "negative") button.tabIndex = -1;
          if (kind === "invisible") button.style.visibility = "hidden";
          el.append(button);
        }
      });
      for (const key of ["Shift+Tab", "Tab"]) {
        await page.keyboard.press(key);
        console.log(app, key, await focus());
        if (!(await dialog.evaluate((el) => el.contains(document.activeElement))))
          throw new Error(`${app}: ${key} escaped mobile menu`);
        const expected =
          key === "Shift+Tab"
            ? dialog.getByRole("link", { name: "Open Ditto", exact: true })
            : close;
        if (
          !(await expected.evaluate((el) => el === document.activeElement)) ||
          !(await page.evaluate(() => document.hasFocus()))
        )
          throw new Error(`${app}: ${key} did not wrap to the correct visible control`);
      }
      await page.keyboard.press("Tab");
      if (await close.evaluate((el) => el === document.activeElement))
        throw new Error(`${app}: interior Tab was trapped`);
      await page.keyboard.press("Escape");
      if (await dialog.isVisible()) throw new Error(`${app}: Escape did not close menu`);
      if (!(await trigger.evaluate((el) => el === document.activeElement)))
        throw new Error(`${app}: focus was not restored`);
      await page
        .locator("dialog.mobile-navigation")
        .evaluate((el) =>
          el.querySelectorAll("[data-focus-fixture]").forEach((node) => node.remove()),
        );
    }
    await page.close();
  }
} finally {
  await browser.close();
  stopAll(children);
}
