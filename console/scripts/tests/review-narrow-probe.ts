/**
 * Ditto Review at 200% zoom on a phone (QA round 11, H1): a 195 CSS px
 * layout. Every page must fit (no horizontal scroll), and every header and
 * bottom-navigation control must be inside the viewport and hit by a tap at
 * its centre (nothing drawn over it). Also checks that text follows the
 * user's default font size (rem, L4).
 *
 *   bun run scripts/tests/review-narrow-probe.ts [--skip-build]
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
  options: { "skip-build": { type: "boolean", default: false } },
  allowPositionals: true,
});

const outDir = join(process.env.QA_OUTPUT_DIR || join(root, ".qa"), "review-narrow");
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

/** Header and bottom-bar controls outside the viewport, or covered at their centre. */
const unreachable = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const height = window.innerHeight;
    const controls = [
      ...document.querySelectorAll<HTMLElement>(
        ".topbar button, .topbar a, .mobile-tabs a, .mobile-tabs button",
      ),
    ].filter(
      (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden",
    );
    const out: string[] = [];
    for (const el of controls) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const name =
        el.getAttribute("aria-label") || el.textContent?.trim().slice(0, 30) || el.tagName;
      if (box.left < -1 || box.right > width + 1 || box.top < -1 || box.bottom > height + 1) {
        out.push(`${name} outside (${Math.round(box.left)}–${Math.round(box.right)} of ${width})`);
        continue;
      }
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!hit || !(el === hit || el.contains(hit)))
        out.push(
          `${name} covered by ${(hit as HTMLElement | null)?.getAttribute?.("aria-label") || hit?.tagName}`,
        );
    }
    return { out, inspected: controls.length };
  });

// The same browser as the other review probes: CI installs only the Chrome
// channel, not Playwright's bundled chromium.
const channel = process.env.QA_BROWSER_CHANNEL || "chrome";
const browser = await chromium.launch(channel === "chromium" ? {} : { channel });
try {
  for (const scenario of ["org-member", "org-owner"]) {
    await fetch(`${mockBase}/__sim/reset?scenario=${scenario}`, { method: "POST" });
    const ctx = await browser.newContext({
      viewport: { width: 195, height: 422 },
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const page = await ctx.newPage();
    page.on("pageerror", (error) => problems.push(`${scenario} pageerror: ${error.message}`));
    const company =
      scenario === "org-member"
        ? "&company=5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002"
        : "&company=personal";
    const routes = [
      "/review",
      scenario === "org-member" ? "/review/runs/rv-run-b57" : "/review/runs/rv-run-482",
      scenario === "org-member"
        ? "/review/repositories/rv-repo-billing"
        : "/review/repositories/rv-repo-router-api",
    ];
    for (const route of routes) {
      await page.goto(`${appBase}${route}?scenario=${scenario}${company}`, {
        waitUntil: "domcontentloaded",
      });
      await page.locator("main h1").first().waitFor({ timeout: 15_000 });
      await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => undefined);
      await page.waitForTimeout(400);
      const extra = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      // What widens the page: elements past the edge that no scroller of
      // their own clips (an overflow-x container is fine), outermost first.
      const wide = await page.evaluate(() => {
        const width = document.documentElement.clientWidth;
        const clipped = (el: Element) => {
          for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
            const o = getComputedStyle(p).overflowX;
            if (o === "auto" || o === "scroll" || o === "hidden" || o === "clip") return true;
          }
          return false;
        };
        const past = [...document.querySelectorAll<HTMLElement>("body *")].filter(
          (el) => el.getBoundingClientRect().right > width + 1 && !clipped(el),
        );
        const label = (el: Element) =>
          `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}(${Math.round(el.getBoundingClientRect().width)}px)`;
        const outer = past.filter(
          (el) =>
            !past.some((other) => other !== el && other.contains(el) && other.closest("main")),
        );
        // The widest chain: where a too-wide box starts.
        const first = past.find((el) => el.closest("main"));
        const chain: string[] = [];
        for (let p = first; p && p !== document.body && chain.length < 8; p = p.parentElement)
          chain.push(label(p));
        return [
          ...outer.slice(0, 5).map(label),
          ...(chain.length ? [`chain ${chain.join(" < ")}`] : []),
        ];
      });
      check(
        extra <= 1,
        `${scenario} ${route} @195px: no horizontal scroll (${extra}px extra${wide.length ? `; ${wide.join(", ")}` : ""})`,
      );
      // The workspace switcher must show something (its avatar or its name).
      // Its name text, or a visible avatar: initials, or the personal
      // workspace's icon (an svg, so no text).
      const switcher = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>("[data-testid=context-switcher]");
        if (!el) return { blank: false, shows: "no switcher" };
        const avatar = el.querySelector<HTMLElement>(".avatar");
        const box = avatar?.getBoundingClientRect();
        const avatarShown =
          Boolean(avatar && box && box.width >= 16 && box.height >= 16) &&
          getComputedStyle(avatar!).display !== "none" &&
          getComputedStyle(avatar!).visibility !== "hidden" &&
          Boolean(avatar!.innerText.trim() || avatar!.querySelector("svg, img"));
        const text = el.innerText.trim();
        return {
          blank: !text && !avatarShown,
          shows: text ? `text "${text.slice(0, 20)}"` : avatarShown ? "avatar icon" : "nothing",
        };
      });
      check(
        !switcher.blank,
        `${scenario} ${route} @195px: the workspace switcher shows its workspace (${switcher.shows})`,
      );
      const { out, inspected } = await unreachable(page);
      check(
        inspected > 0 && out.length === 0,
        `${scenario} ${route} @195px: every header and bottom-bar control is in view and tappable (${inspected} inspected${out.length ? `; ${out.join("; ")}` : ""})`,
      );
      await page
        .screenshot({ path: join(outDir, `${scenario}-${route.replace(/\W+/g, "-")}.png`) })
        .catch(() => undefined);
    }
    // L4: text follows the browser's default font size.
    await page.goto(`${appBase}/review?scenario=${scenario}${company}`, {
      waitUntil: "domcontentloaded",
    });
    await page.locator("main h1").first().waitFor({ timeout: 15_000 });
    const body = await page.evaluate(() => {
      const before = parseFloat(getComputedStyle(document.body).fontSize);
      document.documentElement.style.fontSize = "200%";
      const after = parseFloat(getComputedStyle(document.body).fontSize);
      document.documentElement.style.fontSize = "";
      return { before, after };
    });
    check(
      body.after >= body.before * 1.9,
      `${scenario} text follows the default font size (body ${body.before}px → ${body.after}px at 200%)`,
    );
    await ctx.close();
  }
  // Round 14 H3: at 390px no primary control sits under the fixed tab bar,
  // whether scrolled to the end or brought into view by keyboard focus.
  {
    await fetch(`${mockBase}/__sim/reset?scenario=empty-org`, { method: "POST" });
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    await page.goto(`${appBase}/review?scenario=empty-org`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("review-setup-review").waitFor({ timeout: 15_000 });
    await page.waitForTimeout(500);
    const geometry = await page.evaluate(async () => {
      const bar = document.querySelector(".mobile-tabs")!.getBoundingClientRect().top;
      const scroller = document.scrollingElement!;
      scroller.scrollTop = 0;
      await new Promise((r) => setTimeout(r, 100));
      const step = document.querySelector<HTMLElement>("[data-testid=review-setup-review]")!;
      // As keyboard focus does: the browser scrolls it into view.
      step.focus();
      step.scrollIntoView({ block: "nearest" });
      await new Promise((r) => setTimeout(r, 200));
      const focused = Math.round(step.getBoundingClientRect().bottom);
      scroller.scrollTop = scroller.scrollHeight;
      await new Promise((r) => setTimeout(r, 200));
      const covered = [...document.querySelectorAll<HTMLElement>("#main button, #main a[href]")]
        .filter((el) => el.offsetParent !== null)
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.bottom > bar + 1 && r.top < innerHeight;
        })
        .map((el) => el.textContent?.trim().slice(0, 30) ?? "");
      return { bar: Math.round(bar), focused, covered };
    });
    check(
      geometry.focused <= geometry.bar && geometry.covered.length === 0,
      `390px: "Review a pull request" focused lands above the tab bar (bottom ${geometry.focused} ≤ bar ${geometry.bar}), and at the end nothing is under it (${JSON.stringify(geometry.covered)})`,
    );
    await ctx.close();
  }
  // Round 14 manager H1: every setting edited in one sitting, with an Include
  // and an Exclude rule added the way Safari clicks (the button never takes
  // focus) and typed on the keyboard, all persist after Save and a reload.
  {
    const OMNI = "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002";
    await fetch(`${mockBase}/__sim/reset?scenario=org-owner`, { method: "POST" });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on("pageerror", (error) => problems.push(`settings pageerror: ${error.message}`));
    const url = `${appBase}/review/repositories/rv-repo-billing?scenario=org-owner&company=${OMNI}`;
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.getByTestId("review-settings").waitFor({ timeout: 15_000 });
    await page.waitForTimeout(800);
    await page.getByTestId("min-severity").selectOption("low");
    await page.getByLabel(/Comments per review/).fill("25");
    await page.getByTestId("min-confidence").fill("50");
    await page.getByTestId("budget").fill("5");
    await page.getByLabel(/Time limit/).fill("25");
    await page.getByTestId("monthly-budget").fill("50");
    for (const [button, glob] of [
      ["add-path-filter", "src/**"],
      ["add-path-exclude", "**/*.gen.go"],
    ] as const) {
      // A click event with no focus change, as Safari's.
      await page.getByTestId(button).dispatchEvent("click");
      await page.waitForTimeout(150);
      await page.keyboard.type(glob);
    }
    // Round 15 manager L: a second Add before the new row is filled says so
    // beside that row (here after the fact, on a fresh empty row).
    await page.getByTestId("add-path-filter").click();
    await page.waitForTimeout(150);
    await page.getByTestId("add-path-filter").click();
    await page.waitForTimeout(200);
    const empty = page.locator("[data-testid=path-rule]").last();
    const hint = (
      (await empty
        .locator(".rv-field-error")
        .textContent()
        .catch(() => "")) ?? ""
    ).trim();
    const focusedEmpty = await empty
      .getByTestId("path-filter-input")
      .evaluate((el) => el === document.activeElement);
    const hintRows = await page.getByTestId("path-rule").count();
    const activeNow = await page.evaluate(
      () => document.activeElement?.outerHTML.slice(0, 120) ?? "",
    );
    await empty.getByRole("button", { name: /Remove rule/ }).click();
    check(
      hint === "Enter a glob, or remove this row." && focusedEmpty,
      `a second Add include before the new row is filled says so beside that row and focuses it ("${hint}", focused ${focusedEmpty}; rows ${hintRows}; active ${activeNow})`,
    );
    const rules = await page.$$eval("[data-testid=path-rule]", (rows) =>
      rows.map(
        (row) =>
          `${(row as HTMLElement).dataset.mode}:${(row.querySelector("input") as HTMLInputElement).value}`,
      ),
    );
    await page.getByTestId("save-settings").click();
    await page
      .getByTestId("save-bar")
      .waitFor({ state: "detached", timeout: 8_000 })
      .catch(() => undefined);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("review-settings").waitFor({ timeout: 15_000 });
    await page.waitForTimeout(800);
    const saved = await page.evaluate(
      async ([base, company]) => {
        const headers = {
          ...(
            window as unknown as { __sim?: { headers(): Record<string, string> } }
          ).__sim?.headers(),
        };
        const body = (await (
          await fetch(`${base}/api/v5/review?company=${company}`, {
            headers,
            credentials: "include",
          })
        ).json()) as { repositories: Array<Record<string, unknown>> };
        const r = body.repositories.find((x) => x.id === "rv-repo-billing")!;
        return {
          minSeverity: r.minSeverity,
          maxComments: r.maxComments,
          minConfidence: r.minConfidence,
          budgetCents: r.budgetCents,
          maxMinutes: r.maxMinutes,
          monthlyBudgetUsd: r.monthlyBudgetUsd,
          pathFilters: r.pathFilters,
        };
      },
      [mockBase, OMNI] as const,
    );
    const shown = {
      severity: await page.getByTestId("min-severity").inputValue(),
      confidence: await page.getByTestId("min-confidence").inputValue(),
      comments: await page.getByLabel(/Comments per review/).inputValue(),
    };
    check(
      JSON.stringify(saved) ===
        JSON.stringify({
          minSeverity: "low",
          maxComments: 25,
          minConfidence: 50,
          budgetCents: 500,
          maxMinutes: 25,
          monthlyBudgetUsd: 50,
          pathFilters: ["src/**", "!**/*.gen.go"],
        }) &&
        shown.severity === "low" &&
        shown.confidence === "50" &&
        shown.comments === "25",
      `every setting edited together, with an Include and an Exclude rule typed after Safari-style clicks, persists (rows before save ${JSON.stringify(rules)}; saved ${JSON.stringify(saved)}; shown ${JSON.stringify(shown)})`,
    );
    await ctx.close();
  }
  // Round 17 manager M: a confirmation (Dismiss, Post, Retry) survives the
  // run page's own refresh and a forced stale refetch, with its text kept.
  {
    const OMNI = "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002";
    await fetch(`${mockBase}/__sim/reset?scenario=org-owner`, { method: "POST" });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const survives = async (runId: string, opener: string, typed?: string) => {
      await page.goto(`${appBase}/review/runs/${runId}?scenario=org-owner&company=${OMNI}`, {
        waitUntil: "domcontentloaded",
      });
      await page.getByTestId("review-run").waitFor({ timeout: 15_000 });
      await page.waitForTimeout(800);
      // Withheld findings start folded: open them so Post to PR is reachable.
      await page
        .$$eval('[data-testid=finding][data-status="withheld"] .rv-finding-toggle', (els) =>
          els.forEach((el) => {
            if (el.getAttribute("aria-expanded") !== "true") (el as HTMLElement).click();
          }),
        )
        .catch(() => undefined);
      const button = page.getByTestId(opener).first();
      await button.waitFor({ timeout: 15_000 });
      await button.click();
      const dialog = page.getByRole("dialog").first();
      await dialog.waitFor({ timeout: 5_000 });
      if (typed) await page.getByTestId("dismiss-reason").fill(typed);
      await page.evaluate(() =>
        (window as unknown as { __sim?: { cache(mode: string): Promise<number> } }).__sim?.cache(
          "stale",
        ),
      );
      // Past the page's own 15-second refresh.
      await page.waitForTimeout(16_500);
      const open = await page.getByRole("dialog").count();
      const kept = typed
        ? await page
            .getByTestId("dismiss-reason")
            .inputValue()
            .catch(() => "")
        : "";
      await page.keyboard.press("Escape");
      return { open, kept };
    };
    const dismiss = await survives("rv-run-b57", "dismiss-finding", "Handled upstream in billing.");
    const post = await survives("rv-run-b57", "post-finding");
    const retry = await survives("rv-run-b54", "retry-run");
    check(
      dismiss.open === 1 &&
        dismiss.kept === "Handled upstream in billing." &&
        post.open === 1 &&
        retry.open === 1,
      `Dismiss, Post and Retry confirmations survive a refresh and a stale refetch, text kept (dismiss ${JSON.stringify(dismiss)}, post ${post.open}, retry ${retry.open})`,
    );
    await ctx.close();
  }

  // Round 17 manager H1: a repository added in one tab opens in a new tab of
  // the same browser (one simulator world per browser); a fresh browser has
  // its own world, and the page says so instead of "removed".
  {
    await fetch(`${mockBase}/__sim/reset?scenario=org-owner`, { method: "POST" });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${appBase}/review?scenario=org-owner&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByTestId("review-kpis").waitFor({ timeout: 15_000 });
    const id = await page.evaluate(async (base) => {
      const headers = {
        "content-type": "application/json",
        ...(
          window as unknown as { __sim?: { headers(): Record<string, string> } }
        ).__sim?.headers(),
      };
      const list = (await (
        await fetch(`${base}/api/v5/review`, { headers, credentials: "include" })
      ).json()) as { repositories: Array<{ endpointId: string }> };
      const res = await fetch(`${base}/api/v5/review/repositories`, {
        method: "PUT",
        headers,
        credentials: "include",
        body: JSON.stringify({
          fullName: "pat-lee/notes-app",
          endpointId: list.repositories[0]!.endpointId,
          enabled: false,
          verify: true,
          reviewDrafts: false,
          instructions: "",
          budgetCents: 100,
          maxMinutes: 30,
        }),
      });
      return ((await res.json()) as { id?: string }).id ?? "";
    }, mockBase);
    const heading = async (p: Page) => {
      await p.goto(`${appBase}/review/repositories/${id}?company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await p
        .locator("[data-testid=review-settings], [data-testid=review-not-found]")
        .first()
        .waitFor({ timeout: 15_000 });
      return {
        settings: await p.getByTestId("review-settings").count(),
        why: await p.getByTestId("simulator-not-found").count(),
      };
    };
    const sameBrowser = await heading(await ctx.newPage());
    const fresh = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const otherBrowser = await heading(await fresh.newPage());
    check(
      Boolean(id) &&
        sameBrowser.settings === 1 &&
        otherBrowser.settings === 0 &&
        otherBrowser.why === 1,
      `a repository added in one tab opens in a new tab of the same browser; a fresh browser says it has its own sample data (same ${JSON.stringify(sameBrowser)}, fresh ${JSON.stringify(otherBrowser)})`,
    );
    await fresh.close();
    await ctx.close();
  }
} finally {
  await browser.close();
  stopAll(children);
}

console.log(`\n${checks} checks`);
if (problems.length) {
  console.error("\nreview narrow probe FAILED");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`review narrow probe clean · screenshots in ${outDir}`);
