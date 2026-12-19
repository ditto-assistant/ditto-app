import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
const base = process.env.IMPACT_BASE_URL || "http://localhost:3003";
const out = process.env.QA_OUTPUT_DIR || "/tmp/developer-impact-probe";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage();
const problems: string[] = [];
page.on("pageerror", (e) => problems.push(e.message));
let measured = 0;
try {
  for (const scenario of ["personal", "org-owner", "empty-org"]) {
    await page.goto(base + "/?scenario=" + scenario + "&company=personal");
    await page.getByText("Your spend", { exact: true }).waitFor();
    for (const width of [375, 600, 768, 1000, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      const result = await page.evaluate(() => {
        const root = document.querySelector('[data-testid="developer-impact"]')!;
        const boxes = Array.from(
          root.querySelectorAll("section, .impact-records > div, .impact-router"),
        );
        const failures = boxes
          .filter((e) => {
            const r = e.getBoundingClientRect();
            return (
              r.width <= 0 || r.right > document.documentElement.clientWidth + 1 || r.left < -1
            );
          })
          .map((e) => e.className || e.tagName);
        return {
          count: boxes.length,
          failures,
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
        };
      });
      if (!result.count || result.failures.length || result.overflow)
        throw new Error(JSON.stringify({ scenario, width, ...result }));
      measured += result.count;
      await page.screenshot({ path: out + "/" + scenario + "-" + width + ".png", fullPage: true });
    }
  }
  await page.goto(base + "/?scenario=personal");
  await page.getByText("Your spend", { exact: true }).waitFor();
  for (const range of ["24 hours", "7 days", "30 days"]) {
    await page.getByRole("button", { name: range, exact: true }).click();
    await page.getByText("Your spend", { exact: true }).waitFor();
    if (
      (await page
        .getByRole("button", { name: range, exact: true })
        .getAttribute("aria-pressed")) !== "true"
    )
      throw new Error("range did not change");
  }
  await page.getByRole("button", { name: "Expand spend chart" }).click();
  await page.getByRole("button", { name: "Collapse spend chart" }).waitFor();
  await page.getByRole("button", { name: "list", exact: true }).click();
  if (!(await page.locator(".impact-router-list .impact-router").count()))
    throw new Error("list empty");
  await page.getByRole("combobox", { name: "Filter category" }).selectOption("compaction");
  if ((await page.locator(".impact-model").count()) !== 1)
    throw new Error("category filter failed");
  await page.getByRole("combobox", { name: "Spend by router" }).selectOption({ index: 1 });
  await page.goto(base + "/?scenario=error-api");
  await page.getByRole("button", { name: "Retry metrics" }).waitFor();
  if (problems.length) throw new Error(problems.join("; "));
  console.log(
    JSON.stringify({
      measured,
      widths: [375, 600, 768, 1000, 1440],
      scenarios: 3,
      interactions: "range, expansion, list, category, router, error",
      failures: 0,
    }),
  );
} finally {
  await browser.close();
}
