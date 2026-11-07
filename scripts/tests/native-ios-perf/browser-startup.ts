// Cold and warm startup samples in real Chrome (Playwright, channel "chrome"),
// using the same in-page sampler as the iOS simulator probe.
//
//   DITTO_TEST_EMAIL=... DITTO_TEST_PASSWORD=... \
//   node --experimental-strip-types scripts/tests/native-ios-perf/browser-startup.ts \
//     --url http://localhost:4173/ --mode cold --samples 12 --cpu 4 \
//     --profile-dir .tmp/perf/chrome-profile --out .tmp/perf/browser-cold.jsonl
//
// The profile directory keeps the signed-in session between samples.
// cold: HTTP cache, Cache Storage and the service worker are cleared before
//       each load (the session in IndexedDB/localStorage is kept).
// warm: the same page is reloaded with every cache warm.
// --cpu-profile <file> records a V8 CPU profile of the first sample.

import { appendFileSync, writeFileSync } from "node:fs"
import { parseArgs } from "node:util"

import { chromium } from "playwright"
import type { Page } from "playwright"

import { samplerInstallSource, samplerReadSource } from "./pageSampler"
import type { SamplerState } from "./pageSampler"

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:4173/" },
    mode: { type: "string", default: "cold" },
    samples: { type: "string", default: "12" },
    cpu: { type: "string", default: "4" },
    width: { type: "string", default: "1440" },
    height: { type: "string", default: "900" },
    "profile-dir": { type: "string" },
    out: { type: "string" },
    settle: { type: "string", default: "4000" },
    "cpu-profile": { type: "string" },
    headed: { type: "boolean", default: false },
  },
})
const mode = values.mode
if (mode !== "cold" && mode !== "warm")
  throw new Error("--mode is cold or warm")
const profileDir = values["profile-dir"]
if (!profileDir) throw new Error("--profile-dir is required")
const origin = new URL(values.url!).origin
const cpuRate = Number(values.cpu)
const settleMs = Number(values.settle)

const context = await chromium.launchPersistentContext(profileDir, {
  channel: "chrome",
  headless: !values.headed,
  viewport: { width: Number(values.width), height: Number(values.height) },
})
await context.addInitScript({ content: samplerInstallSource() })

const COMPOSER = '#home-chat-input, [data-testid="chat-composer-textarea"]'

async function ensureSignedIn(page: Page) {
  await page.goto(values.url!, { waitUntil: "domcontentloaded" })
  // The login page also renders #main-content, so decide on what is visible:
  // a password field (signed out) or a composer (signed in).
  const state = await page
    .waitForSelector(`input[type="password"], ${COMPOSER}`, {
      state: "visible",
      timeout: 30_000,
    })
    .then((el) =>
      el.evaluate((node) =>
        node.matches('input[type="password"]') ? "out" : "in"
      )
    )
    .catch(() => "unknown")
  if (state === "in") return
  const email = process.env.DITTO_TEST_EMAIL
  const password = process.env.DITTO_TEST_PASSWORD
  if (!email || !password)
    throw new Error("not signed in; set DITTO_TEST_EMAIL/PASSWORD")
  await page.goto(new URL("/login", values.url!).href)
  await page.fill('input[type="email"]', email)
  await page.fill('input[type="password"]', password)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await page.waitForSelector(COMPOSER, { state: "visible", timeout: 60_000 })
}

const setup = context.pages()[0] ?? (await context.newPage())
await ensureSignedIn(setup)
await setup.waitForTimeout(3_000)

let page = setup
for (let index = 1; index <= Number(values.samples); index++) {
  const cdp = await context.newCDPSession(page)
  if (mode === "cold") {
    await cdp.send("Network.enable")
    await cdp.send("Network.clearBrowserCache")
    await cdp.send("Storage.clearDataForOrigin", {
      origin,
      storageTypes: "cache_storage,service_workers",
    })
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate })
  const profiling = index === 1 && values["cpu-profile"]
  if (profiling) {
    await cdp.send("Profiler.enable")
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 })
    await cdp.send("Profiler.start")
  }
  const startedAt = Date.now()
  if (mode === "cold") await page.goto(values.url!, { waitUntil: "commit" })
  else await page.reload({ waitUntil: "commit" })
  const usable = await page
    .waitForFunction(
      () => {
        const probe = (window as unknown as { __dittoPerfProbe?: SamplerState })
          .__dittoPerfProbe
        return probe?.marks.composerUsable !== undefined
      },
      undefined,
      { timeout: 60_000, polling: 50 }
    )
    .then(() => true)
    .catch(() => false)
  // Startup wall time ends at usability (or the wait's timeout), before the
  // profile write, the settle window, the sampler read and CDP teardown.
  const wallMs = Date.now() - startedAt
  if (profiling) {
    const { profile } = await cdp.send("Profiler.stop")
    writeFileSync(values["cpu-profile"]!, JSON.stringify(profile))
  }
  await page.waitForTimeout(settleMs)
  const read = (await page.evaluate(samplerReadSource())) as {
    nav: { domContentLoaded: number; load: number } | null
    paint: Record<string, number>
    probe: SamplerState | null
    resources: Array<{
      path: string
      method?: string
      start: number
      end: number | null
    }>
    href: string
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 })
  await cdp.detach()
  const marks = read.probe?.marks ?? {}
  const usableAt = marks.composerUsable
  const longTasks = read.probe?.longTasks ?? []
  const before = (start: number) => usableAt === undefined || start <= usableAt
  const result = {
    at: new Date().toISOString(),
    sample: index,
    mode,
    cpuRate,
    usable,
    wallMs,
    href: read.href,
    firstContentfulPaintMs: read.paint["first-contentful-paint"] ?? null,
    domContentLoadedMs: read.nav?.domContentLoaded ?? null,
    shellMs: marks.shell === undefined ? null : Math.round(marks.shell),
    composerPresentMs:
      marks.composerPresent === undefined
        ? null
        : Math.round(marks.composerPresent),
    composerUsableMs: usableAt === undefined ? null : Math.round(usableAt),
    requestCount: read.resources.length,
    requestsBeforeUsable: read.resources.filter((r) => before(r.start)).length,
    longTaskCount: longTasks.length,
    longTaskMsBeforeUsable: longTasks
      .filter((t) => before(t.start))
      .reduce((sum, t) => sum + t.duration, 0),
    maxLongTaskMs: longTasks.reduce((max, t) => Math.max(max, t.duration), 0),
    longTasks,
    frameGaps: read.probe?.frameGaps ?? [],
    requests: read.resources,
  }
  if (values.out) appendFileSync(values.out, `${JSON.stringify(result)}\n`)
  const { longTasks: _l, frameGaps: _f, requests: _r, ...headline } = result
  console.log(JSON.stringify(headline))
  if (mode === "cold") {
    // A fresh page per cold sample: no in-memory JS state carries over.
    const next = await context.newPage()
    await page.close()
    page = next
  }
}
await context.close()
