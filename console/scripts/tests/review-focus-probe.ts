/**
 * Ditto Review focus probe (a11y round 8, H1): the overview refetches every
 * 15 s, and a refetch must not rebuild the runs list under a keyboard user.
 *
 * Two refetches are forced in each case, with a MutationObserver on the list:
 *   1. a review that changes state between them (queued → running): its run
 *      object is new each time, so a list keyed by object identity rebuilds
 *      exactly the row that has focus;
 *   2. a reset refetch (every query dropped and fetched again): equal data in
 *      new objects, which structural sharing cannot paper over.
 * Each asserts zero removed row nodes, focus still on the same link, and
 * Enter still opening it.
 *
 * It is standalone (no helper from review-probe.ts) so the same file can run
 * against an older build as a negative control:
 *
 *   bun run scripts/tests/review-focus-probe.ts
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type Page } from "playwright";
import {
  assertPortsAvailable,
  buildApp,
  type Child,
  onExit,
  root,
  serveBuiltApp,
  SIM_TEST_PORTS,
  startMock,
  stopAll,
  waitFor,
} from "../lib/sim";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    headed: { type: "boolean", default: false },
    "skip-build": { type: "boolean", default: false },
  },
  allowPositionals: true,
});

const outDir = join(process.env.QA_OUTPUT_DIR || join(root, ".qa"), "review-focus");
mkdirSync(outDir, { recursive: true });
const mockBase = `http://localhost:${SIM_TEST_PORTS.mock}`;
const appBase = `http://localhost:${SIM_TEST_PORTS.platform}`;
await assertPortsAvailable([SIM_TEST_PORTS.mock, SIM_TEST_PORTS.platform]);
const children: Child[] = [];
onExit(children);
children.push(startMock({ port: SIM_TEST_PORTS.mock, quiet: true }));
await waitFor(`${mockBase}/__sim/scenarios`);
if (!values["skip-build"]) await buildApp({ app: "platform", apiBase: mockBase, quiet: true });
children.push(serveBuiltApp({ app: "platform", port: SIM_TEST_PORTS.platform, quiet: true }));
await waitFor(`${appBase}/`);

const problems: string[] = [];
let checks = 0;
const check = (ok: boolean, message: string) => {
  checks += 1;
  if (!ok) problems.push(message);
  console.log(`  ${ok ? "ok  " : "FAIL"} ${message}`);
};

/**
 * Watch the runs table body. Counted: any row removed (a remount), and any
 * element removed inside the focused run's row. Another run's own content
 * may change on its own (a queued run picked up drops its "waiting" note);
 * that is not the table being rebuilt.
 */
const observe = (page: Page, linkSelector: string) =>
  page.evaluate((selector) => {
    const body = document.querySelector("[data-testid=review-run-row]")!.parentElement!;
    const w = window as unknown as { __removed: number; __focusTarget: HTMLElement | null };
    w.__removed = 0;
    const row = document.querySelector<HTMLElement>(selector)?.closest("tr") ?? null;
    new MutationObserver((records) => {
      for (const r of records)
        for (const n of r.removedNodes) {
          if (n.nodeType !== 1) continue;
          const el = n as Element;
          if (
            el.tagName === "TR" ||
            el.querySelector?.("tr") ||
            (row && r.target instanceof Node && row.contains(r.target)) ||
            r.target === row
          )
            w.__removed += 1;
        }
    }).observe(body, { childList: true, subtree: true });
    const link = document.querySelector<HTMLAnchorElement>(selector);
    link?.focus();
    w.__focusTarget = link;
    return Boolean(link) && document.activeElement === link;
  }, linkSelector);

const outcome = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __removed: number; __focusTarget: HTMLElement | null };
    return {
      removed: w.__removed,
      same: Boolean(w.__focusTarget?.isConnected) && document.activeElement === w.__focusTarget,
      active: (document.activeElement as HTMLElement | null)?.tagName ?? "",
    };
  });

const refresh = (page: Page, mode: "refetch" | "reset") =>
  page.evaluate(
    (m) =>
      (
        window as unknown as {
          __sim: { refreshQueries(mode: "refetch" | "reset"): Promise<unknown> };
        }
      ).__sim.refreshQueries(m),
    mode,
  );

const channel = process.env.QA_BROWSER_CHANNEL || "chrome";
const browser = await chromium.launch({
  ...(channel === "chromium" ? {} : { channel }),
  headless: !values.headed,
});

try {
  for (const mode of ["changing run", "reset"] as const) {
    await fetch(`${mockBase}/__sim/reset?scenario=org-owner`, { method: "POST" });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => {
      localStorage.setItem(
        "ditto:console:developer:workspace:uid-pat",
        JSON.stringify({ kind: "personal" }),
      );
    });
    const page = await ctx.newPage();
    page.on("pageerror", (error) => problems.push(`${mode} pageerror: ${error.message}`));
    await page.goto(`${appBase}/review?scenario=org-owner&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByTestId("review-run-row").first().waitFor({ timeout: 15_000 });
    await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => undefined);
    let selector = "[data-testid=review-run-row] a.rv-run-link";
    if (mode === "changing run") {
      // A new review: queued now, running after the mock's queue delay.
      const started = await page.evaluate(async (base) => {
        const headers =
          (
            window as unknown as { __sim?: { headers(): Record<string, string> } }
          ).__sim?.headers() ?? {};
        const res = await fetch(
          `${base}/api/v5/review/repositories/rv-repo-router-api/pulls/477/review`,
          {
            method: "POST",
            headers: { ...headers, "content-type": "application/json" },
            credentials: "include",
            body: "{}",
          },
        );
        return ((await res.json()) as { runId: string }).runId;
      }, mockBase);
      await refresh(page, "refetch");
      selector = `[data-testid=review-run-row][data-run-id="${started}"] a.rv-run-link`;
      await page.locator(selector).waitFor({ timeout: 10_000 });
    } else {
      selector = "[data-testid=review-run-row]:nth-child(3) a.rv-run-link";
    }
    const focusedAtStart = await observe(page, selector);
    const statusBefore = await page.locator(selector).locator("xpath=ancestor::tr").textContent();
    for (let i = 0; i < 2; i += 1) {
      if (mode === "changing run") await page.waitForTimeout(4_000);
      await refresh(page, mode === "reset" ? "reset" : "refetch");
      await page.waitForTimeout(500);
    }
    const statusAfter = await page
      .locator(selector)
      .locator("xpath=ancestor::tr")
      .textContent()
      .catch(() => "");
    const result = await outcome(page);
    const href =
      (await page
        .locator(selector)
        .getAttribute("href")
        .catch(() => "")) ?? "";
    await page.keyboard.press("Enter");
    const navigated = await page
      .waitForURL(/\/review\/runs\//, { timeout: 5_000 })
      .then(() => true)
      .catch(() => false);
    await page.screenshot({ path: join(outDir, `${mode.replace(/\s/g, "-")}.png`) });
    check(
      focusedAtStart &&
        (mode === "reset" || statusBefore !== statusAfter) &&
        result.removed === 0 &&
        result.same &&
        navigated,
      `[a11y H1 · ${mode}] two refetches remove ${result.removed} row nodes and focus stays on the link (${result.same ? "kept" : `lost to ${result.active}`}); Enter opens ${href || "(nothing)"} (navigated ${navigated})${mode === "changing run" ? `; the row changed: ${statusBefore !== statusAfter}` : ""}`,
    );
    await ctx.close();
  }
} finally {
  await browser.close();
  stopAll(children);
}

console.log(`\n${checks} checks`);
if (problems.length) {
  console.error("\nreview focus probe FAILED");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`review focus probe clean · screenshots in ${outDir}`);
