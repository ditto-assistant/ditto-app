/**
 * Ditto Review probe: drives the developer console's review screens against
 * the mock API in real Chrome, at desktop and phone widths:
 *
 *   overview → "Review a pull request" picker → the new queued run
 *   run detail (Go autofix run) → finding filters, hunk and suggestion diff
 *   v1 run → renders without v2 fields
 *   repository settings → change v2 controls → Save → the PUT body
 *   sharing links, ask-an-admin email, cancel, stuck and re-reviewed runs,
 *   and `git apply --check` of downloaded patches in a scratch repository
 *
 * It exists because every one of these claims lives in the browser: jsdom does
 * no layout (so it cannot see the 375px overflow the table-to-cards rule
 * prevents), and the PUT body is only worth asserting as the network saw it.
 *
 *   bun run test:review
 *   bun run test:review -- --headed
 *   QA_BROWSER_CHANNEL=chromium bun run test:review   # Playwright's bundled Chromium
 *
 * Screenshots land in .qa/review/ (or $QA_OUTPUT_DIR/review). Exits non-zero
 * on any failed assertion, page error, console error, unexpected 4xx/5xx or
 * horizontal overflow.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type Page, type Request } from "playwright";
import { buildPatch, normalizeFinding, patchable } from "../../packages/features/src/review/model";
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

/**
 * The overview's one range (the scope bar) for every tab, opening the
 * Findings tab whose list a probe reads next.
 */
/** "Review a pull request": the header button, or on a phone the dock's. */
async function reviewPullRequest(page: Page) {
  const dock = page.getByTestId("dock-review");
  if (await dock.isVisible().catch(() => false)) await dock.click();
  else await page.getByTestId("review-pull-request").click();
}

async function openTab(page: Page, tab: "reviews" | "findings" | "spend" | "repositories") {
  await page.getByTestId(`tab-${tab}`).click();
  await page.getByTestId(`panel-${tab}`).waitFor({ state: "visible", timeout: 5_000 });
}

async function scopeRange(page: Page, value: string) {
  await page.getByTestId("tab-findings").click();
  await page.getByTestId("spend-range").selectOption(value);
}

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    headed: { type: "boolean", default: false },
    "skip-build": { type: "boolean", default: false },
  },
  allowPositionals: true,
});

const SCENARIO = "org-owner";
const RICH_RUN = "rv-run-482";
const LEGACY_RUN = "rv-run-468";
const SETTINGS_REPO = "rv-repo-console-web";
/** The newest review of its PR, with a finding withheld as low confidence (review-next). */
const LOW_CONFIDENCE_HEAD_RUN = "rv-run-1307";

const outDir = join(process.env.QA_OUTPUT_DIR || join(root, ".qa"), "review");
mkdirSync(outDir, { recursive: true });

const mockBase = `http://localhost:${SIM_TEST_PORTS.mock}`;
const appBase = `http://localhost:${SIM_TEST_PORTS.platform}`;
await assertPortsAvailable([SIM_TEST_PORTS.mock, SIM_TEST_PORTS.platform]);

const children: Child[] = [];
onExit(children);
children.push(startMock({ port: SIM_TEST_PORTS.mock, quiet: true }));
await waitFor(`${mockBase}/__sim/scenarios`);
// Built assets, not the dev server: see buildApp in scripts/lib/sim.ts for the
// lucide-solid socket storm that makes dev-server probes flaky under load.
if (!values["skip-build"]) await buildApp({ app: "platform", apiBase: mockBase, quiet: true });
children.push(serveBuiltApp({ app: "platform", port: SIM_TEST_PORTS.platform, quiet: true }));
await waitFor(`${appBase}/`);

/** Reset a scenario's world, or stop: a probe on stale state proves nothing. */
async function resetScenario(name: string) {
  const res = await fetch(`${mockBase}/__sim/reset?scenario=${name}`, { method: "POST" });
  if (!res.ok) throw new Error(`reset ${name} failed: HTTP ${res.status} ${await res.text()}`);
}

const problems: string[] = [];
let checks = 0;
const check = (ok: boolean, message: string) => {
  checks += 1;
  if (!ok) problems.push(message);
  console.log(`  ${ok ? "ok  " : "FAIL"} ${message}`);
};

async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => undefined);
  await page
    .waitForFunction(
      () => document.querySelectorAll(".skeleton, .spinner").length === 0,
      undefined,
      {
        timeout: 5_000,
      },
    )
    .catch(() => undefined);
}

async function overflow(page: Page, label: string, width: number) {
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  check(extra <= 1, `${label} @${width}px: no horizontal overflow (${extra}px extra)`);
}

async function shoot(page: Page, name: string) {
  await page.screenshot({ path: join(outDir, `${name}.png`), fullPage: true });
}

/**
 * Read the mock through the page: each browser tab is its own scenario-sim run
 * (X-Sim-Run from sessionStorage), so a bare fetch from this script would read
 * a different world than the one the UI just changed.
 */
const mockReview = (page: Page) =>
  page.evaluate(async (base) => {
    const headers =
      (window as unknown as { __sim?: { headers(): Record<string, string> } }).__sim?.headers() ??
      {};
    const res = await fetch(`${base}/api/v5/review`, { headers, credentials: "include" });
    return (await res.json()) as {
      runs: Array<{ id: string; trigger?: string; prNumber: number }>;
      repositories: Array<{
        id: string;
        mode?: string;
        minConfidence?: number;
        resolveFixedThreads?: boolean;
        postSummary?: boolean;
        enabled?: boolean;
      }>;
    };
  }, mockBase);

type MockFinding = {
  id?: string;
  path: string;
  diffHunk?: string;
  status?: string;
  existingCode?: string;
  startLine?: number;
  line?: number;
};
/** One run's detail, read through the page like mockReview. */
const mockRun = (page: Page, id: string) =>
  page.evaluate(
    async ([base, runId]) => {
      const headers =
        (window as unknown as { __sim?: { headers(): Record<string, string> } }).__sim?.headers() ??
        {};
      const res = await fetch(`${base}/api/v5/review/runs/${runId}`, {
        headers,
        credentials: "include",
      });
      return (await res.json()) as {
        run: { status: string; headSha: string; cancelRequested?: boolean };
        result: { findings?: MockFinding[] };
      };
    },
    [mockBase, id] as const,
  );

/**
 * `git apply --check` a downloaded patch against files rebuilt from the
 * findings' diff hunks (their head side), in a scratch repository: the proof
 * that a developer's plain `git apply` accepts it.
 */
function gitApplyCheck(
  patch: string,
  findings: MockFinding[],
  unidiffZero = false,
): { ok: boolean; out: string } {
  const dir = mkdtempSync(join(tmpdir(), "rv-patch-"));
  try {
    const files = new Map<string, Map<number, string>>();
    for (const finding of findings) {
      const known = files.get(finding.path) ?? new Map<number, string>();
      let line = 1;
      for (const raw of (finding.diffHunk ?? "").split("\n")) {
        const header = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
        if (header) line = Number(header[1]);
        else if (raw.startsWith("+") || raw.startsWith(" ")) known.set(line++, raw.slice(1));
      }
      // Without a hunk the finding's own code is all that is known of the file.
      if (!finding.diffHunk && finding.existingCode)
        finding.existingCode
          .replace(/\n$/, "")
          .split("\n")
          .forEach((text, i) => known.set((finding.startLine ?? finding.line ?? 1) + i, text));
      files.set(finding.path, known);
    }
    for (const [path, known] of files) {
      const last = Math.max(0, ...known.keys()) + 3;
      const text = Array.from({ length: last }, (_, i) => known.get(i + 1) ?? `// line ${i + 1}`);
      mkdirSync(join(dir, dirname(path)), { recursive: true });
      writeFileSync(join(dir, path), `${text.join("\n")}\n`);
    }
    spawnSync("git", ["init", "-q"], { cwd: dir });
    writeFileSync(join(dir, "fix.patch"), patch);
    const result = spawnSync(
      "git",
      ["apply", "--check", ...(unidiffZero ? ["--unidiff-zero"] : []), "fix.patch"],
      {
        cwd: dir,
        encoding: "utf8",
      },
    );
    return { ok: result.status === 0, out: `${result.stderr}${result.stdout}`.trim() };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The KPIs follow the simulator clock once it is read; wait for this week's count. */
const kpisReady = (page: Page) =>
  page.waitForFunction(
    () =>
      /[1-9]\d*$/.test(
        document.querySelector("[data-testid=kpi-reviews] .v")?.textContent?.trim() ?? "",
      ),
    undefined,
    { timeout: 10_000 },
  );

const clipboard = (page: Page) =>
  page.evaluate(() => navigator.clipboard.readText()).catch(() => "");

/** The smallest height among elements, for the 44px touch-target rule. */
const minHeight = (page: Page, selector: string) =>
  page.$$eval(selector, (els) => {
    const minHeight = els
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => Math.round(el.getBoundingClientRect().height))
      .reduce((min, h) => Math.min(min, h), Infinity);
    return Number.isFinite(minHeight) ? minHeight : 0;
  });

/**
 * Opens every finding that is not withheld. The run page opens only the first critical or
 * high one (none on a phone), so checks that read a card's diff, fix or
 * actions open the cards they read, as a reader would.
 */
const openFindings = async (page: Page) => {
  // A phone shows three findings a group before "Show all" (round 17).
  await page.$$eval("[data-testid=group-show-all][aria-expanded=false]", (els) =>
    els.forEach((el) => (el as HTMLElement).click()),
  );
  await page.$$eval(
    "[data-testid=finding]:not([data-status=withheld]):not(.open) .rv-finding-toggle",
    (els) => els.forEach((el) => (el as HTMLElement).click()),
  );
};

const visibleFindings = (page: Page) =>
  page.$$eval("[data-testid=finding]", (cards) =>
    cards.map((card) => ({
      id: (card as HTMLElement).dataset.findingId ?? "",
      severity: (card as HTMLElement).dataset.severity ?? "",
      status: (card as HTMLElement).dataset.status ?? "",
    })),
  );

const channel = process.env.QA_BROWSER_CHANNEL || "chrome";
const browser = await chromium.launch({
  ...(channel === "chromium" ? {} : { channel }),
  headless: !values.headed,
});

try {
  for (const viewport of [
    { name: "desktop", width: 1440, height: 900 },
    { name: "phone", width: 375, height: 812 },
  ]) {
    console.log(`\n${viewport.name} ${viewport.width}×${viewport.height}`);
    await resetScenario(`${SCENARIO}`);
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      colorScheme: viewport.name === "phone" ? "dark" : "light",
    });
    await context
      .grantPermissions(["clipboard-read", "clipboard-write"], { origin: appBase })
      .catch(() => undefined);
    const page = await context.newPage();
    const tag = `${viewport.name}`;
    page.on("pageerror", (error) => problems.push(`${tag} pageerror: ${error.message}`));
    page.on("console", (message) => {
      // Resource errors are judged by the response listener, which knows the expected 404s.
      if (message.type() === "error" && !/Failed to load resource/.test(message.text()))
        problems.push(`${tag} console.error: ${message.text()}`);
    });
    page.on("response", (response) => {
      const path = new URL(response.url()).pathname;
      const expected404 =
        response.status() === 404 &&
        (path.endsWith("/api/v5/review/runs/rv-run-b57") ||
          path.endsWith("/api/v5/review/runs/rv-run-nope") ||
          path.endsWith("/pulls/9999/review"));
      if (response.url().startsWith(mockBase) && response.status() >= 400 && !expected404)
        problems.push(
          `${tag} http ${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`,
        );
    });
    await page.addInitScript(() => {
      localStorage.setItem(
        "ditto:console:developer:workspace:uid-pat",
        JSON.stringify({ kind: "personal" }),
      );
    });

    // --- overview -------------------------------------------------------------
    await page.goto(`${appBase}/review?scenario=${SCENARIO}&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByTestId("review-kpis").waitFor({ timeout: 15_000 });
    await settle(page);
    const repoCards = await page.getByTestId("review-repository").count();
    check(repoCards === 3, `${tag} overview lists 3 personal repositories (saw ${repoCards})`);
    const rows = await page.getByTestId("review-run-row").count();
    // Five on a phone, so the list stays near two screens; ten from tablet up.
    const pageRows = viewport.name === "phone" ? 5 : 10;
    check(rows >= pageRows, `${tag} overview lists the recent runs (saw ${rows})`);
    const kpiReviews = (await page.getByTestId("kpi-reviews").locator(".v").textContent()) ?? "";
    // 12 personal runs fall inside the last 7 days of the fixtures, plus the 3
    // the poll made for open heads the fixtures left unreviewed (#474, #1302,
    // and #482 at Ditto's own push). Round 13 (intended change, world
    // invariants): +3 fixture runs that make the world consistent (#482's
    // and #1307's first reviews, which posted the comments later reviews
    // find "already on the PR", and #1296's summary-only publication).
    // Round 16 (intended, default world = backend main): +2, router-api
    // #480's dismissed-then-reviewed pair (#3084); +3, #485's resolved-then-
    // reopened thread (#3066). DITTO-168 (intended): +1, the poll's review of
    // console-web #1310, the sixteen-file PR whose run shows a wide swarm.
    check(
      kpiReviews.trim().endsWith("24"),
      `${tag} KPI strip counts this week's reviews ("${kpiReviews.trim()}")`,
    );
    if (viewport.name === "phone") {
      // Phone: the five filters fold behind one Filters button.
      const hidden = !(await page.getByLabel("Status", { exact: true }).isVisible());
      await page.getByTestId("runs-filters-toggle").click();
      check(
        hidden && (await page.getByLabel("Status", { exact: true }).isVisible()),
        `${tag} filters fold into a Filters button`,
      );
    }
    if (viewport.name === "phone") {
      // Changing a filter keeps the reader's place (it used to jump to the top).
      await page.getByLabel("Status", { exact: true }).scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollBy(0, 40));
      const before = await page.evaluate(() => window.scrollY);
      await page.getByLabel("Trigger").selectOption("poll");
      await page.waitForTimeout(400);
      const afterFilter = await page.evaluate(() => window.scrollY);
      check(
        before > 200 && Math.abs(afterFilter - before) < 60,
        `${tag} a filter change keeps the scroll position (${before} → ${afterFilter})`,
      );
      const toggle = page.getByTestId("runs-filters-toggle");
      const gap = await toggle.evaluate((el) => {
        const count = el.querySelector(".rv-filters-count");
        return count ? parseFloat(getComputedStyle(count).marginLeft) : -1;
      });
      check(gap >= 6, `${tag} "Filters" and its count are spaced (${gap}px)`);
      await page.getByLabel("Trigger").selectOption("");
      // Typing in the search box keeps it on screen.
      const search = page.getByTestId("runs-search");
      await search.scrollIntoViewIfNeeded();
      await search.click();
      await page.keyboard.type("47");
      await page.waitForTimeout(400);
      const box = await search.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: window.innerHeight };
      });
      check(
        box.top >= 0 && box.bottom <= box.vh,
        `${tag} the search box stays on screen while typing (${JSON.stringify(box)})`,
      );
      await search.fill("");
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    await page.getByLabel("Status", { exact: true }).selectOption("failed");
    const failedRows = await page.$$eval("[data-testid=review-run-row]", (r) => r.length);
    check(
      failedRows === 1,
      `${tag} status filter narrows the runs table to failed (saw ${failedRows})`,
    );
    check(
      new URL(page.url()).searchParams.get("status") === "failed",
      `${tag} the status filter is in the URL (${new URL(page.url()).search})`,
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("review-run-row").first().waitFor({ timeout: 10_000 });
    if (viewport.name === "phone") await page.getByTestId("runs-filters-toggle").click();
    const afterReload = await page.getByTestId("review-run-row").count();
    check(afterReload === 1, `${tag} a reload keeps the filtered view (saw ${afterReload})`);
    await page.getByLabel("Status", { exact: true }).selectOption("");
    // Spend by repository, reached from the Spend tile.
    await page.getByTestId("kpi-spend").click();
    await page.waitForTimeout(600);
    const spendRows = await page.getByTestId("spend-row").count();
    const spendTop = await page
      .getByTestId("spend-by-repo")
      .evaluate((el) => el.getBoundingClientRect().top);
    check(
      spendRows === 2 && spendTop < 300,
      `${tag} the Spend tile opens spend by repository (${spendRows} rows, top ${Math.round(spendTop)})`,
    );
    // Owner and repository on one line: "omniaura/ / billing- / service" was the bug.
    const spendNames = await page.$$eval("[data-testid=spend-row] .rv-spend-name", (cells) =>
      cells.map((cell) => {
        const owner = cell.querySelector(".rv-spend-owner")!.getBoundingClientRect();
        const repo = cell.querySelector(".rv-spend-repo")!.getBoundingClientRect();
        // Desktop: one line. Phone: the owner sits above the repository, which
        // gets a line of its own. Since #111 the owner is an inline-block (so a
        // name can break only after it), and its box is the line's height while
        // the inline repository's box is its glyphs': their tops differ by ~2px
        // on one line. One line is the repository starting after the owner's
        // right edge with their vertical centres level; a wrapped name starts
        // back at the cell's left edge, below the owner.
        const sameLine =
          repo.left >= owner.right - 1 &&
          Math.abs(owner.top + owner.height / 2 - (repo.top + repo.height / 2)) < 4;
        return repo.height < 24 && (window.innerWidth < 760 || sameLine);
      }),
    );
    check(
      spendNames.length > 0 && spendNames.every(Boolean),
      `${tag} spend-by-repository names stay on one line (${spendNames.join(",")})`,
    );
    const waste = (await page.getByTestId("spend-waste").textContent()) ?? "";
    check(
      // 4, not 5: the partial #1301 posted a finding, so it bought a review.
      /^\$[\d.]+ of it bought no finished review: 4 runs that didn't finish/.test(waste.trim()),
      `${tag} spend flags money on runs that didn't finish ("${waste.trim().slice(0, 60)}")`,
    );
    const docsCard = page.locator(
      '[data-testid=review-repository][data-repository-id="rv-repo-docs-site"]',
    );
    check(
      (await docsCard.getByTestId("mention-command").count()) === 0 &&
        // Round 12 (intended): PAUSED_TEXT, the one statement (webhook.go
        // queueCommand reads only enabled repositories: both commands drop).
        ((await docsCard.getByTestId("paused-note").textContent()) ?? "").includes(
          "@ditto review and @ditto fix comments are ignored",
        ) &&
        (await docsCard.getByTestId("repo-fix-command").count()) === 0,
      `${tag} a paused repository says both commands are ignored, with no "@ditto fix on" chip`,
    );
    // Repair PRs Ditto gave up closing are listed for managers, linked.
    const abandoned = page.getByTestId("abandoned-repairs");
    check(
      ((await abandoned.textContent()) ?? "").includes(
        "Ditto couldn't close 1 stale repair pull request",
      ) &&
        (await abandoned.locator("a").getAttribute("href")) ===
          "https://github.com/pat-lee/router-api/pull/467",
      `${tag} abandoned repair PRs are listed with a link to close them`,
    );
    const login = (await page.getByTestId("github-connected").textContent()) ?? "";
    check(login === "@pat-lee", `${tag} the GitHub connection names its account (${login})`);
    await openTab(page, "reviews");
    if (viewport.name === "desktop") {
      // Nothing in the table is cut off at 1440px.
      const table = await page.evaluate(() => {
        const wrap = document.querySelector(".rv-table-wrap")!;
        const head = document
          .querySelector("[data-testid=runs-started-head]")!
          .getBoundingClientRect();
        return {
          overflow: wrap.scrollWidth - wrap.clientWidth,
          clipped: Math.round(head.right - wrap.getBoundingClientRect().right),
        };
      });
      check(
        table.overflow <= 1 && table.clipped <= 1,
        `${tag} the Started column fits at 1440px (${JSON.stringify(table)})`,
      );
      // A PR that lives in another workspace: say where.
      await page.getByTestId("runs-search").fill("57");
      await page.getByTestId("runs-elsewhere").waitFor({ timeout: 8_000 });
      const where = (await page.getByTestId("runs-elsewhere").textContent()) ?? "";
      check(
        where.includes("Switch to Omni Aura · 1 match"),
        `${tag} a miss says where the PR is ("${where.trim()}")`,
      );
      // Taking the hint switches the whole console, says so, and shows the match.
      await page.getByTestId("runs-elsewhere").getByRole("button").first().click();
      await page.locator('[data-testid=review-run-row][data-run-id="rv-run-b57"]').waitFor({
        timeout: 10_000,
      });
      await page.waitForTimeout(400);
      const toastText = (await page.locator(".toast").allTextContents()).join(" | ");
      // In view: scrolled to its top, or as far as a short page goes.
      const tableTop = await page.getByTestId("runs-table").evaluate((el) => {
        const top = Math.round(el.getBoundingClientRect().top);
        const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
        return top < 400 ? Math.max(top, 0) : atEnd && top < innerHeight - 200 ? 0 : -top;
      });
      check(
        toastText.includes("Switched the console to Omni Aura") &&
          toastText.includes("Your role there: owner") &&
          tableTop >= 0,
        `${tag} the hint switches with a toast and scrolls to the match (top ${tableTop}, "${toastText}")`,
      );
      await page.goto(`${appBase}/review?company=personal`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("review-kpis").waitFor({ timeout: 15_000 });
      await settle(page);
      // The unfinished-spend link lists exactly those runs.
      await openTab(page, "spend");
      await page.getByTestId("spend-waste").getByRole("link").click();
      await page.waitForTimeout(900);
      const unfinished = await page.getByTestId("review-run-row").count();
      const runsTop = await page
        .getByTestId("runs-table")
        .evaluate((el) => Math.round(el.getBoundingClientRect().top));
      check(
        new URL(page.url()).searchParams.get("status") === "unfinished" &&
          unfinished === 4 &&
          runsTop >= -5 &&
          runsTop < 400,
        `${tag} "See those runs" filters to the unfinished runs and scrolls to them (${unfinished}, top ${runsTop})`,
      );
      // "Critical & high" opens this week's findings, worst first, with links.
      await page.getByTestId("kpi-critical").click();
      await page.waitForTimeout(700);
      const week = page.getByTestId("week-findings");
      // The controls keep their state for the tab (sessionStorage): start from
      // the default view (critical & high, last 7 days, on GitHub or fixed).
      await week.getByTestId("findings-severity").selectOption("high");
      await scopeRange(page, "7");
      await week.getByTestId("findings-state").selectOption("all");
      const weekTop = await week.evaluate((el) => Math.round(el.getBoundingClientRect().top));
      const weekItems = await week.getByTestId("week-finding").count();
      const firstHref =
        (await week.getByTestId("week-finding").first().locator("a").getAttribute("href")) ?? "";
      check(
        weekTop < 300 && weekItems >= 2 && /\/review\/runs\/[^#]+#finding-/.test(firstHref),
        `${tag} the Critical & high tile opens this week's findings (${weekItems}, ${firstHref})`,
      );
      // Round 12 (intended): the "kept off" switch changed nothing visible
      // and is gone; "Not on GitHub" is a state of the one status filter.
      await week.getByTestId("findings-state").selectOption("held");
      await week.getByTestId("findings-severity").selectOption("low");
      // The list shows eight until "Show all N".
      const showAll = week.getByRole("button", { name: /^Show all \d+$/ });
      if (await showAll.count()) await showAll.click();
      const weekAll = await week.getByTestId("week-finding").count();
      const heldItems = await week
        .locator(
          '[data-testid=week-finding]:is([data-life="held"], [data-life="summary_unknown"], [data-life="would_post"], [data-life="not_issue"])',
        )
        .count();
      check(
        weekAll >= 1 && heldItems === weekAll,
        `${tag} the findings view shows the findings not on GitHub, every severity (${weekAll}, ${heldItems} not posted)`,
      );
      // Open one and come Back: the switch is still on.
      await week.getByTestId("week-finding").first().locator("a").click();
      await page.waitForURL(/\/review\/runs\//, { timeout: 8_000 });
      await page.goBack();
      await page.getByTestId("week-findings").waitFor({ timeout: 10_000 });
      check(
        (await page.getByTestId("findings-state").inputValue()) === "held" &&
          (await page.getByTestId("findings-severity").inputValue()) === "low",
        `${tag} Back keeps the findings view (not on GitHub, all severities)`,
      );
      await page.getByTestId("findings-state").selectOption("all");
      await page.getByTestId("findings-severity").selectOption("high");
      await openTab(page, "reviews");
      await page.getByLabel("Status", { exact: true }).selectOption("");
    }
    const context_ = (await page.getByTestId("review-context").textContent()) ?? "";
    check(
      context_.includes("Personal Ditto"),
      `${tag} the page names its workspace ("${context_.trim()}")`,
    );
    await overflow(page, `${tag} overview`, viewport.width);
    await shoot(page, `${tag}-overview`);

    // --- manual review picker creates a run --------------------------------
    await reviewPullRequest(page);
    await page.getByTestId("manual-review-repository").selectOption("rv-repo-router-api");
    await page.getByTestId("open-pull").first().waitFor({ timeout: 8_000 });
    const pullCount = await page.getByTestId("open-pull").count();
    // Round 16 (intended): #480 is open, so its dismissal can be undone and posted.
    check(
      pullCount === 6,
      `${tag} picker lists router-api's open pull requests (saw ${pullCount})`,
    );
    await overflow(page, `${tag} manual review dialog`, viewport.width);
    // A PR that does not exist: an error that looks like one, cleared by the next attempt.
    await page.getByTestId("manual-review-ref").fill("9999");
    await page.getByTestId("manual-review-ref-submit").click();
    const missing = page.getByTestId("manual-review-error");
    await missing.waitFor({ timeout: 5_000 });
    check(
      ((await missing.textContent()) ?? "").includes(
        "PR #9999 was not found in pat-lee/router-api",
      ) && (await missing.getAttribute("role")) === "alert",
      `${tag} a missing PR is named with its repository, as an alert`,
    );
    await page.getByTestId("manual-review-ref").fill("");
    check((await missing.count()) === 0, `${tag} the stale error clears on the next attempt`);
    const refAlign = await page.evaluate(() => {
      const input = document
        .querySelector("[data-testid=manual-review-ref]")!
        .getBoundingClientRect();
      const button = document
        .querySelector("[data-testid=manual-review-ref-submit]")!
        .getBoundingClientRect();
      return Math.abs(input.bottom - button.bottom);
    });
    check(refAlign <= 4, `${tag} the Review button lines up with its input (${refAlign}px)`);
    // #479 is already running in the fixtures: no second review, and a link to it.
    const running = page.locator('[data-testid=open-pull][data-pr="479"]');
    check(
      (await running.getByTestId("review-in-flight").count()) === 1 &&
        (await running
          .getByRole("button", { name: "#479 is already being reviewed" })
          .isDisabled()),
      `${tag} a pull request already under review cannot be queued twice`,
    );
    await shoot(page, `${tag}-manual-review`);
    const created = page.waitForResponse(
      (r) => r.request().method() === "POST" && /\/pulls\/477\/review/.test(r.url()),
    );
    await page.getByRole("button", { name: "Review #477 now" }).click();
    const response = await created;
    const { runId } = (await response.json()) as { runId: string };
    check(
      response.status() === 202 && Boolean(runId),
      `${tag} POST …/pulls/477/review → 202 ${runId}`,
    );
    await page.waitForURL(new RegExp(`/review/runs/${runId}`), { timeout: 8_000 });
    await page.getByTestId("review-run").waitFor();
    const status = await page.getByTestId("review-run").getAttribute("data-run-status");
    check(status === "queued", `${tag} the new run opens queued (saw ${status})`);
    await page.getByTestId("run-waiting").waitFor({ timeout: 5_000 });
    check(
      (await page.getByTestId("run-summary").count()) === 0 &&
        (await page.getByText(/v1 engine|first version/).count()) === 0,
      `${tag} a queued run shows a waiting state, not empty cards or v1 copy`,
    );
    await shoot(page, `${tag}-queued-run`);
    if (viewport.name === "desktop") {
      // The simulator moves console-started runs along: the result arrives.
      await page
        .locator('[data-testid=review-run][data-run-status="completed"]')
        .waitFor({ timeout: 45_000 })
        .catch(() => undefined);
      const done = await page.getByTestId("review-run").getAttribute("data-run-status");
      check(done === "completed", `${tag} the manual run completes and shows its result (${done})`);
      check(
        (await page.getByTestId("finding").count()) >= 1,
        `${tag} the completed manual run lists its findings`,
      );
      // Its patch applies with plain `git apply`, against the file its hunk describes.
      const manualDetail = await mockRun(page, runId);
      const manualPatch = page.waitForEvent("download", { timeout: 5_000 });
      await page.getByTestId("finding").first().getByTestId("download-patch").click();
      const manualPath = await (await manualPatch).path();
      const manualText = manualPath ? readFileSync(manualPath, "utf8") : "";
      const applied = gitApplyCheck(manualText, manualDetail.result.findings ?? []);
      check(
        applied.ok && !manualText.includes("--unidiff-zero"),
        `${tag} the manual run's patch passes plain git apply --check (${applied.out || "ok"})`,
      );
      const hint = (await page.getByTestId("patch-command").textContent()) ?? "";
      check(
        hint.includes("git apply router-api-477-ditto-fixes.patch"),
        `${tag} the run page says how to apply the patch ("${hint.trim()}")`,
      );

      await page.goto(`${appBase}/review?company=personal`, { waitUntil: "domcontentloaded" });
      await kpisReady(page);
      await settle(page);
      const postedBefore = (await page.getByTestId("kpi-posted").textContent()) ?? "";
      // Reviewing the same commit again: warned first, and nothing double-counts.
      await reviewPullRequest(page);
      await page.getByTestId("manual-review-repository").selectOption("rv-repo-router-api");
      const again = page.locator('[data-testid=open-pull][data-pr="477"]');
      await again.getByTestId("already-reviewed").waitFor({ timeout: 8_000 });
      const warning = (await again.getByTestId("already-reviewed").textContent()) ?? "";
      check(
        /Already reviewed at [0-9a-f]{7} \(.+, \$[\d.]+\)\. Open it\. Reviewing again spends a new budget and won't re-post findings already on GitHub: about \$[\d.]+ now with .+ \(budget \$[\d.]+\)\./.test(
          warning.trim(),
        ),
        `${tag} the picker warns before re-reviewing the same commit ("${warning.trim()}")`,
      );
      await page.getByRole("button", { name: "Review #477 again (a new budget)" }).click();
      await page.waitForURL(/\/review\/runs\//, { timeout: 8_000 });
      await page
        .locator('[data-testid=review-run][data-run-status="completed"]')
        .waitFor({ timeout: 45_000 })
        .catch(() => undefined);
      const sameHead = (await page.getByTestId("same-head").textContent()) ?? "";
      const reStatus = await page.getByTestId("finding").first().getAttribute("data-status");
      check(
        sameHead.includes("Already reviewed at") && reStatus === "duplicate",
        `${tag} the re-review says so and marks the finding duplicate (${reStatus})`,
      );
      // Attempt 2 keeps its patch (the finding is already on the PR, its fix
      // not applied), says where the worst came from, and attempt 1 stays openable.
      const worstFigure = (await page.getByTestId("figure-worst").textContent()) ?? "";
      check(
        (await page.getByTestId("download-all-patch").count()) === 1 &&
          worstFigure.includes("Worst on the PR") &&
          !worstFigure.includes("of the posted findings") &&
          /already on the PR/.test(worstFigure),
        `${tag} a re-review keeps Download fixes and says the worst is already on the PR ("${worstFigure.replace(/\s+/g, " ").trim()}")`,
      );
      const firstIds = await page
        .getByTestId("finding")
        .evaluateAll((els) => els.map((el) => el.getAttribute("data-status")));
      await page.getByTestId("view-attempt").first().click();
      await page.getByTestId("viewing-attempt").waitFor({ timeout: 5_000 });
      const attempt1 = await page
        .getByTestId("finding")
        .evaluateAll((els) => els.map((el) => el.getAttribute("data-status")));
      check(
        attempt1.length >= 1 && attempt1.every((st) => st === "posted"),
        `${tag} attempt 1 of a re-review stays openable with what it posted (${attempt1.join(",")} vs ${firstIds.join(",")})`,
      );
      await page.getByTestId("view-current-attempt").click();
      await page.goto(`${appBase}/review?company=personal`, { waitUntil: "domcontentloaded" });
      await kpisReady(page);
      await settle(page);
      const postedAfter = (await page.getByTestId("kpi-posted").textContent()) ?? "";
      check(
        postedAfter === postedBefore,
        `${tag} a re-review of the same head does not inflate Findings posted (${postedBefore} → ${postedAfter})`,
      );
      // …and does not hide the issue: it is still on the PR, in the list and the row.
      const weekText = (await page.getByTestId("week-findings").textContent()) ?? "";
      const row477 =
        (await page
          .locator("[data-testid=review-run-row]", { hasText: "#477" })
          .first()
          .textContent()) ?? "";
      check(
        weekText.includes("/healthz still calls the deleted legacy status handler") &&
          row477.includes("High") &&
          row477.includes("already on the PR"),
        `${tag} a re-reviewed head keeps its finding in the list and the row ("${row477.replace(/\s+/g, " ").slice(0, 90)}")`,
      );
    }
    const listed = await mockReview(page);
    if (viewport.name === "desktop") {
      // A pasted link picks the repository and reviews a PR by number.
      await page.goto(`${appBase}/review?scenario=${SCENARIO}&company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await reviewPullRequest(page);
      await page
        .getByTestId("manual-review-ref")
        .fill("https://github.com/pat-lee/console-web/pull/1302");
      const picked = await page.getByTestId("manual-review-repository").inputValue();
      check(
        picked === "rv-repo-console-web",
        `${tag} a pasted PR link selects its repository (${picked})`,
      );
      const byLink = page.waitForResponse(
        (r) => r.request().method() === "POST" && /\/pulls\/1302\/review/.test(r.url()),
      );
      await page.getByTestId("manual-review-ref-submit").click();
      check((await byLink).status() === 202, `${tag} Review #1302 from a pasted link → 202`);
      await page.waitForURL(/\/review\/runs\//, { timeout: 8_000 });
    }
    const stored = listed.runs.find((r) => r.id === runId);
    check(
      stored?.trigger === "manual" && stored.prNumber === 477,
      `${tag} the mock stored a manual run for #477`,
    );

    // --- run detail: filters, hunk, suggestion diff --------------------------
    await page.goto(`${appBase}/review/runs/${RICH_RUN}?scenario=${SCENARIO}&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByTestId("finding").first().waitFor({ timeout: 10_000 });
    await settle(page);
    await openFindings(page);
    const all = await visibleFindings(page);
    check(all.length === 10, `${tag} run detail lists all 10 findings (saw ${all.length})`);
    // A phone folds the filter chips under one line; open it as a user would.
    const filterFold = page.locator("details.rv-phone-fold", {
      has: page.locator("summary", { hasText: "Filter by severity" }),
    });
    if (viewport.name === "phone") {
      check(
        (await filterFold.count()) === 1 &&
          !(await filterFold.evaluate((d) => (d as HTMLDetailsElement).open)),
        `${tag} the phone folds the finding filters`,
      );
      await filterFold.locator("summary").click();
    }
    const severity = page.getByRole("group", { name: "Severity" });
    await severity.getByRole("button", { name: /Critical/ }).click();
    const critical = await visibleFindings(page);
    check(
      critical.length === 1 && critical.every((f) => f.severity === "critical"),
      `${tag} Critical chip leaves only critical findings (${critical.map((f) => f.id).join(",")})`,
    );
    await severity.getByRole("button", { name: /Critical/ }).click();
    const statusGroup = page.getByRole("group", { name: "Status" });
    // Round 12 (intended): the status facets read "Inline" / "Not inline".
    await statusGroup.getByRole("button", { name: /Not inline/ }).click();
    const withheld = await visibleFindings(page);
    check(
      withheld.length === 5 && withheld.every((f) => f.status === "withheld"),
      `${tag} Withheld chip leaves the 5 withheld findings (saw ${withheld.length})`,
    );
    await statusGroup.getByRole("button", { name: /Not inline/ }).click();
    const count = (await page.getByTestId("findings-count").textContent()) ?? "";
    check(
      /Showing 10 of 10/.test(count),
      `${tag} un-filtering restores every finding ("${count.trim()}")`,
    );

    const withheldFigure = (await page.getByTestId("figure-withheld").textContent()) ?? "";
    check(
      // Round 12 (intended): the parts in the one vocabulary; 6 = the 5
      // "Not inline" (2 in the PR summary + 3 not on GitHub) + 1 already on
      // the PR. Round 13 (intended change, evaluator D5): named like the list
      // row ("Not inline from this review", "in the PR summary").
      // Round 15 manager (intended): the list's filter buckets by name.
      withheldFigure
        .replace(/\s+/g, "")
        .startsWith("Notinlineoralreadyonthe PR6".replace(/\s+/g, "")) &&
        withheldFigure.includes(
          "5 Not inline (2 in the PR summary, 3 not on GitHub) · 1 Already on the PR",
        ),
      `${tag} "Not inline or already on the PR" is the list's two buckets: 6 = 5 Not inline + 1 Already on the PR ("${withheldFigure}")`,
    );
    const patchInfo = (await page.getByTestId("patch-contents").textContent()) ?? "";
    check(
      /^\d+ fix(es)? not yet applied · 3 already in [0-9a-f]{7}$/.test(patchInfo),
      `${tag} the run patch says what it holds ("${patchInfo}")`,
    );
    const meta = (await page.getByTestId("run-meta").textContent()) ?? "";
    // The filter checks above re-made the cards, folded.
    await openFindings(page);
    const evidence =
      (await page
        .locator('[data-finding-id="f_3c9a0e71b2"] [data-testid=finding-evidence]')
        .textContent()) ?? "";
    check(
      meta.includes("9f03d7e") && evidence.includes("head 9f03d7e"),
      `${tag} reproduction evidence names this run's head commit`,
    );
    check(
      // Round 12 (intended): "Requested", the moment the overview's column
      // shows too, with the zone ("Started" is only when a runner picked it up).
      /Requested .+(GMT|UTC|[A-Z]{2,5}).* · .+ago/.test(
        (await page.getByTestId("run-started").textContent()) ?? "",
      ),
      `${tag} the run date reads absolute (with its zone) and relative from one clock`,
    );

    const first = page.locator('[data-testid=finding][data-finding-id="f_3c9a0e71b2"]');
    check(
      (await first.getByText(/Fixed in/).count()) === 1,
      `${tag} the critical finding says autofix applied it`,
    );
    check(
      ((await first.getByTestId("already-applied").textContent()) ?? "").includes(
        "Already applied in",
      ),
      `${tag} an applied fix warns before it can be applied again`,
    );
    await first.getByTestId("applied-fix-details").locator("summary").click();
    await first.getByTestId("copy-fix").click();
    const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => "");
    check(
      (copied.split("\n")[0]?.includes("pkg/ratelimit/limiter.go:52-57") ?? false) &&
        (copied.split("\n")[1]?.includes("pat-lee/router-api#482 at 9f03d7e") ?? false),
      `${tag} Copy fix names path:lines, the PR and the commit ("${copied.split("\n").slice(0, 2).join(" / ")}")`,
    );
    const download = page.waitForEvent("download", { timeout: 5_000 });
    await first.getByTestId("download-patch").click();
    const patchPath = await (await download).path();
    const patchText = patchPath ? readFileSync(patchPath, "utf8") : "";
    check(
      patchText.includes("\ndiff --git a/pkg/ratelimit/limiter.go") &&
        patchText.includes("+\tl.mu.Lock()") &&
        patchText.startsWith("# Ditto Review fixes for pat-lee/router-api#482"),
      `${tag} Download .patch yields a unified diff for the finding, with how to apply it`,
    );
    if (viewport.name === "desktop") {
      const richDetail = await mockRun(page, RICH_RUN);
      const findingsOf = (ids: string[]) =>
        (richDetail.result.findings ?? []).filter((f) => ids.includes(f.id ?? ""));
      const one = gitApplyCheck(patchText, findingsOf(["f_3c9a0e71b2"]));
      check(
        one.ok,
        `${tag} the finding's .patch passes plain git apply --check (${one.out || "ok"})`,
      );
      // The idle-bucket finding needs more than a change to its lines, so
      // (as the engine now does) it carries no suggestion: no partial fix in
      // any download.
      const idle = page.locator('[data-testid=finding][data-finding-id="f_6a2f8e0b91"]');
      check(
        (await idle.count()) === 1 &&
          (await idle.getByTestId("download-patch").count()) === 0 &&
          (await idle.getByTestId("copy-fix").count()) === 0,
        `${tag} a finding without a complete fix offers no patch`,
      );
      if ((await page.getByTestId("download-all-patch").count()) > 0) {
        const allDownload = page.waitForEvent("download", { timeout: 5_000 });
        await page.getByTestId("download-all-patch").click();
        const allPath = await (await allDownload).path();
        const allText = allPath ? readFileSync(allPath, "utf8") : "";
        const every = gitApplyCheck(
          allText,
          (richDetail.result.findings ?? []).filter((f) => f.status !== "withheld"),
        );
        check(
          every.ok && !allText.includes("idle "),
          `${tag} Download fixes (.patch) passes plain git apply --check (${every.out || "ok"})`,
        );
      } else {
        check(
          patchInfo.startsWith("0 fixes not yet applied"),
          `${tag} with every complete fix applied there is nothing to download ("${patchInfo}")`,
        );
      }
    }
    // Sharing: a link to the run, a link to one finding, and a brief for a person.
    await page.getByTestId("copy-run-link").click();
    const runLinkText = await clipboard(page);
    check(
      runLinkText.endsWith(`/review/runs/${RICH_RUN}?company=personal`),
      `${tag} Copy link copies the run in its workspace (${runLinkText})`,
    );
    await first.getByTestId("copy-finding-link").click();
    const findingLink = await clipboard(page);
    check(
      findingLink.endsWith(`/review/runs/${RICH_RUN}?company=personal#finding-f_3c9a0e71b2`),
      `${tag} each finding has its own link (${findingLink})`,
    );
    await first.getByTestId("copy-for-teammate").click();
    const brief = await clipboard(page);
    check(
      brief.includes(
        `Ditto Review (a personal workspace, so only its owner can open it): ${findingLink}`,
      ) &&
        brief.indexOf("GitHub comment:") < brief.indexOf("Ditto Review (") &&
        brief.includes(
          "GitHub comment: https://github.com/pat-lee/router-api/pull/482#discussion_r1804221001",
        ) &&
        brief.includes("Already fixed: Ditto autofix applied this"),
      `${tag} Copy for teammate carries the run, GitHub comment and applied state`,
    );
    if (viewport.name === "phone") {
      await openFindings(page);
      const small: Record<string, number> = {
        breadcrumb: await minHeight(page, ".rv-page .crumbs a"),
        jump: await minHeight(page, ".rv-jump a"),
        actions: await minHeight(page, ".rv-finding.open .rv-finding-actions .pill"),
      };
      check(
        Object.values(small).every((h) => h >= 44),
        `${tag} breadcrumbs, jump pills and finding actions are 44px targets (${JSON.stringify(small)})`,
      );
      // Phones scroll wide code sideways in its own box: no fade covers it,
      // the box takes keyboard focus, and the page itself never scrolls.
      const stuckEls = await page.$$eval(".rv-code-scroll", (els) =>
        els
          .filter(
            (el) =>
              (el as HTMLElement).offsetParent !== null && el.scrollWidth > el.clientWidth + 1,
          )
          .filter(
            (el) =>
              !["auto", "scroll"].includes(getComputedStyle(el).overflowX) ||
              el.getAttribute("tabindex") !== "0" ||
              !el.closest(".rv-scroll-wrap") ||
              getComputedStyle(el.closest(".rv-scroll-wrap")!, "::after").display !== "none",
          )
          .map(
            (el) =>
              `${el.closest("[data-finding-id]")?.getAttribute("data-finding-id")} overflow-x ${getComputedStyle(el).overflowX}`,
          ),
      );
      const pageExtra = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      const topbar = await minHeight(
        page,
        ".topbar .icon-btn, .topbar .account-trigger, .topbar .context-switch",
      );
      check(
        stuckEls.length === 0 && pageExtra <= 1 && topbar >= 44,
        `${tag} wide code scrolls in its own focusable box with no fade (${stuckEls.join(", ") || "ok"}), the page does not scroll sideways (${pageExtra}px) and top-bar controls are 44px (${topbar})`,
      );
    }
    const diff = first.getByTestId("suggestion-diff");
    await diff.scrollIntoViewIfNeeded();
    const diffRows = await diff.evaluate((el) => ({
      add: el.querySelectorAll('tr[data-kind="add"]').length,
      same: el.querySelectorAll('tr[data-kind="same"]').length,
      del: el.querySelectorAll('tr[data-kind="del"]').length,
    }));
    check(
      diffRows.add === 2 && diffRows.same === 6 && diffRows.del === 0,
      `${tag} suggestion diff renders +2 lines around 6 unchanged (${JSON.stringify(diffRows)})`,
    );
    const flagged = await first
      .getByTestId("finding-hunk")
      .evaluate((el) => el.querySelectorAll('tr[data-flagged="true"]').length);
    check(flagged === 6, `${tag} hunk highlights the finding's 6 lines (saw ${flagged})`);
    await openFindings(page);
    const edited = page.locator('[data-testid=finding][data-finding-id="f_81d0c5aa47"]');
    const marks = await edited
      .getByTestId("suggestion-diff")
      .evaluate((el) => el.querySelectorAll("mark").length);
    check(marks >= 2, `${tag} edited lines carry word-level emphasis (${marks} marks)`);
    const timeline = await page.getByTestId("autofix-timeline").textContent();
    check(Boolean(timeline?.includes("CI green")), `${tag} autofix timeline reaches CI green`);
    const columns = await first
      .getByTestId("suggestion-diff")
      .evaluate((el) => [
        el.querySelector("[data-testid=line-col-left]")?.textContent,
        el.querySelector("[data-testid=line-col-right]")?.textContent,
      ]);
    check(
      columns[0] === "head" && columns[1] === "fixed",
      `${tag} the suggestion's number columns say which file they count (${columns.join(" | ")})`,
    );
    if (viewport.name === "phone") {
      // Long lines scroll in their box: each changed word of the refill fix
      // can be brought on screen there, without the page scrolling sideways.
      await openFindings(page);
      const refill = page.locator('[data-finding-id="f_19be42c3d8"] [data-testid=suggestion-diff]');
      await refill.scrollIntoViewIfNeeded();
      const visible = await refill.evaluate((el) => {
        const marks = Array.from(el.querySelectorAll("mark"));
        return (
          marks.length > 0 &&
          marks.every((m) => {
            m.scrollIntoView({ block: "nearest", inline: "nearest" });
            const box = (m.closest(".rv-code-scroll") ?? el).getBoundingClientRect();
            const r = m.getBoundingClientRect();
            return r.left >= box.left - 1 && r.right <= box.right + 1;
          }) &&
          document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1
        );
      });
      check(visible, `${tag} changed words in a long diff line can be scrolled into view`);
    }
    await page
      .getByTestId("run-jump")
      .getByRole("link", { name: /Findings/ })
      .click();
    await page.waitForTimeout(600);
    const findingsTop = await page
      .locator("#rv-findings")
      .evaluate((el) => el.getBoundingClientRect().top);
    check(
      findingsTop < 200,
      `${tag} the jump bar reaches Findings (top ${Math.round(findingsTop)}px)`,
    );
    await overflow(page, `${tag} run detail`, viewport.width);
    await shoot(page, `${tag}-run-detail`);

    // --- v1 row --------------------------------------------------------------
    await page.goto(`${appBase}/review/runs/${LEGACY_RUN}?scenario=${SCENARIO}&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByTestId("finding").first().waitFor({ timeout: 10_000 });
    const legacyChips = await page.getByText("v1 record").count();
    const errbox = await page.locator(".errbox").count();
    check(legacyChips === 2 && errbox === 0, `${tag} v1 run renders its 2 findings without errors`);
    check(
      ((await page.getByTestId("no-summary").textContent()) ?? "").includes("first version"),
      `${tag} only the v1 row explains the missing summary as v1`,
    );
    await overflow(page, `${tag} v1 run`, viewport.width);

    // --- settings: save sends the v2 fields ---------------------------------
    await page.goto(
      `${appBase}/review/repositories/${SETTINGS_REPO}?scenario=${SCENARIO}&company=personal`,
      {
        waitUntil: "domcontentloaded",
      },
    );
    await page.getByTestId("review-settings").waitFor({ timeout: 10_000 });
    await settle(page);
    check((await page.getByTestId("save-bar").count()) === 0, `${tag} no save bar before a change`);
    const budgetHint = (await page.getByTestId("review-settings").textContent()) ?? "";
    check(
      // Round 11 M2: the review's Router key is capped at the budget, so the
      // budget per run is a hard cap per review; the endpoint limit caps the total.
      budgetHint.includes("Ditto stops starting new work at 90% of this budget") &&
        !budgetHint.includes("is a soft limit") &&
        budgetHint.includes("To cap the total across every review on this endpoint"),
      `${tag} the budget per run and the endpoint limit are described as the caps they are`,
    );
    check(
      ((await page.getByTestId("mention-who").first().textContent()) ?? "").includes(
        "Anyone with write access",
      ),
      `${tag} settings say who can trigger @ditto review`,
    );
    check(
      ((await page.getByTestId("endpoint-privacy").textContent()) ?? "").includes(
        "records sessions (not traces)",
      ),
      `${tag} settings say whether the review endpoint records sessions`,
    );
    await page.getByTestId("mode-autofix").check();
    await page.getByLabel(/Pushes per pull request/).fill("4");
    await page.getByTestId("trigger-mention").check();
    await page.getByTestId("min-severity").selectOption("high");
    await page.getByTestId("min-confidence").fill("85");
    // A new rule takes the focus (on the next frame); wait for it as a user
    // would, so a late frame can't land mid-way through the next fill.
    const newRuleFocused = () =>
      page.waitForFunction(() => {
        const all = document.querySelectorAll("[data-testid=path-filter-input]");
        return document.activeElement === all[all.length - 1];
      });
    await page.getByTestId("add-path-filter").click();
    await newRuleFocused();
    await page.getByTestId("path-filter-input").last().fill("src/features/**");
    // The trap from round 1: "Add exclude" then a glob typed without "!".
    await page.getByTestId("add-path-exclude").click();
    await newRuleFocused();
    check(
      (await page.getByTestId("path-filter-input").last().getAttribute("aria-invalid")) !== "true",
      `${tag} a brand-new empty rule is not flagged before it is used`,
    );
    await page.getByTestId("path-filter-input").last().fill("!**/*_gen.go");
    check(
      (await page.getByTestId("bang-note").count()) === 1 &&
        (await page.getByTestId("path-filter-input").last().inputValue()) === "**/*_gen.go",
      `${tag} a typed ! in an Exclude row is removed, with a note`,
    );
    const modes = await page.$$eval("[data-testid=path-rule]", (rows) =>
      rows.map((row) => (row as HTMLElement).dataset.mode),
    );
    check(
      modes.at(-1) === "exclude",
      `${tag} an Add exclude row stays an exclude (${modes.join(",")})`,
    );
    await page.getByTestId("path-probe").fill("src/lib/models_gen.go");
    const reason = (await page.getByTestId("path-probe-reason").textContent()) ?? "";
    check(
      reason === "rule 4 excludes **/*_gen.go. Excludes always win.",
      `${tag} the path tester names the rule that decided ("${reason}")`,
    );
    check(
      !(await page.getByRole("switch", { name: "Also repair failing CI" }).isChecked()),
      `${tag} switching to Autofix leaves CI repair off`,
    );
    await page.getByTestId("add-path-instruction").click();
    await page.getByLabel("Instruction 1 path").fill("src/lib/**");
    await page.getByLabel("Instruction 1 text").fill("Durable state is keyed by account.");
    await page.getByLabel("Instruction 1 severity").selectOption("low");
    await page.getByTestId("path-probe").fill("src/lib/store.ts");
    const posting = (await page.getByTestId("path-probe-severity").textContent()) ?? "";
    check(
      posting === "Posts Low and above (instruction 1).",
      `${tag} the path tester reports the per-path threshold ("${posting}")`,
    );
    await page.getByTestId("save-bar").waitFor();
    // A toast never covers the unsaved-changes bar.
    await page.getByTestId("mention-command").first().locator("button").first().click();
    await page.locator(".toast").first().waitFor({ timeout: 5_000 });
    const cover = await page.evaluate(() => {
      const bar = document.querySelector(".rv-savebar")!.getBoundingClientRect();
      const toasts = Array.from(document.querySelectorAll(".toast")).map((t) =>
        t.getBoundingClientRect(),
      );
      return toasts.some(
        (t) => t.bottom > bar.top && t.top < bar.bottom && t.right > bar.left && t.left < bar.right,
      );
    });
    check(!cover, `${tag} a toast does not cover the unsaved-changes bar`);
    // Leaving with unsaved changes asks first, and staying keeps them.
    await page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Review" })
      .click();
    await page.getByTestId("leave-stay").waitFor({ timeout: 5_000 });
    await page.getByTestId("leave-stay").click();
    check(
      page.url().includes(`/review/repositories/${SETTINGS_REPO}`) &&
        (await page.getByTestId("save-bar").count()) === 1,
      `${tag} the leave guard keeps the unsaved changes`,
    );
    // A problem is reachable, and the save bar never covers it.
    await page.getByTestId("budget").fill("0");
    await page.getByTestId("save-settings").click();
    await page.getByTestId("jump-to-problem").click();
    await page.waitForTimeout(700);
    const clearance = await page.evaluate(() => {
      const input = document.querySelector("[data-testid=budget]")!.getBoundingClientRect();
      const bar = document.querySelector(".rv-savebar")!.getBoundingClientRect();
      return {
        focused: document.activeElement?.getAttribute("data-testid"),
        gap: bar.top - input.bottom,
      };
    });
    check(
      clearance.focused === "budget" && clearance.gap > 0,
      `${tag} "Fix 1 problem" focuses the field above the save bar (${JSON.stringify(clearance)})`,
    );
    await page.getByTestId("budget").fill("1");
    await overflow(page, `${tag} settings`, viewport.width);
    await shoot(page, `${tag}-settings`);
    const put = page.waitForRequest(
      (r: Request) => r.method() === "PUT" && r.url().includes("/api/v5/review/repositories"),
    );
    await page.getByTestId("save-settings").click();
    const confirmAutofix = page.getByRole("button", { name: "Turn on Autofix" });
    await confirmAutofix.waitFor({ timeout: 5_000 });
    const dialogText = (await page.getByRole("dialog").textContent()) ?? "";
    check(
      dialogText.includes("Dismiss stale pull request approvals"),
      `${tag} turning on Autofix is confirmed, approvals caveat included`,
    );
    check(
      dialogText.includes(
        "CI repair is off: when a check fails on Ditto's commit, Ditto does nothing more",
      ) &&
        dialogText.includes(
          "Set to 4: at most 4 pushes and CI repair pull requests together per pull request; CI repair pull requests count against the same limit.",
        ),
      `${tag} the Autofix confirmation reflects CI repair being off and the push cap`,
    );
    await confirmAutofix.click();
    const body = (await put).postDataJSON() as Record<string, unknown>;
    const expected: Record<string, unknown> = {
      fullName: "pat-lee/console-web",
      mode: "autofix",
      trigger: "mention",
      minSeverity: "high",
      minConfidence: 85,
      autofixMaxPushes: 4,
      budgetCents: 100,
      pathFilters: ["src/**", "!src/**/*.snap", "src/features/**", "!**/*_gen.go"],
      pathInstructions: [
        {
          path: "src/lib/**",
          instructions: "Durable state is keyed by account.",
          minSeverity: "low",
        },
      ],
    };
    for (const [key, value] of Object.entries(expected))
      check(
        JSON.stringify(body[key]) === JSON.stringify(value),
        `${tag} PUT body ${key} = ${JSON.stringify(body[key])}`,
      );
    // Settings nobody changed are left out, so the backend keeps them (and a
    // concurrent edit of them in another tab survives).
    check(
      !("maxComments" in body) && !("postSummary" in body) && !("autofixCi" in body),
      `${tag} the PUT body leaves out untouched optional settings (${Object.keys(body).sort().join(",")})`,
    );
    await page
      .getByTestId("save-bar")
      .waitFor({ state: "detached", timeout: 8_000 })
      .catch(() => undefined);
    check(
      (await page.getByTestId("save-bar").count()) === 0,
      `${tag} save bar clears after saving`,
    );
    const savedToasts = await page.locator(".toast", { hasText: "Review settings saved" }).count();
    check(savedToasts === 1, `${tag} one save shows one "saved" toast (${savedToasts})`);
    const after = await mockReview(page);
    const saved = after.repositories.find((r) => r.id === SETTINGS_REPO);
    check(
      saved?.mode === "autofix" && saved.minConfidence === 85,
      `${tag} the mock persisted the new settings`,
    );
    if (viewport.name === "desktop") {
      // The review model changes here, and the next run reports it.
      await page.getByRole("combobox", { name: "Review model", exact: true }).click();
      const search = page.getByRole("combobox", { name: "Search models for Review model" });
      await search.fill("claude-opus-5.5");
      await search.press("Enter");
      // One save for the section: the model waits for Save changes like the budget.
      await page.getByTestId("save-bar").waitFor({ timeout: 5_000 });
      const estimate = (await page.getByTestId("budget-estimate").textContent()) ?? "";
      check(
        /About \$[\d.]+ per review with Claude Opus 5\.5/.test(estimate) &&
          // The bound is the budget (backend main: the review's key is capped at
          // it and the Router holds each call against it), never above it.
          estimate.includes(
            `Ditto stops this review at $${Number(await page.getByTestId("budget").inputValue()).toFixed(2)}`,
          ) &&
          estimate.includes("holds each call's cost before it runs") &&
          !/in flight|not a hard cap|above the budget/.test(estimate) &&
          /Recommended budget: \$[\d.]+/.test(estimate),
        `${tag} the budget section estimates cost, states the budget as the hard stop, and recommends a budget ("${estimate.slice(0, 120)}")`,
      );
      // Editing another field keeps the unsaved model choice (it used to revert).
      await page.getByTestId("budget").fill("1.5");
      const afterBudget = (await page.getByTestId("budget-estimate").textContent()) ?? "";
      check(
        afterBudget.includes("with Claude Opus 5.5"),
        `${tag} editing the budget keeps the unsaved model choice`,
      );
      const putReq = page.waitForRequest(
        (r: Request) => r.method() === "PUT" && r.url().includes("/api/v5/review/repositories"),
      );
      const patchReq = page.waitForRequest(
        (r: Request) => r.method() === "PATCH" && r.url().includes("/api/v5/inference/endpoints/"),
      );
      await page.getByTestId("save-settings").click();
      check(
        ((await putReq).postDataJSON() as { budgetCents?: number }).budgetCents === 150,
        `${tag} the same Save stores the budget`,
      );
      const chosen = ((await patchReq).postDataJSON() as { model?: string }).model ?? "";
      check(
        chosen === "anthropic/claude-opus-5.5",
        `${tag} Save changes PATCHes the endpoint with the chosen model (${chosen})`,
      );
      await page.getByTestId("save-bar").waitFor({ state: "detached", timeout: 8_000 });
      await page.goto(`${appBase}/review`, { waitUntil: "domcontentloaded" });
      await reviewPullRequest(page);
      await page.getByTestId("manual-review-repository").selectOption(SETTINGS_REPO);
      await page.getByTestId("manual-review-ref").fill("1302");
      await page.getByTestId("manual-review-ref-submit").click();
      await page.waitForURL(/\/review\/runs\//, { timeout: 8_000 });
      await page
        .locator('[data-testid=review-run][data-run-status="completed"]')
        .waitFor({ timeout: 45_000 })
        .catch(() => undefined);
      const runMeta = (await page.getByTestId("run-meta").textContent()) ?? "";
      check(
        runMeta.includes(chosen),
        `${tag} the next run reports the model it ran with (${chosen})`,
      );

      // Files the engine skipped are named, not silently dropped.
      await page.goto(`${appBase}/review/runs/rv-run-1307`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("run-skipped").waitFor({ timeout: 10_000 });
      const skippedLine =
        (await page.getByTestId("run-skipped").locator("summary").textContent()) ?? "";
      check(
        skippedLine.startsWith("Not reviewed: 3 generated files · 4 test files"),
        `${tag} skipped files are listed ("${skippedLine}")`,
      );

      // Superseded runs point at their successor. Round 13 (intended
      // change, flow D18): the review right after it (rv-run-482, the push
      // that superseded it), never only the latest.
      await page.goto(`${appBase}/review/runs/rv-run-482-old`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("newer-run-link").waitFor({ timeout: 10_000 });
      check(
        ((await page.getByTestId("newer-run-link").getAttribute("href")) ?? "").endsWith(
          "/review/runs/rv-run-482",
        ),
        `${tag} a superseded run links to the review right after it`,
      );

      const oldSummary = (await page.getByTestId("no-summary").textContent()) ?? "";
      check(
        // Round 12 (intended): SUPERSEDED_TEXT, one definition everywhere.
        oldSummary.includes("Superseded before it published"),
        `${tag} a run without a summary says why ("${oldSummary}")`,
      );

      // #473: CI failed on Ditto's commit, then a repair PR: the timeline agrees.
      await page.goto(`${appBase}/review/runs/rv-run-473`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("autofix-timeline").waitFor({ timeout: 10_000 });
      const repair = (await page.getByTestId("autofix-timeline").textContent()) ?? "";
      check(
        repair.includes("CI failed on the fix") &&
          repair.includes("Opened repair PR #489") &&
          !repair.includes("CI running on the fix") &&
          /^(|0 fixes not yet applied( · \d+ already in [0-9a-f]{7})+)$/.test(
            (await page.getByTestId("patch-contents").allTextContents()).join(""),
          ) &&
          (await page.getByTestId("download-all-patch").count()) === 0 &&
          (await page.getByTestId("repair-pr-link").getAttribute("href")) ===
            "https://github.com/pat-lee/router-api/pull/489",
        `${tag} #473's timeline, repair PR and fix count agree`,
      );

      // #1301 (partial, budget): which files were skipped, and a reason that is true.
      await page.goto(`${appBase}/review/runs/rv-run-1301`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("unreviewed-files").waitFor({ timeout: 10_000 });
      const skippedList = (await page.getByTestId("unreviewed-files").textContent()) ?? "";
      const lowReason =
        (await page
          .locator('[data-finding-id="f_p2"]')
          .locator("button.rv-finding-toggle")
          .click()
          .then(() =>
            page.locator('[data-finding-id="f_p2"] [data-testid=withheld-reason]').textContent(),
          )) ?? "";
      check(
        skippedList.includes("Calendar.tsx") && skippedList.includes("locale.ts"),
        `${tag} a partial run lists the files it did not review`,
      );
      check(
        lowReason.includes("62% confident") && !/minimum severity \(Low\)/.test(lowReason),
        `${tag} #1301's withheld reason matches the thresholds ("${lowReason}")`,
      );
      const advice = (await page.getByTestId("retry-advice").textContent()) ?? "";
      check(
        advice.includes("$1.00 budget"),
        `${tag} a budget-capped run says to raise the budget before retrying`,
      );

      // #476 timed out: the same limit would time out again.
      await page.goto(`${appBase}/review/runs/rv-run-476`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("retry-advice").waitFor({ timeout: 10_000 });
      check(
        ((await page.getByTestId("retry-advice").textContent()) ?? "").includes(
          "same 30-minute limit will likely time out again",
        ),
        `${tag} a timed-out run says to raise the time limit before retrying`,
      );

      // A v1 row that recorded tokens but no charge says so; it is never "$0.00".
      await page.goto(`${appBase}/review/runs/rv-run-461`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("run-cost").waitFor({ timeout: 10_000 });
      check(
        // Round 12 (intended): costLabel, one spelling on every surface.
        ((await page.getByTestId("run-cost").textContent()) ?? "").trim() === "not recorded",
        `${tag} an unrecorded charge reads "not recorded", never $0.00`,
      );
      check(
        (await page.getByText("See the explanation above").count()) === 0,
        `${tag} no finding points at an explanation that is not there`,
      );

      // #1305 was queued: backend main's poll enqueues every queued run, so it
      // starts (no invented "backed up" story); the stuck-queue copy is
      // unit-tested.
      await page.goto(`${appBase}/review/runs/rv-run-1305`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("review-run").waitFor({ timeout: 10_000 });
      await page
        .locator('[data-testid=review-run]:not([data-run-status="queued"])')
        .waitFor({ timeout: 20_000 })
        .catch(() => undefined);
      check(
        (await page.getByTestId("review-run").getAttribute("data-run-status")) !== "queued" &&
          !((await page.getByTestId("review-run").textContent()) ?? "").includes("backed up"),
        `${tag} a queued run is picked up by the poll, as on backend main, and nothing claims a backlog`,
      );
      await page.goto(`${appBase}/review/runs/rv-run-479`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("run-stuck").waitFor({ timeout: 10_000 });
      check(
        // Round 12 (intended): backend main records each run's settings
        // (#3080), so the stuck note names the run's own limit.
        /past its \d+-minute limit/.test((await page.getByTestId("run-stuck").textContent()) ?? ""),
        `${tag} a stuck run explains it is probably stuck, past its own recorded limit`,
      );
      const cancelled = page.waitForResponse(
        (r) => r.request().method() === "POST" && /\/runs\/rv-run-479\/cancel/.test(r.url()),
      );
      await page.getByTestId("cancel-run").click();
      await page.getByRole("dialog").getByRole("button", { name: "Cancel review" }).click();
      check(
        (await cancelled).status() === 200,
        `${tag} Cancel POSTs …/runs/rv-run-479/cancel → 200`,
      );
      await page
        .locator('[data-testid=review-run][data-run-status="cancelled"]')
        .waitFor({ timeout: 20_000 })
        .catch(() => undefined);
      check(
        (await page.getByTestId("review-run").getAttribute("data-run-status")) === "cancelled" &&
          (await page.getByTestId("retry-run").count()) === 1,
        `${tag} the cancelled run says Cancelled and can be retried`,
      );

      // A run link from another workspace switches there by itself, and says so.
      await page.goto(`${appBase}/review/runs/rv-run-b57`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("review-run").waitFor({ timeout: 15_000 });
      await page
        .getByTestId("switched-workspace")
        .waitFor({ timeout: 8_000 })
        .catch(() => undefined);
      const switchNote =
        (await page
          .getByTestId("switched-workspace")
          .textContent()
          .catch(() => "")) ?? "";
      check(
        switchNote.includes("Switched to Omni Aura") && switchNote.includes("to open this link"),
        `${tag} a run from another workspace opens there, and the page says so ("${switchNote.trim().slice(0, 80)}")`,
      );

      // A teammate opens a finding link while their console is in another workspace.
      const teammate = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
      });
      await teammate.addInitScript(() =>
        localStorage.setItem(
          "ditto:console:developer:workspace:uid-pat",
          JSON.stringify({ kind: "company", companyId: "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002" }),
        ),
      );
      const tpage = await teammate.newPage();
      tpage.on("pageerror", (error) =>
        problems.push(`${tag} teammate pageerror: ${error.message}`),
      );
      await tpage.goto(
        `${appBase}/review/runs/${RICH_RUN}?company=personal&scenario=${SCENARIO}#finding-f_3c9a0e71b2`,
        { waitUntil: "domcontentloaded" },
      );
      const target = tpage.locator("#finding-f_3c9a0e71b2");
      await target.waitFor({ timeout: 15_000 });
      await tpage.waitForTimeout(800);
      const landed = await target.evaluate((el) => ({
        top: Math.round(el.getBoundingClientRect().top),
        open: el.classList.contains("open"),
      }));
      const tws = (await tpage.getByTestId("review-workspace").textContent()) ?? "";
      check(
        tws === "Personal Ditto" && landed.open && landed.top >= 0 && landed.top < 400,
        `${tag} a finding link opens in its workspace, scrolled to that finding (${tws}, ${JSON.stringify(landed)})`,
      );
      const linkToast = (await tpage.locator(".toast").allTextContents()).join(" | ");
      check(
        linkToast.includes("Opened in Personal Ditto"),
        `${tag} a link that switches workspace says so ("${linkToast}")`,
      );
      await teammate.close();

      // A link to a finding the run does not have says so.
      await page.goto(`${appBase}/review/runs/${RICH_RUN}?company=personal#finding-f_gone`, {
        waitUntil: "domcontentloaded",
      });
      await page.getByTestId("finding-missing").waitFor({ timeout: 10_000 });
      await page.waitForTimeout(600);
      const missing = await page.getByTestId("finding-missing").evaluate((el) => ({
        top: Math.round(el.getBoundingClientRect().top),
        focused: document.activeElement === el,
        vh: window.innerHeight,
      }));
      const openedToast = (await page.locator(".toast").allTextContents()).join(" | ");
      check(
        ((await page.getByTestId("finding-missing").textContent()) ?? "").includes(
          "Finding not found in this run",
        ) &&
          missing.focused &&
          missing.top >= 0 &&
          missing.top < missing.vh &&
          !openedToast.includes("Opened in"),
        `${tag} a link to a missing finding says so on screen, with no spurious switch toast (${JSON.stringify(missing)})`,
      );
      // Choosing a workspace in the switcher on a run page goes to that workspace's overview.
      await page.getByTestId("context-switcher").click();
      await page
        .locator(
          '[data-testid=workspace-option][data-company-id="5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002"]',
        )
        .click();
      await page.waitForURL(/\/review(\?|$)/, { timeout: 8_000 });
      await page.getByTestId("review-workspace").filter({ hasText: "Omni Aura" }).waitFor({
        timeout: 10_000,
      });
      check(
        new URL(page.url()).pathname === "/review",
        `${tag} switching workspace on a run page opens that workspace's overview (${new URL(page.url()).pathname})`,
      );

      // A retry keeps what the failed attempt spent, reviews THAT pull
      // request, and starts its clock at the retry.
      await page.goto(`${appBase}/review?company=personal`, { waitUntil: "domcontentloaded" });
      await kpisReady(page);
      await settle(page);
      const spendBefore = (await page.getByTestId("kpi-spend").locator(".v").textContent()) ?? "";
      const wasteBefore =
        (await page.getByTestId("spend-waste").locator("strong").textContent()) ?? "";
      await page.goto(`${appBase}/review/runs/rv-run-476?company=personal`, {
        waitUntil: "domcontentloaded",
      });
      const costBefore = (await page.getByTestId("run-cost").textContent()) ?? "";
      await page.getByTestId("retry-run").click();
      await page.getByRole("dialog").getByRole("button", { name: "Retry review" }).click();
      await page.getByTestId("run-waiting").waitFor({ timeout: 8_000 });
      const waitingText = (await page.getByTestId("run-waiting").textContent()) ?? "";
      await page
        .locator('[data-testid=review-run][data-run-status="completed"]')
        .waitFor({ timeout: 45_000 })
        .catch(() => undefined);
      const retriedFinding = page.getByTestId("finding").first();
      const retriedPath = (await retriedFinding.locator(".rv-finding-loc").textContent()) ?? "";
      const retriedSeverity = await retriedFinding.getAttribute("data-severity");
      const retriedSummary = (await page.getByTestId("run-summary").textContent()) ?? "";
      const attemptsText = (await page.getByTestId("previous-attempts").textContent()) ?? "";
      const costAfter = (await page.getByTestId("run-cost").textContent()) ?? "";
      check(
        !waitingText.includes("longer than usual") && !waitingText.includes("past its"),
        `${tag} a retried run's clock starts at the retry (no stale "stuck" alarm)`,
      );
      check(
        retriedPath.includes("pkg/session/store.go") &&
          retriedSeverity === "critical" &&
          retriedSummary.includes("Postgres"),
        `${tag} the retry reviews that PR: its files, its summary, a sane severity (${retriedPath}, ${retriedSeverity})`,
      );
      const money = (text: string) => Number(text.replace(/[^0-9.]/g, "")) || 0;
      check(
        attemptsText.includes(`Attempt 1 · Failed`) &&
          attemptsText.includes(`${costBefore} billed`) &&
          money(costAfter) > money(costBefore),
        `${tag} the failed attempt's spend stays on the run (${costBefore} → ${costAfter})`,
      );
      // router-api is an Autofix repository: a console retry still never pushes.
      const retryAutofix = (await page.getByTestId("autofix-timeline").textContent()) ?? "";
      const stored476 = await mockRun(page, "rv-run-476");
      check(
        retryAutofix.includes("never pushes fixes by itself") &&
          !retryAutofix.includes("Pushed fixes") &&
          !(stored476.run as { autofix?: { state?: string } }).autofix?.state,
        `${tag} a console retry on an Autofix repository pushes nothing`,
      );
      await page.goto(`${appBase}/review?company=personal`, { waitUntil: "domcontentloaded" });
      await kpisReady(page);
      await settle(page);
      const spendAfter = (await page.getByTestId("kpi-spend").locator(".v").textContent()) ?? "";
      check(
        money(spendAfter) > money(spendBefore),
        `${tag} a retry never lowers the spend total (${spendBefore} → ${spendAfter})`,
      );
      // QA round 6 HIGH: the failed attempt stays wasted after its retry finished.
      await page
        .getByTestId("spend-waste")
        .filter({ hasText: "a retry later finished" })
        .waitFor({ timeout: 10_000 })
        .catch(() => undefined);
      const wasteAfterText = (await page.getByTestId("spend-waste").textContent()) ?? "";
      const wasteAfter =
        (await page.getByTestId("spend-waste").locator("strong").textContent()) ?? "";
      check(
        wasteAfterText.includes(
          "the unfinished attempts (failed, cancelled or stopped) of 1 run a retry later finished",
        ) && money(wasteAfter) >= money(wasteBefore) - 0.005,
        `${tag} a failed attempt stays wasted after its retry finished (${wasteBefore} → ${wasteAfter})`,
      );
      // The CSV: one row per attempt, totals summed then rounded once.
      const csvDownload = page.waitForEvent("download", { timeout: 5_000 });
      await openTab(page, "spend");
      await page.getByTestId("spend-csv").click();
      const csvPath = await (await csvDownload).path();
      const csv = (csvPath ? readFileSync(csvPath, "utf8") : "").trim().split("\n");
      const header = csv[0]?.split(",") ?? [];
      const body = csv
        .slice(1, -2)
        .map((line) => line.match(/("[^"]*"|[^,]*)(,|$)/g)!.map((cell) => cell.replace(/,$/, "")));
      const costAt = header.indexOf("cost_usd");
      // The rows as written, summed exactly (micro-dollars): they must be the total.
      const sum =
        body.reduce((total, row) => total + Math.round(Number(row[costAt]) * 1e6), 0) / 1e6;
      const totalRow = csv.at(-2) ?? "";
      const wastedRow = csv.at(-1) ?? "";
      const rows476 = body.filter((row) => row[header.indexOf("pr")] === "476");
      const dateAt = header.indexOf("billed_utc");
      const triggerAt = header.indexOf("trigger");
      const csvParts: [string, boolean][] = [
        [
          "header",
          header.join(",") ===
            "billed_utc,date_approximate,repository,pr,head,attempt,trigger,started_by,cancelled_by,status,cost_usd,wasted,review_model,review_input_tokens,review_output_tokens,review_cost_usd,verify_model,verify_input_tokens,verify_output_tokens,verify_cost_usd,total_input_tokens_all_models,total_output_tokens_all_models",
        ],
        ["total label", totalRow.startsWith('"Total, Personal Ditto, last 7 days"')],
        [`total ${sum.toFixed(6)}`, totalRow.includes(`,${sum.toFixed(6)},`)],
        // Amounts are bare numbers: never quoted, never '-prefixed.
        [
          `bare cost cells ${body
            .map((row) => row[costAt])
            .filter((cell) => !/^-?\d+\.\d{6}$/.test(cell ?? ""))
            .join("|")}`,
          body.every((row) => /^-?\d+\.\d{6}$/.test(row[costAt] ?? "")),
        ],
        // The UI's trigger names (the mention one worded to start with a
        // letter, so it needs no formula prefix), each attempt dated when billed.
        [
          `triggers ${[...new Set(body.map((row) => row[triggerAt]))].join("|")}`,
          body.every((row) =>
            ['"Push"', '"Mention (@ditto)"', '"Manual"', '"Autofix follow-up"', '"—"'].includes(
              row[triggerAt] ?? "",
            ),
          ),
        ],
        [
          `#476 dates ${rows476.map((r) => r[dateAt]).join(" < ")}`,
          Date.parse(rows476[0]?.[dateAt] ?? "") < Date.parse(rows476[1]?.[dateAt] ?? ""),
        ],
        ["wasted label", wastedRow.startsWith('"Did not finish, Personal Ditto, last 7 days"')],
        [`#476 rows ${rows476.length}`, rows476.length === 2],
        [
          "#476 wasted yes/no",
          rows476[0]?.[header.indexOf("wasted")] === "yes" &&
            rows476[1]?.[header.indexOf("wasted")] === "no",
        ],
      ];
      const csvBad = csvParts.filter(([, ok]) => !ok).map(([name]) => name);
      check(
        csvBad.length === 0,
        `${tag} the spend CSV has a row per attempt and totals that reconcile (${body.length} rows, ${totalRow}${csvBad.length ? `; failing: ${csvBad.join("; ")}` : ""})`,
      );
      // The total on screen is the same exact sum, rounded once.
      // The total equals the CSV's exact sum at the precision shown (and so
      // to the cent), and the rows as shown add up to it (columnMoney).
      const shownTotal = (await page.getByTestId("spend-total").textContent()) ?? "";
      const totalText = /\$([\d,]+\.\d+)/.exec(shownTotal)?.[1]?.replace(/,/g, "") ?? "";
      const places = totalText.split(".")[1]?.length ?? 0;
      const rowCells = await page
        .locator("[data-testid=spend-row] .rv-spend-usd")
        .evaluateAll((els) => els.map((el) => (el.textContent ?? "").replace(/[$,\s]/g, "")));
      const rowsMicros = rowCells.reduce((t, cell) => t + Math.round(Number(cell) * 1e6), 0);
      check(
        places >= 2 &&
          totalText === sum.toFixed(places) &&
          Math.round(Number(totalText) * 100) === Math.round(sum * 100) &&
          rowsMicros === Math.round(Number(totalText) * 1e6),
        `${tag} the table total matches the CSV and its rows add up ("${shownTotal.trim()}" vs ${sum.toFixed(6)}; rows ${rowCells.join(" + ")})`,
      );
      // A 30-day range relabels the totals.
      await page.getByRole("combobox", { name: "Range" }).selectOption("30");
      check(
        ((await page.getByTestId("spend-range-label").textContent()) ?? "") === "last 30 days" &&
          ((await page.getByTestId("spend-total").textContent()) ?? "").includes("last 30 days"),
        `${tag} the spend range picker relabels the totals`,
      );
      await page.getByRole("combobox", { name: "Range" }).selectOption("7");

      // Autofix repositories always show the Autofix card, even with nothing to apply.
      await page.goto(`${appBase}/review/runs/rv-run-470?company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await page.getByTestId("autofix-nothing").waitFor({ timeout: 10_000 });
      check(
        ((await page.getByTestId("autofix-nothing").textContent()) ?? "").includes(
          "Nothing to apply",
        ),
        `${tag} an autofix repository's run says when there was nothing to apply`,
      );

      // A repository on a shared endpoint is warned; one on a Ditto Review endpoint is not.
      await page.goto(`${appBase}/review/repositories/rv-repo-docs-site?company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await page.getByTestId("review-settings").waitFor({ timeout: 10_000 });
      await settle(page);
      check(
        ((await page.getByTestId("endpoint-shared-warning").textContent()) ?? "").includes(
          "injects up to 8 memories into every review",
        ),
        `${tag} a shared endpoint with memories and recording is flagged`,
      );
      const pausedHint = (await page.getByText(/^(On|Paused): /).allTextContents()).join(" | ");
      check(
        pausedHint.includes("Paused: no automatic reviews"),
        `${tag} the Reviews enabled caption describes the current state (docs-site is paused)`,
      );
      // Brace globs match nothing in the engine: refused with a message.
      await page.getByTestId("add-path-filter").click();
      await page.getByTestId("path-filter-input").last().fill("internal/{a,b}/**");
      await page.getByTestId("path-filter-input").last().blur();
      check(
        ((await page.getByTestId("path-filters").textContent()) ?? "").includes(
          "Braces like {a,b} are not supported",
        ),
        `${tag} a brace glob is refused with a reason`,
      );
      await page.goto(`${appBase}/review/repositories/rv-repo-router-api?company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await page.getByTestId("review-settings").waitFor({ timeout: 10_000 });
      await settle(page);
      check(
        (await page.getByTestId("endpoint-shared-warning").count()) === 0 &&
          ((await page.getByTestId("endpoint-privacy").textContent()) ?? "").includes(
            "injects no memories",
          ),
        `${tag} the dedicated review endpoint injects no memories and gets no warning`,
      );
      check(
        (await page.getByText(/^On: Ditto reviews as set under Triggers/).count()) === 1,
        `${tag} an enabled repository's caption describes On, not Off`,
      );
      check(
        ((await page.getByTestId("autofix-when").textContent()) ?? "").includes(
          "a mention both reviews and pushes",
        ) &&
          ((await page.getByTestId("mention-who").first().textContent()) ?? "").includes(
            "with its own budget per run",
          ),
        `${tag} settings say when Autofix pushes and that each mention is billed`,
      );
      check(
        (await page.getByTestId("endpoint-limit-link").getAttribute("href"))?.includes(
          "#endpoint-settings-budget",
        ) ?? false,
        `${tag} the budget section links the hard stop: the endpoint's spend limit`,
      );

      // Every fixture finding's patch applies to the head file its hunk shows.
      for (const company of ["", "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002"]) {
        const list = await page.evaluate(
          async ([base, id]) => {
            const headers =
              (
                window as unknown as { __sim?: { headers(): Record<string, string> } }
              ).__sim?.headers() ?? {};
            const res = await fetch(`${base}/api/v5/review${id ? `?company=${id}` : ""}`, {
              headers,
              credentials: "include",
            });
            return (await res.json()) as {
              runs: Array<{ id: string; result?: { findings?: MockFinding[] } }>;
            };
          },
          [mockBase, company] as const,
        );
        let applied = 0;
        const failed: string[] = [];
        for (const run of list.runs)
          for (const raw of run.result?.findings ?? []) {
            const finding = normalizeFinding(raw as never, 0);
            if (!patchable(finding)) continue;
            const patch = buildPatch([finding], { filename: "f.patch" });
            const result = gitApplyCheck(patch.text, [raw], patch.unidiffZero);
            applied += 1;
            if (!result.ok) failed.push(`${run.id}/${raw.id}: ${result.out.split("\n")[0]}`);
          }
        check(
          applied > 0 && failed.length === 0,
          `${tag} every fixture patch applies (${company ? "Omni Aura" : "personal"}: ${applied} checked${failed.length ? `; ${failed.join("; ")}` : ""})`,
        );
      }
      // Review spend is spend on the review endpoint.
      const reviewEndpoint = await page.evaluate(async (base) => {
        const headers =
          (
            window as unknown as { __sim?: { headers(): Record<string, string> } }
          ).__sim?.headers() ?? {};
        const res = await fetch(`${base}/api/v5/inference/endpoints`, {
          headers,
          credentials: "include",
        });
        const body = (await res.json()) as {
          endpoints: Array<{ slug: string; spentTokens: number }>;
        };
        return body.endpoints.find((e) => e.slug === "ditto-review");
      }, mockBase);
      check(
        (reviewEndpoint?.spentTokens ?? 0) > 0,
        `${tag} the review endpoint's usage includes review spend (${reviewEndpoint?.spentTokens})`,
      );
      // A second finding link on the same page expands that card too.
      await page.goto(`${appBase}/review/runs/${RICH_RUN}?company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await page.getByTestId("finding").first().waitFor({ timeout: 10_000 });
      await page.evaluate(() => (window.location.hash = "#finding-f_c4a91d7e20"));
      await page.waitForTimeout(400);
      check(
        await page.locator("#finding-f_c4a91d7e20").evaluate((el) => el.classList.contains("open")),
        `${tag} opening another finding link on the same page expands it`,
      );
      // A queued run says Queued, not Started; the PR risk is never below its worst finding.
      const justQueued = await page.evaluate(async (base) => {
        const headers =
          (
            window as unknown as { __sim?: { headers(): Record<string, string> } }
          ).__sim?.headers() ?? {};
        const res = await fetch(
          `${base}/api/v5/review/repositories/rv-repo-console-web/pulls/1302/review`,
          {
            method: "POST",
            headers: { ...headers, "content-type": "application/json" },
            credentials: "include",
            body: "{}",
          },
        );
        return ((await res.json()) as { runId: string }).runId;
      }, mockBase);
      await page.goto(`${appBase}/review/runs/${justQueued}?company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await page.getByTestId("run-started").waitFor({ timeout: 10_000 });
      const queuedLabel = (await page.getByTestId("run-started").textContent()) ?? "";
      await page.goto(`${appBase}/review/runs/rv-run-1307?company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await page.getByTestId("run-summary").waitFor({ timeout: 10_000 });
      const riskText = (await page.getByTestId("run-summary").textContent()) ?? "";
      check(
        queuedLabel.startsWith("Requested") &&
          !queuedLabel.includes("started") &&
          riskText.includes("Change risk: high"),
        `${tag} a queued run reads Requested (not started), and a PR with a Critical finding is high risk ("${queuedLabel.slice(0, 40)}")`,
      );
      await page.goto(`${appBase}/review?company=personal`, { waitUntil: "domcontentloaded" });
    }
    // --- QA round 6: search forms, Back, rotation, settings -----------------
    await page.goto(`${appBase}/review?company=personal`, { waitUntil: "domcontentloaded" });
    await kpisReady(page);
    await settle(page);
    const search = page.getByTestId("runs-search");
    await search.fill("console-web#1307");
    await page.waitForTimeout(400);
    const byRepoRef = await page.getByTestId("review-run-row").count();
    await search.fill("pat-lee/console-web#1307");
    await page.waitForTimeout(400);
    const byFullRef = await page.getByTestId("review-run-row").count();
    // Round 13 (intended change, world invariants): #1307 has two reviews
    // now (its first review posted the comment the second found again).
    check(
      byRepoRef === 2 && byFullRef === 2,
      `${tag} search finds repo#N and owner/repo#N (${byRepoRef}, ${byFullRef})`,
    );
    await search.fill("billing-service#57");
    const hint57 = await page
      .getByTestId("runs-elsewhere")
      .textContent({ timeout: 10_000 })
      .catch(() => "");
    check(
      (hint57 ?? "").includes("Omni Aura"),
      `${tag} the cross-workspace hint uses the same matcher (billing-service#57 → "${(hint57 ?? "").trim()}")`,
    );
    await search.fill("");
    if (viewport.name === "phone") {
      // Back with the More sheet or the workspace menu open closes it first.
      const here = page.url();
      await page.getByTestId("mobile-more").click();
      await page.getByRole("dialog", { name: "Menu" }).waitFor({ timeout: 5_000 });
      await page.goBack();
      await page.waitForTimeout(400);
      const sheetOpen = await page.getByRole("dialog", { name: "Menu" }).isVisible();
      await page.getByTestId("context-switcher").click();
      await page.getByRole("menu", { name: "Workspace" }).waitFor({ timeout: 5_000 });
      await page.goBack();
      await page.waitForTimeout(400);
      const menuOpen = await page.getByRole("menu", { name: "Workspace" }).count();
      check(
        !sheetOpen && menuOpen === 0 && page.url() === here,
        `${tag} Back closes the More sheet and the workspace menu before leaving the page (sheet ${sheetOpen}, menu ${menuOpen}, ${page.url() === here ? "same page" : page.url()})`,
      );
      // Closing the sheet another way leaves no extra Back step behind.
      await page.getByTestId("mobile-more").click();
      await page.getByRole("dialog", { name: "Menu" }).waitFor({ timeout: 5_000 });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      const depth = await page.evaluate(() => history.length);
      check(
        page.url() === here,
        `${tag} Escape closes the sheet without navigating (history ${depth})`,
      );
      // …and the next Back still leaves the page in one press.
      await page.goBack().catch(() => undefined);
      await page.waitForTimeout(600);
      const leftTo = page.url();
      check(
        leftTo !== here,
        `${tag} after closing a menu, one Back leaves the page (${new URL(leftTo).pathname}${new URL(leftTo).search})`,
      );
      await page.goto(here, { waitUntil: "domcontentloaded" });
      await kpisReady(page);
      await settle(page);
      // Rotation keeps what was at the top of the screen there.
      await page.getByTestId("runs-table").scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollBy(0, 40));
      await page.waitForTimeout(300);
      const probed = await page.evaluate(() => {
        const bar = document.querySelector(".topbar")?.getBoundingClientRect();
        const y = Math.min(window.innerHeight - 1, Math.max(8, (bar?.bottom ?? 0) + 8));
        const el =
          document.elementFromPoint(window.innerWidth / 2, y) ??
          document.querySelector("[data-testid=runs-table]")!;
        el.setAttribute("data-probe-anchor", "1");
        return {
          top: Math.round(el.getBoundingClientRect().top),
          y: Math.round(y),
          bar: Math.round(bar?.bottom ?? -1),
          tag: el.tagName,
        };
      });
      const before = probed.top;
      await page.setViewportSize({ width: 812, height: 375 });
      await page.waitForTimeout(500);
      await page.setViewportSize({ width: 375, height: 812 });
      await page.waitForTimeout(500);
      const after = await page.evaluate(() =>
        Math.round(document.querySelector("[data-probe-anchor]")!.getBoundingClientRect().top),
      );
      check(
        Math.abs(after - before) <= 40,
        `${tag} rotating keeps the top element anchored (${before} → ${after}, ${JSON.stringify(probed)})`,
      );
      // Landscape phone: a coarse pointer wider than the phone breakpoint still gets 44px targets.
      const landscape = await browser.newContext({
        viewport: { width: 812, height: 375 },
        hasTouch: true,
        isMobile: true,
      });
      const lpage = await landscape.newPage();
      await lpage.addInitScript(() => {
        localStorage.setItem(
          "ditto:console:developer:workspace:uid-pat",
          JSON.stringify({ kind: "personal" }),
        );
      });
      await lpage.goto(`${appBase}/review/runs/${RICH_RUN}?company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await lpage.getByTestId("findings-panel").waitFor({ timeout: 15_000 });
      const small = await lpage.evaluate(() =>
        Array.from(
          document.querySelectorAll(
            ".rv-page .pill, .rv-page a.text-link, .rv-page button.text-link, .rv-filter, .rv-jump a",
          ),
        )
          .filter((el) => (el as HTMLElement).offsetParent !== null)
          .map((el) => ({ h: el.getBoundingClientRect().height, t: (el.textContent ?? "").trim() }))
          .filter((el) => el.h > 0 && el.h < 43.5)
          .map((el) => `${el.t.slice(0, 24)}:${Math.round(el.h)}`),
      );
      check(
        small.length === 0,
        `${tag} landscape tap targets are 44px (${small.slice(0, 5).join(", ")})`,
      );
      await landscape.close();
    }
    if (viewport.name === "desktop") {
      // @ditto fix is a repository setting, and Suggest mode says what it allows.
      await page.goto(`${appBase}/review/repositories/rv-repo-console-web?company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await page.getByTestId("review-settings").waitFor({ timeout: 10_000 });
      const writes = ((await page.getByTestId("suggest-writes").textContent()) ?? "").replace(
        /\s+/g,
        " ",
      );
      await page.getByText("Let maintainers ask Ditto to push fixes with @ditto fix").click();
      const writesOff = (await page.getByTestId("suggest-writes").textContent()) ?? "";
      check(
        writes ===
          "Ditto never writes to the branch on its own; a maintainer with write access can ask it to push its suggestions with @ditto fix (turn off below)" &&
          writesOff.includes("turned off"),
        `${tag} Suggest mode says who can make Ditto push, and the switch turns it off ("${writes}")`,
      );
      // A rule for an excluded path warns that it never applies; bad globs are refused.
      await page.getByTestId("add-path-exclude").click();
      await page
        .getByRole("textbox", { name: /Rule \d+ glob/ })
        .last()
        .fill("vendor/**");
      await page.getByTestId("add-path-instruction").click();
      await page
        .getByRole("textbox", { name: /Instruction \d+ path/ })
        .last()
        .fill("vendor/**");
      const never = await page
        .locator("[data-testid^='warning-pathInstructions']")
        .last()
        .textContent({ timeout: 5_000 })
        .catch(() => "");
      await page
        .getByRole("textbox", { name: /Instruction \d+ path/ })
        .last()
        .fill("src/[ab].ts");
      await page
        .getByRole("textbox", { name: /Instruction \d+ path/ })
        .last()
        .blur();
      const refused = await page
        .getByText(/Character classes like \[abc\] are not supported/)
        .count();
      check(
        (never ?? "").startsWith("This rule never applies: vendor/** is not reviewed") &&
          refused >= 1,
        `${tag} settings warn about a rule that never applies and refuse [ ] globs ("${never}")`,
      );
      await page
        .getByRole("button", { name: /Discard/ })
        .first()
        .click()
        .catch(() => undefined);
    }

    await context.close();

    // --- a member lands in their organization and is told who can act ----
    const member = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
    });
    await member
      .grantPermissions(["clipboard-read", "clipboard-write"], { origin: appBase })
      .catch(() => undefined);
    const mpage = await member.newPage();
    mpage.on("pageerror", (error) => problems.push(`${tag} member pageerror: ${error.message}`));
    await resetScenario(`org-member`);
    await mpage.goto(`${appBase}/review?scenario=org-member`, { waitUntil: "domcontentloaded" });
    await mpage.getByTestId("review-role").waitFor({ timeout: 15_000 });
    await settle(mpage);
    const ws = (await mpage.getByTestId("review-workspace").textContent()) ?? "";
    const role = (await mpage.getByTestId("review-role").textContent()) ?? "";
    const managers = (await mpage.getByTestId("review-managers").textContent()) ?? "";
    check(
      ws === "Omni Aura" && role === "member" && managers.startsWith("Owners and admins: "),
      `${tag} org-member lands in Omni Aura as a member and sees who manages (${ws} · ${role} · ${managers})`,
    );
    check(
      (await mpage.getByTestId("review-setup").count()) === 0 &&
        (await mpage.getByText("Connect GitHub").count()) === 0,
      `${tag} members are never asked to connect GitHub`,
    );
    const switcherFits = await mpage.evaluate(() => {
      const name = document.querySelector("[data-testid=context-switcher] .who strong");
      return name
        ? { text: name.textContent, fits: name.scrollWidth <= name.clientWidth + 1 }
        : null;
    });
    check(
      Boolean(switcherFits?.fits) && switcherFits?.text === "Omni Aura",
      `${tag} the workspace switcher shows the whole name (${JSON.stringify(switcherFits)})`,
    );
    const contactStyle = await mpage
      .getByTestId("review-manager-contact")
      .first()
      .evaluate((el) => getComputedStyle(el).textDecorationLine);
    check(
      contactStyle.includes("underline"),
      `${tag} the owners and admins look like links (${contactStyle})`,
    );
    await overflow(mpage, `${tag} member overview`, viewport.width);
    await shoot(mpage, `${tag}-member-overview`);
    await mpage.goto(`${appBase}/review/runs/rv-run-b55`, { waitUntil: "domcontentloaded" });
    await mpage.getByTestId("pr-closed").waitFor({ timeout: 10_000 });
    check(
      (await mpage.getByTestId("retry-run").count()) === 0,
      `${tag} a run whose PR closed offers no retry`,
    );
    const contacts = await mpage.getByTestId("review-manager-contact").count();
    check(contacts >= 1, `${tag} a member can email the owners and admins (${contacts} links)`);
    // A member's code view: findings without the code they quote, and why.
    await mpage.goto(`${appBase}/review/runs/rv-run-b57`, { waitUntil: "domcontentloaded" });
    await mpage.getByTestId("finding").first().waitFor({ timeout: 10_000 });
    await openFindings(mpage);
    check(
      (await mpage.getByTestId("code-hidden").count()) >= 1 &&
        (await mpage.getByTestId("suggestion-diff").count()) === 0,
      `${tag} a member sees findings without their code, with the reason`,
    );
    await mpage.goto(`${appBase}/review/runs/rv-run-b54`, { waitUntil: "domcontentloaded" });
    const askButton = mpage.getByTestId("ask-admin-retry");
    await mpage
      .getByTestId("ask-admin-contacts")
      .filter({ hasText: "Sam Rivera (@sam)" })
      .waitFor({ timeout: 10_000 });
    const label = ((await askButton.textContent()) ?? "").trim();
    const href = decodeURIComponent((await askButton.getAttribute("href")) ?? "");
    const askHeight = await askButton.evaluate((el) => el.getBoundingClientRect().height);
    check(
      label === "Ask Sam Rivera to retry" && askHeight >= 43.5,
      `${tag} a member gets an "Ask Sam Rivera to retry" button (${label}, ${askHeight}px)`,
    );
    check(
      href.startsWith(
        "mailto:sam@omni.test?subject=Please retry the Ditto Review of omniaura/billing-service#54",
      ) &&
        href.includes("Why it failed: The review reached 90% of its $1.00 budget") &&
        // The settings page's recommendation, one formula for both.
        href.includes("Suggested fix: raise the budget per run to $1.45") &&
        href.includes("/review/runs/rv-run-b54?company="),
      `${tag} the ask is an email with the PR, reason, suggested fix and run link`,
    );
    await mpage.getByTestId("copy-retry-request").click();
    const ask = await clipboard(mpage);
    check(
      ask.includes("Hi @sam, could you retry") && ask.includes("/review/runs/rv-run-b54?company="),
      `${tag} "Copy message" copies the same request ("${ask.split("\n")[0]}")`,
    );
    check(
      (await mpage.getByTestId("retry-run").count()) === 0 &&
        ((await mpage.getByTestId("ask-admin").textContent()) ?? "").includes(
          "Only owners and admins can retry reviews in Omni Aura.",
        ),
      `${tag} a member is told who can retry instead of a dead Retry button`,
    );
    check(
      href.includes("/review/repositories/rv-repo-billing?company="),
      `${tag} the retry message's settings link names the workspace`,
    );
    const icon = await askButton.evaluate((el) => {
      const svg = el.querySelector("svg");
      return svg ? getComputedStyle(svg).color === getComputedStyle(el).color : false;
    });
    check(icon, `${tag} the envelope on the Ask button takes the label's colour`);
    await overflow(mpage, `${tag} member run`, viewport.width);
    await shoot(mpage, `${tag}-member-run`);
    if (viewport.name === "phone") {
      const header = await minHeight(mpage, ".rv-page .page-head .pill");
      const links = await minHeight(mpage, ".rv-page a.text-link, .rv-page .rv-contact");
      check(
        header >= 44 && links >= 44,
        `${tag} header buttons and text links are 44px targets (${header}, ${links})`,
      );
      await mpage.getByTestId("context-switcher").click();
      const menu = await mpage.locator(".switcher-menu").evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right), vw: window.innerWidth };
      });
      check(
        menu.left >= 0 && menu.right <= menu.vw,
        `${tag} the workspace menu fits on the screen (${JSON.stringify(menu)})`,
      );
      await mpage.keyboard.press("Escape");
    }
    // Members get the helpers that change nothing: @ditto commands and Test a path.
    await mpage.goto(`${appBase}/review/repositories/rv-repo-billing`, {
      waitUntil: "domcontentloaded",
    });
    const helpers = mpage.getByTestId("member-helpers");
    await helpers.waitFor({ timeout: 10_000 });
    await helpers.getByTestId("path-probe").fill("internal/proration/seats.go");
    check(
      (await helpers.locator("[data-testid=mention-command] button").first().isEnabled()) &&
        // Round 13 (intended change): "In scope", since path filters apply
        // to findings (the file is read either way).
        ((await helpers.getByTestId("path-probe-result").textContent()) ?? "").includes("In scope"),
      `${tag} a member can copy @ditto commands and test a path`,
    );
    // A link to a run that does not exist, naming a workspace the member is
    // not in, never moves them out of their workspace.
    await mpage.goto(`${appBase}/review/runs/rv-run-nope?company=not-my-company`, {
      waitUntil: "domcontentloaded",
    });
    await mpage.getByTestId("run-elsewhere").waitFor({ timeout: 10_000 });
    await mpage.waitForTimeout(1500);
    check(
      ((await mpage.locator("[data-testid=context-switcher] .who strong").textContent()) ?? "") ===
        "Omni Aura" &&
        ((await mpage.getByTestId("run-elsewhere").textContent()) ?? "").includes(
          "isn't in any workspace you can open",
        ),
      `${tag} an unknown run link keeps the member's workspace`,
    );
    await member.close();

    const owner = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
    });
    const opage = await owner.newPage();
    await opage.goto(`${appBase}/review?scenario=org-owner`, { waitUntil: "domcontentloaded" });
    await opage.getByTestId("review-role").waitFor({ timeout: 15_000 });
    await settle(opage);
    const ownerWs = (await opage.getByTestId("review-workspace").textContent()) ?? "";
    const ownerRole = (await opage.getByTestId("review-role").textContent()) ?? "";
    check(
      ownerWs === "Omni Aura" && ownerRole === "owner",
      `${tag} ?scenario=org-owner lands in the owner's organization (${ownerWs} · ${ownerRole})`,
    );
    if (viewport.name === "desktop") {
      opage.on("pageerror", (error) => problems.push(`${tag} owner pageerror: ${error.message}`));
      // #54 stopped on its $1.00 budget. Retrying unchanged stops again (and
      // the page says why it stopped); after raising the budget it finishes,
      // and the repository's High+ threshold decides what is posted.
      const retryAndWait = async (status: string) => {
        await opage.getByTestId("retry-run").click();
        await opage.getByRole("dialog").getByRole("button", { name: "Retry review" }).click();
        await opage.getByTestId("run-waiting").waitFor({ timeout: 8_000 });
        await opage
          .locator(`[data-testid=review-run][data-run-status="${status}"]`)
          .waitFor({ timeout: 45_000 })
          .catch(() => undefined);
      };
      await opage.goto(`${appBase}/review/runs/rv-run-b54`, { waitUntil: "domcontentloaded" });
      await opage.getByTestId("retry-run").waitFor({ timeout: 10_000 });
      await retryAndWait("failed");
      const stop = (await opage.getByTestId("budget-stop").textContent()) ?? "";
      const tries = (await opage.getByTestId("previous-attempts").textContent()) ?? "";
      check(
        (await opage.getByTestId("review-run").getAttribute("data-run-status")) === "failed" &&
          stop.includes("90% of the budget ($0.90 of $1.00)") &&
          tries.includes("Attempt 1 · Failed"),
        `${tag} a retry on the same $1.00 budget stops again, and says why ("${stop.slice(0, 90)}")`,
      );
      await opage.goto(`${appBase}/review/repositories/rv-repo-billing`, {
        waitUntil: "domcontentloaded",
      });
      await opage.getByTestId("estimate-recommended").waitFor({ timeout: 10_000 });
      const recommended = (await opage.getByTestId("estimate-recommended").textContent()) ?? "";
      check(
        recommended.includes("the largest review here that stopped on its budget"),
        `${tag} the recommended budget accounts for the review that stopped on its budget ("${recommended.slice(0, 90)}")`,
      );
      await opage.getByTestId("budget").fill("2");
      await opage.getByTestId("save-settings").click();
      await opage.getByTestId("save-bar").waitFor({ state: "detached", timeout: 8_000 });
      await opage.goto(`${appBase}/review/runs/rv-run-b54`, { waitUntil: "domcontentloaded" });
      await opage.getByTestId("retry-advice").waitFor({ timeout: 10_000 });
      const raisedAdvice = (await opage.getByTestId("retry-advice").textContent()) ?? "";
      check(
        raisedAdvice.includes("ran with a $1.00 budget. The budget is now $2.00"),
        `${tag} retry advice compares with the failed attempt's limit ("${raisedAdvice.slice(0, 90)}")`,
      );
      await retryAndWait("completed");
      const cards = await visibleFindings(opage);
      const posted = cards.filter((f) => f.status === "posted");
      const held = cards.filter((f) => f.status === "withheld");
      const heldReason =
        (await opage
          .locator("[data-testid=finding][data-status=withheld] button.rv-finding-toggle")
          .first()
          .click()
          .then(() => opage.getByTestId("withheld-reason").first().textContent())) ?? "";
      const dunningSummary = (await opage.getByTestId("run-summary").textContent()) ?? "";
      check(
        posted.length === 1 &&
          posted[0]!.severity === "high" &&
          held.length === 1 &&
          // Round 12 (intended): backend main records each run's settings
          // (#3080), so the reason states the threshold the retry ran with.
          heldReason.includes(
            "Rated Medium, below this repository's minimum severity: High and above",
          ) &&
          dunningSummary.includes("renewal payment fails"),
        `${tag} the finished retry reviews #54 and obeys High+ (${posted.length} posted, ${held.length} held: "${heldReason.slice(0, 70)}")`,
      );
      const tries2 = await opage.locator("[data-testid=previous-attempts] p.tiny strong").count();
      check(
        tries2 === 2,
        `${tag} both earlier attempts stay on the run with their charge (${tries2})`,
      );
    }
    await owner.close();

    if (viewport.name === "desktop") {
      // --- QA round 7: cancel mid-review, remove and re-add, dedicated endpoint ----
      await resetScenario(`${SCENARIO}`);
      const r7 = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
      });
      await r7
        .grantPermissions(["clipboard-read", "clipboard-write"], { origin: appBase })
        .catch(() => undefined);
      const r7page = await r7.newPage();
      r7page.on("pageerror", (error) => problems.push(`${tag} r7 pageerror: ${error.message}`));
      await r7page.addInitScript(() => {
        localStorage.setItem(
          "ditto:console:developer:workspace:uid-pat",
          JSON.stringify({ kind: "personal" }),
        );
      });
      // A cancel 8 s into the running phase lands before Ditto starts posting.
      await r7page.goto(`${appBase}/review?company=personal`, { waitUntil: "domcontentloaded" });
      await kpisReady(r7page);
      await reviewPullRequest(r7page);
      await r7page.getByTestId("manual-review-repository").selectOption("rv-repo-router-api");
      await r7page.locator('[data-testid=open-pull][data-pr="474"]').getByRole("button").click();
      await r7page.waitForURL(/\/review\/runs\//, { timeout: 8_000 });
      await r7page
        .locator('[data-testid=review-run][data-run-status="running"]')
        .waitFor({ timeout: 20_000 });
      await r7page.waitForTimeout(8_000);
      await r7page.getByTestId("cancel-run").click();
      const cancelDialog = r7page.getByRole("dialog");
      const cancelCopy = (await cancelDialog.getByTestId("cancel-explained").textContent()) ?? "";
      await cancelDialog.getByRole("button", { name: "Cancel review" }).click();
      await r7page
        .locator('[data-testid=review-run][data-run-status="cancelled"]')
        .waitFor({ timeout: 20_000 })
        .catch(() => undefined);
      check(
        cancelCopy.includes(
          "If Ditto is already posting to GitHub, it can no longer be cancelled",
        ) &&
          (await r7page.getByTestId("review-run").getAttribute("data-run-status")) === "cancelled",
        `${tag} a cancel 8 s into a running review succeeds, and the dialog says when it can't`,
      );
      // --- production-shaped default (backend main): remove deletes history --
      // Remove console-web, add it back: Ditto's comments are still on #1307.
      const removeConsoleWeb = async (pg: Page) => {
        await pg.goto(`${appBase}/review/repositories/rv-repo-console-web?company=personal`, {
          waitUntil: "domcontentloaded",
        });
        await pg.getByTestId("review-settings").waitFor({ timeout: 10_000 });
        await pg.getByTestId("remove-repository").click();
        const dialog = pg.getByRole("dialog");
        const copy = (await dialog.getByTestId("remove-history").textContent()) ?? "";
        const deleteBox = dialog.getByTestId("remove-endpoint-too");
        const deleteOffered = (await deleteBox.count()) > 0;
        await dialog.getByRole("textbox").fill("pat-lee/console-web");
        await dialog.getByRole("button", { name: "Remove repository" }).click();
        await pg.waitForURL(/\/review(\?|$)/, { timeout: 10_000 });
        await kpisReady(pg);
        return { copy, deleteOffered };
      };
      const addConsoleWeb = async (pg: Page, dedicated: boolean) => {
        await openTab(pg, "repositories");
        await pg.getByTestId("review-add-repository").click();
        await pg
          .getByTestId("review-add-form")
          .getByRole("option", { name: /pat-lee\/console-web/ })
          .waitFor({ state: "attached", timeout: 8_000 });
        const form = pg.getByTestId("review-add-form");
        await form
          .getByRole("listbox", { name: "Repositories you can access on GitHub" })
          .selectOption("pat-lee/console-web");
        const endpointSelect = form.getByRole("combobox", { name: "Review endpoint" });
        const defaultLabel = await endpointSelect.evaluate(
          (el) => (el as HTMLSelectElement).selectedOptions[0]?.textContent ?? "",
        );
        if (dedicated) await endpointSelect.selectOption("__dedicated__");
        const fixOn = await form
          .getByRole("switch", { name: "Let maintainers ask Ditto to push fixes with @ditto fix" })
          .isChecked();
        await pg.getByRole("button", { name: "Add and configure" }).click();
        await pg.getByTestId("review-settings").waitFor({ timeout: 10_000 });
        await pg
          .getByTestId("review-model")
          .waitFor({ timeout: 10_000 })
          .catch(() => undefined);
        const chosen = await pg
          .getByRole("combobox", { name: "Review endpoint" })
          .evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.textContent ?? "");
        return { defaultLabel, fixOn, chosen };
      };
      const reviewAgain1307 = async (pg: Page) => {
        await pg.goto(`${appBase}/review?company=personal`, { waitUntil: "domcontentloaded" });
        await kpisReady(pg);
        await reviewPullRequest(pg);
        const newRepo = await pg
          .getByTestId("manual-review-repository")
          .evaluate(
            (el) =>
              [...(el as HTMLSelectElement).options].find((o) =>
                o.textContent?.startsWith("pat-lee/console-web"),
              )?.value ?? "",
          );
        await pg.getByTestId("manual-review-repository").selectOption(newRepo);
        const row = pg.locator('[data-testid=open-pull][data-pr="1307"]');
        await row.waitFor({ timeout: 8_000 });
        await pg.waitForTimeout(500);
        const reviewedAgain = (await row.getByTestId("already-reviewed").count())
          ? ((await row.getByTestId("already-reviewed").textContent()) ?? "")
          : "";
        const costLine = (await pg.getByTestId("manual-cost").textContent()) ?? "";
        await row.getByRole("button").click();
        await pg.waitForURL(/\/review\/runs\//, { timeout: 8_000 });
        await pg
          .locator('[data-testid=review-run][data-run-status="completed"]')
          .waitFor({ timeout: 45_000 })
          .catch(() => undefined);
        const statuses = await pg
          .getByTestId("finding")
          .evaluateAll((els) => els.map((el) => el.getAttribute("data-status")));
        return { reviewedAgain, costLine, statuses };
      };
      const removed = await removeConsoleWeb(r7page);
      check(
        removed.copy.includes(
          "Its review history in Ditto Review, and the spend records shown for it here, are deleted too.",
        ) && !removed.copy.includes("(removed)"),
        `${tag} [backend main] removing a repository says its review history and spend records are deleted`,
      );
      check(
        (await r7page.locator("[data-testid=spend-row]", { hasText: "console-web" }).count()) === 0,
        `${tag} [backend main] a removed repository's runs and spend are gone, as the cascade deletes them`,
      );
      const added = await addConsoleWeb(r7page, true);
      check(
        added.defaultLabel.startsWith("Ditto Review: this workspace's review endpoint") &&
          // Round 11 CTO M6 (intended): @ditto fix starts off for a new repository.
          !added.fixOn &&
          added.chosen.includes("Ditto Review · pat-lee/console-web") &&
          added.chosen.includes("glm-5.3-flash"),
        `${tag} the default is the shared Review endpoint, @ditto fix starts off; "dedicated" creates one for this repository ("${added.chosen}", fix ${added.fixOn ? "on" : "off"})`,
      );
      // A new repository starts paused, and since #140 (DITTO-694) a paused
      // repository can't be reviewed from the console either: the backend
      // answers 409. Review now is disabled with a note until reviews are on.
      const pausedPicker = await (async () => {
        await r7page.goto(`${appBase}/review?company=personal`, { waitUntil: "domcontentloaded" });
        await kpisReady(r7page);
        await reviewPullRequest(r7page);
        const repoId = await r7page
          .getByTestId("manual-review-repository")
          .evaluate(
            (el) =>
              [...(el as HTMLSelectElement).options].find((o) =>
                o.textContent?.startsWith("pat-lee/console-web"),
              )?.value ?? "",
          );
        await r7page.getByTestId("manual-review-repository").selectOption(repoId);
        const row = r7page.locator('[data-testid=open-pull][data-pr="1307"]');
        await row.waitFor({ timeout: 8_000 });
        return {
          repoId,
          disabled: await row.getByRole("button").isDisabled(),
          note: (await r7page.getByTestId("manual-paused").count()) === 1,
        };
      })();
      check(
        pausedPicker.disabled && pausedPicker.note,
        `${tag} the re-added repository starts paused, so Review now is off with a note (disabled ${pausedPicker.disabled}, note ${pausedPicker.note})`,
      );
      // Turn reviews on, as the note says, before reviewing #1307 again.
      await r7page.goto(`${appBase}/review/repositories/${pausedPicker.repoId}?company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await r7page.getByTestId("review-settings").waitFor({ timeout: 10_000 });
      await settle(r7page);
      await r7page
        .locator("label.switch", { has: r7page.getByRole("switch", { name: "Reviews enabled" }) })
        .click();
      await r7page.getByTestId("save-settings").click();
      await r7page
        .getByTestId("save-bar")
        .waitFor({ state: "detached", timeout: 8_000 })
        .catch(() => undefined);
      const resumed = (await mockReview(r7page)).repositories.find(
        (r) => r.id === pausedPicker.repoId,
      );
      check(
        resumed?.enabled === true,
        `${tag} turning reviews on for the re-added repository saves (${resumed?.enabled})`,
      );
      const again = await reviewAgain1307(r7page);
      check(
        again.reviewedAgain === "" &&
          // Ditto's comments on GitHub outlive the deleted runs: not posted twice.
          again.statuses.filter((st) => st === "duplicate").length >= 4,
        `${tag} [backend main] after remove and re-add, the history is gone but nothing is posted twice (${again.statuses.join(",")})`,
      );
      check(
        /costs about \$[\d.]+ with .+, and Ditto stops this review at \$[\d.]+ \(its budget\)/.test(
          again.costLine,
        ),
        `${tag} Review a pull request states the cost before starting ("${again.costLine.trim().slice(0, 90)}")`,
      );
      // Backend main has resolveFixedThreads (#3066, api/v5/review.go:991): the switch shows.
      await r7page.goto(`${appBase}/review/repositories/rv-repo-router-api?company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await r7page.getByTestId("review-settings").waitFor({ timeout: 10_000 });
      await settle(r7page);
      check(
        (await r7page.getByRole("switch", { name: "Resolve fixed threads" }).count()) === 1,
        `${tag} [backend main] Resolve fixed threads shows, as main sends it (#3066)`,
      );
      await r7.close();

      // --- Resolve fixed threads (backend#3066, on main) ------------------------
      await resetScenario("org-owner");
      const next = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
      });
      const nextPage = await next.newPage();
      nextPage.on("pageerror", (error) =>
        problems.push(`${tag} resolve pageerror: ${error.message}`),
      );
      await nextPage.addInitScript(() => {
        localStorage.setItem(
          "ditto:console:developer:workspace:uid-pat",
          JSON.stringify({ kind: "personal" }),
        );
      });
      await nextPage.goto(`${appBase}/review?scenario=org-owner&company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await kpisReady(nextPage);
      // Resolve fixed threads: toggled, saved, persisted across a reload.
      await nextPage.goto(`${appBase}/review/repositories/rv-repo-router-api?company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await nextPage.getByTestId("review-settings").waitFor({ timeout: 10_000 });
      await settle(nextPage);
      const resolveBox = () => nextPage.getByRole("switch", { name: "Resolve fixed threads" });
      const resolveBefore = await resolveBox().isChecked();
      await nextPage.getByText("Resolve fixed threads").first().click();
      await nextPage.getByTestId("save-settings").click();
      await nextPage
        .getByTestId("save-bar")
        .waitFor({ state: "detached", timeout: 8_000 })
        .catch(() => undefined);
      const afterSave = (await mockReview(nextPage)).repositories.find(
        (r) => r.id === "rv-repo-router-api",
      );
      await nextPage.reload({ waitUntil: "domcontentloaded" });
      await nextPage.getByTestId("review-settings").waitFor({ timeout: 10_000 });
      await settle(nextPage);
      check(
        resolveBefore &&
          afterSave?.resolveFixedThreads === false &&
          !(await resolveBox().isChecked()),
        `${tag} [#3066] Resolve fixed threads turns off, saves and stays off after a reload (${afterSave?.resolveFixedThreads})`,
      );
      await next.close();
      await resetScenario(`${SCENARIO}`);
    }

    if (viewport.name === "desktop") {
      // --- first run: a guided checklist, every blocked step says why ------
      await resetScenario(`new-developer`);
      const fresh = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
      });
      const fpage = await fresh.newPage();
      fpage.on("pageerror", (error) =>
        problems.push(`${tag} new-developer pageerror: ${error.message}`),
      );
      await fpage.goto(`${appBase}/review?scenario=new-developer`, {
        waitUntil: "domcontentloaded",
      });
      const setup = fpage.getByTestId("review-setup");
      await setup.waitFor({ timeout: 15_000 });
      const stepState = (step: string) =>
        setup.locator(`[data-step="${step}"]`).getAttribute("data-state");
      check(
        (await stepState("connect")) === "current" &&
          (await fpage.getByTestId("review-setup-add").isDisabled()) &&
          (await setup.getByText("Connect GitHub first.").count()) === 1,
        `${tag} new developer: Connect GitHub is step one, and Add repository says why it waits`,
      );
      check(
        (await fpage.getByTestId("review-pull-request").count()) === 0 &&
          (await fpage.getByTestId("dock-review").count()) === 0,
        `${tag} new developer: no dead-end Review a pull request button`,
      );
      await shoot(fpage, `${tag}-first-run`);
      await fpage.getByTestId("review-connect-github").click();
      // Connected, but Ditto Code is not installed yet: the first step turns
      // into the install, and Add repository still waits and says why.
      await fpage.getByTestId("review-install-github").waitFor({ timeout: 8_000 });
      check(
        (await stepState("connect")) === "current" &&
          (await fpage.getByTestId("review-setup-add").isDisabled()) &&
          (await setup.getByText("Install Ditto Code first.").count()) === 1,
        `${tag} new developer: connecting GitHub alone leaves Install Ditto Code as the step`,
      );
      await fpage.getByTestId("review-install-github").click();
      await setup
        .locator('[data-step="repository"][data-state="current"]')
        .waitFor({ timeout: 15_000 });
      await fpage.getByTestId("review-setup-add").click();
      await fpage.getByTestId("review-add-form").waitFor();
      const layout = await fpage.evaluate(() => {
        const form = document
          .querySelector("[data-testid=review-add-form]")!
          .getBoundingClientRect();
        const title = document
          .querySelector("[data-testid=review-add-form] h3")!
          .getBoundingClientRect();
        const fields = Array.from(
          document.querySelectorAll("[data-testid=review-add-form] .rv-add-grid > .field"),
        );
        // The repository field starts with search and then a listbox, while the
        // endpoint starts with a dropdown: compare the first controls, not the
        // intentionally different select heights.
        const controls = fields.map((field) =>
          field.querySelector("input, select")?.getBoundingClientRect(),
        );
        const buttons = Array.from(
          document.querySelectorAll("[data-testid=review-add-form] .actions button"),
        ).map((el) => el.getBoundingClientRect());
        return {
          padding: Math.round(title.left - form.left),
          controlsRendered:
            controls.length === 2 &&
            controls.every((box) => box && box.width > 0 && box.height > 0),
          controlsTop:
            controls.length === 2 && controls.every(Boolean)
              ? Math.abs(controls[0]!.top - controls[1]!.top)
              : -1,
          controlsHeight:
            controls.length === 2 && controls.every(Boolean)
              ? Math.abs(controls[0]!.height - controls[1]!.height)
              : -1,
          buttonGap: buttons.length === 2 ? Math.round(buttons[1]!.left - buttons[0]!.right) : -1,
        };
      });
      check(
        layout.padding >= 12 &&
          layout.controlsRendered &&
          layout.controlsTop >= 0 &&
          layout.controlsTop <= 2 &&
          layout.controlsHeight <= 2 &&
          layout.buttonGap >= 8,
        `${tag} the add-repository form is padded and aligned (${JSON.stringify(layout)})`,
      );
      await fpage
        .getByTestId("review-add-form")
        .getByRole("listbox", { name: "Repositories you can access on GitHub" })
        .selectOption("omniaura/example-api");
      await fpage.getByRole("button", { name: "Add and configure" }).click();
      await fpage.getByTestId("review-settings").waitFor({ timeout: 10_000 });
      // The endpoint Ditto just created for it is a review endpoint: no warning.
      await fpage.getByTestId("endpoint-privacy").waitFor({ timeout: 10_000 });
      const privacy = (await fpage.getByTestId("endpoint-privacy").textContent()) ?? "";
      check(
        (await fpage.getByTestId("endpoint-shared-warning").count()) === 0 &&
          privacy.includes("records sessions (not traces)") &&
          privacy.includes("injects no memories"),
        `${tag} new developer: the new Ditto Review endpoint is described plainly, without a warning ("${privacy.slice(0, 80)}")`,
      );
      await fpage
        .getByRole("navigation", { name: "Breadcrumb" })
        .getByRole("link", { name: "Review" })
        .click();
      await setup
        .locator('[data-step="review"][data-state="current"]')
        .waitFor({ timeout: 10_000 });
      const emptyRuns =
        (await fpage.locator("section.empty", { hasText: "No reviews yet" }).textContent()) ?? "";
      check(
        emptyRuns.includes("omniaura/example-api is set up") &&
          !emptyRuns.includes("once a repository is enabled"),
        `${tag} new developer: the empty runs list knows a repository is set up`,
      );
      await fpage.getByTestId("review-setup-review").click();
      await fpage.getByTestId("open-pull").first().waitFor({ timeout: 8_000 });
      const firstPulls = await fpage.getByTestId("open-pull").count();
      check(
        firstPulls >= 1,
        `${tag} new developer: the added repository has open PRs to review (${firstPulls})`,
      );
      await fresh.close();

      // --- round 8: keyboard, focus stability, forced colors, two tabs, limits ---
      /** A fresh org-owner context on the personal workspace, with its own sim run. */
      const r8Context = async (
        label: string,
        extra: Parameters<typeof browser.newContext>[0] = {},
      ) => {
        await resetScenario(`${SCENARIO}`);
        const ctx = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
          ...extra,
        });
        await ctx
          .grantPermissions(["clipboard-read", "clipboard-write"], { origin: appBase })
          .catch(() => undefined);
        await ctx.addInitScript(() => {
          localStorage.setItem(
            "ditto:console:developer:workspace:uid-pat",
            JSON.stringify({ kind: "personal" }),
          );
        });
        const open = async () => {
          const pg = await ctx.newPage();
          pg.on("pageerror", (error) =>
            problems.push(`${tag} ${label} pageerror: ${error.message}`),
          );
          return pg;
        };
        return { ctx, open };
      };
      /** Press Tab (only) until the focused element matches, or fail after `max` presses. */
      const tabTo = async (pg: Page, selector: string, max = 250) => {
        for (let i = 0; i < max; i += 1) {
          if (await pg.evaluate((sel) => document.activeElement?.matches(sel) ?? false, selector))
            return i;
          await pg.keyboard.press("Tab");
        }
        return -1;
      };
      const focused = (pg: Page) =>
        pg.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          return {
            tag: el?.tagName ?? "",
            testid: el?.dataset.testid ?? "",
            id: el?.id ?? "",
            text: (el?.textContent ?? "").trim().slice(0, 60),
            inAddForm: Boolean(el?.closest("#review-add-form")),
            inDialog: Boolean(el?.closest("dialog, [role=dialog]")),
          };
        });
      const simFetch = (pg: Page, path: string, init: { method?: string; body?: unknown } = {}) =>
        pg.evaluate(
          async ([base, p, i]) => {
            const headers = {
              "content-type": "application/json",
              ...(
                window as unknown as { __sim?: { headers(): Record<string, string> } }
              ).__sim?.headers(),
            };
            const res = await fetch(`${base}${p}`, {
              method: i.method ?? "GET",
              headers,
              credentials: "include",
              body: i.body === undefined ? undefined : JSON.stringify(i.body),
            });
            return { status: res.status, body: (await res.json().catch(() => null)) as unknown };
          },
          [mockBase, path, init] as const,
        );

      /** Add the organization's billing-service to Personal: the one-workspace 409. */
      const addElsewhere = async (pg: Page) => {
        await pg.goto(`${appBase}/review?company=personal`, { waitUntil: "domcontentloaded" });
        await kpisReady(pg);
        await openTab(pg, "repositories");
        await pg.getByTestId("review-add-repository").click();
        const addForm = pg.getByTestId("review-add-form");
        await addForm
          .getByRole("option", { name: /omniaura\/billing-service/ })
          .waitFor({ state: "attached", timeout: 8_000 });
        await addForm
          .getByRole("listbox", { name: "Repositories you can access on GitHub" })
          .selectOption("omniaura/billing-service");
        // Round 13 (intended change, evaluator D1): a new repository starts
        // paused, and main checks "reviewed elsewhere" only when enabling
        // (api/v5/review.go:617), so this adds it enabled to meet the 409.
        const startPaused = addForm.getByRole("switch", { name: "Start paused" });
        if (await startPaused.isChecked()) {
          await startPaused.focus();
          await pg.keyboard.press("Space");
        }
        const refused = pg.waitForResponse(
          (r) => r.request().method() === "PUT" && r.url().includes("/api/v5/review/repositories"),
        );
        await addForm.locator("button[type=submit]:not([disabled])").click();
        const response = await refused;
        const body = (await response.json().catch(() => ({}))) as {
          code?: string;
          params?: { workspace?: string };
        };
        await pg.waitForTimeout(400);
        return {
          status: response.status(),
          body,
          text: (await addForm.textContent()) ?? "",
          settings: await pg.getByTestId("review-settings").count(),
        };
      };

      {
        // Keyboard only: add a repository → its settings → save with Ctrl+S →
        // a review → a finding → copy the agent prompt; Escape and Tab loops.
        const { ctx, open } = await r8Context("keyboard");
        // A focus trail, printed when a focus check fails.
        await ctx.addInitScript(() => {
          const log: string[] = [];
          (window as unknown as { __focusLog: string[] }).__focusLog = log;
          const name = (el: EventTarget | null) => {
            const e = el as HTMLElement | null;
            if (!e || !e.tagName) return String(el);
            return `${e.tagName}${e.dataset?.testid ? `[${e.dataset.testid}]` : ""}:${(e.textContent ?? "").trim().slice(0, 24)}`;
          };
          const t0 = performance.now();
          document.addEventListener(
            "focusin",
            (ev) =>
              log.push(
                `${Math.round(performance.now() - t0)} in ${name(ev.target)} ${location.pathname}`,
              ),
            true,
          );
          document.addEventListener(
            "focusout",
            (ev) => log.push(`${Math.round(performance.now() - t0)} out ${name(ev.target)}`),
            true,
          );
        });
        const kp = await open();
        await kp.goto(`${appBase}/review?scenario=${SCENARIO}&company=personal`, {
          waitUntil: "domcontentloaded",
        });
        await kpisReady(kp);
        await settle(kp);
        await openTab(kp, "repositories");
        const toAdd = await tabTo(kp, "[data-testid=review-add-repository]");
        await kp.keyboard.press("Enter");
        await kp.getByTestId("review-add-form").waitFor({ timeout: 8_000 });
        await kp
          .locator("#review-add-form select:not(:disabled) option:not([value=''])")
          .first()
          .waitFor({ state: "attached", timeout: 8_000 })
          .catch(() => undefined);
        await kp.waitForTimeout(300);
        const inForm = await focused(kp);
        const expanded = await kp
          .getByTestId("review-add-repository")
          .getAttribute("aria-expanded");
        check(
          toAdd >= 0 && expanded === "true" && inForm.inAddForm && inForm.tag === "SELECT",
          `${tag} [keyboard] Tab reaches Add repository; Enter opens the form, focuses its first field and sets aria-expanded (tabs ${toAdd}, focus ${JSON.stringify(inForm)})`,
        );
        await kp.keyboard.press("Escape");
        await kp.waitForTimeout(200);
        const afterEscape = await focused(kp);
        check(
          (await kp.getByTestId("review-add-form").count()) === 0 &&
            afterEscape.testid === "review-add-repository" &&
            (await kp.getByTestId("review-add-repository").getAttribute("aria-expanded")) ===
              "false",
          `${tag} [keyboard] Escape closes the Add form and returns focus to its button (${JSON.stringify(afterEscape)})`,
        );
        await kp.keyboard.press("Enter");
        await kp.getByTestId("review-add-form").waitFor({ timeout: 8_000 });
        await kp
          .locator("#review-add-form select option:not([value=''])")
          .first()
          .waitFor({ state: "attached", timeout: 8_000 });
        // ArrowDown to a repository no other workspace reviews (billing-service
        // is active in the organization: the 409 case is checked separately).
        const repoSelect = kp
          .getByTestId("review-add-form")
          .getByRole("listbox", { name: "Repositories you can access on GitHub" });
        const repoSearch = kp.getByRole("searchbox", { name: "Filter repositories" });
        const allOptions = await repoSelect.locator("option").count();
        await repoSearch.fill("OMNIAURA");
        await repoSearch.press("Enter");
        check(
          (await kp.getByTestId("review-add-form").count()) === 1 &&
            (await repoSearch.inputValue()) === "OMNIAURA",
          `${tag} repository search filters case-insensitively and Enter does not submit`,
        );
        await repoSearch.fill("no-repository-matches-this");
        check(
          (await repoSelect.getByRole("option", { name: "No matches" }).count()) === 1 &&
            (await repoSelect.evaluate((el) => (el as HTMLSelectElement).size)) > 1,
          `${tag} repository search has an expanded no-results state`,
        );
        await repoSearch.fill("");
        check(
          (await repoSelect.locator("option").count()) === allOptions,
          `${tag} clearing repository search restores every loaded option`,
        );
        await repoSearch.fill("omniaura");
        await shoot(kp, `${tag}-repository-search`);
        await repoSelect.focus();
        let chosenRepo = "";
        for (let i = 0; i < 12; i += 1) {
          await kp.keyboard.press("ArrowDown");
          chosenRepo = await repoSelect.inputValue();
          if (chosenRepo && chosenRepo !== "omniaura/billing-service") break;
          // macOS opens a native select's popup on ArrowDown instead of
          // moving the choice: type the name, which selects on every platform.
          if (!chosenRepo && i === 0) {
            await kp.keyboard.type("omniaura/ex");
            chosenRepo = await repoSelect.inputValue();
            if (chosenRepo) break;
          }
        }
        check(
          (await repoSearch.inputValue()) === "omniaura",
          `${tag} arrow-key selection retains the repository filter`,
        );
        await repoSearch.fill("no-repository-matches-this");
        check(
          !!chosenRepo && (await repoSelect.inputValue()) === chosenRepo,
          `${tag} filtering out the selected repository preserves its native value`,
        );
        await kp
          .locator("#review-add-form button[type=submit]:not([disabled])")
          .waitFor({ timeout: 8_000 })
          .catch(() => undefined);
        const toSubmit = await tabTo(kp, "#review-add-form button[type=submit]", 40);
        const beforeEnter = await focused(kp);
        await kp.keyboard.press("Enter");
        const opened = await kp
          .getByTestId("review-settings")
          .waitFor({ timeout: 10_000 })
          .then(() => true)
          .catch(() => false);
        if (!opened)
          console.log(
            "    add by keyboard did not open settings:",
            JSON.stringify({ chosenRepo, toSubmit, beforeEnter, url: kp.url() }),
            (
              await kp
                .locator("#review-add-form")
                .textContent()
                .catch(() => "")
            )?.slice(0, 300),
          );
        check(opened, `${tag} [keyboard] adding by keyboard opens the new repository's settings`);
        if (!opened) throw new Error("keyboard add did not open settings (see the log above)");
        await settle(kp);
        await kp.waitForTimeout(300);
        const settingsFocus = await focused(kp);
        const settingsTitle = await kp.title();
        check(
          Boolean(chosenRepo) &&
            toSubmit >= 0 &&
            settingsFocus.tag === "H1" &&
            settingsTitle.startsWith(`Review settings · ${chosenRepo}`) &&
            settingsTitle.endsWith("Ditto Developer"),
          `${tag} [keyboard] ArrowDown picks ${chosenRepo || "(nothing)"}, Enter adds it; the settings page focuses its h1 and names itself ("${settingsTitle}", ${settingsFocus.tag})`,
        );
        if (settingsFocus.tag !== "H1")
          console.log(
            "    focus trail:",
            JSON.stringify(
              await kp.evaluate(() => ({
                log: (window as unknown as { __focusLog: string[] }).__focusLog.slice(-14),
                h1s: [...document.querySelectorAll("#main h1")].map((h) => h.textContent?.trim()),
              })),
            ),
          );
        const toBudget = await tabTo(kp, "[data-testid=budget]");
        await kp.keyboard.press("ControlOrMeta+a");
        await kp.keyboard.type("2");
        const hint = (await kp.getByTestId("save-bar").textContent()) ?? "";
        await kp.keyboard.press("ControlOrMeta+s");
        const toast = kp.locator(".toast", { hasText: "Review settings saved" });
        await toast.waitFor({ timeout: 8_000 }).catch(() => undefined);
        const toastText = (await toast.count()) ? ((await toast.first().textContent()) ?? "") : "";
        check(
          toBudget >= 0 && /Ctrl\+S|⌘S/.test(hint) && /Budget/i.test(toastText),
          `${tag} [keyboard] the Save bar names Ctrl+S; Ctrl+S saves and the toast names what changed ("${toastText.slice(0, 80)}")`,
        );
        // D11 / M2: the remove dialog keeps Tab inside it; Escape returns focus.
        const toRemove = await tabTo(kp, "[data-testid=remove-repository]");
        await kp.keyboard.press("Enter");
        await kp.getByRole("dialog").waitFor({ timeout: 5_000 });
        const seen = new Set<string>();
        let escaped = false;
        for (let i = 0; i < 8; i += 1) {
          await kp.keyboard.press("Tab");
          const f = await focused(kp);
          if (!f.inDialog) escaped = true;
          seen.add(`${f.tag}:${f.text}`);
        }
        await kp.keyboard.press("Escape");
        await kp.waitForTimeout(200);
        const back = await focused(kp);
        check(
          toRemove >= 0 && !escaped && seen.size >= 2 && back.testid === "remove-repository",
          `${tag} [keyboard] Tab cycles inside the remove dialog (${seen.size} stops, escaped: ${escaped}); Escape returns focus to Remove (${back.testid || back.tag})`,
        );
        // The overview, then Tab to review #482 and Enter: an in-app route
        // change, so focus lands on the run page's h1 once it renders.
        await kp.goto(`${appBase}/review?company=personal`, { waitUntil: "domcontentloaded" });
        await kpisReady(kp);
        await settle(kp);
        // M4: the workspace menu follows the menu pattern from the keyboard.
        const toSwitcher = await tabTo(kp, "[data-testid=context-switcher]", 60);
        await kp.keyboard.press("Enter");
        await kp.locator('[role=menu][aria-label="Workspace"]').waitFor({ timeout: 5_000 });
        await kp.waitForTimeout(100);
        const menuFocus = async () =>
          kp.evaluate(() => {
            const items = [
              ...document.querySelectorAll<HTMLElement>(
                '[role=menu][aria-label="Workspace"] [role^=menuitem]',
              ),
            ].filter((el) => el.getClientRects().length > 0 && !(el as HTMLButtonElement).disabled);
            return {
              at: items.indexOf(document.activeElement as HTMLElement),
              count: items.length,
            };
          });
        const first = await menuFocus();
        await kp.keyboard.press("ArrowDown");
        const second = await menuFocus();
        await kp.keyboard.press("End");
        const last = await menuFocus();
        await kp.keyboard.press("Home");
        const home = await menuFocus();
        await kp.keyboard.press("Escape");
        await kp.waitForTimeout(100);
        const backOnSwitcher = (await focused(kp)).testid === "context-switcher";
        check(
          toSwitcher >= 0 &&
            first.at === 0 &&
            second.at === 1 &&
            last.at === last.count - 1 &&
            home.at === 0 &&
            backOnSwitcher,
          `${tag} [keyboard] the workspace menu: Enter focuses the first item, ArrowDown/End/Home move, Escape returns to the trigger (${JSON.stringify({ first, second, last, home, backOnSwitcher })})`,
        );
        const toRun = await tabTo(kp, `a.rv-run-link[href^="/review/runs/${RICH_RUN}"]`, 400);
        await kp.keyboard.press("Enter");
        await kp.waitForURL(/\/review\/runs\//, { timeout: 8_000 }).catch(() => undefined);
        await kp.getByTestId("finding").first().waitFor({ timeout: 10_000 });
        await settle(kp);
        await kp.waitForTimeout(300);
        const runFocus = await focused(kp);
        const runTitle = await kp.title();
        check(
          toRun >= 0 &&
            runFocus.tag === "H1" &&
            /^Review · \S+ #482 · Ditto Developer$/.test(runTitle),
          `${tag} [keyboard] Tab and Enter open review #482 (${toRun} tabs); the page focuses its h1 and is titled "Review · <repo> #<n> · Ditto Developer" ("${runTitle}")`,
        );
        const toPrompt = await tabTo(kp, "[data-testid=copy-agent-prompt]");
        await kp.keyboard.press("Enter");
        await kp.waitForTimeout(300);
        const prompt = await clipboard(kp);
        check(
          toPrompt >= 0 &&
            prompt.includes("gh pr checkout 482") &&
            /head commit [0-9a-f]{7}/.test(prompt),
          `${tag} [keyboard] Tab reaches Copy agent prompt; the prompt names the PR, head and checkout (${toPrompt} tabs)`,
        );
        // M3: a deep-linked finding gets focus.
        const target = await kp.getByTestId("finding").nth(1).getAttribute("data-finding-id");
        await kp.goto(
          `${appBase}/review/runs/${RICH_RUN}?company=personal#finding-${String(target).replace(/[^\w-]/g, "")}`,
          { waitUntil: "domcontentloaded" },
        );
        await kp.getByTestId("finding").first().waitFor({ timeout: 10_000 });
        await kp.waitForTimeout(800);
        const deep = await kp.evaluate(
          () => (document.activeElement as HTMLElement | null)?.dataset.findingId ?? "",
        );
        check(
          deep === target,
          `${tag} [keyboard] a deep-linked finding is focused (${deep} vs ${target})`,
        );
        await ctx.close();
      }

      // a11y H1 (refetch keeps rows and focus): scripts/tests/review-focus-probe.ts,
      // run by test:review after this probe, and run against the pre-fix build
      // as its negative control.

      {
        // Forced colors: switches keep a visible track, and on differs from off.
        const { ctx, open } = await r8Context("forced-colors", { forcedColors: "active" });
        const cp = await open();
        await cp.goto(`${appBase}/review/repositories/rv-repo-router-api?company=personal`, {
          waitUntil: "domcontentloaded",
        });
        await cp.getByTestId("review-settings").waitFor({ timeout: 10_000 });
        await settle(cp);
        const forced = await cp.evaluate(() => {
          const tracks = [...document.querySelectorAll<HTMLInputElement>(".switch input")].map(
            (input) => {
              const style = getComputedStyle(input.nextElementSibling as Element);
              return {
                checked: input.checked,
                bg: style.backgroundColor,
                border: style.borderTopColor,
                borderWidth: style.borderTopWidth,
              };
            },
          );
          const on = tracks.find((t) => t.checked);
          const off = tracks.find((t) => !t.checked);
          return {
            active: matchMedia("(forced-colors: active)").matches,
            count: tracks.length,
            differs: Boolean(on && off && on.bg !== off.bg),
            bordered: tracks.every(
              (t) => t.borderWidth !== "0px" && t.border !== "rgba(0, 0, 0, 0)",
            ),
            on,
            off,
          };
        });
        await shoot(cp, `${tag}-forced-colors-settings`);
        check(
          forced.active && forced.count > 0 && forced.differs && forced.bordered,
          `${tag} [forced colors] ${forced.count} switches keep a bordered track and on differs from off (${JSON.stringify({ on: forced.on, off: forced.off })}); screenshot ${tag}-forced-colors-settings.png`,
        );
        await ctx.close();
      }

      {
        // Two tabs of one browser share the simulated backend: concurrent saves merge.
        const { ctx, open } = await r8Context("two-tabs");
        const a = await open();
        const b = await open();
        const settingsUrl = `${appBase}/review/repositories/rv-repo-router-api?scenario=${SCENARIO}&company=personal`;
        await a.goto(settingsUrl, { waitUntil: "domcontentloaded" });
        await a.getByTestId("review-settings").waitFor({ timeout: 10_000 });
        await b.goto(settingsUrl.replace(`scenario=${SCENARIO}&`, ""), {
          waitUntil: "domcontentloaded",
        });
        await b.getByTestId("review-settings").waitFor({ timeout: 10_000 });
        await settle(a);
        await settle(b);
        const runA = await a.evaluate(
          () => (window as unknown as { __sim: { run: string } }).__sim.run,
        );
        const runB = await b.evaluate(
          () => (window as unknown as { __sim: { run: string } }).__sim.run,
        );
        await a.getByTestId("budget").fill("2.50");
        await a.getByTestId("save-settings").click();
        await a
          .getByTestId("save-bar")
          .waitFor({ state: "detached", timeout: 8_000 })
          .catch(() => undefined);
        // Tab B still shows the old budget, and changes something else.
        await b.getByRole("spinbutton", { name: /Comments per review/ }).fill("21");
        await b.getByTestId("save-settings").click();
        await b
          .getByTestId("save-bar")
          .waitFor({ state: "detached", timeout: 8_000 })
          .catch(() => undefined);
        const saved = (await simFetch(a, "/api/v5/review")).body as {
          repositories: Array<{
            id: string;
            budgetCents: number;
            maxComments?: number;
            endpointId: string;
          }>;
        };
        const repo = saved.repositories.find((r) => r.id === "rv-repo-router-api");
        check(
          runA === runB && repo?.budgetCents === 250 && repo?.maxComments === 21,
          `${tag} [two tabs] both tabs share one simulated backend (${runA === runB}); tab A's budget and tab B's comment cap both survive (${repo?.budgetCents}, ${repo?.maxComments})`,
        );
        // Round 9 M5: tab B moves the repository to another endpoint; tab A,
        // still showing the old endpoint, changes the review model. It must
        // not change the old (shared) endpoint's model: it stops and asks.
        await a.reload({ waitUntil: "domcontentloaded" });
        await a.getByTestId("review-settings").waitFor({ timeout: 10_000 });
        await settle(a);
        const oldEndpoint = repo!.endpointId;
        const models = async () =>
          (
            (await simFetch(a, "/api/v5/inference/endpoints")).body as {
              endpoints: Array<{ id: string; model: string }>;
            }
          ).endpoints;
        const oldModel = (await models()).find((e) => e.id === oldEndpoint)?.model;
        const created = (
          await simFetch(b, "/api/v5/inference/endpoints", {
            method: "POST",
            body: { name: "Probe move", slug: "probe-move", model: "z-ai/glm-5.3-flash" },
          })
        ).body as { id: string };
        const moved = await simFetch(b, "/api/v5/review/repositories", {
          method: "PUT",
          body: { ...repo, endpointId: created.id },
        });
        await a.getByRole("combobox", { name: "Review model", exact: true }).click();
        const pick = a.getByRole("combobox", { name: "Search models for Review model" });
        await pick.fill("claude-opus-5.5");
        await pick.press("Enter");
        await a.getByTestId("save-settings").click();
        const stopped = a.getByText("moved to another endpoint since this page loaded");
        await stopped.waitFor({ timeout: 8_000 }).catch(() => undefined);
        const oldModelAfter = (await models()).find((e) => e.id === oldEndpoint)?.model;
        check(
          moved.status === 200 &&
            (await stopped.count()) === 1 &&
            oldModel !== undefined &&
            oldModelAfter === oldModel,
          `${tag} [two tabs] a model change from a tab that still shows the old endpoint stops and asks, and the old endpoint keeps its model (${oldModel} → ${oldModelAfter})`,
        );
        await ctx.close();
      }

      {
        // Over the endpoint's spend limit (backend main): every money action
        // warns, the endpoint is not "live", and a review fails with the 402.
        const { ctx, open } = await r8Context("over-limit");
        const lp = await open();
        await lp.goto(`${appBase}/review?scenario=${SCENARIO}&company=personal`, {
          waitUntil: "domcontentloaded",
        });
        await kpisReady(lp);
        const state0 = (await simFetch(lp, "/api/v5/review")).body as {
          repositories: Array<{ id: string; endpointId: string }>;
        };
        const endpointId = state0.repositories.find(
          (r) => r.id === "rv-repo-router-api",
        )!.endpointId;
        await simFetch(lp, `/api/v5/inference/endpoints/${endpointId}`, {
          method: "PATCH",
          body: { spendLimitTokens: 1_000_000_000, spentTokens: 1_500_000_000 },
        });
        await lp.reload({ waitUntil: "domcontentloaded" });
        await kpisReady(lp);
        await lp
          .getByTestId("overview-over-limit")
          .first()
          .waitFor({ timeout: 10_000 })
          .catch(() => undefined);
        const overview = (await lp.getByTestId("overview-over-limit").count()) > 0;
        await reviewPullRequest(lp);
        await lp.getByTestId("manual-review-repository").selectOption("rv-repo-router-api");
        await lp
          .getByTestId("manual-over-limit")
          .waitFor({ timeout: 8_000 })
          .catch(() => undefined);
        const manual = (await lp.getByTestId("manual-over-limit").count()) > 0;
        await lp.keyboard.press("Escape");
        await lp.goto(`${appBase}/review/repositories/rv-repo-router-api?company=personal`, {
          waitUntil: "domcontentloaded",
        });
        await lp.getByTestId("review-settings").waitFor({ timeout: 10_000 });
        await settle(lp);
        const settingsWarn = (await lp.getByTestId("over-limit").count()) > 0;
        await lp.goto(`${appBase}/endpoints?company=personal`, { waitUntil: "domcontentloaded" });
        await settle(lp);
        const chip = await lp.getByText("over spend limit").count();
        check(
          overview && manual && settingsWarn && chip > 0,
          `${tag} [over limit] the overview, Review a pull request, settings and the endpoint list all say the endpoint is over its limit (${overview}, ${manual}, ${settingsWarn}, ${chip})`,
        );
        // One GitHub repository, one active workspace: adding the organization's
        // billing-service to Personal is refused. Round 12 (intended change):
        // backend main now carries #3075, so the default mock answers with
        // review_repository_elsewhere and names the workspace from params.
        const main409 = await addElsewhere(lp);
        check(
          main409.status === 409 &&
            main409.body.code === "review_repository_elsewhere" &&
            main409.body.params?.workspace === "Omni Aura" &&
            main409.text.includes("already reviewed in Omni Aura") &&
            main409.settings === 0,
          `${tag} [backend main] a repository active in another workspace is refused with main's review_repository_elsewhere 409 (code ${main409.body.code}, workspace "${main409.body.params?.workspace}")`,
        );
        // Round 12 (intended change): backend main now preflights the spend
        // block (#3075), so the review never starts: it is skipped with the
        // reason and charges nothing, instead of failing on the Router's 402.
        const started = (
          await simFetch(lp, "/api/v5/review/repositories/rv-repo-router-api/pulls/477/review", {
            method: "POST",
            body: {},
          })
        ).body as { runId: string; status: string };
        await lp.goto(`${appBase}/review/runs/${started.runId}?company=personal`, {
          waitUntil: "domcontentloaded",
        });
        await lp
          .locator('[data-testid=review-run][data-run-status="skipped"]')
          .waitFor({ timeout: 15_000 })
          .catch(() => undefined);
        const skippedRun = (await simFetch(lp, `/api/v5/review/runs/${started.runId}`)).body as {
          run: { status: string; error: string; chargedCredits?: number; skipKind?: string };
        };
        // Main's reason (codereview/spend.go): this $1 limit is smaller than
        // one review's budget, which main checks before "reached".
        const reason = skippedRun.run.error ?? "";
        const saysWhy =
          /spending limit \(\$[\d.,]+\)/.test(reason) &&
          /Raise the limit in Router settings/.test(reason);
        const shown = ((await lp.getByTestId("run-error").textContent()) ?? "").includes(
          reason.slice(0, 60),
        );
        const warns = (await lp.getByTestId("run-over-limit").count()) > 0;
        check(
          started.status === "skipped" &&
            skippedRun.run.status === "skipped" &&
            skippedRun.run.skipKind === "spend_limit" &&
            saysWhy &&
            shown &&
            !((skippedRun.run.chargedCredits ?? 0) > 0) &&
            warns,
          `${tag} [over limit] on backend main the review is skipped before it starts (spend preflight), says why and charges nothing; the run page warns a retry will be skipped too (response ${started.status}, ${skippedRun.run.status}, ${skippedRun.run.skipKind}, charged ${skippedRun.run.chargedCredits}, reason ${saysWhy}, shown ${shown}, warns ${warns}: "${reason.slice(0, 90)}")`,
        );
        await ctx.close();
      }

      {
        // review-next: spend controls (task/ditto-review-spend-controls), feature-detected.
        await resetScenario("org-owner");
        const ctx = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
        });
        await ctx.addInitScript(() => {
          localStorage.setItem(
            "ditto:console:developer:workspace:uid-pat",
            JSON.stringify({ kind: "personal" }),
          );
        });
        const sp = await ctx.newPage();
        sp.on("pageerror", (error) =>
          problems.push(`${tag} spend-controls pageerror: ${error.message}`),
        );
        await sp.goto(
          `${appBase}/review/repositories/rv-repo-router-api?scenario=org-owner&company=personal`,
          { waitUntil: "domcontentloaded" },
        );
        await sp.getByTestId("review-settings").waitFor({ timeout: 10_000 });
        // Cancel #1305 now, while it is queued or just started (the poll picks
        // up queued runs, as main's does); who cancelled is checked below.
        const cancelled1305 = await simFetch(sp, "/api/v5/review/runs/rv-run-1305/cancel", {
          method: "POST",
        });
        await settle(sp);
        const capField = sp.getByRole("spinbutton", { name: /Monthly review budget/i });
        const hasCap = (await capField.count()) > 0;
        if (hasCap) {
          await capField.fill("5");
          await sp.getByTestId("save-settings").click();
          await sp
            .getByTestId("save-bar")
            .waitFor({ state: "detached", timeout: 8_000 })
            .catch(() => undefined);
        }
        const stateN = (await simFetch(sp, "/api/v5/review")).body as {
          repositories: Array<{ id: string; monthlyBudgetUsd?: number | null }>;
        };
        const capSaved = stateN.repositories.find(
          (r) => r.id === "rv-repo-router-api",
        )?.monthlyBudgetUsd;
        // The preflight: the review endpoint at its limit skips the next review
        // instead of letting the Router refuse it mid-run.
        const nextState = (await simFetch(sp, "/api/v5/review")).body as {
          repositories: Array<{ id: string; endpointId: string }>;
        };
        const nextEndpoint = nextState.repositories.find(
          (r) => r.id === "rv-repo-router-api",
        )!.endpointId;
        await simFetch(sp, `/api/v5/inference/endpoints/${nextEndpoint}`, {
          method: "PATCH",
          body: { spendLimitTokens: 1_000_000_000, spentTokens: 1_500_000_000 },
        });
        const skipped = (
          await simFetch(sp, "/api/v5/review/repositories/rv-repo-router-api/pulls/477/review", {
            method: "POST",
            body: {},
          })
        ).body as { runId: string; status: string; detail?: string };
        await sp.goto(`${appBase}/review/runs/${skipped.runId}?company=personal`, {
          waitUntil: "domcontentloaded",
        });
        await sp.getByTestId("review-run").waitFor({ timeout: 10_000 });
        await settle(sp);
        const runText = (await sp.getByTestId("review-run").textContent()) ?? "";
        check(
          hasCap &&
            capSaved === 5 &&
            skipped.status === "skipped" &&
            /Skipped: nothing was sent to the engine or charged/.test(runText) &&
            /spending limit/.test(runText) &&
            (await sp.getByTestId("skip-action").count()) === 1 &&
            runText.includes("Pat Lee"),
          `${tag} [review-next] a monthly cap saves (${capSaved}); the preflight skips the next review with a reason, and the run page names who started it (${JSON.stringify(skipped).slice(0, 160)}; "${runText.replace(/\s+/g, " ").slice(0, 120)}")`,
        );
        // Post a withheld finding (backend#3082, review-next): only the newest
        // review at the PR's head offers it; one request however many clicks.
        const nextRuns = (await simFetch(sp, "/api/v5/review")).body as {
          runs: Array<{ id: string; prNumber: number; trigger?: string }>;
        };
        const headRun = nextRuns.runs.find((r) => r.prNumber === 482 && r.trigger === "autofix");
        await sp.goto(`${appBase}/review/runs/${RICH_RUN}?company=personal`, {
          waitUntil: "domcontentloaded",
        });
        await sp.getByTestId("finding").first().waitFor({ timeout: 10_000 });
        await sp.$$eval('[data-testid=finding][data-status="withheld"] .rv-finding-toggle', (els) =>
          els.forEach((el) => {
            if (el.getAttribute("aria-expanded") !== "true") (el as HTMLElement).click();
          }),
        );
        const staleButtons = await sp.getByTestId("post-finding").count();
        let posts = 0;
        sp.on("request", (req) => {
          if (req.method() === "POST" && /\/findings\/[^/]+\/post/.test(req.url())) posts += 1;
        });
        const openHeld = () =>
          sp.$$eval('[data-testid=finding][data-status="withheld"] .rv-finding-toggle', (els) =>
            els.forEach((el) => {
              if (el.getAttribute("aria-expanded") !== "true") (el as HTMLElement).click();
            }),
          );
        await sp.goto(`${appBase}/review/runs/${headRun?.id ?? "missing"}?company=personal`, {
          waitUntil: "domcontentloaded",
        });
        await sp.getByTestId("finding").first().waitFor({ timeout: 10_000 });
        await settle(sp);
        // Withheld findings start folded: open them.
        await openHeld();
        const headOffers = await sp.getByTestId("post-finding").count();
        // The review of Ditto's fix commit is incremental: #482's
        // low-confidence finding (a file the fix didn't touch) is not found
        // again there. #1307 is the newest review of its PR and keeps one.
        await sp.goto(`${appBase}/review/runs/${LOW_CONFIDENCE_HEAD_RUN}?company=personal`, {
          waitUntil: "domcontentloaded",
        });
        await sp.getByTestId("finding").first().waitFor({ timeout: 10_000 });
        await settle(sp);
        await openHeld();
        // A below-confidence finding: the mock answers its post 202 pending (a
        // simulated GitHub timeout), which this check requires to be shown.
        const lowCard = sp
          .getByTestId("finding")
          // Round 12 (intended): "Not on GitHub · <reason>", the one vocabulary.
          .filter({ hasText: "Not on GitHub · Low confidence" })
          .filter({ has: sp.getByTestId("post-finding") })
          .first();
        const postButton = lowCard.getByTestId("post-finding");
        const offered = (await postButton.count()) === 1;
        // What the head review offers, for the message when nothing is.
        const heldCards = await sp
          .locator('[data-testid=finding][data-status="withheld"]')
          .evaluateAll((els) =>
            els.map(
              (el) =>
                `${el.querySelector(".rv-finding-badges")?.textContent?.replace(/\s+/g, " ").trim().slice(0, 60)}${el.querySelector("[data-testid=post-finding]") ? " [post]" : ""}`,
            ),
          );
        let dialogText = "";
        let postedNote = "";
        let sawPending = false;
        let retryWhilePending = 0;
        if (offered) {
          const cardId = (await lowCard.getAttribute("data-finding-id")) ?? "";
          await postButton.click();
          const dialog = sp.getByRole("dialog", { name: /Post this finding/ });
          await dialog.waitFor({ timeout: 5_000 });
          dialogText = (await dialog.textContent()) ?? "";
          const confirmPost = dialog.getByRole("button", { name: "Post to PR" });
          await confirmPost.dblclick();
          // A below-confidence post is answered 202 in review-next (a GitHub
          // timeout, simulated): "Posting…", then posted once Ditto confirms.
          sawPending = await sp
            .locator(
              `[data-testid=finding][data-finding-id="${cardId}"] [data-testid=post-pending]`,
            )
            .waitFor({ timeout: 3_000 })
            .then(() => true)
            .catch(() => false);
          if (sawPending)
            retryWhilePending = await sp
              .locator(
                `[data-testid=finding][data-finding-id="${cardId}"] [data-testid=post-retry], [data-testid=finding][data-finding-id="${cardId}"] [data-testid=post-finding]`,
              )
              .count();
          await sp
            .locator(`[data-testid=finding][data-finding-id="${cardId}"] [data-testid=posted-by]`)
            .waitFor({ timeout: 25_000 })
            .catch(() => undefined);
          postedNote =
            (await sp
              .locator(`[data-testid=finding][data-finding-id="${cardId}"] [data-testid=posted-by]`)
              .textContent()
              .catch(() => "")) ?? "";
        }
        check(
          staleButtons === 0 &&
            headOffers > 0 &&
            offered &&
            // Lead L19: the autofix line fits the finding's reason.
            dialogText.includes("Posting makes it visible on the PR") &&
            dialogText.includes("@ditto fix and autofix never commit it") &&
            sawPending &&
            posts === 1 &&
            retryWhilePending === 0 &&
            postedNote.includes("Posted by Pat Lee from Ditto"),
          `${tag} [review-next] Post to PR: none on the older head's review (${staleButtons}), offered at #482's head (${headOffers}); a double-click posts once (${posts}); ${sawPending ? "pending first, with no retry, then" : ""} the finding says who posted it ("${postedNote.trim()}")${offered ? `; dialog "${dialogText.replace(/\s+/g, " ").slice(0, 160)}"` : `; not offered on ${LOW_CONFIDENCE_HEAD_RUN}: ${heldCards.join(" | ") || "no withheld cards"}`}`,
        );
        // Cancelled by, on the run page (backend#3082, review-next).
        // #1305 is still queued (router-api's endpoint is at its limit by now,
        // so a new review there would be skipped, not queued).
        const queuedRun = { runId: "rv-run-1305" };
        void cancelled1305;
        await sp.goto(`${appBase}/review/runs/${queuedRun.runId}?company=personal`, {
          waitUntil: "domcontentloaded",
        });
        await sp
          .getByTestId("cancelled-by")
          .waitFor({ timeout: 8_000 })
          .catch(() => undefined);
        check(
          (
            (await sp
              .getByTestId("cancelled-by")
              .textContent()
              .catch(() => "")) ?? ""
          ).includes("Cancelled by Pat Lee"),
          `${tag} [review-next] a cancelled run says who cancelled it`,
        );
        const next409 = await addElsewhere(sp);
        check(
          next409.status === 409 &&
            next409.body.code === "review_repository_elsewhere" &&
            next409.body.params?.workspace === "Omni Aura" &&
            next409.text.includes("already reviewed in Omni Aura") &&
            next409.settings === 0,
          `${tag} [review-next] the #3075 409 names the workspace from params ("${next409.body.params?.workspace}")`,
        );
        await ctx.close();
        await resetScenario(`${SCENARIO}`);
      }

      {
        // --- round 9 triage: the run page's reviewer controls ------------------
        const { ctx, open } = await r8Context("r9-triage");
        const tp = await open();
        await tp.goto(`${appBase}/review/runs/${RICH_RUN}?scenario=${SCENARIO}&company=personal`, {
          waitUntil: "domcontentloaded",
        });
        await tp.getByTestId("finding").first().waitFor({ timeout: 10_000 });
        await settle(tp);
        const all = await tp.getByTestId("finding").count();
        // Hide fixed: the findings autofix committed go; Fixed by autofix shows only them.
        const hideFixed = tp.locator('[data-filter="fixed:Hide fixed"]');
        const hasFixed = (await hideFixed.count()) === 1;
        const scrollBefore = await tp.evaluate(() => {
          document.querySelector("[data-testid=findings-panel]")?.scrollIntoView();
          window.scrollBy(0, 40);
          return window.scrollY;
        });
        if (hasFixed) await hideFixed.click();
        await tp.waitForTimeout(400);
        const scrollAfter = await tp.evaluate(() => window.scrollY);
        const withoutFixed = await tp.getByTestId("finding").count();
        const appliedLeft = await tp.getByTestId("already-applied").count();
        check(
          hasFixed &&
            withoutFixed < all &&
            appliedLeft === 0 &&
            Math.abs(scrollAfter - scrollBefore) < 80,
          `${tag} [r9 triage] Hide fixed drops what autofix fixed (${all} → ${withoutFixed}) and keeps the reader's place (${scrollBefore} → ${scrollAfter})`,
        );
        // Back undoes the filter (a history entry), not leave the run.
        await tp.goBack();
        await tp.waitForTimeout(400);
        check(
          tp.url().includes(`/review/runs/${RICH_RUN}`) &&
            (await tp.getByTestId("finding").count()) === all,
          `${tag} [r9 triage] Back undoes a filter and stays on the run (${new URL(tp.url()).search})`,
        );
        // Group by file: a header per file with its count, foldable from the keyboard.
        await tp.getByRole("combobox", { name: "Sort findings" }).selectOption("file");
        await tp.getByTestId("file-group").first().waitFor({ timeout: 5_000 });
        const groups = await tp.$$eval("[data-testid=file-group]", (els) =>
          els.map((el) => ({
            head: el.querySelector("summary")?.textContent ?? "",
            cards: el.querySelectorAll("[data-testid=finding]").length,
          })),
        );
        const first = tp.getByTestId("file-group").first().locator("summary");
        await first.focus();
        await tp.keyboard.press("Enter");
        const folded = await tp
          .getByTestId("file-group")
          .first()
          .evaluate((el) => !(el as HTMLDetailsElement).open);
        check(
          groups.length > 1 &&
            groups.every((g) => new RegExp(`${g.cards} findings?$`).test(g.head.trim())) &&
            folded,
          `${tag} [r9 triage] Group by file: ${groups.length} files with their counts; Enter folds one (${folded})`,
        );
        // The review of Ditto's own push (cea676f) says what changed since 9f03d7e.
        const list = (await simFetch(tp, "/api/v5/review")).body as {
          runs: Array<{ id: string; prNumber: number; trigger?: string; headSha: string }>;
        };
        const followUp = list.runs.find((r) => r.prNumber === 482 && r.trigger === "autofix");
        if (followUp) {
          await tp.goto(`${appBase}/review/runs/${followUp.id}?company=personal`, {
            waitUntil: "domcontentloaded",
          });
          await tp
            .getByTestId("what-changed")
            .waitFor({ timeout: 10_000 })
            .catch(() => undefined);
          const changed =
            (await tp
              .getByTestId("what-changed")
              .textContent()
              .catch(() => "")) ?? "";
          const summary = (await tp.getByTestId("run-summary").textContent()) ?? "";
          check(
            // Autofix commits are "Fix committed by autofix", never "Resolved by
            // Ditto" (no backend field reports that yet).
            /[1-9]\d* Fix committed by autofix/.test(changed) &&
              !/Resolved by Ditto/.test(changed) &&
              // Round 11 CTO H1: one thread claim, from the backend's capability.
              // Round 16 (intended): main has resolveFixedThreads, on for router-api.
              changed.includes("Ditto resolves its own GitHub thread") &&
              !changed.includes("Ditto doesn't resolve or track GitHub threads on this backend") &&
              !changed.includes("Resolve fixed threads is off") &&
              !summary.includes("not safe for concurrent use") &&
              summary.includes("Change risk"),
            `${tag} [r9 triage] the review of Ditto's push says which fixes autofix committed, and its summary describes the fixed code ("${changed.replace(/\s+/g, " ").slice(0, 260)}")`,
          );
          // A link to a finding fixed since points at the review that had it.
          const fixedId = await (async () => {
            const detail = (await simFetch(tp, `/api/v5/review/runs/${RICH_RUN}`)).body as {
              run: { autofix?: { commits?: Array<{ findings?: string[] }> } };
            };
            return (
              detail.run.autofix?.commits?.find((c) => c.findings?.length)?.findings?.[0] ?? ""
            );
          })();
          await tp.goto(
            `${appBase}/review/runs/${followUp.id}?company=personal#finding-${fixedId.replace(/[^\w-]/g, "")}`,
            { waitUntil: "domcontentloaded" },
          );
          await tp
            .getByTestId("finding-missing")
            .waitFor({ timeout: 10_000 })
            .catch(() => undefined);
          const note =
            (await tp
              .getByTestId("finding-missing")
              .textContent()
              .catch(() => "")) ?? "";
          check(
            Boolean(fixedId) &&
              note.includes("did not find it again") &&
              note.includes("Open it in that review"),
            `${tag} [r9 triage] a link to a finding fixed since says where it was ("${note.replace(/\s+/g, " ").slice(0, 100)}")`,
          );
        } else
          check(
            false,
            `${tag} [r9 triage] the poll reviewed Ditto's push on #482 (no autofix run found)`,
          );
        // Recent reviews sort by findings, most first. Round 12 (intended
        // change): the line now says "not posted" and "would have posted", and
        // a dismissed finding that never posted is not in it, so the probe
        // reads the count the sort uses (data-findings) instead of summing text.
        await tp.goto(`${appBase}/review?company=personal`, { waitUntil: "domcontentloaded" });
        await kpisReady(tp);
        await tp.getByTestId("sort-by-findings").click();
        const counts = await tp.$$eval("[data-testid=review-run-row] .rv-run-findings", (els) =>
          els.map((el) => Number((el as HTMLElement).dataset.findings ?? "NaN")),
        );
        check(
          counts.length > 3 &&
            counts.every((n) => Number.isFinite(n)) &&
            counts.some((n) => n > 0) &&
            counts.every((n, i) => i === 0 || counts[i - 1]! >= n),
          `${tag} [r9 triage] Recent reviews sort by findings, most first (${counts.slice(0, 6).join(",")})`,
        );
        // This period vs the one before, per repository; on a phone the
        // attempt list is cards, with Cost in view.
        await openTab(tp, "spend");
        await tp.getByTestId("spend-compare-toggle").click();
        const compareRows = await tp.getByTestId("compare-row").count();
        const compareTotal = (await tp.getByTestId("compare-total").textContent()) ?? "";
        await tp.getByTestId("spend-lines-toggle").click();
        const costCell = await tp
          .locator('[data-testid=spend-lines] td[data-label="Cost"]')
          .first()
          .evaluate((el) => {
            const box = el.getBoundingClientRect();
            return { right: box.right, width: window.innerWidth };
          })
          .catch(() => ({ right: Infinity, width: 0 }));
        check(
          compareRows > 0 && /Total/.test(compareTotal) && costCell.right <= costCell.width + 1,
          `${tag} [r9 manager] spend compares with the period before (${compareRows} repositories) and the attempt list keeps Cost in view (${Math.round(costCell.right)} of ${costCell.width}px)`,
        );
        // A PR with no review explains what to check, and offers Review now.
        await openTab(tp, "reviews");
        await tp
          .getByRole("searchbox", { name: /Search/ })
          .first()
          .fill("#9876");
        await tp
          .getByTestId("pr-not-reviewed")
          .waitFor({ timeout: 5_000 })
          .catch(() => undefined);
        check(
          (await tp.getByTestId("pr-not-reviewed").count()) === 1 &&
            (await tp.getByTestId("review-pr-now").count()) === 1,
          `${tag} [r9 manager] searching a PR with no review says what to check and offers Review now`,
        );
        await ctx.close();
      }

      {
        // --- round 9 security: a member copies no code, and a switch asks first --
        await resetScenario("org-member");
        const ORG = "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002";
        const owner = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
        });
        const op = await owner.newPage();
        await op.goto(`${appBase}/review?scenario=org-owner&company=${ORG}`, {
          waitUntil: "domcontentloaded",
        });
        await op.getByTestId("review-workspace").waitFor({ timeout: 15_000 });
        const ownerDetail = (await simFetch(op, `/api/v5/review/runs/rv-run-b57?company=${ORG}`))
          .body as {
          result: { findings?: Array<{ existingCode?: string; suggestion?: string }> };
        };
        const secrets = (ownerDetail.result.findings ?? [])
          .flatMap((f) => [f.existingCode ?? "", f.suggestion ?? ""])
          .map((text) => text.trim())
          .filter((text) => text.length > 12);
        await owner.close();
        const member = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
        });
        await member
          .grantPermissions(["clipboard-read", "clipboard-write"], { origin: appBase })
          .catch(() => undefined);
        await member.addInitScript(() => {
          const w = window as unknown as { __copied: string[] };
          w.__copied = [];
          const write = navigator.clipboard?.writeText?.bind(navigator.clipboard);
          if (navigator.clipboard)
            navigator.clipboard.writeText = async (text: string) => {
              w.__copied.push(text);
              return write?.(text);
            };
        });
        const mp = await member.newPage();
        await mp.goto(`${appBase}/review/runs/rv-run-b57?scenario=org-member&company=${ORG}`, {
          waitUntil: "domcontentloaded",
        });
        await mp.getByTestId("finding").first().waitFor({ timeout: 15_000 });
        await settle(mp);
        // Folded (withheld) cards show their actions once opened.
        await mp.$$eval("[data-testid=finding]:not(.open) .rv-finding-toggle", (els) =>
          els.forEach((el) => (el as HTMLElement).click()),
        );
        await mp.waitForTimeout(200);
        const prompts = await mp.getByTestId("copy-agent-prompt").count();
        const cards = await mp.getByTestId("finding").count();
        for (let i = 0; i < cards; i += 1) {
          const card = mp.getByTestId("finding").nth(i);
          for (const id of [
            "copy-for-teammate",
            "copy-finding-link",
            "copy-fix",
            "copy-agent-prompt",
          ]) {
            const button = card.getByTestId(id);
            if (await button.count())
              await button
                .first()
                .click()
                .catch(() => undefined);
          }
        }
        const copied = await mp.evaluate(
          () => (window as unknown as { __copied: string[] }).__copied,
        );
        const leaked = copied.filter(
          (text) => text.includes("```") || secrets.some((code) => text.includes(code)),
        );
        const label = (await mp.getByTestId("code-hidden").first().textContent()) ?? "";
        check(
          secrets.length > 0 &&
            // A member's agent prompt: one per finding, code-free (checked with every copy below).
            prompts === cards &&
            copied.some((text) => text.startsWith("A code review finding in ")) &&
            copied.length >= cards * 2 &&
            leaked.length === 0 &&
            label.includes("Code blocks are hidden for members") &&
            label.includes("Descriptions may name functions and files"),
          `${tag} [r9 security] a member gets a code-free agent prompt (${prompts} of ${cards}), and ${copied.length} copies from ${cards} findings carry no code block and none of the ${secrets.length} code excerpts (${leaked.length} leaked)`,
        );
        await member.close();
        await resetScenario(`${SCENARIO}`);

        // Switching workspace with unsaved settings asks first, and staying keeps them.
        const { ctx, open } = await r8Context("r9-switch");
        const sp = await open();
        await sp.goto(
          `${appBase}/review/repositories/rv-repo-router-api?scenario=${SCENARIO}&company=personal`,
          {
            waitUntil: "domcontentloaded",
          },
        );
        await sp.getByTestId("review-settings").waitFor({ timeout: 10_000 });
        await settle(sp);
        await sp.getByTestId("budget").fill("9");
        await sp.getByTestId("context-switcher").click();
        await sp.locator(`[data-testid=workspace-option][data-company-id="${ORG}"]`).click();
        const guard = sp.getByRole("dialog", { name: "Switch without saving?" });
        await guard.waitFor({ timeout: 5_000 }).catch(() => undefined);
        const asked = (await guard.count()) === 1;
        if (asked) await guard.getByRole("button", { name: "Keep editing" }).click();
        await sp.waitForTimeout(300);
        check(
          asked &&
            (await sp.getByTestId("budget").inputValue()) === "9" &&
            sp.url().includes("/review/repositories/rv-repo-router-api"),
          `${tag} [r9 security] a workspace switch with unsaved settings asks first; Keep editing keeps them`,
        );
        await ctx.close();
      }

      {
        // --- round 10: settings at the time, conflicts, history, keyboard, admin views ---
        const ORG10 = "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002";
        const nextContext = async (label: string) => {
          await resetScenario("org-owner");
          const ctx = await browser.newContext({
            viewport: { width: viewport.width, height: viewport.height },
          });
          await ctx.addInitScript(() => {
            localStorage.setItem(
              "ditto:console:developer:workspace:uid-pat",
              JSON.stringify({ kind: "personal" }),
            );
          });
          const open = async () => {
            const pg = await ctx.newPage();
            pg.on("pageerror", (error) =>
              problems.push(`${tag} ${label} pageerror: ${error.message}`),
            );
            return pg;
          };
          return { ctx, open };
        };

        // D1: the run's own thresholds. Round 12 (intended change): backend
        // main now records each run's settings (#3080), so the default mock
        // shows "Ran with:" from the run's snapshot. Round 13 (intended
        // change): on rv-run-86, whose snapshot (Medium and above) differs
        // from docs-site's current minimum (High), so showing today's
        // settings instead would fail. A run with no snapshot ("weren't
        // recorded") is covered by RunDetail.test.tsx.
        {
          const { ctx, open } = await r8Context("r10-d1-main");
          const pg = await open();
          await pg.goto(`${appBase}/review/runs/rv-run-86?scenario=${SCENARIO}&company=personal`, {
            waitUntil: "domcontentloaded",
          });
          await pg.getByTestId("run-thresholds").waitFor({ timeout: 15_000 });
          const detail = (await simFetch(pg, "/api/v5/review/runs/rv-run-86")).body as {
            run: { settings?: { minSeverity?: string } };
          };
          const current = (
            (await simFetch(pg, "/api/v5/review")).body as {
              repositories: Array<{ id: string; minSeverity?: string }>;
            }
          ).repositories.find((r) => r.id === "rv-repo-docs-site")?.minSeverity;
          const label = (s?: string) => (s ? `${s[0]!.toUpperCase()}${s.slice(1)} and above` : "?");
          const main = (await pg.getByTestId("run-thresholds").textContent()) ?? "";
          const own = detail.run.settings?.minSeverity;
          check(
            typeof own === "string" &&
              own !== current &&
              main.includes("Ran with:") &&
              main.includes(label(own)) &&
              !main.includes(label(current)) &&
              !main.includes("weren't recorded"),
            `${tag} [r10 D1] backend main: the run page shows the settings the run ran with (${label(own)}), not today's (${label(current)}) ("${main.trim()}")`,
          );
          await ctx.close();
        }
        {
          const { ctx, open } = await nextContext("r10-d1-next");
          const pg = await open();
          await pg.goto(`${appBase}/review/runs/${RICH_RUN}?scenario=org-owner&company=personal`, {
            waitUntil: "domcontentloaded",
          });
          await pg.getByTestId("run-thresholds").waitFor({ timeout: 15_000 });
          const before = (await pg.getByTestId("run-thresholds").textContent()) ?? "";
          // Change the repository's minimum severity; the run keeps what it ran with.
          const repo = (
            (await simFetch(pg, "/api/v5/review")).body as {
              repositories: Array<Record<string, unknown> & { id: string }>;
            }
          ).repositories.find((r) => r.id === "rv-repo-router-api")!;
          await simFetch(pg, "/api/v5/review/repositories", {
            method: "PUT",
            body: { ...repo, minSeverity: "critical", minConfidence: 95 },
          });
          await pg.reload({ waitUntil: "domcontentloaded" });
          await pg.getByTestId("run-thresholds").waitFor({ timeout: 15_000 });
          const after = (await pg.getByTestId("run-thresholds").textContent()) ?? "";
          check(
            before.includes("Ran with:") && after === before && !after.includes("95%"),
            `${tag} [r10 D1] review-next: a later settings change leaves the run's "${before.trim()}" as it was`,
          );
          await ctx.close();
        }

        // D3: two tabs, same list and same field: asked, never overwritten.
        {
          const { ctx, open } = await nextContext("r10-d3");
          const url = `${appBase}/review/repositories/rv-repo-router-api?scenario=org-owner&company=personal`;
          const a = await open();
          await a.goto(url, { waitUntil: "domcontentloaded" });
          await a.getByTestId("review-settings").waitFor({ timeout: 15_000 });
          await settle(a);
          const b = await open();
          await b.goto(url, { waitUntil: "domcontentloaded" });
          await b.getByTestId("review-settings").waitFor({ timeout: 15_000 });
          await settle(b);
          const addExclude = async (pg: Page, glob: string) => {
            await pg.getByTestId("add-path-exclude").click();
            await pg.getByTestId("path-filter-input").last().fill(`!${glob}`);
          };
          await addExclude(a, "vendor/**");
          await a.getByTestId("budget").fill("0.7");
          await a.getByTestId("save-settings").click();
          await a.waitForTimeout(800);
          await addExclude(b, "storybook-static/**");
          await b.getByTestId("budget").fill("0.6");
          await b.getByTestId("save-settings").click();
          const conflict = b.getByTestId("settings-conflict");
          await conflict.waitFor({ timeout: 8_000 }).catch(() => undefined);
          const fields = await b
            .locator("[data-testid=conflict-field]")
            .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.key));
          const asked = (await conflict.count()) === 1;
          if (asked) {
            await b
              .locator("[data-testid=conflict-field][data-key=pathFilters] input[value=both]")
              .check();
            await b
              .locator("[data-testid=conflict-field][data-key=budget] input[value=theirs]")
              .check();
            await b.getByRole("button", { name: "Save my choices" }).click();
            await b.waitForTimeout(1_000);
          }
          const stored = (
            (await simFetch(b, "/api/v5/review")).body as {
              repositories: Array<{ id: string; pathFilters?: string[]; budgetCents: number }>;
            }
          ).repositories.find((r) => r.id === "rv-repo-router-api")!;
          check(
            asked &&
              fields.includes("pathFilters") &&
              fields.includes("budget") &&
              (stored.pathFilters ?? []).includes("!vendor/**") &&
              (stored.pathFilters ?? []).includes("!storybook-static/**") &&
              stored.budgetCents === 70,
            `${tag} [r10 D3] two tabs: the second save asks about ${fields.join(", ")}; Keep both keeps both excludes and Take theirs keeps $0.70 (${JSON.stringify(stored.pathFilters)}, ${stored.budgetCents}¢)`,
          );
          await ctx.close();
        }
        // D3 on backend main (no revision): the page re-reads before saving and still asks.
        {
          const { ctx, open } = await r8Context("r10-d3-main");
          const url = `${appBase}/review/repositories/rv-repo-router-api?scenario=${SCENARIO}&company=personal`;
          const a = await open();
          await a.goto(url, { waitUntil: "domcontentloaded" });
          await a.getByTestId("review-settings").waitFor({ timeout: 15_000 });
          const b = await open();
          await b.goto(url, { waitUntil: "domcontentloaded" });
          await b.getByTestId("review-settings").waitFor({ timeout: 15_000 });
          await settle(a);
          await settle(b);
          await a.getByTestId("budget").fill("0.7");
          await a.getByTestId("save-settings").click();
          await a.waitForTimeout(800);
          await b.getByTestId("budget").fill("0.6");
          await b.getByTestId("save-settings").click();
          const asked = await b
            .getByTestId("settings-conflict")
            .waitFor({ timeout: 8_000 })
            .then(() => true)
            .catch(() => false);
          check(
            asked,
            `${tag} [r10 D3] backend main: a stale tab's save of the same field asks first`,
          );
          await ctx.close();
        }

        // D6: Back, Forward, Keep editing, Back: the address bar and the page agree.
        {
          const { ctx, open } = await r8Context("r10-d6");
          const pg = await open();
          await pg.goto(`${appBase}/review?scenario=${SCENARIO}&company=personal`, {
            waitUntil: "domcontentloaded",
          });
          await pg.getByTestId("review-kpis").waitFor({ timeout: 15_000 });
          await openTab(pg, "repositories");
          await pg.getByTestId("review-configure").first().waitFor({ timeout: 15_000 });
          await pg.getByTestId("review-configure").first().click();
          await pg.getByTestId("review-settings").waitFor({ timeout: 15_000 });
          await settle(pg);
          await pg.getByTestId("budget").fill("7");
          const leave = pg.getByRole("dialog", { name: /Leave without saving/ });
          await pg.goBack().catch(() => undefined);
          await leave.waitFor({ timeout: 5_000 }).catch(() => undefined);
          await pg.goForward().catch(() => undefined);
          await pg.waitForTimeout(400);
          if (await leave.count())
            await leave
              .getByRole("button", { name: "Keep editing" })
              .click()
              .catch(() => undefined);
          await pg.waitForTimeout(400);
          await pg.goBack().catch(() => undefined);
          await pg.waitForTimeout(800);
          const onSettings = (await pg.getByTestId("review-settings").count()) === 1;
          const urlSettings = pg.url().includes("/review/repositories/");
          const prompted = (await leave.count()) === 1;
          check(
            onSettings === urlSettings || prompted,
            `${tag} [r10 D6] Back → Forward → Keep editing → Back: page and URL agree (settings shown ${onSettings}, URL ${pg.url().replace(appBase, "")}, prompt ${prompted})`,
          );
          await ctx.close();
        }

        // OSS round 12 D5: Back → Keep editing → Back asks again (Back never dies).
        {
          const { ctx, open } = await r8Context("r12-oss-d5");
          const pg = await open();
          await pg.goto(`${appBase}/review?scenario=${SCENARIO}&company=personal`, {
            waitUntil: "domcontentloaded",
          });
          await pg.getByTestId("review-kpis").waitFor({ timeout: 15_000 });
          await openTab(pg, "repositories");
          await pg.getByTestId("review-configure").first().waitFor({ timeout: 15_000 });
          await pg.getByTestId("review-configure").first().click();
          await pg.getByTestId("review-settings").waitFor({ timeout: 15_000 });
          await settle(pg);
          await pg.getByTestId("budget").fill("7");
          const leave = pg.getByRole("dialog", { name: /Leave without saving/ });
          await pg.goBack().catch(() => undefined);
          const first = await leave
            .waitFor({ timeout: 5_000 })
            .then(() => true)
            .catch(() => false);
          if (first) await leave.getByRole("button", { name: "Keep editing" }).click();
          await pg.waitForTimeout(800);
          const stayedUrl = pg.url().includes("/review/repositories/");
          await pg.goBack().catch(() => undefined);
          const second = await leave
            .waitFor({ timeout: 5_000 })
            .then(() => true)
            .catch(() => false);
          if (second)
            await leave.getByRole("button", { name: "Discard changes and leave" }).click();
          await pg.waitForURL(/\/review(\?|$)/, { timeout: 8_000 }).catch(() => undefined);
          const left = !pg.url().includes("/review/repositories/");
          check(
            first && stayedUrl && second && left,
            `${tag} [r12 OSS D5] Back → Keep editing → Back asks again, and Discard leaves (first ${first}, stayed ${stayedUrl}, second ${second}, left ${left})`,
          );
          await ctx.close();
        }

        // D8 + D10 + D14: the card switch keeps focus, names its repository, and undoes.
        {
          const { ctx, open } = await r8Context("r10-d8");
          const pg = await open();
          await pg.goto(
            `${appBase}/review?scenario=${SCENARIO}&company=personal&tab=repositories`,
            {
              waitUntil: "domcontentloaded",
            },
          );
          // The checkbox is visually hidden behind the switch's track.
          const toggle = pg.getByRole("switch", { name: /^Reviews for / }).first();
          await toggle.waitFor({ state: "attached", timeout: 15_000 });
          await settle(pg);
          const name = (await toggle.getAttribute("aria-label")) ?? "";
          await toggle.focus();
          // Round 12 (intended change): pausing now asks first ("Pause reviews
          // on <repo>?"); the switch stays on until it is confirmed, and focus
          // returns to the switch when the dialog closes.
          await pg.keyboard.press("Space");
          const ask = pg.getByRole("dialog", { name: /^Pause reviews on / });
          const asked = await ask
            .waitFor({ timeout: 5_000 })
            .then(() => true)
            .catch(() => false);
          const onWhileAsking = await toggle.isChecked();
          if (asked) await ask.getByRole("button", { name: "Pause reviews", exact: true }).click();
          await pg.waitForTimeout(900);
          const stillFocused = await toggle.evaluate((el) => el === document.activeElement);
          const paused = !(await toggle.isChecked());
          const undo = pg.getByRole("button", { name: "Undo" });
          const offered = await undo
            .waitFor({ timeout: 5_000 })
            .then(() => true)
            .catch(() => false);
          if (offered) await undo.click();
          await pg.waitForTimeout(1_200);
          const back = await toggle.isChecked();
          check(
            name.includes("/") &&
              asked &&
              onWhileAsking &&
              paused &&
              stillFocused &&
              offered &&
              back,
            `${tag} [r10 D8/D10/D14] "${name}": Space asks before pausing (${asked}, still on while asking ${onWhileAsking}), confirming pauses it (${paused}) and focus returns to the switch (${stillFocused}), the toast offers Undo (${offered}), and Undo resumes it (${back})`,
          );
          await ctx.close();
        }

        // D9: a settings section link moves focus to that section's heading.
        {
          const { ctx, open } = await r8Context("r10-d9");
          const pg = await open();
          await pg.goto(
            `${appBase}/review/repositories/rv-repo-router-api?scenario=${SCENARIO}&company=personal`,
            { waitUntil: "domcontentloaded" },
          );
          await pg.getByTestId("review-settings").waitFor({ timeout: 15_000 });
          await pg.getByRole("link", { name: "Quality thresholds" }).click();
          await pg.waitForTimeout(400);
          const heading = await pg.evaluate(() => document.activeElement?.textContent ?? "");
          check(
            heading.includes("Quality thresholds"),
            `${tag} [r10 D9] the Quality thresholds link moves focus to its heading ("${heading.trim().slice(0, 40)}")`,
          );
          await ctx.close();
        }

        // M7: every workspace or account change asks first with unsaved settings.
        {
          const { ctx, open } = await r8Context("r10-m7");
          const pg = await open();
          await pg.goto(
            `${appBase}/review/repositories/rv-repo-router-api?scenario=${SCENARIO}&company=personal`,
            { waitUntil: "domcontentloaded" },
          );
          await pg.getByTestId("review-settings").waitFor({ timeout: 15_000 });
          await settle(pg);
          await pg.getByTestId("budget").fill("9");
          await pg.getByTestId("context-switcher").click();
          const create = pg.getByTestId("create-org");
          const hasCreate = (await create.count()) > 0;
          if (hasCreate) await create.first().click();
          const guard = pg.getByRole("dialog", { name: "Switch without saving?" });
          const asked = await guard
            .waitFor({ timeout: 5_000 })
            .then(() => true)
            .catch(() => false);
          if (asked) await guard.getByRole("button", { name: "Keep editing" }).click();
          check(
            !hasCreate || (asked && (await pg.getByTestId("budget").inputValue()) === "9"),
            `${tag} [r10 M7] New organization with unsaved settings asks first, and Keep editing keeps them (menu item ${hasCreate ? "found" : "absent"})`,
          );
          await ctx.close();
        }

        // Lead 11: a double tap on the header Retry opens the dialog and keeps it open.
        {
          const { ctx, open } = await r8Context("r10-doubletap");
          const pg = await open();
          await pg.goto(`${appBase}/review/runs/rv-run-476?scenario=${SCENARIO}&company=personal`, {
            waitUntil: "domcontentloaded",
          });
          const retry = pg.getByTestId("retry-run");
          await retry.waitFor({ timeout: 15_000 });
          await settle(pg);
          const box = (await retry.boundingBox())!;
          const x = box.x + box.width / 2;
          const y = box.y + box.height / 2;
          await pg.mouse.click(x, y);
          await pg.waitForTimeout(120);
          await pg.mouse.click(x, y);
          await pg.waitForTimeout(300);
          const openNow = await pg.getByRole("dialog").count();
          check(
            openNow === 1,
            `${tag} [r10 lead 11] a double tap on Retry leaves its dialog open (${openNow} open)`,
          );
          await ctx.close();
        }
        // Lead 23: on a phone, the dialog's backdrop covers the bottom tab bar too.
        {
          const { ctx, open } = await r8Context("r10-backdrop", {
            viewport: { width: 412, height: 915 },
          });
          const pg = await open();
          await pg.goto(`${appBase}/review/runs/rv-run-476?scenario=${SCENARIO}&company=personal`, {
            waitUntil: "domcontentloaded",
          });
          await pg.getByTestId("retry-run").waitFor({ timeout: 15_000 });
          await settle(pg);
          await pg.getByTestId("retry-run").click();
          await pg.getByRole("dialog").waitFor({ timeout: 5_000 });
          await pg.waitForTimeout(300);
          const hit = await pg.evaluate(() => {
            const bar = document.querySelector(".mobile-tabs");
            if (!bar) return "no tab bar";
            const box = bar.getBoundingClientRect();
            const el = document.elementFromPoint(box.left + 20, box.top + box.height / 2);
            return el?.closest(".mobile-tabs") ? "tab bar" : (el?.tagName ?? "nothing");
          });
          check(
            hit !== "tab bar",
            `${tag} [r10 lead 23] with a dialog open on a phone, a tap on the tab bar lands on the backdrop (${hit})`,
          );
          await ctx.close();
        }

        // Admin views: health, compare settings, findings list held/repo/group/CSV.
        {
          const { ctx, open } = await r8Context("r10-admin");
          const pg = await open();
          await pg.goto(
            `${appBase}/review?scenario=${SCENARIO}&company=personal&tab=repositories`,
            {
              waitUntil: "domcontentloaded",
            },
          );
          await pg.getByTestId("review-repository").first().waitFor({ timeout: 15_000 });
          await settle(pg);
          const cards = await pg.getByTestId("review-repository").count();
          const health = await pg.getByTestId("repo-health").count();
          const compareRows = await pg.getByTestId("compare-row").count();
          check(
            cards > 1 && health === cards && compareRows === cards,
            `${tag} [r10 admin] every repository card has a health row (${health}/${cards}) and the compare table lists each (${compareRows})`,
          );
          await scopeRange(pg, "all");
          await pg.getByTestId("findings-state").selectOption("held");
          await pg.getByTestId("findings-severity").selectOption("low");
          await pg.waitForTimeout(300);
          // By standing (findingLife), not the raw status: a superseded run's
          // "posted" finding is not on GitHub either.
          const heldStatuses = await pg
            .getByTestId("week-finding")
            .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.life));
          check(
            heldStatuses.length > 0 &&
              heldStatuses.every((s) =>
                ["held", "summary_unknown", "would_post", "not_issue"].includes(s ?? ""),
              ),
            `${tag} [r10 admin] "Not on GitHub" lists only findings not on GitHub (${heldStatuses.length}: ${[...new Set(heldStatuses)].join(", ")})`,
          );
          const repoSelect = pg.getByTestId("scope-repository");
          check(
            (await repoSelect.count()) === 1,
            `${tag} [r10 admin] the findings list has a repository filter`,
          );
          if (await repoSelect.count()) {
            // A repository the held list has rows for, so an empty result fails.
            const wanted =
              (await pg.getByTestId("week-finding").first().getAttribute("data-repository")) ?? "";
            await repoSelect.selectOption({ label: wanted });
            await pg.waitForTimeout(300);
            const repos = await pg
              .getByTestId("week-finding")
              .evaluateAll((els) => [
                ...new Set(els.map((el) => (el as HTMLElement).dataset.repository)),
              ]);
            check(
              repos.length === 1 && Boolean(repos[0]),
              `${tag} [r10 admin] the findings list filters to one repository (${repos.join(", ")})`,
            );
            await repoSelect.selectOption("");
          }
          await pg.getByTestId("findings-state").selectOption("all");
          await pg.getByLabel("Group by repository").check();
          await pg.waitForTimeout(300);
          const groups = await pg.getByTestId("week-group").count();
          const download = pg.waitForEvent("download", { timeout: 5_000 }).catch(() => null);
          await pg.getByTestId("findings-csv").click();
          const file = await download;
          const csvPath = file ? join(outDir, "r10-findings.csv") : "";
          if (file) await file.saveAs(csvPath);
          const csv = csvPath ? await Bun.file(csvPath).text() : "";
          check(
            groups >= 1 && csv.startsWith("repository,pull_request,head,severity"),
            `${tag} [r10 admin] grouping by repository shows ${groups} headings, and the findings CSV downloads (${csv.split("\n").length - 2} rows)`,
          );
          await ctx.close();
        }

        // Newhire D5: the workspace is in the URL, so Back returns to it.
        {
          const { ctx, open } = await r8Context("r10-ws-url");
          const pg = await open();
          await pg.goto(`${appBase}/review?scenario=${SCENARIO}&company=personal`, {
            waitUntil: "domcontentloaded",
          });
          await pg.getByTestId("review-workspace").waitFor({ timeout: 15_000 });
          await settle(pg);
          await pg.getByTestId("context-switcher").click();
          await pg.locator(`[data-testid=workspace-option][data-company-id="${ORG10}"]`).click();
          await pg.waitForTimeout(800);
          const there = pg.url();
          await pg.goBack();
          await pg.waitForTimeout(1_000);
          const backTo = (await pg.getByTestId("review-workspace").textContent()) ?? "";
          check(
            there.includes(`company=${ORG10}`) && backTo === "Personal Ditto",
            `${tag} [r10 newhire D5] a workspace switch is in the URL, and Back returns to Personal Ditto ("${backTo}")`,
          );
          await ctx.close();
        }

        // Feedback and dismissal (review-next), and the honest route on main.
        {
          const { ctx, open } = await nextContext("r10-feedback");
          const pg = await open();
          await pg.goto(`${appBase}/review/runs/${RICH_RUN}?scenario=org-owner&company=personal`, {
            waitUntil: "domcontentloaded",
          });
          await pg.getByTestId("finding").first().waitFor({ timeout: 15_000 });
          await settle(pg);
          const card = pg.locator("[data-testid=finding][data-status=posted]").first();
          const toggle = card.locator(".rv-finding-toggle");
          if (
            (await card.getAttribute("class"))?.includes("open") !== true &&
            (await toggle.count())
          )
            await toggle.click();
          await card.getByTestId("feedback-useful").click();
          await card
            .getByTestId("feedback-counts")
            .waitFor({ timeout: 8_000 })
            .catch(() => undefined);
          const counts =
            (await card
              .getByTestId("feedback-counts")
              .textContent()
              .catch(() => "")) ?? "";
          await card.getByTestId("dismiss-finding").click();
          const dialog = pg.getByRole("dialog");
          await dialog
            .getByTestId("dismiss-reason")
            .fill("Not a real bug: the map is built in New().");
          await dialog.getByRole("button", { name: "Dismiss finding" }).click();
          const dismissed = await card
            .getByTestId("finding-dismissed")
            .waitFor({ timeout: 8_000 })
            .then(() => true)
            .catch(() => false);
          check(
            counts.includes("1 found it useful") && dismissed,
            `${tag} [r10 feedback] review-next: Useful is counted ("${counts}"), and a dismissal with a reason shows on the card (${dismissed})`,
          );
          await ctx.close();
          const { ctx: mctx, open: mopen } = await r8Context("r10-honest");
          const mp = await mopen();
          await mp.goto(
            `${appBase}/review/runs/${RICH_RUN}?scenario=${SCENARIO}&company=personal`,
            {
              waitUntil: "domcontentloaded",
            },
          );
          await mp.getByTestId("finding").first().waitFor({ timeout: 15_000 });
          const honest = await mp.getByTestId("feedback-honest").count();
          const controls = await mp.getByTestId("feedback-useful").count();
          // Round 16 (intended): backend main has #3084, so the controls show.
          check(
            controls > 0,
            `${tag} [r10 feedback] backend main (#3084): feedback controls show (${controls}; honest line ${honest})`,
          );
          await mctx.close();
        }

        // Lead 8: rotating keeps the finding being read in view.
        {
          const { ctx, open } = await r8Context("r10-rotate", {
            viewport: { width: 412, height: 915 },
          });
          const pg = await open();
          await pg.goto(
            `${appBase}/review/runs/rv-run-1307?scenario=${SCENARIO}&company=personal`,
            {
              waitUntil: "domcontentloaded",
            },
          );
          await pg.getByTestId("finding").first().waitFor({ timeout: 15_000 });
          await settle(pg);
          const target = pg.getByTestId("finding").nth(2);
          // Near the top, as a reader has it: folded cards often start in
          // view, where scrollIntoViewIfNeeded leaves them low on the screen.
          await target.evaluate((el) => el.scrollIntoView({ block: "start" }));
          await pg.evaluate(() => window.scrollBy(0, -80));
          await pg.waitForTimeout(300);
          const before = (await target.boundingBox())?.y ?? 0;
          await pg.setViewportSize({ width: 915, height: 412 });
          await pg.waitForTimeout(700);
          const after = (await target.boundingBox())?.y ?? -9999;
          check(
            Math.abs(after - before) < 120 && after > -40 && after < 412,
            `${tag} [r10 lead 8] rotating to landscape keeps the finding in view (top ${Math.round(before)} → ${Math.round(after)})`,
          );
          const chip = await pg.getByTestId("large-pr-chip").count();
          check(chip === 1, `${tag} [r10 lead] #1307 says large PR · test files skipped`);
          await ctx.close();
        }

        // Newhire D6: a new tab keeps its opener's simulator scenario.
        {
          await resetScenario("org-member");
          const ctx = await browser.newContext({
            viewport: { width: viewport.width, height: viewport.height },
          });
          const first = await ctx.newPage();
          await first.goto(`${appBase}/review?scenario=org-member&company=${ORG10}`, {
            waitUntil: "domcontentloaded",
          });
          await first.getByTestId("review-workspace").waitFor({ timeout: 15_000 });
          const second = await ctx.newPage();
          await second.goto(`${appBase}/review?company=${ORG10}`, {
            waitUntil: "domcontentloaded",
          });
          await second.getByTestId("review-context").waitFor({ timeout: 15_000 });
          const scenario = await second.evaluate(
            () => (window as unknown as { __sim?: { scenario: string } }).__sim?.scenario ?? "",
          );
          check(
            scenario === "org-member",
            `${tag} [r10 newhire D6] a new tab opens in the opener's scenario (${scenario})`,
          );
          // A browser restart keeps localStorage but not sessionStorage: the
          // scenario must survive that (CTO r11 quirk).
          await second.evaluate(() => sessionStorage.clear());
          await second.goto(`${appBase}/review?company=${ORG10}`, {
            waitUntil: "domcontentloaded",
          });
          await second.getByTestId("review-context").waitFor({ timeout: 15_000 });
          const afterRestart = await second.evaluate(
            () => (window as unknown as { __sim?: { scenario: string } }).__sim?.scenario ?? "",
          );
          check(
            afterRestart === "org-member",
            `${tag} [r11 CTO] after a restart (sessionStorage gone) the scenario stays (${afterRestart})`,
          );
          await ctx.close();
          await resetScenario(`${SCENARIO}`);
        }
      }

      // --- empty-org is empty -------------------------------------------------
      await resetScenario(`empty-org`);
      const empty = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
      });
      const epage = await empty.newPage();
      await epage.goto(`${appBase}/review?scenario=empty-org`, { waitUntil: "domcontentloaded" });
      await epage.getByTestId("review-workspace").waitFor({ timeout: 15_000 });
      await settle(epage);
      check(
        ((await epage.getByTestId("review-workspace").textContent()) ?? "") === "Blank Co" &&
          (await epage.getByTestId("review-repository").count()) === 0 &&
          (await epage.getByTestId("review-run-row").count()) === 0,
        `${tag} empty-org opens Blank Co with no repositories or runs`,
      );
      await empty.close();
    }
  }
} catch (error) {
  // A crash mid-flow still reports what the page said and what it looked like.
  for (const context of browser.contexts())
    for (const [index, open] of context.pages().entries())
      await open
        .screenshot({ path: join(outDir, `crash-${index}.png`), fullPage: true })
        .catch(() => undefined);
  console.error(`\nreview probe crashed: ${(error as Error).message}`);
  for (const problem of problems) console.error(`  - ${problem}`);
  throw error;
} finally {
  await browser.close();
  stopAll(children);
}

console.log(`\n${checks} checks`);
if (problems.length) {
  console.error("\nreview probe FAILED");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`review probe clean · screenshots in ${outDir}`);
