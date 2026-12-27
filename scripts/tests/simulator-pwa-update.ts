#!/usr/bin/env bun
/**
 * Real-service-worker update harness.
 *
 * The simulator normally drops the PWA and jsdom has no service worker, so
 * nothing else in this repo presses "Update now" against a real Workbox worker.
 * This serves two simulator builds made with VITE_SIMULATOR_PWA=true from one
 * origin, "deploys" the second while a page runs the first, presses Update now
 * and reports whether the page reloaded onto the new build or showed
 * "Update didn't finish".
 *
 *   VITE_SIMULATOR=true VITE_SIMULATOR_PWA=true VITE_APP_VERSION=9.0.0 \
 *     bunx vite build --mode simulator --outDir build-pwa-a
 *   VITE_SIMULATOR=true VITE_SIMULATOR_PWA=true VITE_APP_VERSION=9.0.1 \
 *     bunx vite build --mode simulator --outDir build-pwa-b
 *   PWA_BUILD_A=build-pwa-a PWA_BUILD_B=build-pwa-b \
 *     bun scripts/tests/simulator-pwa-update.ts [scenario ...]
 *
 * Each scenario runs in a fresh browser context (fresh registration). A
 * scenario passes when every page that pressed Update reloads onto build B
 * within PWA_MAX_RELOAD_MS (10 s), even with a 60 s image in flight: the
 * outgoing worker drops its open fetches (public/update-sw.js) rather than
 * holding the update for them.
 *
 * The precache holds the app shell only, so the old-tab scenarios also check a
 * page that first opens Settings after its build was replaced, and the offline
 * ones that the shell still starts without a server. Those throw on failure.
 */
import { createHash } from "node:crypto"
import { cp, mkdtemp, readFile, rm, stat } from "node:fs/promises"
import { createServer, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { extname, join, resolve, sep } from "node:path"
import { type BrowserContext, chromium, type Page } from "playwright"
import { retainAssets } from "../release/retain-assets"

const buildA = resolve(process.env.PWA_BUILD_A ?? "build-pwa-a")
const buildB = resolve(process.env.PWA_BUILD_B ?? "build-pwa-b")
const positiveNumber = (value: string | undefined, fallback: number) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}
const outcomeTimeoutMs = positiveNumber(
  process.env.PWA_OUTCOME_TIMEOUT_MS,
  45_000
)
// Longer than the whole 30 s attempt budget: waiting for the request cannot
// pass, only abandoning it can.
const slowImageMs = positiveNumber(process.env.PWA_SLOW_IMAGE_MS, 60_000)
// What "Update now" should take with nothing to download: well under the 10 s
// per-worker deadline the original bug hit.
const maxReloadMs = positiveNumber(process.env.PWA_MAX_RELOAD_MS, 10_000)

// Build B as the deploy workflow publishes it: with A's retired chunks.
const scratch = await mkdtemp(join(tmpdir(), "pwa-retained-"))
const retainedB = join(scratch, "b")
await cp(buildA, join(scratch, "a"), { recursive: true })
await cp(buildB, retainedB, { recursive: true })
retainAssets(join(scratch, "a"), join(scratch, "store"))
retainAssets(retainedB, join(scratch, "store"))

let current = buildA
let serverDown = false
const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
}
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
)

const send = async (response: ServerResponse, root: string, path: string) => {
  const file = resolve(root, `.${path}`)
  if (!file.startsWith(root + sep)) {
    response.writeHead(403).end()
    return
  }
  const info = await stat(file).catch(() => undefined)
  if (!info?.isFile()) {
    // A rotated content-hashed asset is a 404, as on Firebase Hosting; any
    // other path is the SPA shell.
    if (path.startsWith("/assets/") || path === "/index.html") {
      response.writeHead(404).end()
      return
    }
    return send(response, root, "/index.html")
  }
  const noStore =
    path === "/sw.js" || path === "/index.html" || path.endsWith(".webmanifest")
  response.writeHead(200, {
    "content-type": contentTypes[extname(file)] ?? "application/octet-stream",
    "cache-control": noStore ? "no-cache" : "public, max-age=31536000",
  })
  response.end(await readFile(file))
}

const slowHits = new Map<string, number>()
const served: { path: string; status: number }[] = []
const server = createServer((request, response) => {
  if (serverDown) {
    request.socket.destroy()
    return
  }
  const url = new URL(request.url ?? "/", "http://harness.local")
  if (url.pathname === "/__slow-image") {
    // Stands in for a slow avatar or connector thumbnail: an image request
    // the worker's CacheFirst "images" route answers via the network.
    //   ms    how long it takes
    //   body  send headers at once and trickle the body instead
    //   once  only the first request for this `t` is slow (a retry is fast)
    const key = url.searchParams.get("t") ?? ""
    const hits = (slowHits.get(key) ?? 0) + 1
    slowHits.set(key, hits)
    const slow = !(url.searchParams.has("once") && hits > 1)
    const ms = slow ? Number(url.searchParams.get("ms") ?? slowImageMs) : 0
    const headers = { "content-type": "image/png", "cache-control": "no-store" }
    if (url.searchParams.has("body")) {
      response.writeHead(200, headers)
      response.write(PIXEL.subarray(0, 8))
      const timer = setTimeout(() => response.end(PIXEL.subarray(8)), ms)
      response.on("close", () => clearTimeout(timer))
      return
    }
    const timer = setTimeout(() => {
      response.writeHead(200, headers)
      response.end(PIXEL)
    }, ms)
    response.on("close", () => clearTimeout(timer))
    return
  }
  response.on("finish", () =>
    served.push({ path: url.pathname, status: response.statusCode })
  )
  void send(
    response,
    current,
    url.pathname === "/" ? "/index.html" : url.pathname
  )
})
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
const port = (server.address() as AddressInfo).port
// `localhost` (the cross-origin host below) may resolve to ::1 only; answer
// there too when the host has IPv6 loopback.
const server6 = createServer((request, response) =>
  server.emit("request", request, response)
)
await new Promise<void>((done) => {
  server6.once("error", () => done())
  server6.listen(port, "::1", done)
})
const origin = `http://127.0.0.1:${port}`
// Same server, different origin: stands in for avatars and connector media
// served by the API host rather than the app's own origin.
const otherOrigin = `http://localhost:${port}`
const deploy = (root: string) => {
  current = root
}

const versionOf = async (root: string): Promise<string> =>
  createHash("sha256")
    .update(await readFile(join(root, "sw.js")))
    .digest("hex")
    .slice(0, 12)

interface Outcome {
  result: "reloaded" | "error" | "stuck"
  ms: number
  console: string[]
  workers: unknown
}

const log = (...args: unknown[]) => console.log("[pwa-update]", ...args)

const booted = (page: Page) =>
  page.waitForFunction(() => window.__dittoBooted === true, null, {
    timeout: 60_000,
  })

const workerStates = (page: Page) =>
  page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    return {
      controller: navigator.serviceWorker.controller?.scriptURL ?? null,
      controllerState: navigator.serviceWorker.controller?.state ?? null,
      installing: registration?.installing?.state ?? null,
      waiting: registration?.waiting?.state ?? null,
      active: registration?.active?.state ?? null,
    }
  })

/** Loads build A and makes sure its worker controls the page. */
const openControlled = async (context: BrowserContext): Promise<Page> => {
  const page = await context.newPage()
  await page.addInitScript(() =>
    window.addEventListener("update-ready", () => {
      ;(window as unknown as { __harnessReady: boolean }).__harnessReady = true
    })
  )
  await page.goto(`${origin}/`)
  await booted(page)
  await page.evaluate(() => navigator.serviceWorker.ready)
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
    await page.reload()
    await booted(page)
  }
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller)))
    throw new Error("page never became service-worker controlled")
  return page
}

/**
 * Routine updates show no prompt (UpdateNotification.tsx), so wait for the
 * update service's own event. Watching `registration.waiting` is not enough:
 * the service may not have finished registering yet, and cannot apply it.
 */
const updateWaiting = (page: Page) =>
  page.waitForFunction(
    () => !!(window as unknown as { __harnessReady?: boolean }).__harnessReady,
    null,
    { timeout: 60_000 }
  )

/** Deploys build B and has the page discover it, as the 5 minute poll would. */
const discoverUpdate = async (page: Page, build = buildB) => {
  deploy(build)
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    await registration?.update()
  })
  await updateWaiting(page)
}

const pressUpdate = async (page: Page): Promise<Outcome> => {
  const lines: string[] = []
  const onConsole = (message: { type(): string; text(): string }) => {
    if (/UpdateService|activate|worker/i.test(message.text()))
      lines.push(`${message.type()}: ${message.text()}`)
  }
  page.on("console", onConsole)
  await page.evaluate(() => {
    ;(window as unknown as { __harnessMark: boolean }).__harnessMark = true
  })
  const started = Date.now()
  // What the update prompt and the idle update both run.
  await page.evaluate(() => void window.__updateSW?.())
  let result: Outcome["result"] = "stuck"
  while (Date.now() - started < outcomeTimeoutMs) {
    await page.waitForTimeout(250)
    const state = await page
      .evaluate(() => ({
        mark: !!(window as unknown as { __harnessMark?: boolean })
          .__harnessMark,
        error: document.body.innerText.includes("Update didn’t finish"),
      }))
      .catch(() => ({ mark: false, error: false }))
    if (!state.mark) {
      result = "reloaded"
      break
    }
    if (state.error) {
      result = "error"
      break
    }
  }
  const ms = Date.now() - started
  // A reload onto a build that never renders is not a successful update.
  if (
    result === "reloaded" &&
    !(await booted(page).then(
      () => true,
      () => false
    ))
  )
    result = "stuck"
  const workers = await workerStates(page).catch((error) => String(error))
  page.off("console", onConsole)
  const settleMs = Number(process.env.PWA_SETTLE_MS ?? 0)
  if (settleMs && result !== "reloaded") {
    await page.waitForTimeout(settleMs)
    lines.push(
      `after ${settleMs}ms: ${JSON.stringify(await workerStates(page))}`
    )
  }
  return { result, ms, console: lines, workers }
}

/**
 * Starts a request the old worker will still be handling when Update is
 * pressed. Returns its key, for `slowHits` and `imageLoaded`.
 */
const startSlow = async (
  page: Page,
  kind: "image" | "fetch",
  from: string,
  flags = ""
): Promise<string> => {
  const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`
  await page.evaluate(
    ({ kind, url, key }) => {
      if (kind === "fetch") {
        void fetch(url).catch(() => undefined)
        return
      }
      const image = new Image()
      image.dataset.slow = key
      image.src = url
      document.body.append(image)
    },
    {
      kind,
      key,
      url: `${from}/__slow-image?ms=${slowImageMs}&t=${key}${flags}`,
    }
  )
  await page.waitForTimeout(500)
  return key
}

/** Waits for the slow image `key` to finish loading in `page`. */
const imageLoaded = (page: Page, key: string, timeout: number) =>
  page
    .waitForFunction(
      (key) => {
        const image = document.querySelector<HTMLImageElement>(
          `img[data-slow="${key}"]`
        )
        return !!image && image.complete && image.naturalWidth > 0
      },
      key,
      { timeout }
    )
    .then(
      () => true,
      () => false
    )

const mark = (page: Page) =>
  page.evaluate(() => {
    ;(window as unknown as { __harnessMark: boolean }).__harnessMark = true
  })
const isMarked = (page: Page) =>
  page.evaluate(
    () => !!(window as unknown as { __harnessMark?: boolean }).__harnessMark
  )

/** Opens Settings > Billing, whose chunk no page loads before it is asked to. */
const openSettings = async (page: Page) => {
  await page
    .getByRole("button", { name: /Account menu/ })
    .first()
    .click()
  await page.getByText("Settings", { exact: true }).first().click()
  await page.getByText("Billing", { exact: true }).first().click()
}
const settingsShown = (page: Page) =>
  page
    .getByText("Plans & usage", { exact: true })
    .first()
    .waitFor({ state: "visible", timeout: 20_000 })

const DRAFT = "unsent words from the old tab"
const check = (ok: boolean, message: string) => {
  if (!ok) throw new Error(message)
}

/** Opens Settings in a page whose build is no longer the deployed one. */
const settingsFromOldBuild = async (page: Page) => {
  await mark(page)
  const from = served.length
  await openSettings(page)
  await settingsShown(page)
  check(await isMarked(page), "the old tab reloaded")
  const chunk = served
    .slice(from)
    .find(({ path }) => /^\/assets\/Settings-[\w-]+\.js$/.test(path))
  check(!!chunk, "Settings did not come from the host; nothing was tested")
  const inB = await stat(join(buildB, chunk!.path)).catch(() => undefined)
  check(!inB, `${chunk!.path} is also in build B; nothing was tested`)
  log(`old tab loaded ${chunk!.path} -> ${chunk!.status}`)
}

type Scenario = (context: BrowserContext) => Promise<Outcome[]>

const scenarios: Record<string, Scenario> = {
  /** One tab, nothing in flight: the path every unit test models. */
  async baseline(context) {
    const page = await openControlled(context)
    await discoverUpdate(page)
    return [await pressUpdate(page)]
  },
  /** An image request the OLD worker is still answering when Update is pressed. */
  async "slow-image"(context) {
    const page = await openControlled(context)
    await discoverUpdate(page)
    await startSlow(page, "image", origin)
    return [await pressUpdate(page)]
  },
  /** Headers arrived; the body is still streaming into the worker's cache. */
  async "slow-image-body"(context) {
    const page = await openControlled(context)
    await discoverUpdate(page)
    await startSlow(page, "image", origin, "&body")
    return [await pressUpdate(page)]
  },
  /** A cross-origin image (an avatar, connector media) still loading. */
  async "slow-image-cross-origin"(context) {
    const page = await openControlled(context)
    await discoverUpdate(page)
    await startSlow(page, "image", otherOrigin)
    return [await pressUpdate(page)]
  },
  /** A long fetch() no Workbox route answers (a streamed reply, say). */
  async "slow-fetch"(context) {
    const page = await openControlled(context)
    await discoverUpdate(page)
    await startSlow(page, "fetch", origin)
    return [await pressUpdate(page)]
  },
  /**
   * The slow image belongs to another window (a second tab, the PWA). That
   * window does not reload, so its dropped image must be asked for again once
   * the new worker controls it.
   */
  async "slow-image-other-tab"(context) {
    const page = await openControlled(context)
    const other = await openControlled(context)
    await discoverUpdate(page)
    const key = await startSlow(other, "image", origin, "&once")
    const outcome = await pressUpdate(page)
    const retried = await imageLoaded(other, key, 15_000)
    outcome.console.push(
      `other tab: image requests=${slowHits.get(key) ?? 0} loaded=${retried}`
    )
    if (!retried) outcome.result = "stuck"
    return [outcome]
  },
  /** Update in one tab, then in the second tab that the first one updated. */
  async "two-tabs"(context) {
    const page = await openControlled(context)
    const other = await openControlled(context)
    await discoverUpdate(page)
    await updateWaiting(other)
    const first = await pressUpdate(page)
    const second = await pressUpdate(other)
    return [first, second]
  },
  /** A tab from before the deploy opens a feature it never loaded. */
  async "old-tab-new-chunk"(context) {
    const page = await openControlled(context)
    await discoverUpdate(page, retainedB)
    await settingsFromOldBuild(page)
    return []
  },
  /** The same, once another tab has put the new worker in charge. */
  async "old-tab-new-worker"(context) {
    const page = await openControlled(context)
    const other = await openControlled(context)
    await discoverUpdate(page, retainedB)
    const outcome = await pressUpdate(page)
    await settingsFromOldBuild(other)
    return [outcome]
  },
  /**
   * The chunk is gone from the host too (a tab older than the grace period).
   * The tab cannot stay on its build, so it must reload onto B by itself, with
   * the unsent message intact.
   */
  async "old-tab-chunk-expired"(context) {
    const page = await openControlled(context)
    const composer = page.locator("[contenteditable=true], textarea").last()
    await composer.click()
    await page.keyboard.type(DRAFT)
    // Past the composer's local-save debounce.
    await page.waitForTimeout(1000)
    deploy(buildB)
    await mark(page)
    await openSettings(page)
    await page.waitForFunction(
      () =>
        !(window as unknown as { __harnessMark?: boolean }).__harnessMark &&
        window.__dittoBooted === true,
      null,
      { timeout: 45_000 }
    )
    const main = await page
      .locator('script[type="module"][src*="/assets/main-"]')
      .getAttribute("src")
    check(
      !!(await stat(join(buildB, main ?? "?")).catch(() => undefined)),
      `reloaded onto ${main}, which is not build B`
    )
    await page.goto(`${origin}/`)
    await booted(page)
    await page
      .getByText(DRAFT)
      .first()
      .waitFor({ state: "visible", timeout: 15_000 })
    return []
  },
  /** With no server: the shell starts, and a feature used before still opens. */
  async "offline-visited"(context) {
    const page = await openControlled(context)
    await openSettings(page)
    await settingsShown(page)
    serverDown = true
    await context.setOffline(true)
    await page.goto(`${origin}/`)
    await booted(page)
    await openSettings(page)
    await settingsShown(page)
    return []
  },
  /** With no server, a feature never used is not mistaken for an update. */
  async "offline-unvisited"(context) {
    const page = await openControlled(context)
    serverDown = true
    await context.setOffline(true)
    await page.reload()
    await booted(page)
    await mark(page)
    await openSettings(page)
    await page.waitForTimeout(5000)
    const retry = page.getByRole("button", { name: "Reload Chat" })
    await retry.waitFor({ state: "visible", timeout: 10_000 })
    check(await isMarked(page), "the offline page reloaded itself")
    check(
      (await page.getByText("Update required").count()) === 0,
      "the offline page said an update is required"
    )
    serverDown = false
    await context.setOffline(false)
    await retry.click()
    await settingsShown(page)
    check(await isMarked(page), "recovering reloaded the page")
    return []
  },
}

const selected = process.argv.slice(2).length
  ? process.argv.slice(2)
  : Object.keys(scenarios)
log(
  `origin=${origin} A=${await versionOf(buildA)} B=${await versionOf(buildB)}`
)
const browser = await chromium.launch({ headless: true })
const summary: Record<string, string[]> = {}
let failed = 0
for (const name of selected) {
  const scenario = scenarios[name]
  if (!scenario) throw new Error(`unknown scenario ${name}`)
  deploy(buildA)
  serverDown = false
  const context = await browser.newContext()
  try {
    const outcomes = await scenario(context)
    summary[name] = outcomes.map((o) => `${o.result}@${o.ms}ms`)
    for (const outcome of outcomes) {
      log(name, JSON.stringify(outcome))
      if (outcome.result !== "reloaded" || outcome.ms > maxReloadMs) failed += 1
    }
  } catch (error) {
    failed += 1
    summary[name] = [`threw: ${String(error).split("\n")[0]}`]
    log(name, "threw", error)
  } finally {
    await context.close()
  }
}
await browser.close()
server.close()
server6.close()
await rm(scratch, { recursive: true, force: true })
log("summary", JSON.stringify(summary))
log(`scenarios=${selected.length} failed=${failed}`)
process.exit(failed ? 1 : 0)
