import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
const base = process.env.IMPACT_BASE_URL || "http://localhost:3009";
const out = process.env.QA_OUTPUT_DIR || "/tmp/spend-proportions";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ reducedMotion: "reduce" });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
let spend = 266.4,
  checks = 0;
await page.route("**/api/v5/developer/overview?**", async (route) => {
  const response = await route.fetch();
  const data = await response.json();
  await route.fulfill({
    json: {
      ...data,
      spend,
      saved: spend === 0 ? 0 : data.saved,
      strategies: spend === 0 ? [] : data.strategies,
    },
  });
});
try {
  for (const amount of [266.4, 0, 123456.78]) {
    spend = amount;
    for (const width of [320, 375, 390, 600, 768, 1000, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(base + "/?scenario=org-owner&company=personal");
      await page.locator(".impact-amount").waitFor();
      const result = await page.locator(".impact-spend").evaluate((el) => {
        const a = el.querySelector(".impact-amount")!,
          s = el.querySelector(".impact-savings-trigger")!,
          g = el.querySelector(".impact-chart svg")!;
        const ar = a.getBoundingClientRect(),
          sr = s.getBoundingClientRect(),
          gr = g.getBoundingClientRect(),
          r = el.getBoundingClientRect();
        return {
          amount: a.textContent,
          a: ar.toJSON(),
          s: sr.toJSON(),
          g: gr.toJSON(),
          r: r.toJSON(),
          font: parseFloat(getComputedStyle(a).fontSize),
          savingFont: parseFloat(getComputedStyle(s).fontSize),
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
        };
      });
      const min =
        amount > 100000
          ? width <= 600
            ? 32
            : 56
          : width <= 360
            ? 48
            : width <= 600
              ? 56
              : width <= 1000
                ? 64
                : 80;
      if (
        result.font < min ||
        result.savingFont < 14 ||
        result.overflow ||
        result.s.left < result.a.right ||
        result.s.right > result.r.right + 1 ||
        Math.abs(result.s.top - result.a.top) > 2 ||
        result.g.width < result.r.width - 1 ||
        result.g.height > (width <= 600 ? 145 : 201)
      )
        throw new Error(JSON.stringify({ width, amount, ...result }));
      await page
        .locator(".impact-spend")
        .screenshot({ path: out + "/spend-" + amount + "-" + width + ".png" });
      await page.getByRole("button", { name: "Expand spend chart" }).click();
      await page.locator(".impact-spend.is-zoomed").waitFor();
      await page.waitForFunction(() => {
        const svg = document.querySelector(".impact-spend.is-zoomed .impact-chart svg");
        return svg && svg.getBoundingClientRect().height === (innerWidth <= 600 ? 240 : 340);
      });
      const expanded = await page.locator(".impact-chart svg").boundingBox();
      if (!expanded || expanded.height <= result.g.height)
        throw new Error(
          "chart did not expand: " + JSON.stringify({ width, amount, before: result.g, expanded }),
        );
      checks++;
    }
  }
  if (errors.length) throw new Error(errors.join("; "));
  console.log(JSON.stringify({ checks, widths: 7, amounts: 3, failures: 0 }));
} finally {
  await browser.close();
}
