import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
const out = "/tmp/overview-distill-probe";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
let measured = 0;
try {
  for (const width of [390, 768, 1440])
    for (const days of [7, 30]) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        hasTouch: width === 390,
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.route("**/api/v5/developer/overview?*", async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        data.accountCreatedAt = days === 7 ? "2026-09-10T12:00:00Z" : "2026-01-01T12:00:00Z";
        data.routers[0].name = "A very long router name to exercise wrapping within the viewport";
        await route.fulfill({ response, json: data });
      });
      await page.goto("http://localhost:3021/?scenario=org-owner&company=personal");
      await page.locator(".impact-calendar-hit").last().waitFor();
      if ((await page.locator(".impact-calendar-hit").count()) !== days) throw Error("day count");
      if (
        await page
          .locator("main select,.impact-scrub,.impact-data-table,.impact-chart-block output")
          .count()
      )
        throw Error("removed chrome remains");
      for (const label of ["Spend by router", "Filter category"]) {
        const trigger = page.getByRole("combobox", { name: label });
        await trigger.click();
        const popup = page.getByRole("listbox", { name: label });
        await popup.waitFor();
        const box = await popup.boundingBox();
        if (
          !box ||
          box.width <= 0 ||
          box.x < 0 ||
          box.x + box.width > width ||
          box.y < 0 ||
          box.y + box.height > 900
        )
          throw Error("popup clipping " + JSON.stringify(box));
        await page.keyboard.press("End");
        await page.keyboard.press("Enter");
        if (await popup.count()) throw Error("popup did not close");
      }
      const calendar = page.locator(".impact-unovis-calendar");
      await calendar.scrollIntoViewIfNeeded();
      const geometry = await calendar.evaluate((root) => {
        const cells = [...root.querySelectorAll('svg path[class*="-cell"]')];
        const hits = [...root.querySelectorAll(".impact-calendar-hit")];
        return {
          cells: cells.length,
          hits: hits.length,
          bad: hits.filter((h, i) => {
            const a = h.getBoundingClientRect(),
              b = cells[i]?.getBoundingClientRect();
            return (
              !b ||
              !a.width ||
              Math.abs(a.x - b.x) > 2 ||
              Math.abs(a.y - b.y) > 2 ||
              Math.abs(a.width - b.width) > 2
            );
          }).length,
        };
      });
      if (geometry.cells !== days || geometry.bad)
        throw Error("calendar alignment " + JSON.stringify(geometry));
      const today = page.locator(".impact-calendar-hit").last();
      await today.click();
      await page.getByRole("dialog", { name: /September 13/ }).waitFor();
      const detail = await page.getByRole("dialog").boundingBox();
      if (
        !detail ||
        detail.x < 0 ||
        detail.x + detail.width > width ||
        detail.y + detail.height > 900
      )
        throw Error("detail clipping");
      await page.keyboard.press("Escape");
      if (await page.getByRole("dialog").count()) throw Error("detail dismiss");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (overflow || errors.length) throw Error(JSON.stringify({ overflow, errors }));
      await page.screenshot({ path: out + "/" + width + "-" + days + ".png", fullPage: true });
      measured += days;
      await context.close();
    }
  console.log(
    JSON.stringify({ widths: [390, 768, 1440], windows: [7, 30], measured, failures: 0 }),
  );
} finally {
  await browser.close();
}
