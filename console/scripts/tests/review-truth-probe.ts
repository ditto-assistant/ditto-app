/**
 * One fact, every surface (QA round 12, copy audit): where a finding stands
 * and how many findings are on GitHub must read the same on the run page
 * (its chip, its "What's public on GitHub" card), the overview's findings
 * list and its CSV, and the overview tiles. Also: wide tables never widen
 * the page at 1180 and 1440 px (lead D4, OSS D6).
 *
 *   bun run scripts/tests/review-truth-probe.ts [--skip-build]
 */
import { mkdirSync, readFileSync } from "node:fs";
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

/**
 * The overview's one range (the scope bar) for every tab, opening the
 * Findings tab whose list a probe reads next.
 */
async function scopeRange(page: Page, value: string) {
  await page.getByTestId("tab-findings").click();
  await page.getByTestId("spend-range").selectOption(value);
}

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: { "skip-build": { type: "boolean", default: false } },
  allowPositionals: true,
});

const outDir = join(process.env.QA_OUTPUT_DIR || join(root, ".qa"), "review-truth");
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
const lower = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").toLowerCase();

// #1307's comment-limit finding: listed in the PR summary whatever the
// run's settings (render.go "More findings over this repository's comment
// limit"), so every surface can say so.
const RUN = "rv-run-1307";
const FINDING = "f_5e8b2d0f19";
const PHRASE = "listed in the pr summary";
const channel = process.env.QA_BROWSER_CHANNEL || "chrome";
const browser = await chromium.launch(channel === "chromium" ? {} : { channel });
try {
  await fetch(`${mockBase}/__sim/reset?scenario=org-owner`, { method: "POST" });
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  });
  const page = await ctx.newPage();
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  const ready = async (p: Page) => {
    await p.locator("main h1").first().waitFor({ timeout: 15_000 });
    await p.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => undefined);
    await p.waitForTimeout(500);
  };

  // --- the run page: the chip, and the public preview ----------------------
  await page.goto(`${appBase}/review/runs/${RUN}?scenario=org-owner&company=personal`, {
    waitUntil: "domcontentloaded",
  });
  await ready(page);
  const card = page.locator(`[data-testid=finding][data-finding-id="${FINDING}"]`);
  await card.waitFor({ timeout: 10_000 });
  const chip = lower(await card.locator(".rv-finding-badges").textContent());
  const preview = page.getByTestId("public-over-limit");
  const inPreview =
    (await preview.count()) === 1 &&
    lower(await preview.textContent()).includes("thread list query key");
  const inline = Number(
    (await page.getByTestId("figure-posted").locator(".v").textContent()) ?? "NaN",
  );
  const facet = await page
    .locator('[data-filter^="status:Inline"]')
    .first()
    .textContent()
    .catch(() => "");
  const facetCount = Number((facet ?? "").replace(/\D+/g, "") || "NaN");
  check(chip.includes(PHRASE), `run page chip says "${PHRASE}" ("${chip.slice(0, 90)}")`);
  check(inPreview, `"What's public on GitHub" lists it under the comment-limit section`);
  check(
    Number.isFinite(inline) && inline === facetCount,
    `run header "Posted" equals the status facet "Inline" (${inline} vs ${facetCount})`,
  );

  // An unreadable CI result must preserve actual work without claiming green
  // checks or an ongoing repair. Override only this owned mock run's DTO.
  const runApi = `${mockBase}/api/v5/review/runs/${RUN}`;
  for (const pushed of [false, true]) {
    let pushedUrl = "";
    await page.route(`${runApi}*`, async (route) => {
      if (new URL(route.request().url()).pathname !== new URL(runApi).pathname) {
        await route.continue();
        return;
      }
      const response = await route.fetch();
      const body = await response.json();
      pushedUrl = `https://github.com/${body.repository.fullName}/commit/aaaaaaa1111`;
      body.run.autofix = {
        state: "ci_unavailable",
        blockedReason:
          "Check CI on GitHub before merging; GitHub did not grant access to CI results.",
        commits: pushed
          ? [
              { sha: "aaaaaaa1111", findings: [FINDING], reason: "Apply the reviewed fix" },
              {
                sha: "bbbbbbb2222",
                findings: [],
                reason: "Repair the failed check",
                url: `https://github.com/${body.repository.fullName}/pull/999`,
              },
            ]
          : [],
      };
      await route.fulfill({ response, json: body });
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await ready(page);
    const timeline = page.getByTestId("autofix-timeline");
    await timeline.waitFor();
    check(
      lower(
        await timeline.locator('[data-step="ci_unavailable"] .rv-step-label').textContent(),
      ).startsWith("ci result unavailable") &&
        lower(await timeline.textContent()).includes("check ci on github before merging"),
      `unreadable CI explains the next step (push=${pushed})`,
    );
    check(
      (await timeline
        .locator('[data-step="ci_green"], [data-step="ci_pending"], [data-step="ci_fixing"]')
        .count()) === 0,
      `unreadable CI claims neither green checks nor an ongoing repair (push=${pushed})`,
    );
    check(
      (await timeline.locator('[data-step="pushed"]').count()) === Number(pushed),
      `unreadable CI shows a push only when it happened (push=${pushed})`,
    );
    if (pushed) {
      check(
        (await timeline.getByRole("link", { name: "aaaaaaa" }).getAttribute("href")) === pushedUrl,
        "unreadable CI retains the pushed commit link",
      );
      check(
        lower(await card.textContent()).includes("fix committed, ci unavailable, in") &&
          !lower(await card.textContent()).includes("fixed in"),
        "unreadable CI does not turn the finding green",
      );
      check(
        (await page.getByRole("button", { name: /Fixed by autofix/ }).count()) === 0,
        "unreadable CI does not classify the finding as fixed in the run filter",
      );
      check(
        (await timeline.getByTestId("repair-pr-link").count()) === 1,
        "unreadable CI keeps the earlier repair PR visible",
      );
      check(
        (await timeline.locator('[data-step="pushed"] a').count()) === 1,
        "a repair URL without a pull number does not become another pushed fix",
      );
    }
    await page.screenshot({ path: join(outDir, `ci-unavailable-${pushed}.png`), fullPage: true });
    await page.unroute(`${runApi}*`);
  }

  // --- the overview: its findings list row and CSV --------------------------
  await page.goto(`${appBase}/review?scenario=org-owner&company=personal`, {
    waitUntil: "domcontentloaded",
  });
  await ready(page);
  const week = page.getByTestId("week-findings");
  await scopeRange(page, "all");
  await week.getByTestId("findings-severity").selectOption("low");
  await week.getByTestId("findings-state").selectOption("all");
  const showAll = week.getByRole("button", { name: /^Show all \d+$/ });
  if (await showAll.count()) await showAll.click();
  const row = week.getByTestId("week-finding").filter({
    has: page.locator(`a[href*="${FINDING.replace(/_/g, "")}"], a[href*="${FINDING}"]`),
  });
  const rowText = lower(
    await row
      .first()
      .textContent()
      .catch(() => ""),
  );
  check(
    rowText.includes(PHRASE),
    `overview list row says "${PHRASE}" ("${rowText.slice(0, 110)}")`,
  );
  const download = page.waitForEvent("download", { timeout: 8_000 });
  await week.getByTestId("findings-csv").click();
  const path = await (await download).path();
  const csv = path ? readFileSync(path, "utf8") : "";
  const csvLine = lower(
    csv.split("\n").find((line) => line.includes("Thread list query key")) ?? "",
  );
  check(
    csvLine.includes(PHRASE),
    `findings CSV status says "${PHRASE}" ("${csvLine.slice(0, 120)}")`,
  );

  // --- tiles agree with the list they summarise -----------------------------
  await scopeRange(page, "7");
  await week.getByTestId("findings-state").selectOption("open");
  if (await showAll.count()) await showAll.click();
  const openRows = await week.getByTestId("week-finding").count();
  const kpi = page.getByTestId("kpi-posted");
  const kpiValue = Number(
    ((await kpi.locator(".v").textContent()) ?? "").replace(/\D+/g, "") || "NaN",
  );
  const kpiText = (await kpi.textContent()) ?? "";
  const kpiDismissed = Number(/(\d+) dismissed/.exec(kpiText)?.[1] ?? "0");
  const kpiFixed = Number(/(\d+) issues? fixed by autofix since/.exec(kpiText)?.[1] ?? "0");
  // Round 12 (intended change): the tile counts findings whose comment is
  // still on GitHub, fixed or dismissed since included, and says how many of
  // each; the list's "Open on GitHub" view leaves those two out. Each part is
  // read from its own list view.
  await week.getByTestId("findings-state").selectOption("fixed");
  if (await showAll.count()) await showAll.click();
  const fixedRows = await week.getByTestId("week-finding").count();
  await week.getByTestId("findings-state").selectOption("dismissed");
  if (await showAll.count()) await showAll.click();
  const dismissedRows = await week.getByTestId("week-finding").count();
  check(
    kpiValue === openRows + kpiFixed + kpiDismissed &&
      kpiFixed === fixedRows &&
      kpiDismissed === dismissedRows,
    `"Findings on GitHub" equals the list's open rows plus fixed and dismissed since, and each part matches its list view (${kpiValue} vs ${openRows} + ${kpiFixed} fixed [list ${fixedRows}] + ${kpiDismissed} dismissed [list ${dismissedRows}])`,
  );
  await week.getByTestId("findings-state").selectOption("open");

  // --- every link and checkbox has a name (OSS round 12 D9) ------------------
  const unnamed = async () =>
    page.evaluate(() => {
      const nameOf = (el: Element) => {
        const labelled = el.getAttribute("aria-labelledby");
        const byId = labelled
          ? labelled
              .split(/\s+/)
              .map((id) => document.getElementById(id)?.textContent ?? "")
              .join(" ")
          : "";
        const label = (el as HTMLInputElement).labels?.[0]?.textContent ?? "";
        return (
          el.getAttribute("aria-label") ||
          byId ||
          label ||
          // innerText is "" for content the browser skips rendering
          // (content-visibility), yet the accessible name is its text.
          (el as HTMLElement).innerText ||
          el.textContent ||
          el.getAttribute("title") ||
          ""
        ).trim();
      };
      return [...document.querySelectorAll("main a[href], main input[type=checkbox]")]
        .filter((el) => (el as HTMLElement).getClientRects().length > 0 && !nameOf(el))
        .map((el) => el.outerHTML.slice(0, 120));
    });
  const overviewUnnamed = await unnamed();
  check(
    overviewUnnamed.length === 0,
    `overview: every link and checkbox has a name (${overviewUnnamed.length}${overviewUnnamed.length ? `: ${overviewUnnamed.slice(0, 3).join(" | ")}` : ""})`,
  );
  await page.goto(`${appBase}/review/runs/${RUN}?scenario=org-owner&company=personal`, {
    waitUntil: "domcontentloaded",
  });
  await ready(page);
  const runUnnamed = await unnamed();
  check(
    runUnnamed.length === 0,
    `run page: every link and checkbox has a name (${runUnnamed.length}${runUnnamed.length ? `: ${runUnnamed.slice(0, 3).join(" | ")}` : ""})`,
  );

  // --- every run: the same fact on every surface (round 13, structural) ----
  // The list row and the run page name one status, one cost, and the same
  // posted / in the PR summary / not on GitHub / already on the PR counts;
  // the spend CSV names the same status; the summary card's headline counts
  // exactly the findings it marks "Counted", and claims a summary only where
  // one was published.
  /** The run's status as the backend has it now (the mock API, not a screen). */
  const backendStatus = async (runId: string) =>
    page.evaluate(
      async ([base, id]) => {
        const headers = {
          ...(
            window as unknown as { __sim?: { headers(): Record<string, string> } }
          ).__sim?.headers(),
        };
        const res = await fetch(`${base}/api/v5/review/runs/${id}`, {
          headers,
          credentials: "include",
        });
        const body = (await res.json().catch(() => null)) as { run?: { status?: string } } | null;
        return body?.run?.status ?? `http ${res.status}`;
      },
      [mockBase, runId] as const,
    );
  /** One row's status chip on the overview, read fresh. */
  const listRowStatus = async (scenario: string, runId: string) => {
    await page.goto(`${appBase}/review?scenario=${scenario}&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await ready(page);
    const more = page.getByRole("button", { name: /^Show \d+ more$/ });
    for (let i = 0; i < 5 && (await more.count()); i++) {
      await more.first().click();
      await page.waitForTimeout(200);
    }
    return (
      (await page
        .locator(`[data-testid=review-run-row][data-run-id="${runId}"] td[data-label=Status] .chip`)
        .first()
        .textContent()
        .catch(() => "")) ?? ""
    ).trim();
  };
  /** The run page's status chip, read fresh. */
  const pageRunStatus = async (scenario: string, runId: string) => {
    await page.goto(`${appBase}/review/runs/${runId}?scenario=${scenario}&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await ready(page);
    return (
      (await page
        .locator("[data-testid=run-meta] .chip")
        .first()
        .textContent()
        .catch(() => "")) ?? ""
    )
      .replace(/\s+/g, " ")
      .trim();
  };
  const countOf = (text: string, label: string) =>
    Number(new RegExp(`(\\d+) ${label}`, "i").exec(text)?.[1] ?? "0");
  // review-next is gone (round 16): the default world is backend main.
  for (const scenario of ["org-owner"]) {
    await page.goto(`${appBase}/review?scenario=${scenario}&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await ready(page);
    const moreRows = page.getByRole("button", { name: /^Show \d+ more$/ });
    for (let i = 0; i < 5 && (await moreRows.count()); i++) {
      await moreRows.first().click();
      await page.waitForTimeout(200);
    }
    const rows = await page.$$eval("[data-testid=review-run-row]", (els) =>
      els.map((el) => {
        const cell = (label: string) =>
          el.querySelector(`td[data-label="${label}"]`)?.textContent?.replace(/\s+/g, " ").trim() ??
          "";
        return {
          id: (el as HTMLElement).dataset.runId ?? "",
          status: el.querySelector("td[data-label=Status] .chip")?.textContent?.trim() ?? "",
          findings: el.querySelector(".rv-run-findings .tiny")?.textContent?.trim() ?? "",
          cost: cell("Cost · time").split(" · ")[0] ?? "",
          repo: el.querySelector(".rv-run-repo")?.textContent?.trim() ?? "",
          head: el.querySelector(".rv-run-sub .mono")?.textContent?.trim() ?? "",
        };
      }),
    );
    // The spend CSV (every attempt, all time): the current attempt's status.
    await page
      .getByTestId("spend-range")
      .selectOption("custom")
      .catch(() => undefined);
    await page
      .getByTestId("spend-from")
      .fill("2020-01-01")
      .catch(() => undefined);
    await page.getByTestId("tab-spend").click();
    const csvDownload = page.waitForEvent("download", { timeout: 8_000 }).catch(() => null);
    await page
      .getByTestId("spend-csv")
      .click()
      .catch(() => undefined);
    const csvPath = await (await csvDownload)?.path();
    const csvLines = (csvPath ? readFileSync(csvPath, "utf8") : "").trim().split("\n");
    const header = (csvLines[0] ?? "").split(",");
    const cells = (line: string) =>
      (line.match(/("[^"]*"|[^,]*)(,|$)/g) ?? []).map((c) =>
        c.replace(/,$/, "").replace(/^"|"$/g, ""),
      );
    const csvRows = csvLines.slice(1).map(cells);
    const col = (name: string) => header.indexOf(name);
    let compared = 0;
    for (const row of rows) {
      await page.goto(`${appBase}/review/runs/${row.id}?scenario=${scenario}&company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await ready(page);
      const run = await page.evaluate(() => {
        const text = (sel: string) =>
          document.querySelector(sel)?.textContent?.replace(/\s+/g, " ").trim() ?? "";
        const listCount = (testid: string) =>
          Number(
            /\((\d+)\)\s*$/.exec(
              document.querySelector(`[data-testid=${testid}] summary`)?.textContent?.trim() ?? "",
            )?.[1] ?? "0",
          );
        const headline = document.querySelector<HTMLElement>("[data-testid=public-headline]");
        return {
          status: text("[data-testid=run-meta] .chip"),
          // Round 16: with earlier attempts the header names its scope ("all
          // attempts"); the money is the list's.
          cost: text("[data-testid=run-cost]").replace(/^all attempts /, ""),
          postedValue: text("[data-testid=figure-posted] .v"),
          postedLabel: text("[data-testid=figure-posted] .k"),
          // The caption alone: the figure's value would run into its first part.
          withheld: text("[data-testid=figure-withheld] .s"),
          headline: headline ? Number(headline.dataset.count ?? "NaN") : null,
          counted:
            listCount("public-inline") + listCount("public-in-body") + listCount("public-earlier"),
          reviewLink: Boolean(document.querySelector("a[href*='pullrequestreview']")),
          attempt: Number(/Attempt (\d+)/.exec(text("[data-testid=attempt-chip]"))?.[1] ?? "1"),
        };
      });
      compared += 1;
      const tagged = `${scenario} ${row.id}`;
      // The world moves while the sweep runs: the poll picks up a queued run
      // (backend main does too) and it starts 6s later. When the two reads
      // disagree, read the pair again back to back with the backend's status
      // taken before and after: the surfaces must agree whenever the run held
      // still in between. A disagreement in a still world fails as before.
      let listStatus = row.status;
      let pageStatus = run.status;
      let moved = "";
      if (pageStatus !== listStatus) {
        const before = await backendStatus(row.id);
        listStatus = await listRowStatus(scenario, row.id);
        pageStatus = await pageRunStatus(scenario, row.id);
        const after = await backendStatus(row.id);
        moved = before === after ? "" : `; the run moved ${before} → ${after} during the reread`;
        if (moved) {
          // It moved again: once more, now that it has settled for a moment.
          listStatus = await listRowStatus(scenario, row.id);
          pageStatus = await pageRunStatus(scenario, row.id);
          const settled = await backendStatus(row.id);
          if (settled === after) moved += `, then held at ${settled}`;
        }
      }
      check(
        pageStatus === listStatus,
        `${tagged}: one status in the list and on the run page ("${listStatus}" / "${pageStatus}"${row.status !== listStatus || run.status !== pageStatus ? `; first read "${row.status}" / "${run.status}"` : ""}${moved})`,
      );
      check(
        run.cost === row.cost,
        `${tagged}: one cost in the list and on the run page ("${row.cost}" / "${run.cost}")`,
      );
      const would = /would have posted/.test(row.findings);
      const listPosted = would
        ? countOf(row.findings, "would have posted")
        : countOf(row.findings, "posted");
      check(
        Number(run.postedValue) === listPosted,
        `${tagged}: "${run.postedLabel}" ${run.postedValue} = the list's ${listPosted} ("${row.findings}")`,
      );
      for (const label of ["in the PR summary", "not on GitHub", "already on the PR"])
        check(
          countOf(run.withheld, label) === countOf(row.findings, label),
          `${tagged}: "${label}" ${countOf(run.withheld, label)} on the run page = ${countOf(row.findings, label)} in the list`,
        );
      if (run.headline !== null) {
        check(
          run.headline === run.counted,
          `${tagged}: the summary headline's ${run.headline} = the ${run.counted} findings marked Counted`,
        );
        check(
          run.reviewLink || !["Failed", "Cancelled", "Skipped", "Superseded"].includes(row.status),
          `${tagged}: a summary is claimed only where one was published (${row.status}, link ${run.reviewLink})`,
        );
      }
      // The spend CSV's current-attempt row names the list's status.
      const csvRow = csvRows.filter(
        (r) =>
          r[col("pr")] === row.repo.split("#")[1] &&
          r[col("head")] === row.head &&
          (r[col("repository")] ?? "").endsWith(row.repo.split(" #")[0] ?? "\u0000"),
      );
      const current = csvRow.find((r) => String(r[col("attempt")]).startsWith(String(run.attempt)));
      check(Boolean(current), `${tagged}: the spend CSV includes the current attempt`);
      if (current)
        check(
          current[col("status")]!.toLowerCase() === row.status.toLowerCase(),
          `${tagged}: the spend CSV names the same status ("${current[col("status")]}" / "${row.status}")`,
        );
    }
    check(compared >= 5, `${scenario}: facts compared on ${compared} run pages`);
  }

  // --- coverage reconciles on every run page (round 13 flow D3) ------------
  // selected = reviewed + not reviewed + skipped on purpose; the skipped list
  // says the same numbers; no finding sits in a skipped file.
  for (const scenario of ["org-owner", "org-owner"]) {
    await page.goto(`${appBase}/review?scenario=${scenario}&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await ready(page);
    const more = page.getByRole("button", { name: /^Show \d+ more$/ });
    for (let i = 0; i < 5 && (await more.count()); i++) {
      await more.first().click();
      await page.waitForTimeout(200);
    }
    const ids = [
      ...new Set(
        await page.$$eval("[data-testid=review-run-row] a[href*='/review/runs/']", (links) =>
          links
            .map(
              (a) => (a.getAttribute("href") ?? "").match(/\/review\/runs\/([^/?#]+)/)?.[1] ?? "",
            )
            .filter(Boolean),
        ),
      ),
    ];
    let withCoverage = 0;
    for (const id of ids) {
      await page.goto(`${appBase}/review/runs/${id}?scenario=${scenario}&company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await ready(page);
      const facts = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>("[data-testid=run-coverage]");
        const skippedPaths = [...document.querySelectorAll(".rv-skipped-list li")].map(
          (li) => li.textContent?.trim() ?? "",
        );
        const findingPaths = [
          ...document.querySelectorAll<HTMLElement>("[data-testid=finding]"),
        ].map((card) => card.dataset.path ?? "");
        const summary =
          document.querySelector("[data-testid=run-skipped] summary")?.textContent ?? "";
        const n = (key: string) => Number(el?.dataset[key] ?? "NaN");
        return el
          ? {
              selected: n("selected"),
              reviewed: n("reviewed"),
              notReviewed: n("notReviewed"),
              skipped: n("skipped"),
              generated: n("skippedGenerated"),
              tests: n("skippedTests"),
              skippedPaths,
              findingPaths,
              summary,
            }
          : { skippedPaths, findingPaths, summary };
      });
      const inSkipped = facts.findingPaths.filter((p) => facts.skippedPaths.includes(p));
      check(
        inSkipped.length === 0,
        `${scenario} ${id}: no finding in a skipped file (${inSkipped.join(", ")})`,
      );
      if (!("selected" in facts)) continue;
      withCoverage += 1;
      const listed = (label: RegExp) => Number(label.exec(facts.summary)?.[1] ?? "0");
      check(
        facts.selected === facts.reviewed! + facts.notReviewed! + facts.skipped! &&
          listed(/(\d+) generated file/) === facts.generated &&
          listed(/(\d+) test file/) === facts.tests,
        `${scenario} ${id}: coverage reconciles (${facts.selected} = ${facts.reviewed} reviewed + ${facts.notReviewed} not + ${facts.skipped} skipped; list "${facts.summary.trim()}")`,
      );
    }
    // A sweep that inspected nothing is not a pass.
    check(
      ids.length >= 5 && withCoverage >= 2,
      `${scenario}: coverage checked on ${withCoverage} of ${ids.length} run pages`,
    );
  }

  // --- #3084/#3094 on main: a dismissal, then its undo, on every surface ----
  // org-owner's router-api #480: a manager dismissed the first review's
  // finding, and the second review withheld it as `dismissed`. Undoing the
  // dismissal returns it to what publication gave it (posted, so
  // `undismissed`): not on GitHub, postable, and no one named for the undo.
  {
    const api = (path: string, method = "GET") =>
      page.evaluate(
        async ([base, p, m]) => {
          const headers = {
            ...(
              window as unknown as { __sim?: { headers(): Record<string, string> } }
            ).__sim?.headers(),
          };
          const res = await fetch(`${base}${p}`, { method: m, headers, credentials: "include" });
          return { status: res.status, body: (await res.json().catch(() => null)) as unknown };
        },
        [mockBase, path, method] as const,
      );
    const chipOf = async (runId: string, findingId: string) => {
      await page.goto(`${appBase}/review/runs/${runId}?scenario=org-owner&company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await ready(page);
      const card = page.locator(`[data-testid=finding][data-finding-id="${findingId}"]`);
      await card
        .locator(".rv-finding-toggle")
        .click()
        .catch(() => undefined);
      return {
        chip: (
          (await card
            .locator(".rv-finding-badges")
            .textContent()
            .catch(() => "")) ?? ""
        )
          .replace(/\s+/g, " ")
          .trim(),
        post: await card.getByTestId("post-finding").count(),
        activity: (
          (await page
            .getByTestId("run-activity")
            .textContent()
            .catch(() => "")) ?? ""
        ).replace(/\s+/g, " "),
      };
    };
    await page.goto(`${appBase}/review?scenario=org-owner&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await ready(page);
    const later = (await api("/api/v5/review/runs/rv-run-480b")).body as {
      result?: { findings?: Array<{ id: string; withheldReason?: string }> };
    };
    const target = later?.result?.findings?.find((f) => f.withheldReason === "dismissed")?.id ?? "";
    const before = await chipOf("rv-run-480b", target);
    const undo = await api(`/api/v5/review/runs/rv-run-480a/findings/${target}/dismiss`, "DELETE");
    const after = await chipOf("rv-run-480b", target);
    const wire = (undo.body ?? {}) as Record<string, unknown>;
    check(
      Boolean(target) &&
        /Dismissed/.test(before.chip) &&
        before.post === 0 &&
        undo.status === 200 &&
        wire.dismissed === false &&
        !("githubThreadReopened" in wire) &&
        /Dismissal undone/.test(after.chip) &&
        /Not on GitHub/.test(after.chip) &&
        after.post === 1,
      `#3084/#3094 on main: a dismissed finding is not postable, and after the undo it is "Dismissal undone", not on GitHub and postable (before "${before.chip.slice(0, 70)}" post ${before.post}; undo ${undo.status}; after "${after.chip.slice(0, 70)}" post ${after.post})`,
    );
    const first = await chipOf("rv-run-480a", target);
    check(
      /was undone \(Ditto doesn't record who undid it\)/.test(first.activity) &&
        !/Not recorded/.test(first.activity) &&
        !/Pat Lee: A dismissal/.test(first.activity),
      `the undo is in the activity, credited to no one (main sends no undismissedBy): "${first.activity.slice(0, 160)}"`,
    );
  }

  // --- #3066 on main: a thread Ditto resolved, then reopened (router-api #485)
  {
    const threadsNote = async (runId: string) => {
      await page.goto(`${appBase}/review/runs/${runId}?scenario=org-owner&company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await ready(page);
      return (
        (await page
          .getByTestId("thread-status-untracked")
          .textContent({ timeout: 5_000 })
          .catch(() => "")) ?? ""
      ).replace(/\s+/g, " ");
    };
    const resolved = await threadsNote("rv-run-485b");
    const reopened = await threadsNote("rv-run-485c");
    check(
      /resolved 1 of Ditto's review thread on GitHub: the recheck found the issue fixed/.test(
        resolved,
      ) &&
        !/reopened/.test(resolved) &&
        /reopened 1 of Ditto's review thread/.test(reopened) &&
        !/resolved 1/.test(reopened),
      `#3066 on main: #485's second review says it resolved Ditto's thread, the third that it reopened it ("${resolved.slice(0, 90)}" / "${reopened.slice(0, 90)}")`,
    );
  }

  // --- Round 15 H1: a dismissed finding's fix leaves every surface; undo restores
  {
    const RUN = "rv-run-1307";
    const api = (path: string, method = "GET", body?: unknown) =>
      page.evaluate(
        async ([base, p, m, b]) => {
          const headers = {
            "content-type": "application/json",
            ...(
              window as unknown as { __sim?: { headers(): Record<string, string> } }
            ).__sim?.headers(),
          };
          const res = await fetch(`${base}${p}`, {
            method: m,
            headers,
            credentials: "include",
            body: b === undefined ? undefined : JSON.stringify(b),
          });
          return { status: res.status, body: (await res.json().catch(() => null)) as unknown };
        },
        [mockBase, path, method, body] as const,
      );
    const read = async () => {
      await page.goto(`${appBase}/review/runs/${RUN}?scenario=org-owner&company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await ready(page);
      const contents = (
        (await page
          .getByTestId("patch-contents")
          .textContent()
          .catch(() => "")) ?? ""
      ).trim();
      const pending = Number(/(\d+) fix(?:es)? not yet applied/.exec(contents)?.[1] ?? "0");
      const cards = await page
        .locator("[data-testid=finding]")
        .evaluateAll((els) =>
          els
            .filter((el) => el.querySelector("[data-testid=download-patch]"))
            .map(
              (el) =>
                `${el.getAttribute("data-finding-id") ?? ""}${el.getAttribute("data-status") === "posted" ? "" : ":other"}`,
            ),
        );
      await page.goto(`${appBase}/review?scenario=org-owner&company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await ready(page);
      const kpi = (
        (await page
          .getByTestId("kpi-fixes")
          .textContent()
          .catch(() => "")) ?? ""
      ).replace(/\s+/g, " ");
      const suggested = Number(/(\d+) suggested/.exec(kpi)?.[1] ?? "-1");
      return { pending, cards, suggested };
    };
    const before = await read();
    // A posted finding whose fix is on offer (its card has a .patch).
    const target = before.cards.find((c) => !c.endsWith(":other")) ?? "";
    const dismissed = await api(`/api/v5/review/runs/${RUN}/findings/${target}/dismiss`, "POST", {
      reason: "Truth probe: not worth acting on here.",
    });
    const during = await read();
    // Round 16 evaluator H1: after the dismissal, the Status chips (Inline,
    // Not inline, Already on the PR, Dismissed) are one bucket per finding and
    // sum to the findings shown.
    await page.goto(`${appBase}/review/runs/${RUN}?scenario=org-owner&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await ready(page);
    const facetSum = await page.evaluate(() => {
      const chips = [
        ...document.querySelectorAll<HTMLElement>(
          '[role=group][aria-label="Status"] [data-filter^="status:"], [role=group][aria-label="Status"] [data-filter="dismissed:Dismissed"]',
        ),
      ];
      const n = (el: HTMLElement) => Number(el.querySelector(".n")?.textContent ?? "0");
      const shown = /Showing (\d+) of (\d+)/.exec(document.body.textContent ?? "");
      return {
        chips: chips.map((el) => `${el.dataset.filter}=${n(el)}`),
        sum: chips.reduce((total, el) => total + n(el), 0),
        shown: Number(shown?.[1] ?? "-1"),
        total: Number(shown?.[2] ?? "-1"),
      };
    });
    check(
      facetSum.sum === facetSum.shown && facetSum.shown === facetSum.total,
      `round 16 H1: after a dismissal the Status chips sum to the findings shown (${facetSum.chips.join(" · ")}; sum ${facetSum.sum}, showing ${facetSum.shown} of ${facetSum.total})`,
    );
    const undone = await api(`/api/v5/review/runs/${RUN}/findings/${target}/dismiss`, "DELETE");
    const after = await read();
    check(
      Boolean(target) &&
        before.cards.includes(target) &&
        dismissed.status === 200 &&
        during.pending === before.pending - 1 &&
        !during.cards.includes(target) &&
        during.suggested === before.suggested - 1 &&
        undone.status === 200 &&
        after.pending === before.pending &&
        after.cards.includes(target) &&
        after.suggested === before.suggested,
      `round 15 H1: dismissing ${target} takes its fix off the run patch, its card and the overview, and the undo restores them (fixes not yet applied ${before.pending} → ${during.pending} → ${after.pending}; suggested ${before.suggested} → ${during.suggested} → ${after.suggested}; card ${before.cards.includes(target)} → ${during.cards.includes(target)} → ${after.cards.includes(target)})`,
    );
  }

  // --- backend#3118 verdicts: API, run list and run page say the same --------
  {
    await page.goto(`${appBase}/review?scenario=org-owner&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await ready(page);
    const more = page.getByRole("button", { name: /^Show \d+ more$/ });
    for (let i = 0; i < 5 && (await more.count()); i++) {
      await more.first().click();
      await page.waitForTimeout(200);
    }
    const expected: Record<string, [string, RegExp]> = {
      "rv-run-482": ["changes", /^Changes requested \(\d+ blocking\)$/],
      "rv-run-1301": ["none", /^No verdict$/],
      "rv-run-485b": ["approved", /^Approved$/],
    };
    const rows: Record<string, string> = {};
    for (const id of Object.keys(expected))
      rows[id] = (
        (await page
          .locator(
            `[data-testid=review-run-row][data-run-id="${id}"] [data-testid=run-row-verdict]`,
          )
          .first()
          .textContent()
          .catch(() => "")) ?? ""
      ).trim();
    const pages: Record<string, { key: string; text: string }> = {};
    for (const id of Object.keys(expected)) {
      await page.goto(`${appBase}/review/runs/${id}?scenario=org-owner&company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await ready(page);
      const el = page.getByTestId("run-verdict");
      pages[id] = {
        key: (await el.getAttribute("data-verdict").catch(() => "")) ?? "",
        text: ((await el.textContent().catch(() => "")) ?? "").replace(/\s+/g, " ").trim(),
      };
    }
    const agree = Object.entries(expected).every(
      ([id, [key, short]]) =>
        short.test(rows[id] ?? "") &&
        pages[id]?.key === key &&
        (pages[id]?.text ?? "").includes(rows[id] ?? "\u0000"),
    );
    const others = await page.evaluate(
      () => document.querySelectorAll("[data-testid=run-verdict]").length,
    );
    check(
      agree,
      `#3118 verdicts: the run list and run page say the same for an approve, a change request and an incomplete review (${JSON.stringify(rows)} / ${JSON.stringify(Object.fromEntries(Object.entries(pages).map(([k, v]) => [k, v.key])))}; last page verdict lines ${others})`,
    );
  }

  // --- a stricter re-review never hides a comment still on GitHub ----------
  // (round 13 evaluator D2) console-web to High and 85%, #1307 reviewed
  // again: its Medium 79% inline comment is kept off by the new thresholds,
  // but it is still on the pull request, so it stays "on GitHub" everywhere.
  // On backend main (org-owner): main records the re-find as withheld (no
  // #3082 already_on_pr), which is the case the console must still read.
  {
    const simFetch = (path: string, init: { method?: string; body?: unknown } = {}) =>
      page.evaluate(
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
    /** Each finding's chip on a run page, by finding id. */
    const chipsOf = async (runId: string) => {
      await page.goto(`${appBase}/review/runs/${runId}?scenario=org-owner&company=personal`, {
        waitUntil: "domcontentloaded",
      });
      await ready(page);
      return new Map(
        await page
          .locator("[data-testid=finding]")
          .evaluateAll((cards) =>
            cards.map(
              (card) =>
                [
                  card.getAttribute("data-finding-id") ?? "",
                  card.querySelector(".rv-finding-badges")?.textContent?.replace(/\s+/g, " ") ?? "",
                ] as [string, string],
            ),
          ),
      );
    };
    const chipsBefore = await chipsOf("rv-run-1307");
    const inlineBefore = (
      (
        (await simFetch("/api/v5/review/runs/rv-run-1307")).body as {
          result?: { findings?: Array<{ id: string; status?: string }> };
        }
      )?.result?.findings ?? []
    )
      .filter((f) => f.status === "posted" || f.status === "duplicate")
      .map((f) => f.id);
    await page.goto(`${appBase}/review?scenario=org-owner&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await ready(page);
    const kpiBefore = (await page.getByTestId("kpi-posted").locator(".v").textContent()) ?? "";
    const repo = (
      (await simFetch("/api/v5/review")).body as {
        repositories: Array<Record<string, unknown> & { id: string }>;
      }
    ).repositories.find((r) => r.id === "rv-repo-console-web")!;
    const saved = await simFetch("/api/v5/review/repositories", {
      method: "PUT",
      body: { ...repo, minSeverity: "high", minConfidence: 85 },
    });
    const started = await simFetch(
      "/api/v5/review/repositories/rv-repo-console-web/pulls/1307/review",
      {
        method: "POST",
        body: {},
      },
    );
    const runId = (started.body as { runId?: string })?.runId ?? "";
    let status = "";
    for (let i = 0; i < 60 && status !== "completed"; i++) {
      await page.waitForTimeout(1_000);
      status =
        ((await simFetch(`/api/v5/review/runs/${runId}`)).body as { run?: { status?: string } })
          ?.run?.status ?? "";
    }
    const chipsAfter = await chipsOf(runId);
    const chip = chipsAfter.get("f_a09f3e6c52") ?? "";
    const offGitHub = (text: string | undefined) => !text || /Not on GitHub/.test(text);
    // Every inline comment the earlier review left still reads as on GitHub.
    const inlineLost = inlineBefore.filter((id) => offGitHub(chipsAfter.get(id)));
    // What may leave "Findings on GitHub": only a line the earlier review had
    // in its PR summary (never inline) that the stricter thresholds keep out
    // of the new summary; the newest summary is the one that counts.
    const lost = [...chipsBefore].filter(
      ([id, text]) => !offGitHub(text) && offGitHub(chipsAfter.get(id)),
    );
    await page.goto(`${appBase}/review?scenario=org-owner&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await ready(page);
    await page.waitForTimeout(1_500);
    const kpiAfter = (await page.getByTestId("kpi-posted").locator(".v").textContent()) ?? "";
    check(
      saved.status === 200 &&
        status === "completed" &&
        /Already on the PR/.test(chip) &&
        !/Not on GitHub/.test(chip) &&
        inlineBefore.length > 0 &&
        inlineLost.length === 0 &&
        lost.every(([id]) => !inlineBefore.includes(id)) &&
        Number(kpiAfter) === Number(kpiBefore) - lost.length,
      `stricter re-review (High, 85%): every earlier inline comment stays on GitHub (chip "${chip.trim().slice(0, 80)}"; ${inlineBefore.length} inline, lost ${JSON.stringify(inlineLost)}; summary-only lines left out of the new summary ${JSON.stringify(lost.map(([id]) => id))}; "Findings on GitHub" ${kpiBefore} → ${kpiAfter}, run ${status})`,
    );
  }

  // --- wide tables stay in their box at 1180 and 1440 -----------------------
  for (const [width, height] of [
    [1180, 820],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`${appBase}/review?scenario=org-owner&company=personal`, {
      waitUntil: "domcontentloaded",
    });
    await ready(page);
    await page.getByTestId("tab-repositories").click();
    const compare = page.getByTestId("compare-settings");
    if (await compare.count()) {
      await compare.locator("summary").click();
      await page.waitForTimeout(300);
    }
    const extra = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    check(
      (await compare.count()) === 1 && extra <= 1,
      `@${width}px: "Compare settings" open, no page-level horizontal scroll (${extra}px extra)`,
    );
    await page.screenshot({ path: join(outDir, `compare-${width}.png`) }).catch(() => undefined);
  }
  await ctx.close();
} finally {
  await browser.close();
  stopAll(children);
}

console.log(`\n${checks} checks`);
if (problems.length) {
  console.error("\nreview truth probe FAILED");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`review truth probe clean · screenshots in ${outDir}`);
