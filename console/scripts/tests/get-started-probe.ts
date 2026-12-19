/**
 * Get started probe: drives the developer console's first-run setup against
 * the mock API as a fresh signup (`new-developer`) and asserts what it writes
 * to the account onboarding profile the Ditto app shares.
 *
 *   bun run test:get-started
 *   bun run test:get-started -- --headed
 *
 * It checks, in a real browser: the developer home opens on setup; first touch
 * records `referrer=developer.heyditto.ai`, `audience=developers` and the
 * allowlisted `utm_*` from the URL, and defaults the role; the credit meter and
 * GitHub reward come from the server's offer; creating an endpoint through the
 * existing dialog is recorded as a completed step; a skipped step is recorded
 * as skipped; the MCP command names the API's /mcp URL; finishing sets
 * `completedAt` and returns to the overview, and the home stays on the
 * overview after a reload. Screenshots land in .qa/get-started/.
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

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: { headed: { type: "boolean", default: false } },
  allowPositionals: true,
});

const SCENARIO = "new-developer";
const outDir = join(process.env.QA_OUTPUT_DIR ?? join(root, ".qa"), "get-started");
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

type Profile = {
  role: string;
  acquisition: Record<string, string>;
  steps: Record<string, string>;
  completedAt: string | null;
  dismissedAt: string | null;
};

/** Read the profile the way the app would, through the page's own simulator headers. */
const readProfile = (page: Page) =>
  page.evaluate(async (base) => {
    const sim = (window as unknown as { __sim: { headers: () => Record<string, string> } }).__sim;
    const response = await fetch(`${base}/api/v5/onboarding/profile`, {
      headers: sim.headers(),
      credentials: "include",
    });
    return (await response.json()) as Profile;
  }, mockBase);

/** Expand a step unless it is already the open one (the head toggles). */
async function openStep(page: Page, id: string) {
  const head = page.locator(`[data-step="${id}"] .get-started-step-head`);
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
}

const problems: string[] = [];
const check = (ok: unknown, message: string) => {
  if (!ok) problems.push(message);
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
};
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const browser = await chromium.launch({ channel: "chrome", headless: !values.headed });
try {
  await fetch(`${mockBase}/__sim/reset?scenario=${SCENARIO}`, { method: "POST" });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  await page.addInitScript(() => {
    localStorage.setItem(
      "ditto:console:developer:workspace:uid-pat",
      JSON.stringify({ kind: "personal" }),
    );
  });

  await page.goto(`${appBase}/?scenario=${SCENARIO}&utm_source=launch-post&email=x%40y.z`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByTestId("developer-get-started").waitFor({ timeout: 15_000 });
  check(true, "developer home opens on setup for a new personal account");
  await page.waitForLoadState("networkidle").catch(() => undefined);

  let profile = await readProfile(page);
  check(
    profile.acquisition.referrer === "developer.heyditto.ai" &&
      profile.acquisition.audience === "developers" &&
      profile.acquisition.utm_source === "launch-post" &&
      !("email" in profile.acquisition),
    `first touch recorded: ${JSON.stringify(profile.acquisition)}`,
  );
  check(profile.role === "developer", `role defaulted to developer (got "${profile.role}")`);
  check(
    await page.getByText("1B of 5B free tokens").isVisible(),
    "credit meter reads the server offer",
  );
  check(await page.getByText("+2B tokens").isVisible(), "GitHub reward from the catalog");
  check((await overflow(page)) <= 1, "no horizontal overflow at 1440px");
  await page.screenshot({ path: join(outDir, "get-started-desktop.png"), fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  check((await overflow(page)) <= 1, `no horizontal overflow at 390px (${await overflow(page)}px)`);
  await page.screenshot({ path: join(outDir, "get-started-mobile.png"), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1100 });

  // Step 1 through the console's existing create-endpoint dialog.
  await page.getByTestId("get-started-create-endpoint").click();
  await page.getByPlaceholder("e.g. Support bot").fill("First router");
  await page.getByTestId("create-endpoint").click();
  await page.locator('[data-step="router"][data-state="done"]').waitFor({ timeout: 10_000 });
  check(true, "creating an endpoint completes the router step");
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(300);
  profile = await readProfile(page);
  check(profile.steps.router === "completed", `steps.router recorded (${profile.steps.router})`);

  // The mock's overview reports traffic for any endpoint, so the request step
  // may already be done; open the agent step explicitly either way.
  await openStep(page, "agent");
  const command = await page.locator('[data-step="agent"] pre code').first().textContent();
  check(
    command === `claude mcp add --transport http ditto ${mockBase}/mcp`,
    `MCP command names the API's /mcp URL (${command})`,
  );
  await page.screenshot({ path: join(outDir, "get-started-agent.png"), fullPage: true });
  await page.getByTestId("get-started-skip-agent").click();
  await page.locator('[data-step="agent"][data-state="skipped"]').waitFor({ timeout: 5_000 });
  profile = await readProfile(page);
  check(profile.steps.agent === "skipped", `steps.agent skipped (${profile.steps.agent})`);

  await openStep(page, "github");
  const githubStep = page.getByTestId("get-started-github-step");
  await page
    .locator('[data-testid="get-started-github-step"][data-access="connect"]')
    .waitFor({ timeout: 5_000 })
    .catch(() => undefined);
  check(
    (await githubStep.getAttribute("data-access")) === "connect" &&
      (await page.getByTestId("get-started-github").evaluate((el) => el.tagName)) === "BUTTON",
    "GitHub connects here, without a detour through the app",
  );
  // The simulator's connect marks the account linked (the mock's auth-url),
  // with no reward on the profile: an account that connected before rewards
  // existed must still read the live state.
  await page.getByTestId("get-started-github").click();
  await page
    .locator('[data-testid="get-started-github-step"][data-access="install"]')
    .waitFor({ timeout: 5_000 });
  check(
    (await page.locator('[data-step="github"]').getAttribute("data-state")) === "open",
    "connected without Ditto Code installed is not done: the step asks for the install",
  );
  await page.getByTestId("get-started-install").click();
  // The mock, like GitHub, misses a new installation on the first read: the
  // step must keep checking instead of settling on "not installed".
  await page.getByTestId("get-started-github-verifying").waitFor({ timeout: 5_000 });
  await page.locator('[data-step="github"][data-state="done"]').waitFor({ timeout: 15_000 });
  await openStep(page, "github");
  check(
    ((await githubStep.textContent()) ?? "").includes("Ditto can read"),
    "after installing, the step reports the repositories Ditto can read without a reload",
  );
  await page.waitForLoadState("networkidle").catch(() => undefined);
  profile = await readProfile(page);
  check(profile.steps.github === "completed", `steps.github recorded (${profile.steps.github})`);

  await page.getByTestId("get-started-finish").click();
  await page.getByTestId("developer-impact").waitFor({ timeout: 10_000 });
  check(true, "finishing returns to the overview");
  profile = await readProfile(page);
  check(Boolean(profile.completedAt), "completedAt set on the shared profile");
  check(profile.steps.role === "completed", "steps.role recorded as answered");
  check(
    profile.acquisition.referrer === "developer.heyditto.ai",
    "first touch survived the later writes",
  );

  await page.goto(`${appBase}/?scenario=${SCENARIO}`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("developer-impact").waitFor({ timeout: 15_000 });
  check(
    (await page.getByTestId("developer-get-started").count()) === 0,
    "a finished profile never re-onboards",
  );
  await page.screenshot({ path: join(outDir, "after-finish-overview.png") });

  // Skip dismisses instead of completing.
  await fetch(`${mockBase}/__sim/reset?scenario=${SCENARIO}`, { method: "POST" });
  await page.goto(`${appBase}/get-started?scenario=${SCENARIO}`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByTestId("get-started-dismiss").click();
  await page.getByTestId("developer-impact").waitFor({ timeout: 10_000 });
  profile = await readProfile(page);
  check(
    Boolean(profile.dismissedAt) && !profile.completedAt,
    "Skip setup dismisses without completing",
  );
  await context.close();
} catch (error) {
  problems.push(`probe error: ${(error as Error).message}`);
} finally {
  await browser.close();
  stopAll(children);
}

console.log(`\n${problems.length ? "FAILED" : "passed"} · screenshots in ${outDir}`);
for (const problem of problems) console.log(`  - ${problem}`);
process.exit(problems.length ? 1 : 0);
