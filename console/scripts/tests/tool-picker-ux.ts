/**
 * Bulk selection, filtered scope, persistence, failure recovery and read-only
 * UX for the search-first endpoint tool picker (DITTO-2393).
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  assertPortsAvailable,
  buildApp,
  serveBuiltApp,
  startMock,
  waitFor,
  stopAll,
  onExit,
  root,
  SIM_TEST_PORTS,
  type Child,
} from "../lib/sim";

const mockBase = `http://localhost:${SIM_TEST_PORTS.mock}`;
const appBase = `http://localhost:${SIM_TEST_PORTS.platform}`;
const children: Child[] = [];
onExit(children);
const outDir = join(root, ".qa/tool-picker-ux");
mkdirSync(outDir, { recursive: true });
let cases = 0;
const assert = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};
await assertPortsAvailable([SIM_TEST_PORTS.mock, SIM_TEST_PORTS.platform]);
children.push(startMock({ port: SIM_TEST_PORTS.mock, quiet: true }));
await waitFor(`${mockBase}/__sim/scenarios`);
await buildApp({ app: "platform", apiBase: mockBase, quiet: true });
children.push(
  serveBuiltApp({
    app: "platform",
    port: SIM_TEST_PORTS.platform,
    quiet: true,
  }),
);
await waitFor(appBase);
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const width of [1440, 390]) {
    const scenario = "tool-catalog-slow";
    await fetch(`${mockBase}/__sim/reset?scenario=${scenario}`, {
      method: "POST",
    });
    const headers: Record<string, string> = { "x-sim-scenario": scenario };
    const endpoints = await (
      await fetch(`${mockBase}/api/v5/inference/endpoints`, { headers })
    ).json();
    const id = endpoints.endpoints[0].id;
    const catalog = async () =>
      await (
        await fetch(`${mockBase}/api/v5/inference/endpoints/${id}/tools`, {
          headers,
        })
      ).json();
    const page = await browser.newPage({
      viewport: { width, height: width === 390 ? 844 : 1000 },
    });
    await page.goto(`${appBase}/endpoints/${id}?scenario=${scenario}`);
    // Since #120 (the endpoint page in four jobs) the catalog lives in
    // Behavior > Tools, and opening that section is what loads it; the old
    // "View tools" button went with the Tools tab.
    await page.getByRole("tab", { name: "Behavior", exact: true }).click();
    const [catalogRequest] = await Promise.all([
      page.waitForRequest((request) => request.url().endsWith(`/endpoints/${id}/tools`)),
      page
        .getByRole("navigation", { name: "Behavior sections", exact: true })
        .getByRole("button", { name: "Tools", exact: true })
        .click(),
    ]);
    await page.getByText("Loading tools…", { exact: true }).waitFor();
    headers["x-sim-run"] = (await catalogRequest.allHeaders())["x-sim-run"];
    assert(headers["x-sim-run"], "verification must target the browser simulator run");
    // DITTO-2393: the catalog is searched, never listed. Before a search the
    // page shows shortcuts and what is enabled, and no catalog rows at all.
    const filter = page.getByTestId("endpoint-tools-filter");
    await filter.waitFor();
    assert(
      (await page.locator("[data-search-hit]").count()) === 0,
      "no catalog is listed before a search",
    );
    assert(
      (
        await page.getByLabel("Search suggestions").getByRole("button").first().innerText()
      ).trim() === "Jira",
      "the largest source is the first search shortcut",
    );
    if (width === 390) {
      const search = await filter.boundingBox();
      assert(
        search && search.y >= 0 && search.y + search.height < 760,
        `phone search is visible after opening Tools, above the bottom navigation (at ${JSON.stringify(search)})`,
      );
    }
    await page
      .getByRole("button", { name: "What happens with late approvals?", exact: true })
      .click();
    const late = page.getByRole("dialog", {
      name: "What happens with late approvals?",
      exact: true,
    });
    const pendingLink = late.getByRole("link", { name: "See pending approvals", exact: true });
    assert(
      await pendingLink.evaluate((element) =>
        getComputedStyle(element).textDecorationLine.includes("underline"),
      ),
      "late-approval handoff is visibly a link",
    );
    assert(
      (await pendingLink.boundingBox())!.height >= 44,
      "approval link has a distinct touch target",
    );
    const lateBounds = await late.boundingBox();
    assert(
      lateBounds &&
        lateBounds.y >= 0 &&
        lateBounds.y + lateBounds.height <= (width === 390 ? 844 : 1000),
      "late-approval explanation stays bounded instead of expanding the page",
    );
    await late.getByRole("button", { name: "Done", exact: true }).click();

    // Closing the dialog returns focus to its trigger, which on a phone sits
    // below the picker. Someone about to search scrolls back to the box first.
    await filter.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await filter.fill("jira");
    const jira = page.locator('[data-search-hit][data-tool-group="Jira"]');
    await jira.waitFor();
    assert(
      (await page.locator("[data-search-hit]").first().getAttribute("data-tool-group")) === "Jira",
      "a source whose name matches ranks above tools that mention it",
    );
    assert(
      (await jira.getByRole("checkbox").count()) === 6,
      "a 36-tool source shows six rows until asked for all",
    );
    // Side by side on desktop, the policy column starts level with the search;
    // stacked on a phone the picker comes first (searching is the task) and
    // the policy follows it.
    const policyBox = (await page.getByLabel("Approval policy").boundingBox())!;
    const jiraBox = (await jira.boundingBox())!;
    assert(
      width === 1440 ? policyBox.y < jiraBox.y : policyBox.y > jiraBox.y,
      width === 1440
        ? "approval policy remains beside and above the results"
        : "phone puts the picker before the approval policy",
    );
    if (width === 390) {
      const primary = await jira
        .getByRole("button", { name: "Enable all Jira tools", exact: true })
        .boundingBox();
      assert(
        primary && primary.y >= 0 && primary.y + primary.height < 760,
        `phone bulk action fits above fixed navigation without locator scrolling (at ${JSON.stringify(primary)}, search at ${JSON.stringify(await filter.boundingBox())})`,
      );
    }
    const before = await catalog();
    assert(
      before.tools.filter((tool: { group: string }) => tool.group === "Jira").length === 36,
      "large catalog precondition",
    );
    assert(
      before.tools
        .filter((tool: { group: string }) => tool.group === "Jira")
        .every(
          (tool: { enabled: boolean; mcpServerId: string }) => tool.enabled && tool.mcpServerId,
        ),
      "connected catalog offers available tools with connection identity",
    );
    const payloads: Array<Record<string, unknown>> = [];
    page.on("request", (req) => {
      if (req.method() === "PATCH") payloads.push(req.postDataJSON());
    });
    await jira.getByRole("button", { name: "Enable all Jira tools" }).click();
    await page.getByRole("status").filter({ hasText: "Saved." }).waitFor();
    const after = await catalog();
    assert(payloads.length === 1, "bulk enable must be one PATCH");
    assert(
      after.selected.filter((name: string) => name.startsWith("jira__")).length === 36,
      "all 36 available Jira tools saved",
    );
    assert(after.selected.includes("search_memories"), "unrelated selection preserved");
    assert(!after.selected.includes("search_tiktok"), "unavailable built-in tool excluded");
    assert(
      after.toolApprovalMode === "park" && after.autoApproveTools.length === 0,
      "bulk enable must not pre-authorize",
    );
    const shared = page.locator('[data-enabled-source="Jira"]');
    await shared.getByText("36 of 36 tools", { exact: false }).waitFor();

    // Keep one PATCH pending while reviewing a changed and an unchanged tool.
    let releaseSelection!: () => void;
    const selectionBarrier = new Promise<void>((resolve) => {
      releaseSelection = resolve;
    });
    const selectionRoute = `**/api/v5/inference/endpoints/${id}`;
    const holdSelection = async (route: import("playwright").Route) => {
      if (route.request().method() === "PATCH") await selectionBarrier;
      await route.continue();
    };
    await page.route(selectionRoute, holdSelection);
    await filter.fill("Create issues");
    await jira.getByRole("checkbox", { name: "Create issues", exact: true }).uncheck();
    await page.getByRole("button", { name: "View Jira tools that change data" }).click();
    const pendingReview = page.getByRole("dialog", {
      name: "Jira: tools that change data",
      exact: true,
    });
    await pendingReview
      .getByRole("listitem")
      .filter({ has: page.getByText("Create issues", { exact: true }) })
      .getByText("Not selected · not saved yet", { exact: true })
      .waitFor();
    await pendingReview
      .getByRole("listitem")
      .filter({ has: page.getByText("Update issues", { exact: true }) })
      .getByText("Enabled · Requires approval", { exact: true })
      .waitFor();
    releaseSelection();
    await page.getByRole("status").filter({ hasText: "Saved." }).waitFor();
    await pendingReview.getByRole("button", { name: "Done", exact: true }).click();
    await page.unroute(selectionRoute, holdSelection);
    await jira.getByRole("checkbox", { name: "Create issues", exact: true }).check();
    await page.getByRole("status").filter({ hasText: "Saved." }).waitFor();
    await page.getByRole("button", { name: "Clear search", exact: true }).click();
    await page.reload();
    await filter.waitFor();
    await shared.getByText("36 of 36 tools", { exact: false }).waitFor();
    assert(
      (await shared.getByRole("checkbox").count()) === 0,
      "a large enabled source is verified from its count, without scanning 36 rows",
    );
    await page.getByText("Run specific tools without asking (0)", { exact: true }).click();
    await page.getByRole("button", { name: /^Choose exceptions/ }).click();
    const exceptions = page.getByRole("dialog", { name: "Tools allowed without asking" });
    await exceptions.waitFor();
    const dialogBounds = await exceptions.boundingBox();
    assert(
      dialogBounds &&
        dialogBounds.y >= 0 &&
        dialogBounds.y + dialogBounds.height <= (width === 390 ? 844 : 1000),
      "exception chooser fits the viewport",
    );
    assert(
      (await exceptions.getByRole("checkbox").count()) === 18,
      "all eligible exceptions remain inspectable",
    );
    await exceptions.getByLabel("Find a tool exception").fill("Create issues");
    assert(
      (await exceptions.getByRole("checkbox").count()) === 1,
      "exception search avoids scanning repeated choices",
    );
    await exceptions.getByRole("button", { name: "Done", exact: true }).click();
    await page.getByText("Run specific tools without asking (0)", { exact: true }).click();

    // Choosing individual tools inside one enabled source is bounded too.
    await shared.getByRole("button", { name: "Choose Jira tools" }).click();
    assert(
      (await shared.getByRole("checkbox").count()) === 36,
      "choosing tools lists only that source",
    );
    await shared.getByLabel("Filter Jira tools").fill("comments");
    assert((await shared.getByRole("checkbox").count()) === 6, "a long source has its own filter");
    await shared.getByRole("button", { name: "Hide Jira tools" }).click();

    await filter.fill("tiktok");
    const unavailable = page.locator("[data-search-hit]").filter({ hasText: "Search TikTok" });
    await unavailable.waitFor();
    assert(
      await unavailable.getByRole("checkbox", { name: "Search TikTok" }).isDisabled(),
      "unavailable tool stays disabled",
    );
    const support = unavailable.getByRole("link", { name: "Email support", exact: true });
    assert(
      (await support.getAttribute("href"))?.startsWith("mailto:support@heyditto.ai?subject="),
      "unavailable tool provides a direct support destination",
    );
    if (width === 390) {
      const help = await support.boundingBox();
      assert(
        help && help.y >= 100 && help.y + help.height < 760,
        "the unavailable result brings phone recovery guidance into view",
      );
    }

    await filter.fill("");
    await page.getByRole("button", { name: "View Jira tools that change data" }).click();
    const review = page.getByRole("dialog", { name: "Jira: tools that change data", exact: true });
    await review.getByRole("listitem").first().waitFor();
    assert(
      (await review.getByRole("listitem").count()) === 18,
      "review isolates marked changes/deletions from the full catalog",
    );
    const reviewBounds = await review.boundingBox();
    assert(
      reviewBounds &&
        reviewBounds.y >= 0 &&
        reviewBounds.y + reviewBounds.height <= (width === 390 ? 844 : 1000),
      "changes review fits the viewport",
    );
    await review.getByRole("textbox", { name: "Find a tool to review" }).fill("delete projects");
    assert(
      (await review.getByRole("listitem").count()) === 1,
      "changes review searches to one destructive tool",
    );
    await review.getByText("Enabled · Requires approval", { exact: true }).waitFor();
    await review.getByRole("button", { name: "Done", exact: true }).click();

    await filter.fill("Jira comment");
    await jira.getByRole("button", { name: "Disable matching Jira tools" }).click();
    await page.getByRole("status").filter({ hasText: "Saved." }).waitFor();
    const filtered = await catalog();
    assert(
      filtered.selected.filter((name: string) => name.startsWith("jira__")).length === 30,
      "only six matching comment tools removed",
    );
    assert(filtered.selected.includes("jira__search_issues"), "nonmatching sibling preserved");
    await page.reload();
    assert((await filter.inputValue()) === "Jira comment", "reload retains Tools and the search");
    await jira.getByText("6 matching tools of 36 · 0 enabled", { exact: false }).waitFor();
    await shared.getByText("30 of 36 tools", { exact: false }).waitFor();
    await page.getByRole("link", { name: "Overview", exact: true }).first().click();
    await page.getByRole("link", { name: "Manage endpoint tools", exact: true }).click();
    try {
      await page.getByRole("button", { name: /Fable · Work/ }).click();
    } catch (error) {
      console.log("return page", page.url(), await page.locator("body").innerText());
      await page.screenshot({ path: join(outDir, `return-failure-${width}.png`), fullPage: true });
      throw error;
    }
    await filter.waitFor();
    if (width === 390) {
      const name = page.getByTestId("context-switcher").locator(".who strong");
      assert(
        (await name.innerText()) === "Personal Ditto",
        "phone header retains full workspace identity",
      );
      assert(
        await name.evaluate(
          (element) =>
            element.scrollWidth <= element.clientWidth + 1 &&
            element.scrollHeight <= element.clientHeight + 1,
        ),
        "phone workspace identity is fully visible without truncation",
      );
    }
    assert(
      (await filter.inputValue()) === "Jira comment",
      "leave and return retains endpoint inspection context",
    );
    await page.route(`**/api/v5/inference/endpoints/${id}`, (route) =>
      route.request().method() === "PATCH"
        ? route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ message: "temporarily unavailable" }),
          })
        : route.continue(),
    );
    await jira.getByRole("button", { name: "Enable matching Jira tools" }).click();
    await page.getByRole("status").filter({ hasText: "previous settings are restored" }).waitFor();
    await shared.getByText("30 of 36 tools", { exact: false }).waitFor();
    const preserved = await catalog();
    assert(
      JSON.stringify(preserved.selected) === JSON.stringify(filtered.selected),
      "failed save must not persist or appear successful",
    );
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "no horizontal overflow",
    );
    await page.screenshot({
      path: join(outDir, `${width}.png`),
      fullPage: true,
    });
    if (width === 390) {
      await page.goto(`${appBase}/approvals?scenario=${scenario}&company=personal`);
      const rows = page.locator(".approval-row");
      await rows.first().waitFor();
      assert((await rows.count()) >= 2, "queue fixture covers multiple pending calls");
      await rows.first().getByText("Endpoint: Fable · Work", { exact: true }).waitFor();
      const inspect = rows.first().getByText("View call details", { exact: true });
      await inspect.click();
      await rows
        .first()
        .getByText("This tool runs on its own. The agent is not resumed.", { exact: true })
        .waitFor();
      await rows.first().getByText("Arguments", { exact: true }).waitFor();
      await inspect.click();
      for (const row of await rows.all()) {
        const geometry = await row.evaluate((element) => {
          const lead = element.querySelector<HTMLElement>(".lead")!;
          const title = lead.querySelector<HTMLElement>("strong")!;
          const summary = lead.querySelector<HTMLElement>(".approval-summary")!;
          const trail = element.querySelector<HTMLElement>(".trail")!;
          const bounds = element.getBoundingClientRect();
          const text = lead.getBoundingClientRect();
          return {
            width: bounds.width,
            textWidth: text.width,
            actionsBelow: trail.getBoundingClientRect().top >= text.bottom - 1,
            titleFits: title.scrollWidth <= title.clientWidth,
            summaryHeight: summary.getBoundingClientRect().height,
          };
        });
        assert(
          geometry.textWidth >= geometry.width - 40 && geometry.textWidth >= 200,
          "phone approval details use the full column, not a single-character track",
        );
        assert(
          geometry.actionsBelow && geometry.titleFits && geometry.summaryHeight < 160,
          "phone approval actions sit below readable title and wrapped call details",
        );
      }
      await page.screenshot({ path: join(outDir, "phone-pending-approvals.png"), fullPage: true });
    }
    cases += 1;
    await page.close();
  }
  const cold = await browser.newPage({ viewport: { width: 390, height: 844 } });
  let delayedChunks = 0;
  await cold.route("**/assets/endpoints._endpointId-*.js", async (route) => {
    delayedChunks += 1;
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await route.continue();
  });
  await cold.goto(
    `${appBase}/endpoints/00000000-0000-4000-8000-000000000116?scenario=tool-catalog-slow`,
    { waitUntil: "domcontentloaded" },
  );
  await cold.getByText("Loading page…", { exact: true }).waitFor();
  await cold.screenshot({ path: join(outDir, "cold-route-loading.png") });
  await cold.getByText("Loading endpoint…", { exact: true }).waitFor();
  // The endpoint itself rendered: its tab strip (since #120 the page opens on
  // Connect, and the "View tools" button it used to wait for is gone).
  await cold.getByRole("tab", { name: "Behavior", exact: true }).waitFor();
  assert(delayedChunks > 0, "cold route loading check actually delays a code-split chunk");
  await cold.close();
  const loading = await browser.newPage();
  await loading.goto(`${appBase}/endpoints?scenario=tool-catalog-slow`);
  await loading.getByText("Loading endpoints…", { exact: true }).waitFor();
  assert(
    (await loading.getByText("0 / unlimited endpoints", { exact: false }).count()) === 0,
    "pending endpoint counts are not presented as zero/unlimited",
  );
  assert(
    !(await loading.locator("body").innerText()).includes("https://api.heyditto.ai/v1"),
    "pending endpoint list does not invent a base URL",
  );
  assert(
    await loading.getByRole("button", { name: "New endpoint", exact: true }).isDisabled(),
    "creation waits for actual endpoint limits",
  );
  await loading.getByRole("button", { name: /Fable · Work/ }).waitFor();
  await loading.close();

  const scenario = "tool-catalog-member";
  const headers = { "x-sim-scenario": scenario };
  const endpoints = await (
    await fetch(`${mockBase}/api/v5/inference/endpoints`, { headers })
  ).json();
  const id = endpoints.endpoints.find((endpoint: { companyId: string }) => endpoint.companyId).id;
  const page = await browser.newPage();
  await page.goto(`${appBase}/endpoints?scenario=${scenario}`);
  await page.getByText("endpoints · personal and shared", { exact: false }).waitFor();
  await page.getByRole("button", { name: /Support endpoint.*Omni Aura/ }).waitFor();
  await page.getByRole("button", { name: /Support endpoint/ }).click();
  assert(
    (await page.getByTestId("context-switcher").innerText()).includes("Omni Aura"),
    "opening a shared endpoint aligns the workspace with its owner",
  );
  assert(
    new URL(page.url()).searchParams.get("company") ===
      endpoints.endpoints.find((endpoint: { id: string }) => endpoint.id === id).companyId,
    "resource link retains organization scope on reload",
  );
  // Since #120 a member reaches the catalog the same way as an owner, through
  // Behavior > Tools; the "8 rounds max · View tools" summary went with the
  // Tools tab.
  await page.getByRole("tab", { name: "Behavior", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Behavior sections", exact: true })
    .getByRole("button", { name: "Tools", exact: true })
    .click();
  await page.getByText("Ask an organization owner or admin", { exact: false }).waitFor();
  assert(
    (
      await page.getByRole("link", { name: "Find an owner or admin" }).getAttribute("href")
    )?.includes("/people"),
    "member has a destination for finding a manager",
  );
  const ownerLink = page.getByRole("link", { name: "Find an owner or admin", exact: true });
  assert(
    await ownerLink.evaluate((element) =>
      getComputedStyle(element).textDecorationLine.includes("underline"),
    ),
    "owner recovery visibly identifies itself as a link",
  );
  // Who connects each app is visible to a member, and not editable.
  await page.getByText("Set by an owner or admin", { exact: true }).waitFor();
  const modes = await page.evaluate(() =>
    Array.from(document.querySelectorAll("[data-required-app]")).map((row) => [
      row.getAttribute("data-required-app"),
      row.querySelector('[aria-pressed="true"]')?.textContent?.trim(),
      Array.from(row.querySelectorAll("button")).every(
        (button) => button.disabled || button.getAttribute("aria-expanded") !== null,
      ),
    ]),
  );
  assert(
    JSON.stringify(modes.map(([app, mode]) => [app, mode])) ===
      JSON.stringify([
        ["github", "Required"],
        ["jira", "Required"],
        // Enabled, each teammate's own account, on neither list yet.
        ["slack", undefined],
      ]),
    `member sees each app's mode: ${JSON.stringify(modes)}`,
  );
  assert(
    modes.every(([, , locked]) => locked),
    "a member cannot change who connects an app",
  );
  await page.getByTestId("endpoint-tools-filter").fill("jira");
  assert(
    await page.getByRole("button", { name: "Enable all Jira tools" }).isDisabled(),
    "member cannot bulk edit",
  );
  await page.getByTestId("endpoint-tools-filter").fill("");
  const ditto = page.locator('[data-enabled-source="built-in"]');
  await ditto.getByRole("button", { name: "Choose Ditto tools" }).click();
  const memory = ditto.getByRole("checkbox", { name: "Search memories", exact: true });
  assert(await memory.isChecked(), "member can inspect what is enabled");
  assert(await memory.isDisabled(), "member cannot change it");
  cases += 1;
  await page.close();
  console.log(`tool picker UX: ${cases} cases passed (desktop, phone, read-only member)`);
} finally {
  await browser.close();
  stopAll(children);
}
