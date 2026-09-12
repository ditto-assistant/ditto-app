/**
 * Hosted-preview smoke for composer draft durability and update consent.
 *
 * The two things this proves cannot be proven anywhere else:
 *
 * - The simulator disables the PWA entirely and jsdom has no
 *   `ServiceWorkerRegistration`, so nothing else in this repo exercises a real
 *   service worker. Only a hosted build can show that a new deploy installs a
 *   worker that WAITS and prompts instead of reloading the page out from under
 *   someone mid-sentence.
 * - A real page reload against a real backend is the case the draft store
 *   exists for. A unit test's unmount/remount keeps the same JS context.
 *
 *   PREVIEW_URL=https://… QA_EMAIL=prN-hero@preview-test.heyditto.ai \
 *   QA_PASSWORD=… bun scripts/tests/preview-draft-durability-smoke.ts
 *
 * Add `--await-deploy` to hold the session open and poll for a waiting service
 * worker: start it, then push a commit to the PR, and it will assert that the
 * new build appears as an update offer rather than a reload. Without the flag
 * it runs only the draft checks and reports the update path as inconclusive.
 *
 * That commit must change the BUILT BUNDLE — `src/`, `public/`, `index.html`,
 * `vite.config.ts`. Passing the preview workflow's path filter is NOT enough:
 * `scripts/**.ts` and `AGENTS.md` trigger a rebuild whose precache manifest is
 * unchanged, so workbox emits a byte-identical `sw.js`, the browser finds no
 * update, and nothing installs or waits. Two successful builds of such a
 * commit produced the SAME `sw.js` etag, which is how this was diagnosed —
 * and diagnosed only after two wrong answers. The etag compared ACROSS builds
 * is the identity check; a green build job is not.
 *
 * It never sends a message, to any surface — a preview's connected accounts can
 * reach real people.
 */
import { type Browser, chromium, type Page } from "playwright"

const BASE = requiredEnv("PREVIEW_URL").replace(/\/$/, "")
const EMAIL = requiredEnv("QA_EMAIL")
const PASSWORD = requiredEnv("QA_PASSWORD")
const AWAIT_DEPLOY = process.argv.includes("--await-deploy")
const API_URL = (
  process.env.API_URL ?? "https://staging-api.heyditto.ai"
).replace(/\/$/, "")

/**
 * The signed-in Firebase token, read out of the page's OWN IndexedDB.
 *
 * Cheaper and more faithful than minting a second token with
 * `FIREBASE_WEB_API_KEY`: the key in `.env.capacitor` may belong to a
 * different project than the preview origin, and a token this page did not
 * issue proves nothing about this page's session.
 */
async function pageAuthToken(page: Page): Promise<string | null> {
  return await page.evaluate(
    () =>
      new Promise<string | null>((resolve) => {
        let settled = false
        const done = (value: string | null) => {
          if (!settled) {
            settled = true
            resolve(value)
          }
        }
        setTimeout(() => done(null), 5000)
        try {
          const request = indexedDB.open("firebaseLocalStorageDb")
          request.onerror = () => done(null)
          request.onsuccess = () => {
            try {
              const store = request.result
                .transaction("firebaseLocalStorage", "readonly")
                .objectStore("firebaseLocalStorage")
              const all = store.getAll()
              all.onerror = () => done(null)
              all.onsuccess = () => {
                for (const row of (all.result ?? []) as Array<{
                  value?: { stsTokenManager?: { accessToken?: string } }
                }>) {
                  const token = row?.value?.stsTokenManager?.accessToken
                  if (token) return done(token)
                }
                done(null)
              }
            } catch {
              done(null)
            }
          }
        } catch {
          done(null)
        }
      })
  )
}

/** PATCH a draft from inside the page, so it travels the app's own origin. */
async function writeDraftViaApi(
  page: Page,
  token: string,
  agentID: string,
  body: unknown
): Promise<string> {
  return await page.evaluate(
    async (args: { url: string; token: string; body: unknown }) => {
      const response = await fetch(args.url, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + args.token,
        },
        body: JSON.stringify(args.body),
      })
      // Keep the body: a bare status cannot say WHY a 400 happened, and the
      // first attempt at this seeding lost a run to exactly that.
      return response.status + " " + (await response.text()).slice(0, 300)
    },
    {
      url: `${API_URL}/api/v5/agents/${encodeURIComponent(agentID)}/draft`,
      token,
      body,
    }
  )
}

/** How long to wait for a pushed commit to become a deployed service worker. */
const DEPLOY_WAIT_MS = Number(process.env.DEPLOY_WAIT_MS ?? 15 * 60 * 1000)

function requiredEnv(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is required`)
  return value
}

type State = "PASS" | "FAIL" | "INCONCLUSIVE"
const results: Array<{ name: string; state: State; detail: string }> = []
/**
 * Collect rather than throw. A probe that asserts with an exception hides every
 * check after the first failure, and an INCONCLUSIVE state keeps "the premise
 * never held" from being reported as a product bug.
 */
const check = (name: string, state: State, detail = ""): void => {
  results.push({ name, state, detail })
  console.log(`${state.padEnd(13)} ${name}${detail ? " — " + detail : ""}`)
}

/** Clear whatever modal is on top; each is optional by design. */
async function dismissOverlays(page: Page): Promise<void> {
  await page.keyboard.press("Escape").catch(() => undefined)
  await page.waitForTimeout(600)
  for (const label of ["Close", "Got it", "Continue", "Dismiss"]) {
    const button = page
      .getByRole("button", { name: label, exact: false })
      .first()
    if (await button.isVisible().catch(() => false)) {
      await button.click().catch(() => undefined)
      await page.waitForTimeout(500)
    }
  }
}

/**
 * A composer value that cannot abort the run. An absent or covered textarea is
 * a finding to report, not a reason to lose every later check.
 */
async function valueOf(
  locator: ReturnType<typeof composerOf>
): Promise<string> {
  return await locator.inputValue().catch(() => "")
}

const composerOf = (page: Page) =>
  page.locator('[data-testid="chat-composer-textarea"]').first()

async function signIn(page: Page): Promise<string[]> {
  const api: string[] = []
  page.on("response", (response) => {
    if (response.url().includes("/api/")) {
      api.push(`${response.status()} ${new URL(response.url()).host}`)
    }
  })
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" })
  await page.waitForSelector("#login-email", { timeout: 60_000 })
  await page.fill("#login-email", EMAIL)
  await page.fill("#login-password", PASSWORD)
  await page
    .getByRole("button", { name: "Sign in", exact: false })
    .first()
    .click()
  // The combined terms + AI-notice gate. The checkbox must be ticked first:
  // until it is, the button is disabled and the portal intercepts every later
  // click, which reads as "the composer is not there".
  const acknowledgement = page.locator("#onboarding-combined-acknowledgement")
  const gated = await acknowledgement
    .waitFor({ state: "visible", timeout: 30_000 })
    .then(() => true)
    .catch(() => false)
  if (gated) {
    await acknowledgement.click({ force: true })
    await page.waitForTimeout(400)
    await page
      .locator("#modal-root")
      .getByRole("button", { name: "Agree and Continue", exact: false })
      .first()
      .click({ timeout: 15_000 })
  }
  await page.waitForTimeout(4000)
  await page.keyboard.press("Escape").catch(() => undefined)
  return api
}

interface WorkerState {
  supported: boolean
  registrations: number
  waiting: boolean
  /**
   * Whether a service worker is CONTROLLING this page. Load-bearing: a worker
   * only enters the `waiting` state when an existing one controls clients. On
   * a first-ever load the page is uncontrolled, so a new deploy's worker
   * activates immediately and the update path is unobservable — which is
   * exactly how a real capture was lost (the new sw.js was served for six
   * minutes of polling and no waiting worker ever appeared).
   */
  controlled: boolean
  active: Array<string | null>
}

const workerState = (page: Page): Promise<WorkerState> =>
  page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) {
      return {
        supported: false,
        registrations: 0,
        waiting: false,
        controlled: false,
        active: [],
      }
    }
    const registrations = await navigator.serviceWorker.getRegistrations()
    return {
      supported: true,
      registrations: registrations.length,
      waiting: registrations.some((registration) => !!registration.waiting),
      controlled: !!navigator.serviceWorker.controller,
      active: registrations.map(
        (registration) => registration.active?.state ?? null
      ),
    }
  })

/** Forces the update CHECK the service performs on an interval and on focus. */
const askForUpdates = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    const registrations = await navigator.serviceWorker.getRegistrations()
    await Promise.all(
      registrations.map((registration) =>
        registration.update().catch(() => undefined)
      )
    )
  })

async function run(browser: Browser): Promise<void> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const api = await signIn(page)
  check(
    "preview is talking to a real API",
    api.some((entry) => entry.startsWith("2")) ? "PASS" : "FAIL",
    `${api.length} /api/ responses, hosts ${[...new Set(api.map((e) => e.split(" ")[1]))].join(", ")}`
  )

  // V2 ACCESS FIRST. Everything below needs the V2 shell, and when `v2` is
  // off the early-access waitlist screen replaces the app -- so the composer is
  // simply absent. A missing composer looks identical whether the app is
  // broken, the surface is gated, or a dialog is covering it, and a run that
  // discovers the difference by timing out has already spent its window.
  //
  // Measured: a shared-lane redeploy dropped the pinned `v2` override for every
  // preview account, and a run spent 60s timing out on the composer before
  // anything said why. `GET /api/v5/features` answers it in one request.
  const accessToken = await pageAuthToken(page)
  if (!accessToken) {
    check(
      "the test account has V2 access",
      "INCONCLUSIVE",
      "could not read this page's own auth token"
    )
  } else {
    const features = await page.evaluate(
      async (args: { url: string; token: string }) => {
        const response = await fetch(args.url, {
          headers: { Authorization: "Bearer " + args.token },
        })
        return response.ok ? await response.text() : `HTTP ${response.status}`
      },
      { url: `${API_URL}/api/v5/features`, token: accessToken }
    )
    const hasV2 = /"v2"\s*:\s*true/.test(features)
    check(
      "the test account has V2 access",
      hasV2 ? "PASS" : "FAIL",
      hasV2
        ? ""
        : `v2 is not enabled for this account — ${features.slice(0, 200)}`
    )
    if (!hasV2) {
      console.log(
        "\nSTOPPING: without `v2` this account gets the early-access waitlist, " +
          "not the app. Re-provision the preview accounts (edit the PR title) " +
          "and re-read the password, then run again.\n"
      )
      return
    }
  }

  const composer = composerOf(page)
  await composer.waitFor({ state: "visible", timeout: 60_000 })

  const before = await workerState(page)
  check(
    "service worker is registered on the hosted build",
    before.supported && before.registrations > 0 ? "PASS" : "FAIL",
    JSON.stringify(before)
  )

  const draft = `unsent prompt that must survive a reload ${Date.now()}`
  await composer.click().catch(() => undefined)
  // Start from an empty composer. This account's draft is DURABLE and survives
  // between runs -- that is the feature under test -- so typing without
  // clearing appends to whatever the last run left behind, and the equality
  // check below then fails for entirely the wrong reason. Observed: a run
  // inherited the previous run's draft and reported the composer as holding
  // "...17892399" followed by a second copy of this same sentence. The
  // concatenation was the feature working, not a regression.
  await composer.fill("").catch(() => undefined)
  await page.waitForTimeout(600)
  await composer.pressSequentially(draft, { delay: 12 })
  // Deliberately inside the debounce: the local mirror must already be durable
  // before any network write has been attempted.
  await page.waitForTimeout(120)
  const mirrored = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) =>
      key.startsWith("ditto:composer-draft")
    )
  )
  check(
    "draft is mirrored locally before any network write",
    mirrored.length > 0 ? "PASS" : "FAIL",
    mirrored.join(", ")
  )

  let navigated = false
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) navigated = true
  })

  if (AWAIT_DEPLOY) {
    // The page MUST be controlled by the current worker before we wait, or a
    // new deploy's worker activates immediately instead of waiting and the
    // update path cannot be observed at all. One reload after the first
    // activation is what puts the page under the worker's control.
    let controlled = (await workerState(page)).controlled
    // A FRESH preview origin has not activated a worker on the first visit, so
    // one reload is not always enough to become controlled. Measured on a
    // brand-new origin: `active: [null]` on first load. Retry a few times
    // before giving up, or the whole sequence is unobservable.
    for (let attempt = 0; attempt < 3 && !controlled; attempt += 1) {
      console.log(
        `page is not service-worker controlled yet; reload ${attempt + 1}/3`
      )
      await page.reload({ waitUntil: "domcontentloaded" })
      await page.waitForTimeout(6_000)
      await page.keyboard.press("Escape").catch(() => undefined)
      await composerOf(page).waitFor({ state: "visible", timeout: 60_000 })
      await page.waitForTimeout(2_000)
      controlled = (await workerState(page)).controlled
      // The reload cleared the composer's in-memory state, so retype.
      const field = composerOf(page)
      await field.click().catch(() => undefined)
      if ((await field.inputValue()) !== draft) {
        await field.fill("").catch(() => undefined)
        await field.pressSequentially(draft, { delay: 8 })
        await page.waitForTimeout(150)
      }
    }
    check(
      "page is under service-worker control before waiting for a deploy",
      controlled ? "PASS" : "INCONCLUSIVE",
      controlled ? "" : "an uncontrolled page cannot observe a waiting worker"
    )
    // Becoming controlled REQUIRED reloading this page, and that reload is a
    // navigation like any other -- so the flag is already set before the
    // interesting part begins. Clear it here, or "the page did not reload
    // itself when the update arrived" reports the harness's own reload as a
    // product failure. Measured: that check failed on a run where the page had
    // demonstrably not reloaded itself, because control took one reload.
    //
    // The deferral and activation checks below clear it again for the same
    // reason: each one asks whether a navigation happened in ITS window.
    navigated = false
    // The record shape the reply fix depends on: empty text carrying a reply
    // target. The old code DELETEd any empty-prompt draft and took the reply
    // target with it, so it matters that the endpoint stores and returns this.
    //
    // Asserted against the real backend on this account's own thread, and
    // asserted HERE rather than across the activation, because a prompt-only
    // PATCH leaves no metadata behind (measured: 200, metadata absent) and the
    // Ditto composer -- which has no reply target -- flushes prompt-only. A
    // reply target surviving an activation is therefore not observable on this
    // surface; see the report for where that half IS covered.
    const replyMessageId = `qa-${Date.now()}`
    const token = await pageAuthToken(page)
    if (!token) {
      check(
        "the endpoint stores a reply-only draft (empty text + reply target)",
        "INCONCLUSIVE",
        "could not read this page's own auth token"
      )
    } else {
      const written = await writeDraftViaApi(page, token, "main", {
        prompt: "",
        metadata: {
          replyTo: {
            messageId: replyMessageId,
            preview: "reply target with no text",
            author: "QA",
          },
          composerMode: "thread",
        },
      })
      const kept = /^2\d\d/.test(written) && written.includes(replyMessageId)
      check(
        "the endpoint stores a reply-only draft (empty text + reply target)",
        kept ? "PASS" : "FAIL",
        kept ? "" : `PATCH ${written}`
      )
      // Put the draft under test back, so the rest of the run is unaffected.
      const field = composerOf(page)
      await field.click().catch(() => undefined)
      await field.fill("").catch(() => undefined)
      await field.pressSequentially(draft, { delay: 8 })
      await page.waitForTimeout(400)
    }

    console.log(
      `\nWaiting up to ${Math.round(DEPLOY_WAIT_MS / 60_000)}min for a new deploy — push to the PR now.\n`
    )
    const deadline = Date.now() + DEPLOY_WAIT_MS
    let waiting = false
    while (Date.now() < deadline && !waiting) {
      await page.waitForTimeout(20_000)
      await askForUpdates(page)
      await page.waitForTimeout(3_000)
      const observed = await workerState(page)
      waiting = observed.waiting
      if (!waiting) {
        // Record `controlled` on EVERY observation, not just the precondition.
        // If a future run reports no waiting worker, the log has to be able to
        // answer "was the page ever controlled?" without a re-run — the first
        // attempt at this capture lost six minutes of polling to exactly that
        // question. Same reason the API check prints the host beside the count.
        process.stdout.write(
          `  no waiting worker yet — controlled=${observed.controlled} active=${observed.active.join(",")} (${Math.round((deadline - Date.now()) / 1000)}s left)\n`
        )
      }
    }
    if (!waiting) {
      // Do NOT report this as "no new build appeared": that was the wrong
      // conclusion the first time, and the served sw.js proved it wrong.
      check(
        "a new deploy becomes a waiting worker",
        "INCONCLUSIVE",
        "no waiting worker within the window — compare the served sw.js etag ACROSS builds before concluding anything; an identical etag means the worker never changed, so nothing could install or wait"
      )
    } else {
      check("a new deploy becomes a waiting worker", "PASS")
      // The whole point: the new build is ready and the page has NOT reloaded.
      check(
        "the page did not reload itself when the update arrived",
        navigated ? "FAIL" : "PASS"
      )
      check(
        "the draft is untouched while the update waits",
        (await composerOf(page).inputValue()) === draft ? "PASS" : "FAIL"
      )
      const notice = page
        .getByTestId("update-notification")
        .or(page.getByText("A new version is available", { exact: false }))
        .first()
      check(
        "the update is offered to the user",
        (await notice.isVisible().catch(() => false)) ? "PASS" : "FAIL",
        "looked for the update prompt"
      )
      // Defer, and confirm deferring is not overridden.
      const later = page
        .getByTestId("update-later")
        .or(page.getByRole("button", { name: "Later", exact: false }))
        .first()
      if (await later.isVisible().catch(() => false)) {
        await later.click()
        navigated = false
        await page.waitForTimeout(60_000)
        check(
          "a deferred update stays deferred for at least a minute",
          navigated ? "FAIL" : "PASS"
        )
        check(
          "the draft survives the deferral",
          (await composerOf(page).inputValue()) === draft ? "PASS" : "FAIL"
        )
      }

      // Activation, and ONLY now. Everything above asserts the update did not
      // apply itself; this asserts the user can still apply it, and that doing
      // so does not cost them the draft. A consent fix that loses the text on
      // the approved reload has just moved the data loss.
      await askForUpdates(page)
      await page.waitForTimeout(2_000)
      const activate = page
        .getByTestId("update-now")
        .or(page.getByRole("button", { name: "Update Now", exact: false }))
        .first()
      const offered = await activate.isVisible().catch(() => false)
      if (!offered) {
        check(
          "the user can activate the waiting update",
          "INCONCLUSIVE",
          "the update control was not visible after deferring"
        )
      } else {
        navigated = false
        await activate.click()
        // The activation reloads the page; wait for the composer to come back.
        await page.waitForTimeout(4_000)
        const back = composerOf(page)
        const returned = await back
          .waitFor({ state: "visible", timeout: 60_000 })
          .then(() => true)
          .catch(() => false)
        check(
          "activation reloads the page only after the user asks",
          navigated ? "PASS" : "FAIL",
          navigated ? "" : "no navigation followed the click"
        )
        // Durability has to be answerable even when something covers the
        // composer. Measured: the composer never became visible within 60s of
        // activation, which left the only question that matters -- did the
        // text survive? -- unanswered. `handleUpdate` writes
        // `show-whats-new-version`, which HomeScreen turns into a What's New
        // dialog, so an overlay after activation is EXPECTED. The store is the
        // authority; the textarea is one view of it.
        const mirrorAfter = await page.evaluate(() => {
          const out: Record<string, string> = {}
          for (let i = 0; i < localStorage.length; i += 1) {
            const key = localStorage.key(i)
            if (key && key.startsWith("ditto:composer-draft"))
              out[key] = localStorage.getItem(key) ?? ""
          }
          return out
        })
        const inMirror = Object.values(mirrorAfter).some((value) =>
          value.includes(draft)
        )
        check(
          "the draft survives the approved activation (durable store)",
          inMirror ? "PASS" : "FAIL",
          inMirror
            ? `composer was visible=${returned}`
            : `mirror after activation: ${JSON.stringify(mirrorAfter).slice(0, 200)}`
        )
        const activeWorker = await workerState(page)
        check(
          "the new worker is active after activation",
          activeWorker.active.includes("activated") ? "PASS" : "INCONCLUSIVE",
          `active=${activeWorker.active.join(",")} waiting=${activeWorker.waiting}`
        )
        // Then the view. Clear whatever is on top first.
        await dismissOverlays(page)
        const visibleNow = await back
          .waitFor({ state: "visible", timeout: 30_000 })
          .then(() => true)
          .catch(() => false)
        if (!visibleNow) {
          await page
            .screenshot({ path: "/tmp/after-activation.png", fullPage: true })
            .catch(() => undefined)
          check(
            "the composer shows the draft after activation",
            "INCONCLUSIVE",
            "not visible even after dismissing overlays; screenshot /tmp/after-activation.png"
          )
        } else {
          await page.waitForTimeout(3_500)
          const after = await valueOf(back)
          check(
            "the composer shows the draft after activation",
            after === draft ? "PASS" : "FAIL",
            after === draft ? "" : `observed ${JSON.stringify(after)}`
          )
        }
      }
    }
  } else {
    await page.waitForTimeout(25_000)
    check(
      "no unprompted reload while composing (25s)",
      navigated ? "FAIL" : "PASS"
    )
    check(
      "a new deploy becomes a waiting worker",
      "INCONCLUSIVE",
      "run with --await-deploy and push a commit"
    )
  }

  await page.reload({ waitUntil: "domcontentloaded" })
  await page.waitForTimeout(6_000)
  await page.keyboard.press("Escape").catch(() => undefined)
  const reloaded = composerOf(page)
  // Do NOT throw here. An overlay leaves the composer hidden -- the What's New
  // dialog that an approved activation opens, for one -- and a throw at this
  // point discards every remaining check AND the summary. That is exactly how
  // one run ended with no tally: the activation was inconclusive, this line
  // timed out, and the reload-recovery, server round-trip and tombstone checks
  // never ran. Dismiss what is on top, then let the checks below report what
  // they actually observe.
  await dismissOverlays(page)
  const reloadedVisible = await reloaded
    .waitFor({ state: "visible", timeout: 60_000 })
    .then(() => true)
    .catch(() => false)
  if (!reloadedVisible)
    console.log(
      "composer not visible after reload; the checks below still report"
    )
  await page.waitForTimeout(3_500)
  check(
    "exact draft recovered after a real page reload",
    (await valueOf(reloaded)) === draft ? "PASS" : "FAIL",
    (await valueOf(reloaded)).slice(0, 50)
  )

  // A second browser context has no local mirror, so anything it shows came
  // from the server.
  const second = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  })
  await signIn(second)
  const secondComposer = composerOf(second)
  const reachable = await secondComposer
    .waitFor({ state: "visible", timeout: 60_000 })
    .then(() => true)
    .catch(() => false)
  if (!reachable) {
    check(
      "draft reached the server",
      "INCONCLUSIVE",
      "composer never rendered in the second context"
    )
  } else {
    await second.waitForTimeout(4_000)
    check(
      "draft reached the server (second context, no local mirror)",
      (await valueOf(secondComposer)) === draft ? "PASS" : "FAIL",
      (await valueOf(secondComposer)).slice(0, 50)
    )
  }

  // Clearing must stay cleared across a reload — the tombstone — and it leaves
  // the QA account tidy for the next run.
  await reloaded.click().catch(() => undefined)
  await page.keyboard.press("ControlOrMeta+A")
  await page.keyboard.press("Backspace")
  await page.waitForTimeout(1_200)
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.waitForTimeout(6_000)
  await page.keyboard.press("Escape").catch(() => undefined)
  const cleared = composerOf(page)
  await cleared.waitFor({ state: "visible", timeout: 60_000 })
  await page.waitForTimeout(3_000)
  check(
    "a cleared draft stays cleared across a reload",
    (await valueOf(cleared)) === "" ? "PASS" : "FAIL",
    (await valueOf(cleared)).slice(0, 40)
  )
}

const browser = await chromium.launch({ headless: true })
try {
  await run(browser)
} finally {
  await browser.close()
}

const failed = results.filter((result) => result.state === "FAIL")
const inconclusive = results.filter((result) => result.state === "INCONCLUSIVE")
console.log(
  `\n${results.length - failed.length - inconclusive.length}/${results.length} passed, ${failed.length} failed, ${inconclusive.length} inconclusive`
)
if (failed.length > 0) process.exitCode = 1
