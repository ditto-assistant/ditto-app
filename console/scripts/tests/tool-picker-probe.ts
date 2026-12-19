/**
 * Tool picker probe: opens an endpoint's Configuration tab in the platform
 * console (developer.heyditto.ai) against the mock API and reports what the
 * MANAGED TOOLS picker actually offers.
 *
 * This exists because the endpoint picker is the screen that regressed: it used
 * to project a catalog that had never heard of search_x, and no test looked at
 * it. The simulator smoke test only captures each route's default tab, so the
 * picker was never rendered by any automated check.
 *
 *   bun run scripts/tests/tool-picker-probe.ts
 *   bun run scripts/tests/tool-picker-probe.ts -- --headed
 *
 * Screenshots land in .qa/tool-picker/. Exits non-zero when a tool the fixture
 * catalogues cannot be found by searching for it, when a tool the backend
 * marked unavailable is offered as selectable anyway, when the picker lists
 * the catalog before anyone searches (DITTO-2393: there are too many tools to
 * list), or when the organization endpoint's two halves — shared with the team
 * vs teammates connect their own, required vs optional — do not show or save
 * what the backend would store.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type Page } from "playwright";
import {
  type Child,
  onExit,
  root,
  SIM_TEST_PORTS,
  assertPortsAvailable,
  buildApp,
  serveBuiltApp,
  startMock,
  stopAll,
  waitFor,
} from "../lib/sim";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: { headed: { type: "boolean", default: false } },
  allowPositionals: true,
});

/** The endpoint the simulator fixtures always provide. */
const ENDPOINT_ID = "00000000-0000-4000-8000-000000000116";

// The picker renders each tool's TITLE, not its dispatch name — the name only
// reaches the DOM when a description happens to mention it. Assertions therefore
// match titles, which is also what a developer actually reads.

/** Tools the mock catalog offers this account, which must all be selectable. */
const EXPECTED_SELECTABLE = [
  "Search memories",
  "Search the web",
  "Search X (Twitter)",
  "Search Instagram",
  "Search Facebook",
];
/** Catalogued but gated off: shown, explained, never selectable. */
const EXPECTED_DISABLED = ["Search TikTok"];
/**
 * The gated row must say WHY, or the disabled checkbox is just unexplained.
 *
 * Either pronoun: the probe used to read the Configuration tab's copy of this
 * picker ("your account") and now reads the Tools tab's ("this account"). The
 * assertion is that a reason is given, not which word it is given in — an
 * empty or generic hint still fails.
 */
const DISABLED_HINT = /not available (?:on (?:your|this) account|to this endpoint)/i;

const outDir = join(root, ".qa", "tool-picker");
mkdirSync(outDir, { recursive: true });

const mockBase = `http://localhost:${SIM_TEST_PORTS.mock}`;
const appBase = `http://localhost:${SIM_TEST_PORTS.platform}`;
const children: Child[] = [];
onExit(children);
await assertPortsAvailable([SIM_TEST_PORTS.mock, SIM_TEST_PORTS.platform]);
children.push(startMock({ port: SIM_TEST_PORTS.mock, quiet: true }));
await waitFor(`${mockBase}/__sim/scenarios`);
await buildApp({ app: "platform", apiBase: mockBase, quiet: true });
children.push(serveBuiltApp({ app: "platform", port: SIM_TEST_PORTS.platform, quiet: true }));
await waitFor(`${appBase}/`);

const problems: string[] = [];

/** A mock API read that names the route when it fails, rather than crashing on its body. */
async function mockJSON<T>(path: string): Promise<T> {
  const res = await fetch(`${mockBase}${path}`, { headers: { "x-sim-scenario": "org-owner" } });
  if (!res.ok) throw new Error(`mock API ${path} answered ${res.status}: ${await res.text()}`);
  return (await res.json()) as T;
}
const browser = await chromium.launch({ channel: "chrome", headless: !values.headed });

/** Behavior > Tools on one endpoint, the only place the picker lives. */
async function openTools(page: Page, endpointId: string, company: string) {
  await page.goto(`${appBase}/endpoints/${endpointId}?scenario=org-owner&company=${company}`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForLoadState("networkidle").catch(() => undefined);
  // By role, not by text: "Tools" is also a stat label in the summary above
  // the tab strip. Since #120 Tools is a section of the Behavior tab.
  await page.getByRole("tab", { name: "Behavior", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Behavior sections", exact: true })
    .getByRole("button", { name: "Tools", exact: true })
    .click();
  await page.getByTestId("endpoint-tools-filter").waitFor();
}

type Row = { title: string; disabled: boolean; hint: string };
/** Tool rows inside the search results only. */
async function resultRows(page: Page): Promise<Row[]> {
  return await page.evaluate(() => {
    const out: Array<{ title: string; disabled: boolean; hint: string }> = [];
    for (const row of Array.from(document.querySelectorAll("[data-search-hit] [data-tool]"))) {
      const input = row.querySelector("input[type=checkbox]") as HTMLInputElement | null;
      if (!input) continue;
      // The title and the hint are siblings inside .lbl (the hint is the
      // nested <small>), so take the title from the direct text nodes.
      const lbl = row.querySelector(".lbl");
      const title = Array.from(lbl?.childNodes ?? [])
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent ?? "")
        .join("")
        .trim();
      out.push({
        title,
        disabled: input.disabled,
        hint: (row.querySelector("small")?.textContent ?? "").trim(),
      });
    }
    return out;
  });
}

async function searchFor(page: Page, term: string) {
  await page.getByTestId("endpoint-tools-filter").fill(term);
  if (term.trim()) await page.getByRole("region", { name: "Search results" }).waitFor();
}

try {
  const reset = await fetch(`${mockBase}/__sim/reset?scenario=org-owner`, { method: "POST" });
  if (!reset.ok) throw new Error(`scenario reset answered ${reset.status}`);
  const page = await browser.newPage({ viewport: { width: 1440, height: 1600 } });
  await page.goto(`${appBase}/?scenario=org-owner&company=personal`, {
    waitUntil: "domcontentloaded",
  });

  // ---- personal endpoint: search-first, availability ----------------------
  await openTools(page, ENDPOINT_ID, "personal");
  const catalogSize = (
    await mockJSON<{ tools: unknown[] }>(`/api/v5/inference/endpoints/${ENDPOINT_ID}/tools`)
  ).tools.length;
  const listedBeforeSearch = await page.locator("[data-search-hit] [data-tool]").count();
  console.log(
    `catalog: ${catalogSize} tools · rows listed before searching: ${listedBeforeSearch}`,
  );
  if (catalogSize < 100)
    problems.push(
      `the fixture catalog has ${catalogSize} tools; it must be production-sized (100+) for this probe to mean anything`,
    );
  if (listedBeforeSearch !== 0)
    problems.push(
      `${listedBeforeSearch} tool rows are listed before any search — the picker must not dump the catalog`,
    );
  await page.screenshot({ path: join(outDir, "personal-before-search.png"), fullPage: true });

  const seen: Row[] = [];
  for (const title of [...EXPECTED_SELECTABLE, ...EXPECTED_DISABLED]) {
    await searchFor(page, title);
    const rows = await resultRows(page);
    seen.push(...rows.filter((row) => row.title === title));
    const row = rows.find((candidate) => candidate.title === title);
    if (!row) {
      problems.push(`${title}: catalogued by the API but searching for it does not find it`);
      continue;
    }
    if (EXPECTED_SELECTABLE.includes(title) && row.disabled)
      problems.push(`${title}: offered as unselectable, but the API marked it usable`);
    if (EXPECTED_DISABLED.includes(title)) {
      if (!row.disabled) problems.push(`${title}: selectable, but the API marked it unavailable`);
      if (!DISABLED_HINT.test(row.hint))
        problems.push(
          `${title}: disabled without saying why — the hint was ${JSON.stringify(row.hint)}`,
        );
    }
  }
  // The regression this screen suffered, asserted directly: the platform search
  // tools must reach a developer endpoint at all.
  await searchFor(page, "twitter");
  if (!(await resultRows(page)).some((row) => row.title === "Search X (Twitter)"))
    problems.push("Search X is not found by searching — the original regression is back");

  // A broad query is bounded, not a list in disguise.
  await searchFor(page, "issue");
  const broadSources = await page.locator("[data-search-hit]").count();
  const broadRows = await page.locator("[data-search-hit] [data-tool]").count();
  console.log(`search "issue": ${broadSources} sources, ${broadRows} rows shown`);
  if (broadSources > 5 || broadRows > 5 * 6)
    problems.push(
      `a broad search rendered ${broadSources} sources / ${broadRows} rows; results must stay bounded`,
    );
  await page.screenshot({ path: join(outDir, "personal-search-issue.png"), fullPage: true });
  if (await page.getByText("Teammates connect their own", { exact: true }).count())
    problems.push("a personal endpoint offers the team-connect half, but it has no other callers");

  // ---- organization endpoint: the two halves --------------------------------
  const orgs = await mockJSON<{ companies?: Array<{ id: string; name: string }> }>(
    "/api/v5/companies",
  );
  const omni = (orgs.companies ?? []).find((company) => company.name === "Omni Aura");
  const listed = omni
    ? await mockJSON<{ endpoints: Array<{ id: string; slug: string }> }>(
        `/api/v5/inference/endpoints?company=${omni.id}`,
      )
    : { endpoints: [] };
  const support = listed.endpoints.find((endpoint) => endpoint.slug === "omniaura-support");
  if (!omni || !support) {
    problems.push("the org-owner scenario no longer has Omni Aura's omniaura-support endpoint");
  } else {
    await openTools(page, support.id, omni.id);
    await page.getByRole("region", { name: "Teammates connect their own" }).waitFor();
    const memberRows = await page.evaluate(() =>
      Array.from(document.querySelectorAll("[data-required-app]")).map((row) => ({
        app: row.getAttribute("data-required-app"),
        required:
          row.querySelector('[aria-pressed="true"]')?.textContent?.trim() ?? "(no mode shown)",
      })),
    );
    console.log("teammates connect their own:", JSON.stringify(memberRows));
    const want = { github: "Required", jira: "Required" } as const;
    for (const [app, mode] of Object.entries(want)) {
      const row = memberRows.find((candidate) => candidate.app === app);
      if (!row) problems.push(`${app}: listed in the endpoint's member apps but not shown`);
      else if (row.required !== mode)
        problems.push(`${app}: stored as ${mode}, shown as ${row.required}`);
    }
    // The Nov 7 report: Slack enabled on the endpoint was drawn as a shared
    // tool. It is each caller's own Slack, so it must be under teammates, unset.
    const slackRow = memberRows.find((candidate) => candidate.app === "slack");
    if (!slackRow) problems.push("enabled Slack is not under 'Teammates connect their own'");
    else if (slackRow.required !== "(no mode shown)")
      problems.push(`Slack is on neither list but shows as ${slackRow.required}`);
    const sharedText = await page
      .getByRole("region", { name: "Shared with your team" })
      .innerText();
    if (/\bSlack\b/.test(sharedText))
      problems.push("Slack is still listed as shared with the team");
    await page.screenshot({ path: join(outDir, "org-before.png"), fullPage: true });

    const patchOf = () =>
      page.waitForRequest(
        (request) =>
          request.method() === "PATCH" &&
          request.url().includes(`/inference/endpoints/${support.id}`),
      );
    // One PATCH per action, and the page finished with it before the next
    // step: the response landed and nothing says "Saving" any more. Waiting for
    // "Saved." would pass immediately on every save after the first.
    const savedPatch = async (action: () => Promise<void>) => {
      const request = patchOf();
      await action();
      const sent = await request;
      const response = await sent.response();
      if (!response?.ok())
        problems.push(`PATCH answered ${response?.status()}: ${sent.postData()}`);
      await page.waitForFunction(() => !document.body.innerText.includes("Saving changes"));
      return JSON.parse(sent.postData() ?? "{}") as Record<string, unknown>;
    };

    // Search a partial name: Slack is found, and offers no way to share it.
    await searchFor(page, "slac");
    const slackHit = page.locator('[data-search-hit][data-tool-group="Slack"]');
    await slackHit.waitFor();
    if (await slackHit.getByRole("button", { name: /^Share / }).count())
      problems.push("searching 'slac' offers to share Slack with the team");
    await page.screenshot({ path: join(outDir, "org-search-slac.png"), fullPage: true });
    const required = await savedPatch(() =>
      slackHit.getByRole("button", { name: "Have teammates connect Slack themselves" }).click(),
    );
    console.log("Slack -> required PATCH:", JSON.stringify(required));
    if (
      JSON.stringify(required.requiredConnections) !==
        JSON.stringify(["github", "jira", "slack"]) ||
      JSON.stringify(required.optionalConnections) !== JSON.stringify([]) ||
      !(required.tools as string[] | undefined)?.includes("slack_personal_get_self")
    )
      problems.push(`Slack -> Required sent ${JSON.stringify(required)}`);
    await searchFor(page, "");
    const slackMode = page.getByRole("group", {
      name: "Is Slack required or optional for teammates",
    });
    const optional = await savedPatch(() =>
      slackMode.getByRole("button", { name: "Optional" }).click(),
    );
    console.log("Slack -> optional PATCH:", JSON.stringify(optional));
    if (
      JSON.stringify(optional) !==
      JSON.stringify({ requiredConnections: ["github", "jira"], optionalConnections: ["slack"] })
    )
      problems.push(`Slack -> Optional sent ${JSON.stringify(optional)}`);
    // Persisted server-side, not just on screen.
    await page.reload();
    await page.getByRole("tab", { name: "Behavior", exact: true }).click();
    await page
      .getByRole("navigation", { name: "Behavior sections", exact: true })
      .getByRole("button", { name: "Tools", exact: true })
      .click();
    const afterReload = await page
      .getByRole("group", { name: "Is Slack required or optional for teammates" })
      .getByRole("button", { name: "Optional" })
      .getAttribute("aria-pressed");
    if (afterReload !== "true") problems.push("Slack: Optional did not persist across a reload");

    // Required -> Optional for Jira: the lists move one app and never overlap.
    const sent = await savedPatch(() =>
      page
        .getByRole("group", { name: "Is Jira required or optional for teammates" })
        .getByRole("button", { name: "Optional" })
        .click(),
    );
    console.log("Jira -> optional PATCH:", JSON.stringify(sent));
    if (
      JSON.stringify(sent) !==
      JSON.stringify({ requiredConnections: ["github"], optionalConnections: ["jira", "slack"] })
    )
      problems.push(`Jira -> Optional sent ${JSON.stringify(sent)}`);

    // Found by search, then handed to teammates: the app is pinned and its
    // tools enabled in one save, never one without the other.
    await searchFor(page, "hubspot");
    const share = page.waitForRequest(
      (request) =>
        request.method() === "PATCH" &&
        request.url().includes(`/inference/endpoints/${support.id}`),
    );
    await page.getByRole("button", { name: "Have teammates connect HubSpot themselves" }).click();
    const sentShare = await share;
    const shareResponse = await sentShare.response();
    if (!shareResponse?.ok())
      problems.push(`HubSpot PATCH answered ${shareResponse?.status()}: ${sentShare.postData()}`);
    const added = JSON.parse(sentShare.postData() ?? "{}");
    console.log("HubSpot -> teammates connect PATCH keys:", Object.keys(added).join(","));
    if (
      !added.requiredConnections?.includes("hubspot") ||
      !(added.tools ?? []).some((name: string) => name.startsWith("hubspot__"))
    )
      problems.push(
        `adding HubSpot for teammates did not pin and enable it in one save: ${JSON.stringify(added).slice(0, 200)}`,
      );
    await page.locator('[data-required-app="hubspot"]').waitFor();
    await searchFor(page, "");
    await page.screenshot({ path: join(outDir, "org-after.png"), fullPage: true });

    // Phone width: the same page must stay usable at 390 px.
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    if (overflow > 1) problems.push(`the tools page scrolls sideways by ${overflow}px at 390px`);
    await page.screenshot({ path: join(outDir, "org-phone.png"), fullPage: true });
  }

  console.log(`tool picker: ${seen.length} searched rows checked`);
  for (const row of seen) console.log(`  ${row.disabled ? "[off]" : "[on ]"} ${row.title}`);
} finally {
  await browser.close();
  stopAll(children);
}

if (problems.length > 0) {
  console.error("\ntool picker probe FAILED");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`\ntool picker probe clean · screenshots in ${outDir}`);
