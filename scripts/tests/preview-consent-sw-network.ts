/**
 * Whether a browser whose service worker already controls the app loads
 * /oauth/consent from the network or from the worker's cached shell
 * (DITTO-1057). It signs nobody in and never submits anything.
 *
 *   bun scripts/tests/preview-consent-sw-network.ts https://pr-N-app.heyditto.ai
 *
 * Passes when the consent navigation bypasses the worker while an ordinary
 * route is still served by it, which proves the worker was in control for the
 * comparison. Run it against an unfixed build to see it fail.
 */
import { chromium } from "playwright"

const base = (process.argv[2] ?? "").replace(/\/$/, "")
if (!/^https:\/\/[a-z0-9.-]+\.(heyditto\.ai|web\.app)$/.test(base))
  throw new Error("usage: preview-consent-sw-network.ts <https app origin>")

const swSource = await fetch(base + "/sw.js", {
  signal: AbortSignal.timeout(20_000),
}).then((response) => response.text())
// Whether the built worker carries the consent-route rule (a boolean; it
// names no credential).
const workerSkipsConsentRoute = /\\\/oauth\\\//.test(swSource)

const browser = await chromium.launch()
try {
  const context = await browser.newContext({ serviceWorkers: "allow" })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  await page.goto(base + "/login")
  // Registration is idle-deferred and the first install precaches the whole
  // build, which takes tens of seconds. Wait until a worker is active, then
  // reload until it controls the page (a first load is never controlled).
  const deadline = Date.now() + 180_000
  let active = false
  while (!active && Date.now() < deadline) {
    active = await page.evaluate(
      async () =>
        (await navigator.serviceWorker.getRegistration())?.active?.state ===
        "activated"
    )
    if (!active) await page.waitForTimeout(2_000)
  }
  let controlled = false
  for (let attempt = 0; active && attempt < 5 && !controlled; attempt++) {
    await page.reload()
    controlled = await page.evaluate(
      () => navigator.serviceWorker.controller !== null
    )
  }
  const navigate = async (path: string) => {
    const response = await page.goto(base + path)
    return {
      path,
      status: response?.status() ?? 0,
      fromServiceWorker: response?.fromServiceWorker() ?? false,
    }
  }
  const control = await navigate("/login")
  const consent = await navigate(
    "/oauth/consent?client_id=probe&response_type=code&scope=memory%3Aread"
  )
  const result = {
    base,
    workerSkipsConsentRoute,
    controlled,
    control,
    consent,
    pass: controlled && control.fromServiceWorker && !consent.fromServiceWorker,
  }
  console.log(JSON.stringify(result, null, 2))
  if (!result.pass) process.exitCode = 1
} finally {
  await browser.close()
}
