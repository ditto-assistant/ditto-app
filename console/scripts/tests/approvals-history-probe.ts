/**
 * Exercise the approvals history, approval links and "Always allow" in real
 * Chrome against the simulator's UI and mock API.
 *
 * What it proves, each asserted rather than eyeballed:
 *   - approving a call moves it out of Pending and KEEPS it in History, with the
 *     JSON the tool returned (the reported bug: it vanished);
 *   - "Always approve" sends `{always: true}` and only after a confirm;
 *   - server-side filters narrow the history;
 *   - an approval link opens a held call, an already-settled one (with its
 *     result) and shows an error for a call the viewer cannot see;
 *   - "Approve all" / "Deny all" decide a whole group of same-tool calls with
 *     one batch request, after a confirm for Approve all (DITTO-254);
 *   - nothing overflows a phone-width viewport, even with an expanded result.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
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

const mockBase = `http://localhost:${SIM_TEST_PORTS.mock}`;
const appBase = `http://localhost:${SIM_TEST_PORTS.platform}`;
const outDir = join(root, ".qa", "approvals-history");
mkdirSync(outDir, { recursive: true });

const children: Child[] = [];
onExit(children);
children.push(startMock({ port: SIM_TEST_PORTS.mock, quiet: true }));
await waitFor(`${mockBase}/__sim/scenarios`);
children.push(
  startApp({ app: "platform", port: SIM_TEST_PORTS.platform, apiBase: mockBase, quiet: true }),
);
await waitFor(`${appBase}/`);

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const pendingTitles = (page: Page) =>
  page.locator('[data-testid="approvals-list"] .approval-row strong').allTextContents();
const historyTitles = (page: Page) =>
  page.locator('[data-testid="history-row"] summary strong').allTextContents();

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await fetch(`${mockBase}/__sim/reset?scenario=org-owner`, { method: "POST" });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));

  // The first navigation compiles the simulator on cold shared builders.
  await page.goto(`${appBase}/approvals?scenario=org-owner`, {
    waitUntil: "domcontentloaded",
    timeout: 150_000,
  });
  await page.locator('[data-testid="history-row"]').first().waitFor();

  // History lists every state, not just what is waiting.
  const all = await historyTitles(page);
  for (const title of ["Create issue", "List issues", "Delete branch", "Create comment"]) {
    assert(all.includes(title), `history is missing "${title}": ${all.join(", ")}`);
  }

  // Allow: out of Pending, still in History, result readable.
  assert((await pendingTitles(page)).includes("Delete issue"), "fixture: Delete issue is pending");
  const deleteIssue = page.locator(".approval-row", { hasText: "Delete issue" });
  await deleteIssue.getByRole("button", { name: "Approve once", exact: true }).click();
  await page.getByRole("button", { name: "Run it" }).click();
  await page.getByText("Delete issue ran").waitFor();
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll('[data-testid="approvals-list"] .approval-row strong')].some(
        (el) => el.textContent === "Delete issue",
      ),
  );
  const settled = page.locator('[data-testid="history-row"]', { hasText: "Delete issue" }).first();
  await settled.locator("summary").click();
  const settledText = await settled.innerText();
  assert(/approved/.test(settledText), `approved call should say approved: ${settledText}`);
  assert(/"key": "ENG-/.test(settledText), `the tool's JSON result must be shown: ${settledText}`);
  await page.screenshot({ path: join(outDir, "desktop-after-allow.png"), fullPage: true });

  // Always allow: nothing is sent until the confirm, then {always:true}.
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/approve")) requests.push(request.postData() ?? "");
  });
  const deploy = page.locator(".approval-row", { hasText: "Deploy service" });
  await deploy.getByRole("button", { name: "Always approve" }).click();
  await page.getByText(/even with different arguments/).waitFor();
  assert(requests.length === 0, "always-allow must wait for the confirmation");
  await page.getByRole("button", { name: "Confirm always approve", exact: true }).click();
  await page.getByText(/will run without asking/).waitFor();
  assert(requests.length === 1 && JSON.parse(requests[0]!).always === true, `body: ${requests}`);

  // Approve all / Deny all (DITTO-254): three jira__edit_issue calls from one
  // session, across two scripts, are one group with one batch request.
  const batchBodies: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/tool-approvals/decide"))
      batchBodies.push(request.postData() ?? "");
  });
  const jiraGroup = page.locator('[data-testid="approval-group"]', {
    hasText: "3 calls to Jira: edit issue",
  });
  await jiraGroup.waitFor();
  assert(
    (await jiraGroup.locator(".approval-row").count()) === 3,
    "the three Jira edits should share one group",
  );
  await jiraGroup.getByRole("button", { name: "Approve all 3" }).click();
  await page.getByText(/Run all 3 Jira: edit issue calls\?/).waitFor();
  assert(batchBodies.length === 0, "Approve all must wait for the confirmation");
  await page.getByRole("button", { name: "Run all 3" }).click();
  await page.getByText("3 Jira: edit issue calls ran").waitFor();
  assert(batchBodies.length === 1, `one batch request, got ${batchBodies.length}`);
  const batch = JSON.parse(batchBodies[0]!) as { ids: string[]; decision: string };
  assert(
    batch.decision === "approve" &&
      [...batch.ids].sort().join() === "approval-jira-1,approval-jira-2,approval-jira-3",
    `batch body: ${batchBodies[0]}`,
  );
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll('[data-testid="approval-group"]')].some((el) =>
        el.textContent?.includes("Jira: edit issue"),
      ),
  );

  // Filters are server-side.
  await page.getByRole("button", { name: "Declined" }).click();
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="history-row"]').length === 1,
  );
  assert((await historyTitles(page)).join() === "Delete branch", "declined filter");
  await page.getByRole("button", { name: "Auto-ran" }).click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[data-testid="history-row"] summary strong')].some(
      (el) => el.textContent === "List issues",
    ),
  );
  const auto = await historyTitles(page);
  assert(
    auto.includes("List issues") &&
      auto.includes("Create comment") &&
      !auto.includes("Delete branch"),
    `auto-ran filter: ${auto.join(", ")}`,
  );

  // Approval links: held, settled, and unavailable.
  await page.goto(`${appBase}/approvals?scenario=org-owner&id=history-approved`, {
    waitUntil: "domcontentloaded",
  });
  const link = page.locator('[data-testid="approval-link"]');
  await link.waitFor();
  const linkText = await link.innerText();
  assert(/ENG-412/.test(linkText) && /approved/.test(linkText), `settled link: ${linkText}`);
  assert(
    (await link.getByRole("button", { name: "Approve once", exact: true }).count()) === 0,
    "a settled call must not offer Allow",
  );

  await page.goto(`${appBase}/approvals?scenario=org-owner&id=does-not-exist`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByText("Couldn’t open this approval").waitFor({ timeout: 20_000 });

  // Simulate an approval held by the other signed-in account. A switch
  // must refetch this ID, without navigating home or submitting a decision.
  let switched = false;
  page.on("response", (response) => {
    if (response.url().endsWith("/auth/session/switch") && response.status() === 204)
      switched = true;
  });
  await page.route("**/tool-approvals/history-approved", async (route) => {
    if (switched) return route.continue();
    await route.fulfill({ status: 404, json: { message: "tool approval not found" } });
  });
  await page.goto(`${appBase}/approvals?scenario=org-owner&id=history-approved`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByRole("button", { name: /^Switch to pat\.lee@/ }).click();
  await link
    .getByText(/ENG-412/)
    .first()
    .waitFor();
  assert(
    switched && new URL(page.url()).searchParams.get("id") === "history-approved",
    "account recovery lost the original approval",
  );

  // Deny all, at phone width: no confirmation (nothing runs), one batch, and
  // the group heading wraps instead of widening the page.
  await fetch(`${mockBase}/__sim/reset?scenario=org-owner`, { method: "POST" });
  const phoneQueue = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  phoneQueue.on("pageerror", (error) => failures.push(error.message));
  const denyBodies: string[] = [];
  phoneQueue.on("request", (request) => {
    if (request.url().endsWith("/tool-approvals/decide")) denyBodies.push(request.postData() ?? "");
  });
  await phoneQueue.goto(`${appBase}/approvals?scenario=org-owner`, {
    waitUntil: "domcontentloaded",
  });
  const phoneGroup = phoneQueue.locator('[data-testid="approval-group"]', {
    hasText: "3 calls to Jira: edit issue",
  });
  await phoneGroup.waitFor();
  const queueGeometry = await phoneQueue.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  assert(
    queueGeometry.scroll <= queueGeometry.client,
    `horizontal overflow in the grouped queue at 390px: ${JSON.stringify(queueGeometry)}`,
  );
  await phoneQueue.screenshot({ path: join(outDir, "mobile-grouped-queue.png"), fullPage: true });
  await phoneGroup.getByRole("button", { name: "Deny all 3" }).click();
  await phoneQueue.getByText("3 Jira: edit issue calls were not run").waitFor();
  assert(
    denyBodies.length === 1 &&
      (JSON.parse(denyBodies[0]!) as { decision: string }).decision === "reject",
    `deny batch: ${denyBodies.join(" | ")}`,
  );
  await phoneQueue.close();

  // Phone width, with a result expanded.
  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  phone.on("pageerror", (error) => failures.push(error.message));
  await phone.goto(`${appBase}/approvals?scenario=org-owner&id=history-approved`, {
    waitUntil: "domcontentloaded",
  });
  await phone.locator('[data-testid="history-row"]').first().waitFor();
  await phone.locator('[data-testid="history-row"] summary').first().click();
  const geometry = await phone.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  assert(
    geometry.scroll <= geometry.client,
    `horizontal overflow at 390px: ${JSON.stringify(geometry)}`,
  );
  await phone.screenshot({ path: join(outDir, "mobile-link-and-history.png"), fullPage: true });

  assert(failures.length === 0, `page errors: ${failures.join("; ")}`);
  console.log("Approvals history browser probe passed");
} finally {
  await browser.close();
  stopAll(children);
}
