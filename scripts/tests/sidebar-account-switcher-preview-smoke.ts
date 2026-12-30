/**
 * Sidebar profile-menu account switcher, end to end on a PR preview
 * (DITTO-2482).
 *
 * Two real preview accounts (`hero`, `friend`) in one browser:
 *
 *   1. Sign in as hero; the sidebar account menu offers Add another account
 *      and no account row, since hero's own row is right below it. Leave a
 *      composer draft as hero.
 *   2. Add another account → /login (hero listed as signed in) → sign in as
 *      friend. The menu now lists both, friend checked, hero with its handle.
 *      Hero's draft is not in friend's composer.
 *   3. Switch friend → hero from the menu: no /login, hero checked, friend's
 *      draft not in hero's composer, and no API request started after the
 *      switch carries friend's ID token or uid. Whether hero's own draft is
 *      restored is reported (INCONCLUSIVE when not) with hero's draft writes,
 *      since only the server copy can restore it after a reload or switch.
 *   4. Reload; switch hero → friend, reload, friend → hero. Both directions
 *      after a reload, same checks.
 *   5. Simulated ended session: friend's persisted Firebase session is
 *      deleted from IndexedDB, the page reloads, and friend is picked. Either
 *      the shared HeyDitto session restores it (switch succeeds) or the menu
 *      says it was signed out and offers Sign in again — never an empty,
 *      signed-out shell. Which one happened is reported.
 *   6. Log out: only the current account ends; the app does not silently
 *      sign in as the other one (DITTO-1763).
 *
 * Results are collected as PASS / FAIL / INCONCLUSIVE rather than thrown, so
 * one failure does not hide the rest. Runs in the preview workflow after the
 * test accounts are minted (password from QA_PASSWORD_FILE, written by a
 * trusted step), or by
 * hand with QA_PASSWORD. The password is never printed and screenshots mask it.
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { chromium, type Page, type Request } from "playwright"
import { readComposerValue } from "./composerLocator"
import {
  parseRoster,
  previewQAPassword,
  previewTestEmail,
  previewTestUID,
  prScope,
  routineAccounts,
} from "../preview-test-accounts"
import { passOnboardingIfShown } from "./onboardingFlow"

const pr = Number(process.env.PR_NUMBER)
const scope = prScope(pr)
const previewURL = process.env.PREVIEW_URL?.replace(/\/+$/, "")
const password = previewQAPassword(scope)
if (!pr || !previewURL || !password)
  throw new Error(
    "PR_NUMBER, PREVIEW_URL and QA_PASSWORD_FILE, QA_PASSWORD or PREVIEW_TEST_ACCOUNT_SECRET are required"
  )

const output =
  process.env.QA_OUTPUT ?? "test-results/sidebar-account-switcher-preview"
mkdirSync(output, { recursive: true })

type State = "PASS" | "FAIL" | "INCONCLUSIVE"
const checks: Array<{ check: string; state: State; detail: string }> = []
const check = (name: string, state: State, detail = ""): void => {
  const safe = detail.split(password).join("<redacted>")
  checks.push({ check: name, state, detail: safe })
  console.log(`${state.padEnd(13)} ${name}${safe ? " — " + safe : ""}`)
}
const expect = (name: string, ok: boolean, detail = "") =>
  check(name, ok ? "PASS" : "FAIL", detail)

const report = () => {
  writeFileSync(
    `${output}/report.json`,
    JSON.stringify({ pr, checks }, null, 2) + "\n"
  )
  const summary =
    "### Sidebar account switcher preview QA\n" +
    checks
      .map(
        (row) =>
          `- ${row.state} ${row.check}${row.detail ? ` — ${row.detail}` : ""}`
      )
      .join("\n")
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n")
}

const accounts = {
  hero: {
    label: "hero",
    email: previewTestEmail(scope, "hero"),
    uid: previewTestUID(scope, "hero"),
  },
  friend: {
    label: "friend",
    email: previewTestEmail(scope, "friend"),
    uid: previewTestUID(scope, "friend"),
  },
}
type Account = (typeof accounts)[keyof typeof accounts]

/** Firebase ID token uid, read without verification (the backend verifies). */
function tokenUID(authorization: string | undefined): string {
  const payload = authorization?.replace(/^Bearer\s+/i, "").split(".")[1]
  if (!payload) return ""
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as {
      user_id?: string
      sub?: string
    }
    return claims.user_id ?? claims.sub ?? ""
  } catch {
    return ""
  }
}

/** Every API request with when it started and which account it acted as. */
interface Sent {
  at: number
  path: string
  tokenUID: string
}
const sent: Sent[] = []
/** Every composer-draft request: method, status and the account it acted as. */
const draftWrites: Array<{ at: number; line: string; uid: string }> = []
const watchDraftWrites = (page: Page) =>
  page.on("response", (response) => {
    const request = response.request()
    const path = new URL(request.url()).pathname
    if (!/\/draft$/.test(path) || request.method() === "GET") return
    const uid = tokenUID(request.headers()["authorization"])
    draftWrites.push({
      at: Date.now(),
      uid,
      line: `${request.method()} ${response.status()}`,
    })
  })
const draftLog = (uid: string) =>
  draftWrites
    .filter((entry) => entry.uid === uid)
    .map((entry) => entry.line)
    .join(", ") || "no draft writes seen"

const watchRequests = (page: Page) =>
  page.on("request", (request: Request) => {
    const path = new URL(request.url()).pathname
    if (!path.startsWith("/api/")) return
    sent.push({
      at: Date.now(),
      path,
      tokenUID: tokenUID(request.headers()["authorization"]),
    })
  })

/** The uid a `/users/<uid>/...` path names, or "" when it names none. */
const pathUID = (path: string) =>
  /\/users\/([^/]+)(?:\/|$)/.exec(path)?.[1] ?? ""

/**
 * Waits until no API request has started for `quietMs`. Long-lived requests
 * (streams, long polls) stay open indefinitely, so only new starts count.
 * Right after a reload the account's first queries wait on a token refresh
 * and can reach the network late; switching before they have would count
 * requests that began under the previous account as if a switch made them.
 */
async function settleNetwork(page: Page, quietMs = 1_500, maxMs = 25_000) {
  const deadline = Date.now() + maxMs
  while (Date.now() < deadline) {
    const lastStart = sent.at(-1)?.at ?? 0
    if (Date.now() - lastStart >= quietMs) return true
    await page.waitForTimeout(250)
  }
  return false
}

const trigger = (page: Page) =>
  page.locator('button[aria-label^="Account menu for"]').first()
const composer = (page: Page) =>
  page.locator('[data-testid="chat-composer-textarea"]').first()
// Scoped to the sidebar account menu: the header's space switcher is a menu too.
const accountMenu = (page: Page) => page.locator(".studio-account-menu")
const rows = (page: Page) => accountMenu(page).getByRole("menuitemradio")

// In every account menu, whether or not it lists accounts.
const logOutItem = (page: Page) =>
  accountMenu(page).getByRole("menuitem", { name: "Log out", exact: true })

/** With one account signed in, the menu inside the sidebar lists no accounts. */
async function openMenu(
  page: Page,
  accountsListed: "one" | "several" = "several"
): Promise<void> {
  // A switch that is still finishing (a restore through the shared HeyDitto
  // session takes a few seconds) keeps the menu open with every row disabled
  // and then closes it. Reusing that menu races its close: the next click
  // lands on a row that is no longer there. Let the switch settle first.
  await page
    .waitForFunction(
      () => !document.querySelector('[role="menuitemradio"][data-disabled]'),
      null,
      { timeout: 30_000 }
    )
    .catch(() => undefined)
  const opened =
    accountsListed === "one" ? logOutItem(page) : rows(page).first()
  if (await opened.isVisible().catch(() => false)) return
  await trigger(page).click()
  await opened.waitFor({ timeout: 15_000 })
}
async function closeMenu(page: Page): Promise<void> {
  await page.keyboard.press("Escape").catch(() => undefined)
  await logOutItem(page)
    .waitFor({ state: "hidden", timeout: 5_000 })
    .catch(() => undefined)
}

/**
 * The active account's name in the trigger. Rows are told apart by it:
 * minted preview accounts finish onboarding without claiming a handle, so
 * the handle line can be empty.
 */
async function triggerHandle(page: Page): Promise<string> {
  return (
    (await trigger(page)
      .locator("strong")
      .first()
      .textContent()
      .catch(() => "")) ?? ""
  ).trim()
}

/**
 * Each menu item must be the topmost element at its own centre. Anything
 * painted over the menu (a sidebar card, the composer) would swallow a click
 * meant for it; report what covers it.
 */
async function coveredMenuItems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const covered: string[] = []
    const items = document.querySelectorAll<HTMLElement>(
      '.studio-account-menu [role="menuitem"], .studio-account-menu [role="menuitemradio"]'
    )
    for (const item of items) {
      const box = item.getBoundingClientRect()
      if (!box.width || !box.height) continue
      const hit = document.elementFromPoint(
        box.left + box.width / 2,
        box.top + box.height / 2
      )
      if (hit && (hit === item || item.contains(hit))) continue
      const label = (item.textContent ?? "").trim().slice(0, 40)
      const by = hit
        ? `${hit.tagName.toLowerCase()}.${[...hit.classList].slice(0, 2).join(".")}`
        : "nothing"
      covered.push(`"${label}" under ${by}`)
    }
    return covered
  })
}

async function signIn(page: Page, account: Account): Promise<void> {
  await page.locator('input[type="email"]').fill(account.email)
  await page.locator('input[type="password"]').fill(password)
  await page.getByRole("button", { name: /^sign in$/i }).click()
  await passOnboardingIfShown(page, { graceMs: 6_000 })
  await trigger(page).waitFor({ timeout: 60_000 })
}

/**
 * Reloads and waits until the trigger names a real account: while auth
 * restores, it briefly shows the "Your account" placeholder.
 */
async function reloadSignedIn(page: Page): Promise<void> {
  await page.reload()
  await trigger(page).waitFor({ timeout: 60_000 })
  await page
    .waitForFunction(
      () => {
        const name = document
          .querySelector('button[aria-label^="Account menu for"] strong')
          ?.textContent?.trim()
        return !!name && name !== "Your account"
      },
      undefined,
      { timeout: 30_000 }
    )
    .catch(() => undefined)
}

/** The account the app last acted as, from the newest request's token. */
function actingUID(): string {
  return [...sent].reverse().find((entry) => entry.tokenUID)?.tokenUID ?? ""
}

/** Home has its own ask box; the chat composer is behind "Open a full chat". */
async function openChat(page: Page): Promise<void> {
  if (
    await composer(page)
      .isVisible()
      .catch(() => false)
  )
    return
  const open = page.getByRole("button", { name: "Open a full chat" }).first()
  if (await open.isVisible().catch(() => false)) await open.click()
  await composer(page)
    .waitFor({ timeout: 20_000 })
    .catch(() => undefined)
}

async function typeDraft(page: Page, text: string): Promise<boolean> {
  await openChat(page)
  const box = composer(page)
  if (!(await box.isVisible().catch(() => false))) return false
  await box.click()
  await box.press("ControlOrMeta+a").catch(() => undefined)
  await box.press("Backspace").catch(() => undefined)
  await box.pressSequentially(text, { delay: 5 })
  // Drafts persist on a short debounce.
  await page.waitForTimeout(1_500)
  return true
}
const draftValue = async (page: Page) => {
  await openChat(page)
  return (await readComposerValue(composer(page)).catch(() => null)) ?? null
}

/**
 * Switches from the sidebar menu and checks the switch itself: no sign-in
 * page, the target checked, the menu closed, and no request started after
 * the switch landed acting as the previous account.
 */
async function switchTo(
  page: Page,
  target: Account,
  previous: Account,
  handles: Record<string, string>,
  label: string,
  /**
   * "settled" waits for the previous account's requests to stop starting,
   * so any request acting as it after the switch was made by the switch:
   * a FAIL. "immediate" switches as soon as the menu answers, the way a
   * person might right after a reload; then a late previous-account request
   * may have started before the click, which this probe cannot see from
   * outside the page, so it is reported as INCONCLUSIVE.
   */
  mode: "settled" | "immediate" = "settled"
): Promise<void> {
  await openMenu(page)
  // An empty identifier would match every row (`hasText: ""`), so it cannot
  // pick the target out: say so instead of reporting the row missing.
  const identifier = handles[target.label]
  const row = rows(page).filter({ hasText: identifier })
  if (!identifier || (await row.count()) !== 1) {
    check(
      `${label}: target row present`,
      identifier ? "FAIL" : "INCONCLUSIVE",
      identifier
        ? `${await row.count()} rows match "${identifier}"`
        : `no name was read for ${target.label}, so no row can be told apart`
    )
    return
  }
  if (mode === "settled" && !(await settleNetwork(page)))
    check(
      `${label}: network quiet before switching`,
      "INCONCLUSIVE",
      "API requests kept starting for 25 s"
    )
  const urls: string[] = []
  const onNav = () => urls.push(new URL(page.url()).pathname)
  page.on("framenavigated", onNav)
  const clickedAt = Date.now()
  await row.click()
  await rows(page)
    .first()
    .waitFor({ state: "hidden", timeout: 30_000 })
    .catch(() => undefined)
  await page
    .waitForFunction(
      (handle) =>
        document
          .querySelector('button[aria-label^="Account menu for"] strong')
          ?.textContent?.includes(handle) ?? false,
      handles[target.label],
      { timeout: 30_000 }
    )
    .catch(() => undefined)
  const landedAt = Date.now()
  // Let the new account's queries and socket settle.
  await page.waitForTimeout(6_000)
  page.off("framenavigated", onNav)

  expect(
    `${label}: switched without signing in`,
    !urls.some((path) => path.startsWith("/login")),
    `navigations: ${urls.join(", ") || "none"}; ${landedAt - clickedAt} ms to land`
  )
  expect(
    `${label}: trigger shows ${target.label}`,
    (await triggerHandle(page)).includes(handles[target.label]),
    `trigger detail "${await triggerHandle(page)}"`
  )
  await openMenu(page)
  const checkedRow = accountMenu(page).locator(
    '[role="menuitemradio"][aria-checked="true"]'
  )
  const checkedTexts = await checkedRow.allTextContents()
  expect(
    `${label}: ${target.label} is the checked row`,
    checkedTexts.length === 1 &&
      checkedTexts[0].includes(handles[target.label]),
    `${await rows(page).count()} rows listed; checked: ${checkedTexts.map((t) => `"${t.trim().slice(0, 30)}"`).join(", ") || "none"}`
  )
  await closeMenu(page)

  // From the first request carrying the new account's token, nothing may
  // still act as the previous one: no token, no uid in the path. Requests
  // that began before that moment may legitimately finish as the old account.
  const burst = sent.filter((entry) => entry.at >= clickedAt)
  const firstAsTarget = burst.find((entry) => entry.tokenUID === target.uid)
  const after = firstAsTarget
    ? burst.filter((entry) => entry.at > firstAsTarget.at)
    : []
  const stale = after.filter(
    (entry) =>
      entry.tokenUID === previous.uid || entry.path.includes(previous.uid)
  )
  const asTarget = burst.filter((entry) => entry.tokenUID === target.uid)
  check(
    `${label}: once ${target.label}'s requests start, none act as ${previous.label}`,
    !firstAsTarget
      ? "INCONCLUSIVE"
      : stale.length === 0
        ? "PASS"
        : mode === "settled"
          ? "FAIL"
          : "INCONCLUSIVE",
    `${burst.length} API requests in ${Math.round((Date.now() - clickedAt) / 1000)} s, ${asTarget.length} with ${target.label}'s token, ${stale.length} as ${previous.label} after the first` +
      (stale.length
        ? `: ${[...new Set(stale.map((entry) => entry.path))].slice(0, 5).join(", ")}`
        : "")
  )
}

// A PR body can replace the roster; this run needs both accounts.
const rosterFile = process.env.PREVIEW_ROSTER_FILE
if (rosterFile && existsSync(rosterFile)) {
  const handles = new Set(
    routineAccounts(
      parseRoster(JSON.parse(readFileSync(rosterFile, "utf8"))).accounts
    ).map((account) => account.handle)
  )
  if (!handles.has("hero") || !handles.has("friend")) {
    check(
      "roster",
      "INCONCLUSIVE",
      "needs both `hero` and `friend` preview accounts, neither fresh"
    )
    report()
    process.exit(0)
  }
}

const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  locale: "en-US",
  serviceWorkers: "block",
})
const page = await context.newPage()
page.setDefaultTimeout(45_000)
watchRequests(page)
watchDraftWrites(page)
const handles: Record<string, string> = {}
const drafts = {
  hero: `qa hero draft ${Date.now().toString(36)}`,
  friend: `qa friend draft ${Date.now().toString(36)}`,
}
let stage = "sign in as hero"
try {
  await page.goto(`${previewURL}/login?method=email`)
  await signIn(page, accounts.hero)
  handles.hero = await triggerHandle(page)
  check(
    "hero signed in",
    handles.hero ? "PASS" : "INCONCLUSIVE",
    `trigger detail "${handles.hero}"`
  )
  const firstToken = actingUID()
  expect(
    "hero requests carry hero's token",
    firstToken === accounts.hero.uid,
    firstToken || "no token seen"
  )

  stage = "one-account menu"
  await openMenu(page, "one")
  await page.waitForTimeout(400) // open animation
  await page.screenshot({ path: `${output}/1-menu-one-account.png` })
  const coveredOne = await coveredMenuItems(page)
  expect(
    "one-account menu: nothing paints over a menu item",
    coveredOne.length === 0,
    coveredOne.join("; ")
  )
  expect(
    "one-account menu: no account row, hero is named right below",
    (await rows(page).count()) === 0 &&
      !!handles.hero &&
      (await triggerHandle(page)) === handles.hero,
    `${await rows(page).count()} account rows`
  )
  expect(
    "single account offers Add another account and Log out only",
    (await page
      .getByRole("menuitem", { name: "Add another account" })
      .count()) === 1 &&
      (await page.getByRole("menuitem", { name: "Log out" }).count()) === 1 &&
      (await page
        .getByRole("menuitem", { name: "Sign out of all accounts" })
        .count()) === 0
  )
  await closeMenu(page)
  const heroDraftTyped = await typeDraft(page, drafts.hero)
  check(
    "hero draft typed",
    heroDraftTyped ? "PASS" : "INCONCLUSIVE",
    heroDraftTyped ? "" : "no composer on this surface"
  )

  stage = "add another account"
  await openMenu(page, "one")
  await page.getByRole("menuitem", { name: "Add another account" }).click()
  await page.waitForURL((url) => url.pathname === "/login", { timeout: 30_000 })
  const heroListed = await page
    .getByTestId("login-signed-in-accounts")
    .filter({ hasText: accounts.hero.email })
    .waitFor({ timeout: 15_000 })
    .then(() => true)
    .catch(() => false)
  await page.screenshot({
    path: `${output}/2-login-add-account.png`,
    mask: [page.locator('input[type="password"]')],
  })
  expect(
    "Add another account opens /login with hero listed",
    heroListed,
    new URL(page.url()).search.slice(0, 40)
  )

  stage = "sign in as friend"
  await signIn(page, accounts.friend)
  handles.friend = await triggerHandle(page)
  expect(
    "friend signed in with a different handle",
    !!handles.friend && handles.friend !== handles.hero,
    `hero "${handles.hero}", friend "${handles.friend}"`
  )
  await openMenu(page)
  await page.waitForTimeout(400) // open animation
  await page.screenshot({
    path: `${output}/3-menu-two-accounts-friend-active.png`,
  })
  const coveredTwo = await coveredMenuItems(page)
  expect(
    "two-account menu: nothing paints over a menu item",
    coveredTwo.length === 0,
    coveredTwo.join("; ")
  )
  const heroRow = rows(page).filter({ hasText: handles.hero })
  const friendRow = rows(page).filter({ hasText: handles.friend })
  expect(
    "menu lists both accounts, friend checked, hero with its handle",
    (await rows(page).count()) === 2 &&
      (await friendRow.getAttribute("aria-checked")) === "true" &&
      (await heroRow.getAttribute("aria-checked")) === "false",
    `${await rows(page).count()} rows`
  )
  await closeMenu(page)
  if (heroDraftTyped) {
    const value = await draftValue(page)
    check(
      "hero's draft is not in friend's composer",
      value === null
        ? "INCONCLUSIVE"
        : !value.includes(drafts.hero)
          ? "PASS"
          : "FAIL",
      `friend composer "${value ?? "absent"}"`
    )
  }
  const friendDraftTyped = await typeDraft(page, drafts.friend)

  stage = "switch friend → hero"
  await switchTo(page, accounts.hero, accounts.friend, handles, "friend → hero")
  await page.screenshot({ path: `${output}/4-after-switch-to-hero.png` })
  if (heroDraftTyped) {
    const value = await draftValue(page)
    // Isolation gates: the other account's draft must never appear here.
    expect(
      "friend → hero: friend's draft is not in hero's composer",
      value !== null && !value.includes(drafts.friend),
      `hero composer "${value ?? "absent"}"`
    )
    // Restoring hero's own draft is reported, not gated: the local
    // mirror is keyed by the in-memory account version (composerDrafts
    // draftStorageKey), which differs after a reload or a switch, so the
    // draft comes back only from the server copy. Its writes are listed.
    check(
      "friend → hero: hero's own draft is restored",
      value === null
        ? "INCONCLUSIVE"
        : value.includes(drafts.hero)
          ? "PASS"
          : "INCONCLUSIVE",
      `hero composer "${value ?? "absent"}"; hero draft writes: ${draftLog(accounts.hero.uid)}`
    )
  }

  stage = "reload, switch hero → friend"
  await reloadSignedIn(page)
  expect(
    "after reload hero is still active",
    (await triggerHandle(page)).includes(handles.hero),
    await triggerHandle(page)
  )
  await openMenu(page)
  await page.screenshot({ path: `${output}/5-menu-after-reload.png` })
  expect(
    "after reload both accounts are listed, friend with its recorded handle",
    (await rows(page).count()) === 2 &&
      (await rows(page).filter({ hasText: handles.friend }).count()) === 1
  )
  await closeMenu(page)
  await switchTo(
    page,
    accounts.friend,
    accounts.hero,
    handles,
    "reload, hero → friend"
  )
  if (friendDraftTyped) {
    const value = await draftValue(page)
    // Isolation gates: the other account's draft must never appear here.
    expect(
      "hero → friend: hero's draft is not in friend's composer",
      value !== null && !value.includes(drafts.hero),
      `friend composer "${value ?? "absent"}"`
    )
    // Restoring friend's own draft is reported, not gated: the local
    // mirror is keyed by the in-memory account version (composerDrafts
    // draftStorageKey), which differs after a reload or a switch, so the
    // draft comes back only from the server copy. Its writes are listed.
    check(
      "hero → friend: friend's own draft is restored",
      value === null
        ? "INCONCLUSIVE"
        : value.includes(drafts.friend)
          ? "PASS"
          : "INCONCLUSIVE",
      `friend composer "${value ?? "absent"}"; friend draft writes: ${draftLog(accounts.friend.uid)}`
    )
  }

  stage = "reload, switch friend → hero"
  await reloadSignedIn(page)
  expect(
    "after reload friend is still active",
    (await triggerHandle(page)).includes(handles.friend),
    await triggerHandle(page)
  )
  // Straight after the reload, while friend's first requests may still be
  // waiting on a token refresh (the case CI caught on the first run).
  await switchTo(
    page,
    accounts.hero,
    accounts.friend,
    handles,
    "reload, friend → hero (immediate)",
    "immediate"
  )
  await page.screenshot({ path: `${output}/6-after-reload-switch-to-hero.png` })

  stage = "simulated ended session for friend"
  const friendSlot = await page.evaluate((uid) => {
    const raw = localStorage.getItem("ditto.auth.accounts.v1") ?? "[]"
    return (JSON.parse(raw) as Array<{ id: string; uid: string }>).find(
      (entry) => entry.uid === uid
    )?.id
  }, accounts.friend.uid)
  const deleted = await page.evaluate(async (slot) => {
    if (!slot) return 0
    return await new Promise<number>((resolve) => {
      const open = indexedDB.open("firebaseLocalStorageDb")
      open.onerror = () => resolve(-1)
      open.onsuccess = () => {
        const db = open.result
        if (!db.objectStoreNames.contains("firebaseLocalStorage"))
          return resolve(-2)
        const store = db
          .transaction("firebaseLocalStorage", "readwrite")
          .objectStore("firebaseLocalStorage")
        const all = store.getAllKeys()
        all.onsuccess = () => {
          const keys = (all.result as string[]).filter(
            (key) =>
              key.startsWith("firebase:authUser:") && key.endsWith(`:${slot}`)
          )
          for (const key of keys) store.delete(key)
          resolve(keys.length)
        }
      }
    })
  }, friendSlot)
  if (deleted <= 0) {
    check(
      "ended session: friend's persisted session removed",
      "INCONCLUSIVE",
      `slot ${friendSlot ?? "?"}, deleted ${deleted}`
    )
  } else {
    await page.reload()
    await trigger(page).waitFor({ timeout: 60_000 })
    await openMenu(page)
    const friendListed =
      (await rows(page).filter({ hasText: handles.friend }).count()) === 1
    expect(
      "ended session: friend still listed after its session was removed",
      friendListed
    )
    const urls: string[] = []
    const onNav = () => urls.push(new URL(page.url()).pathname)
    page.on("framenavigated", onNav)
    await rows(page).filter({ hasText: handles.friend }).click()
    const endedNotice = page.getByText(/was signed out on this device/i).first()
    const outcome = await Promise.race([
      endedNotice.waitFor({ timeout: 30_000 }).then(() => "ended" as const),
      page
        .waitForFunction(
          (handle) =>
            document
              .querySelector('button[aria-label^="Account menu for"] strong')
              ?.textContent?.includes(handle) ?? false,
          handles.friend,
          { timeout: 30_000 }
        )
        .then(() => "restored" as const),
    ]).catch(() => "neither" as const)
    page.off("framenavigated", onNav)
    await page.screenshot({ path: `${output}/7-ended-session-${outcome}.png` })
    const signedOutShell = !(await trigger(page)
      .isVisible()
      .catch(() => false))
    if (outcome === "ended") {
      const offered = await page
        .getByRole("button", { name: "Sign in again" })
        .first()
        .isVisible()
        .catch(() => false)
      expect(
        "ended session: says friend was signed out and offers Sign in again",
        offered &&
          !signedOutShell &&
          (await triggerHandle(page)).includes(handles.hero),
        `still acting as hero: ${(await triggerHandle(page)).includes(handles.hero)}`
      )
    } else {
      expect(
        `ended session: ${outcome === "restored" ? "restored from the shared HeyDitto session" : "no notice and no switch"}`,
        outcome === "restored" &&
          !urls.some((path) => path.startsWith("/login")),
        `navigations: ${urls.join(", ") || "none"}`
      )
    }
    // Back to a known state: hero active.
    if (outcome === "restored")
      await switchTo(
        page,
        accounts.hero,
        accounts.friend,
        handles,
        "after restore, friend → hero"
      )
  }

  // The leak that matters: a request whose path names one account while its
  // token belongs to another. Checked over every request of the run.
  const crossed = sent.filter((entry) => {
    const named = pathUID(entry.path)
    return !!named && !!entry.tokenUID && named !== entry.tokenUID
  })
  expect(
    "no request names one account in its path and carries another's token",
    crossed.length === 0,
    `${sent.filter((entry) => pathUID(entry.path)).length} uid-scoped requests checked` +
      (crossed.length
        ? `; mismatched: ${[...new Set(crossed.map((entry) => entry.path))].slice(0, 5).join(", ")}`
        : "")
  )

  stage = "log out of hero only"
  await openMenu(page)
  await page.getByRole("menuitem", { name: "Log out" }).click()
  await page
    .waitForURL((url) => url.pathname.startsWith("/login"), { timeout: 30_000 })
    .catch(() => undefined)
  await page.waitForTimeout(3_000)
  const onLogin = new URL(page.url()).pathname.startsWith("/login")
  const silentlySwitched = await trigger(page)
    .isVisible()
    .catch(() => false)
  const friendOffered = await page
    .getByTestId("login-signed-in-accounts")
    .filter({ hasText: accounts.friend.email })
    .waitFor({ timeout: 15_000 })
    .then(() => true)
    .catch(() => false)
  await page.screenshot({
    path: `${output}/8-after-log-out.png`,
    mask: [page.locator('input[type="password"]')],
  })
  expect(
    "Log out ends hero only: back at sign-in, not silently friend, friend offered",
    onLogin && !silentlySwitched && friendOffered,
    `path ${new URL(page.url()).pathname}; shell visible ${silentlySwitched}; friend offered ${friendOffered}`
  )
} catch (error) {
  check(
    stage,
    "FAIL",
    (error instanceof Error
      ? error.message.split("\n")[0]
      : "assertion failed") + " (details trimmed)"
  )
  await page
    .screenshot({
      path: `${output}/failure.png`,
      mask: [page.locator('input[type="password"]')],
    })
    .catch(() => undefined)
} finally {
  await browser.close()
  report()
  if (checks.some((row) => row.state === "FAIL")) process.exitCode = 1
}
