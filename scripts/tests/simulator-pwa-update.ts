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
 * scenario passes when every page that pressed Update reloads onto build B.
 */
import { createHash } from "node:crypto"
import { readFile, stat } from "node:fs/promises"
import { createServer, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { extname, join, resolve, sep } from "node:path"
import { type BrowserContext, chromium, type Page } from "playwright"

const buildA = resolve(process.env.PWA_BUILD_A ?? "build-pwa-a")
const buildB = resolve(process.env.PWA_BUILD_B ?? "build-pwa-b")
const outcomeTimeoutMs = Number(process.env.PWA_OUTCOME_TIMEOUT_MS ?? 45_000)
// Inside the 30 s attempt budget, so a fixed build must ride it out.
const slowImageMs = Number(process.env.PWA_SLOW_IMAGE_MS ?? 20_000)

let current = buildA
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
    if (path.startsWith("/assets/")) {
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

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://harness.local")
  if (url.pathname === "/__slow-image") {
    // Stands in for a slow avatar or connector thumbnail: an image request
    // the worker's CacheFirst "images" route answers via the network.
    const ms = Number(url.searchParams.get("ms") ?? slowImageMs)
    const timer = setTimeout(() => {
      response.writeHead(200, {
        "content-type": "image/png",
        "cache-control": "no-store",
      })
      response.end(PIXEL)
    }, ms)
    request.on("close", () => clearTimeout(timer))
    return
  }
  void send(
    response,
    current,
    url.pathname === "/" ? "/index.html" : url.pathname
  )
})
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
const port = (server.address() as AddressInfo).port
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

/** Deploys build B and has the page discover it, as the 5 minute poll would. */
const discoverUpdate = async (page: Page) => {
  deploy(buildB)
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    await registration?.update()
  })
  await page
    .getByRole("button", { name: /Update now/ })
    .first()
    .waitFor({ state: "visible", timeout: 60_000 })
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
  await page
    .getByRole("button", { name: /Update now/ })
    .first()
    .click()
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
  if (result === "reloaded") await booted(page).catch(() => undefined)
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

/** Starts a request the old worker will still be handling when Update is pressed. */
const startSlow = async (
  page: Page,
  kind: "image" | "fetch",
  from: string
): Promise<void> => {
  await page.evaluate(
    ({ kind, url }) => {
      if (kind === "fetch") {
        void fetch(url).catch(() => undefined)
        return
      }
      const image = new Image()
      image.src = url
      document.body.append(image)
    },
    { kind, url: `${from}/__slow-image?ms=${slowImageMs}&t=${Date.now()}` }
  )
  await page.waitForTimeout(500)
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
  /** A cross-origin image (API-hosted avatar or media) still loading. */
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
  /** Same, but the slow request belongs to another window (a second tab / the PWA). */
  async "slow-image-other-tab"(context) {
    const page = await openControlled(context)
    const other = await openControlled(context)
    await discoverUpdate(page)
    await startSlow(other, "image", otherOrigin)
    return [await pressUpdate(page)]
  },
  /** Update in one tab, then in the second tab that the first one updated. */
  async "two-tabs"(context) {
    const page = await openControlled(context)
    const other = await openControlled(context)
    await discoverUpdate(page)
    await other
      .getByRole("button", { name: /Update now/ })
      .first()
      .waitFor({ state: "visible", timeout: 60_000 })
    const first = await pressUpdate(page)
    const second = await pressUpdate(other)
    return [first, second]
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
  const context = await browser.newContext()
  try {
    const outcomes = await scenario(context)
    summary[name] = outcomes.map((o) => `${o.result}@${o.ms}ms`)
    for (const outcome of outcomes) {
      log(name, JSON.stringify(outcome))
      if (outcome.result !== "reloaded") failed += 1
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
log("summary", JSON.stringify(summary))
log(`scenarios=${selected.length} failed=${failed}`)
process.exit(failed ? 1 : 0)
