/**
 * Endpoint section-strip geometry probe.
 *
 * The claims this page makes about the endpoint detail's navigation are
 * visual ones — the four tabs fit a phone without scrolling the last away and
 * stick there, the section list is a sticky column beside the open section on
 * a desktop and a strip above it below 1000px, the sub-links under a section
 * show only beside it, and the settings panels stack to one column — and none
 * of them are things a unit test in jsdom can see. jsdom computes no layout: every width
 * is 0 and every media query is whatever the setup file says.
 *
 *   bun run scripts/tests/endpoint-tabs-geometry.ts
 *   bun run scripts/tests/endpoint-tabs-geometry.ts -- --headed
 *
 * Exits non-zero with the measurement that disagreed. Screenshots land in
 * .qa/endpoint-tabs/.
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
  startApp,
  startMock,
  stopAll,
  waitFor,
} from "../lib/sim";
import { OMNI } from "../../tools/mock-api/scenarios/org-owner";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: { headed: { type: "boolean", default: false } },
  allowPositionals: true,
});

/**
 * Both workspaces: an organization endpoint's sections differ from a
 * personal one's (Access & spend opens on who can use it), and the
 * developer console's default workspace in every scenario is personal. Both
 * have the same four tabs, which never need the phone sheet.
 */
const WORKSPACES = [
  { name: "personal", value: { kind: "personal" }, wantSections: 4 },
  { name: "company", value: { kind: "company", companyId: OMNI }, wantSections: 4 },
];

const outDir = join(root, ".qa", "endpoint-tabs");
mkdirSync(outDir, { recursive: true });

const mockBase = `http://localhost:${SIM_TEST_PORTS.mock}`;
const appBase = `http://localhost:${SIM_TEST_PORTS.platform}`;
const children: Child[] = [];
onExit(children);
children.push(startMock({ port: SIM_TEST_PORTS.mock, quiet: true }));
await waitFor(`${mockBase}/__sim/scenarios`);
children.push(
  startApp({ app: "platform", port: SIM_TEST_PORTS.platform, apiBase: mockBase, quiet: true }),
);
await waitFor(`${appBase}/`);

const problems: string[] = [];
let measured = 0;
let stickyStripsSeen = 0;
let columnNavsSeen = 0;
const fail = (what: string) => problems.push(what);

type Shot = {
  tabs: number;
  hasStrip: boolean;
  hasSheetTrigger: boolean;
  stripPosition: string;
  stripOverflow: string | null;
  stripScrollable: boolean;
  activeTabVisible: boolean;
  navDirection: string;
  navPosition: string;
  navScrollable: boolean;
  sublinksShown: number;
  gridTracks: number[];
  pageOverflow: number;
};

/**
 * The workspace goes in the URL as well as storage: a `?scenario=` load lands in
 * that scenario's own workspace unless `?company=` names one.
 */
async function openFirstEndpoint(page: Page, scenario: string, company: string) {
  await page.goto(`${appBase}/endpoints?scenario=${scenario}&company=${company}`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.locator(".row, tbody tr").first().click();
  await page.waitForLoadState("networkidle").catch(() => undefined);
}

/**
 * Opens Behavior, whose first section (Model & routing) carries the settings
 * grid and the section sub-links this probe measures.
 *
 * Waits for the strip first: `count()` answers immediately, so asking before
 * the detail has rendered reports zero.
 */
async function openBehavior(page: Page) {
  const strip = "nav.subnav[role=tablist]";
  await page.locator(strip).first().waitFor({ state: "attached" });
  await page.getByRole("tab", { name: "Behavior", exact: true }).click();
  await page.locator(".endpoint-section-nav").waitFor({ state: "attached" });
  await page.waitForLoadState("networkidle").catch(() => undefined);
}

/**
 * How many sections this endpoint has.
 *
 * The sheet's list only exists while the dialog is open, so counting the DOM
 * after picking a section finds nothing — which read as "0 sections" and
 * silently disabled every assertion keyed to the count.
 */
async function countSections(page: Page) {
  const sheet = page.locator('[data-testid="tabs-sheet-trigger"]');
  if (!(await sheet.count())) {
    return page.locator("nav.subnav[role=tablist] [role=tab]").count();
  }
  await sheet.click();
  const count = await page.locator("nav.subnav-sheet [role=tab]").count();
  await page.keyboard.press("Escape");
  await page
    .locator("nav.subnav-sheet")
    .waitFor({ state: "hidden" })
    .catch(() => undefined);
  return count;
}

async function measure(page: Page): Promise<Omit<Shot, "tabs">> {
  return page.evaluate(() => {
    const strip = document.querySelector<HTMLElement>("nav.subnav[role=tablist]");
    const nav = document.querySelector<HTMLElement>(".endpoint-section-nav");
    const active = strip?.querySelector<HTMLElement>('[role=tab][aria-selected="true"]');
    let activeTabVisible = true;
    if (strip && active) {
      const left = active.offsetLeft - strip.scrollLeft;
      activeTabVisible = left >= -1 && left + active.offsetWidth <= strip.clientWidth + 1;
    }
    const tracks = [...document.querySelectorAll<HTMLElement>(".endpoint-settings .grid-2")].map(
      (el) => getComputedStyle(el).gridTemplateColumns.split(" ").filter(Boolean).length,
    );
    return {
      hasStrip: Boolean(strip),
      hasSheetTrigger: Boolean(document.querySelector('[data-testid="tabs-sheet-trigger"]')),
      stripPosition: strip ? getComputedStyle(strip).position : "",
      stripOverflow: strip ? strip.getAttribute("data-overflow") : null,
      stripScrollable: strip ? strip.scrollWidth - strip.clientWidth > 1 : false,
      activeTabVisible,
      navDirection: nav ? getComputedStyle(nav).flexDirection : "absent",
      navPosition: nav ? getComputedStyle(nav).position : "absent",
      navScrollable: nav ? nav.scrollWidth - nav.clientWidth > 1 : false,
      sublinksShown: [
        ...document.querySelectorAll<HTMLElement>(".endpoint-section-sublink"),
      ].filter((el) => el.getClientRects().length > 0).length,
      gridTracks: tracks,
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

const browser = await chromium.launch({ channel: "chrome", headless: !values.headed });
try {
  await fetch(`${mockBase}/__sim/reset?scenario=all`, { method: "POST" });

  for (const view of [
    { name: "phone", width: 390, height: 844 },
    { name: "tablet", width: 900, height: 1000 },
    { name: "laptop", width: 1280, height: 1000 },
    { name: "desktop", width: 1440, height: 1100 },
  ]) {
    for (const workspace of WORKSPACES) {
      const page = await browser.newPage({ viewport: { width: view.width, height: view.height } });
      try {
        await page.addInitScript(
          ({ value }) => {
            localStorage.setItem(
              "ditto:console:developer:workspace:uid-pat",
              JSON.stringify(value),
            );
          },
          { value: workspace.value },
        );
        const company = (workspace.value as { companyId?: string }).companyId ?? "personal";
        await page.goto(`${appBase}/?scenario=org-owner&company=${company}`, {
          waitUntil: "domcontentloaded",
        });
        await openFirstEndpoint(page, "org-owner", company);
        await openBehavior(page);
        const shot = { ...(await measure(page)), tabs: await countSections(page) };
        measured += 1;
        const at = `${view.name} ${view.width}px · ${workspace.name} · ${shot.tabs} sections`;
        await page.screenshot({
          path: join(outDir, `${view.name}-${workspace.name}.png`),
          fullPage: true,
        });

        // The whole point of the two workspaces is the section count. If it is
        // not what this case exists to exercise, every assertion below is
        // measuring the wrong thing and saying nothing.
        if (shot.tabs !== workspace.wantSections)
          fail(`${at}: expected ${workspace.wantSections} sections in this workspace`);

        // Nothing may push the page sideways. The fade is a mask for exactly
        // this reason: an overlay element would have added width.
        if (shot.pageOverflow > 1) fail(`${at}: page overflows by ${shot.pageOverflow}px`);

        // The settings panels are the mobile layout; two columns do not fit.
        if (shot.gridTracks.length === 0) fail(`${at}: no settings grid measured`);
        for (const tracks of shot.gridTracks) {
          if (view.width <= 860 && tracks !== 1)
            fail(`${at}: settings grid kept ${tracks} columns`);
          if (view.width > 860 && tracks !== 2)
            fail(`${at}: settings grid collapsed to ${tracks} column(s)`);
        }

        // Four tabs fit every width, a 390px phone included: no sheet, and
        // no tab scrolled out of reach.
        if (!shot.hasStrip) fail(`${at}: no tab strip`);
        if (shot.hasSheetTrigger) fail(`${at}: sheet trigger for four tabs`);
        if (shot.stripScrollable) fail(`${at}: the four tabs do not fit; the strip scrolls`);

        // Sticky only on phones: a long settings column used to scroll the
        // strip away entirely.
        if (shot.hasStrip) {
          const wantSticky = view.width <= 860;
          if (wantSticky && shot.stripPosition !== "sticky")
            fail(`${at}: strip is ${shot.stripPosition}, not sticky`);
          else if (wantSticky) stickyStripsSeen += 1;
          if (!wantSticky && shot.stripPosition === "sticky")
            fail(`${at}: strip sticks on a desktop width`);

          // A fade must mark the edges that have more tabs, and only those.
          if (shot.stripScrollable && shot.stripOverflow === "none")
            fail(`${at}: strip scrolls but is marked data-overflow=none`);
          if (!shot.stripScrollable && shot.stripOverflow !== "none")
            fail(`${at}: strip fits but is marked data-overflow=${shot.stripOverflow}`);
          if (!shot.activeTabVisible) fail(`${at}: the selected tab is scrolled out of sight`);
        }

        // The section list: a sticky column beside the section on a desktop,
        // a strip above it below 1000px. The sub-links under Model & routing
        // only fit the column.
        if (shot.navDirection === "absent") fail(`${at}: no section list`);
        else if (view.width >= 1000) {
          if (shot.navDirection !== "column") fail(`${at}: section list is not a column`);
          else if (shot.navPosition !== "sticky")
            fail(`${at}: section list is ${shot.navPosition}, not sticky`);
          else columnNavsSeen += 1;
          if (shot.sublinksShown !== 2)
            fail(`${at}: ${shot.sublinksShown} section sub-links shown, want 2`);
        } else {
          if (shot.navDirection !== "row") fail(`${at}: section list is not a strip`);
          if (shot.sublinksShown !== 0)
            fail(`${at}: ${shot.sublinksShown} section sub-links squeezed into the strip`);
        }

        console.log(
          `  ${at}: strip=${shot.hasStrip} sheet=${shot.hasSheetTrigger} ` +
            `pos=${shot.stripPosition || "-"} overflow=${shot.stripOverflow ?? "-"} ` +
            `nav=${shot.navDirection}/${shot.navPosition} grid=${shot.gridTracks.join("/")}`,
        );
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
  stopAll(children);
}

// A sweep that measured nothing passes silently, so the count is asserted.
if (measured < 8) problems.push(`only ${measured} of 8 viewport/workspace pairs measured`);
if (stickyStripsSeen < 1) problems.push("no phone kept a strip, so sticky was never measured");
if (columnNavsSeen < 1)
  problems.push("no desktop showed the section column, so it was never measured");

console.log(
  `endpoint tabs geometry: ${measured} viewport/workspace pairs measured, ` +
    `${stickyStripsSeen} sticky strip(s), ${columnNavsSeen} section column(s)`,
);
if (problems.length > 0) {
  console.error("\nendpoint tabs geometry FAILED");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`endpoint tabs geometry clean · screenshots in ${outDir}`);
