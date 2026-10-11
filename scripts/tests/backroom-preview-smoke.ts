/**
 * Prove a Backroom-only preview (`br-N`) signs in with its lane's own OAuth
 * client (DITTO-703):
 *
 *   1. production `api.heyditto.ai` publishes no preview Backroom client (404);
 *   2. the lane's discovery names exactly this lane's issuer, client and
 *      callback, and its authorize endpoint refuses any other redirect (400);
 *   3. in a browser, `staff-admin` goes through Continue with Ditto → Ditto
 *      sign-in → consent → Feature access with write controls, `staff-viewer`
 *      lands read-only, and `member` is refused;
 *   4. no browser request to the lane carries `X-Ditto-App-Key`.
 *
 * Steps whose prerequisites have not shipped (lane discovery 404, a Backroom
 * build with the old preview form, a preview proxy that drops Backroom's own
 * cookies) are reported as skipped with the reason, not failed.
 *
 * Environment: PR_NUMBER (the Backroom PR), PREVIEW_TEST_ACCOUNT_SECRET,
 * optional PR_BODY (roster override). Never prints credentials.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { type BrowserContext, chromium, type Page } from "playwright"
import {
  assertLaneDiscovery,
  assertNoBackroomSession,
  assertReadOnlyAccess,
  assertWriteAccess,
  assertWrongRedirectsRefused,
  backroomLane,
  type BackroomOAuthOutcome,
  BackroomOAuthSkip,
  checkProductionDiscoveryAbsent,
  continueWithDitto,
  type LaneTraffic,
  watchLaneTraffic,
} from "./backroomPreviewOAuth"
import {
  backroomPreviewScope,
  deriveAccounts,
  resolveRoster,
} from "../preview-test-accounts"

const pr = Number(process.env.PR_NUMBER)
const scope = backroomPreviewScope(pr)
const secret = process.env.PREVIEW_TEST_ACCOUNT_SECRET
if (!secret) throw new Error("Missing preview test secret")
const roster = resolveRoster(
  JSON.parse(
    readFileSync(
      new URL("../preview-test-accounts.backroom.json", import.meta.url),
      "utf8"
    )
  ),
  process.env.PR_BODY
)
const accounts = deriveAccounts(roster, scope, secret)
const admin = accounts.find((account) => account.backroomRole === "admin")
const viewer = accounts.find((account) => account.backroomRole === "viewer")
const member = accounts.find((account) => !account.backroomRole)
const lane = backroomLane("br", pr)
const output = "test-results/backroom-preview"
mkdirSync(output, { recursive: true })
const checks: Array<{ check: string; status: string; detail?: string }> = []
const passwords = accounts.map((account) => account.password)

function redact(text: string): string {
  return passwords.reduce(
    (out, password) =>
      password ? out.split(password).join("[password]") : out,
    text
  )
}

function finish(): void {
  writeFileSync(
    `${output}/report.json`,
    JSON.stringify({ pr, preview: lane.backroom, checks }, null, 2) + "\n"
  )
  const summary =
    "### Backroom preview QA\n" +
    checks
      .map((row) => `- ${row.check}: ${row.status} — ${row.detail ?? ""}`)
      .join("\n")
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n")
}

if (!admin && !viewer) {
  checks.push({
    check: "backroom oauth",
    status: "skipped",
    detail: "roster defines no account with a backroomRole",
  })
  finish()
  process.exit(0)
}

let stage = "production discovery"
let lastPage: Page | undefined
const traffic: LaneTraffic[] = []
const browser = await chromium.launch({ headless: true })

async function newContext(): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: "en-US",
    serviceWorkers: "block",
  })
  traffic.push(watchLaneTraffic(context, lane))
  return context
}

async function flow(
  handle: string,
  email: string,
  password: string
): Promise<{ page: Page; outcome: BackroomOAuthOutcome }> {
  const context = await newContext()
  const page = await context.newPage()
  lastPage = page
  const outcome = await continueWithDitto(page, lane, { email, password })
  await page.screenshot({ path: `${output}/${handle}.png` })
  return { page, outcome }
}

/** Consent must come from this lane's frontend, never production's app. */
function consentDetail(outcome: BackroomOAuthOutcome): string {
  if (!outcome.consentOrigin) return "no consent screen observed"
  if (outcome.consentOrigin === "https://app.heyditto.ai")
    throw new Error("Consent was served by production app.heyditto.ai")
  return "consent on " + outcome.consentOrigin
}

try {
  checks.push({ check: stage, ...(await checkProductionDiscoveryAbsent()) })

  stage = "lane discovery"
  checks.push({
    check: stage,
    status: "pass",
    detail: await assertLaneDiscovery(lane),
  })

  stage = "authorize redirect allowlist"
  checks.push({
    check: stage,
    status: "pass",
    detail: await assertWrongRedirectsRefused(lane),
  })

  if (admin) {
    stage = "staff-admin sign-in"
    const { page, outcome } = await flow(
      admin.handle,
      admin.email,
      admin.password
    )
    if (outcome.kind !== "signed-in" || outcome.path !== "/feature-flags")
      throw new Error(
        "staff-admin did not reach /feature-flags: " + JSON.stringify(outcome)
      )
    await assertWriteAccess(page)
    checks.push({
      check: stage,
      status: "pass",
      detail: `${admin.handle}: Continue with Ditto → ${consentDetail(outcome)} → Feature access with write controls`,
    })
    await page.context().close()
  } else {
    checks.push({
      check: "staff-admin sign-in",
      status: "skipped",
      detail: "roster has no backroomRole admin",
    })
  }

  if (viewer) {
    stage = "staff-viewer sign-in"
    const { page, outcome } = await flow(
      viewer.handle,
      viewer.email,
      viewer.password
    )
    if (outcome.kind !== "signed-in" || outcome.path !== "/feature-flags")
      throw new Error(
        "staff-viewer did not reach /feature-flags: " + JSON.stringify(outcome)
      )
    await assertReadOnlyAccess(page)
    checks.push({
      check: stage,
      status: "pass",
      detail: `${viewer.handle}: ${consentDetail(outcome)} → Feature access, read-only`,
    })
    await page.context().close()
  } else {
    checks.push({
      check: "staff-viewer sign-in",
      status: "skipped",
      detail: "roster has no backroomRole viewer",
    })
  }

  if (member) {
    stage = "member refusal"
    const { page, outcome } = await flow(
      member.handle,
      member.email,
      member.password
    )
    if (outcome.kind !== "refused")
      throw new Error(
        "member account was admitted to Backroom at " + outcome.path
      )
    await assertNoBackroomSession(page, lane)
    checks.push({
      check: stage,
      status: "pass",
      detail: `${member.handle} refused at ${outcome.at} (${outcome.detail.slice(0, 160)}); /feature-flags still requires sign-in`,
    })
    await page.context().close()
  } else {
    checks.push({
      check: "member refusal",
      status: "skipped",
      detail: "roster has no account without a backroomRole",
    })
  }

  stage = "no app key on lane requests"
  const requests = traffic.reduce((sum, row) => sum + row.requests, 0)
  const withAppKey = traffic.flatMap((row) => row.withAppKey)
  const backroomAPICalls = traffic.flatMap((row) => row.backroomAPICalls)
  if (withAppKey.length)
    throw new Error(
      "X-Ditto-App-Key sent to the lane: " + withAppKey.join(", ")
    )
  if (backroomAPICalls.length)
    throw new Error(
      "Backroom pages called an API from the browser: " +
        [...new Set(backroomAPICalls)].join(", ")
    )
  checks.push({
    check: stage,
    status: "pass",
    detail: `${requests} browser requests to ${lane.api}, none with X-Ditto-App-Key; Backroom's server-side calls are not observable here, but the lane refuses the preview client combined with an app key, so the admitted staff sessions above imply none was sent`,
  })
} catch (error) {
  if (error instanceof BackroomOAuthSkip) {
    checks.push({ check: stage, status: "skipped", detail: error.message })
  } else {
    const alerts = await lastPage
      ?.locator('[role="alert"]')
      .allTextContents()
      .catch(() => [] as string[])
    checks.push({
      check: stage,
      status: "fail",
      detail: redact(
        (error instanceof Error ? error.message : String(error)).split(
          "\n"
        )[0] +
          "; page " +
          (lastPage?.url() ?? "n/a") +
          "; alerts " +
          JSON.stringify(alerts ?? [])
      ),
    })
    await lastPage
      ?.screenshot({
        path: `${output}/failure.png`,
        mask: [lastPage.locator('input[type="password"]')],
      })
      .catch(() => {})
    process.exitCode = 1
  }
} finally {
  await browser.close()
  finish()
}
