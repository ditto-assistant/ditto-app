import { chromium, type Locator } from "playwright";
import { mkdirSync } from "node:fs";

function expect(locator: Locator) {
  return {
    toBeVisible: () => locator.waitFor({ state: "visible" }),
    toHaveCount: async (n: number) => {
      if (n === 0) await locator.waitFor({ state: "detached" });
      else if ((await locator.count()) !== n) throw new Error("count mismatch");
    },
    toBeFocused: async () => {
      if (!(await locator.evaluate((el) => el === document.activeElement)))
        throw new Error("focus not restored");
    },
    toHaveAttribute: async (name: string, value: string) => {
      if ((await locator.getAttribute(name)) !== value)
        throw new Error("attribute mismatch: " + name);
    },
  };
}

const base = process.env.IMPACT_BASE_URL || "http://localhost:3005";
const out = process.env.QA_OUTPUT_DIR || "/tmp/savings-reveal-probe";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
let checks = 0;
try {
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    const context = await browser.newContext({ reducedMotion, hasTouch: true });
    const page = await context.newPage();
    if (process.env.PROBE_DISABLE_ZOOM === "1") {
      await page.addInitScript(() => {
        const original = Element.prototype.animate;
        Element.prototype.animate = function (_frames, options) {
          return original.call(this, [{ opacity: 1 }, { opacity: 1 }], options);
        };
      });
    }
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    for (const width of [320, 375, 390, 600, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(base + "/?scenario=org-owner&company=personal");
      const trigger = page.getByRole("button", { name: /Explore savings breakdown/ });
      await expect(trigger).toBeVisible();
      const placement = await trigger.evaluate((el) => {
        const section = el.closest("section");
        const amount = section?.querySelector(".impact-amount");
        if (!section?.classList.contains("impact-spend") || !amount)
          throw new Error("savings must belong to the spend section");
        const a = amount.getBoundingClientRect(),
          b = el.getBoundingClientRect();
        return {
          a: a.toJSON(),
          b: b.toJSON(),
          sections: document.querySelectorAll(".impact-money section").length,
        };
      });
      if (
        placement.sections !== 1 ||
        placement.b.left < placement.a.right ||
        placement.b.left - placement.a.right > 16 ||
        Math.abs(placement.b.top - placement.a.top) > 2 ||
        placement.b.height < 43.99
      )
        throw new Error(
          "percentage must sit at the amount's upper-right: " + JSON.stringify(placement),
        );
      await trigger.hover();
      await expect(page.getByRole("tooltip", { name: "Explore savings" })).toBeVisible();
      await page.screenshot({
        path: out + "/collapsed-" + width + "-" + reducedMotion + ".png",
        fullPage: true,
      });
      await expect(page.getByRole("region", { name: "Savings breakdown" })).toHaveCount(0);
      await expect(page.getByText("Peak subagents", { exact: true })).toHaveCount(0);
      await trigger.focus();
      const before = await page.evaluate(() => {
        const rect = (selector: string) => {
          const r = document.querySelector(selector)!.getBoundingClientRect();
          return { top: r.top + scrollY, height: r.height };
        };
        return {
          graph: rect(".impact-chart"),
          section: rect(".impact-spend"),
          next: rect(".impact-activity"),
          scroll: scrollY,
        };
      });
      await page.keyboard.press("Enter");
      const region = page.getByRole("region", { name: "Savings breakdown" });
      await expect(region).toBeVisible();
      const motion = await region.evaluate((el) =>
        el.getAnimations().map((a) => ({
          duration: a.effect?.getTiming().duration,
          frames: (a.effect as KeyframeEffect).getKeyframes().map((f) => f.transform),
        })),
      );
      if (
        reducedMotion === "no-preference" &&
        process.env.PROBE_DISABLE_ZOOM !== "1" &&
        !motion.some((a) => a.duration === 420 && a.frames.includes("scale(0.12)"))
      )
        throw new Error("zoom animation missing");
      await region.evaluate(async (el) => {
        await Promise.all(el.getAnimations().map((a) => a.finished));
      });
      const after = await page.evaluate(() => {
        const rect = (selector: string) => {
          const r = document.querySelector(selector)!.getBoundingClientRect();
          return { top: r.top + scrollY, height: r.height };
        };
        const layer = document.querySelector(".impact-spend-layer") as HTMLElement | null;
        return {
          graph: rect(".impact-chart"),
          section: rect(".impact-spend"),
          next: rect(".impact-activity"),
          scroll: scrollY,
          hidden: !!layer?.inert && getComputedStyle(layer).opacity === "0",
        };
      });
      for (const key of ["graph", "section", "next"] as const) {
        if (
          Math.abs(before[key].top - after[key].top) > 1 ||
          Math.abs(before[key].height - after[key].height) > 1
        )
          throw new Error("savings shifted " + key + ": " + JSON.stringify({ before, after }));
      }
      if (!after.hidden || Math.abs(before.scroll - after.scroll) > 1)
        throw new Error(
          "spend must be hidden without scrolling: " + JSON.stringify({ before, after }),
        );
      await expect(page.getByRole("button", { name: "Back to spend" })).toBeFocused();
      const backPlacement = await page.locator(".impact-savings-toolbar").evaluate((el) => {
        const title = el.querySelector("h2")!.getBoundingClientRect();
        const button = el.querySelector("button")!.getBoundingClientRect();
        return {
          gap: button.left - title.right,
          centerDelta: Math.abs(button.top + button.height / 2 - (title.top + title.height / 2)),
          height: button.height,
        };
      });
      if (
        backPlacement.gap < 0 ||
        backPlacement.gap > 17 ||
        backPlacement.centerDelta > 1 ||
        backPlacement.height < 43.99
      )
        throw new Error("Back must stay beside savings title: " + JSON.stringify(backPlacement));
      const geometry = await region.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return {
          width: r.width,
          left: r.left,
          right: r.right,
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
        };
      });
      if (
        geometry.width < 100 ||
        geometry.left < 0 ||
        geometry.right > width + 1 ||
        geometry.overflow
      )
        throw new Error(JSON.stringify(geometry));
      await page.screenshot({
        path: out + "/expanded-" + width + "-" + reducedMotion + ".png",
        fullPage: true,
      });
      await page.getByRole("button", { name: "Back to spend" }).click();
      await expect(region).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await trigger.tap();
      await page.keyboard.press("Escape");
      await expect(region).toHaveCount(0);
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      // A second opening after interrupted motion must still work.
      await trigger.click();
      await expect(region).toBeVisible();
      await page.getByRole("button", { name: "Back to spend" }).click();
      await expect(region).toHaveCount(0);
      checks++;
    }
    await page.route("**/api/v5/developer/overview?**", async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({ json: { ...data, spend: 0, saved: 0, strategies: [] } });
    });
    await page.goto(base + "/?scenario=empty-org&company=personal");
    await page.getByRole("button", { name: /Explore savings breakdown/ }).click();
    await expect(page.getByText("No savings recorded in this period yet.")).toBeVisible();
    await page.unroute("**/api/v5/developer/overview?**");
    await page.route("**/api/v5/developer/overview?**", async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({
        json: {
          ...data,
          strategies: Array.from({ length: 20 }, (_, i) => ({
            strategy: "context_compaction",
            saved: i,
            tokens: i,
          })),
        },
      });
    });
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(base + "/?scenario=org-owner&company=personal");
    await page.getByRole("button", { name: /Explore savings breakdown/ }).click();
    const crowded = page.getByRole("region", { name: "Savings breakdown" });
    await crowded.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((a) => a.finished));
      el.scrollTop = el.scrollHeight;
    });
    if (!(await crowded.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollTop > 0)))
      throw new Error("crowded savings must scroll internally");
    await expect(page.getByRole("button", { name: "Back to spend" })).toBeVisible();
    await page.getByRole("button", { name: "Back to spend" }).click();
    await expect(crowded).toHaveCount(0);
    if (errors.length) throw new Error(errors.join("; "));
    await context.close();
  }
  console.log(
    JSON.stringify({
      checks,
      widths: [320, 375, 390, 600, 768, 1440],
      motionModes: 2,
      failures: 0,
    }),
  );
} finally {
  await browser.close();
}
