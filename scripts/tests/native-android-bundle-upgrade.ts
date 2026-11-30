/**
 * Exercise the Android launch path with a real persisted Chromium service
 * worker. Serve the old PWA and the packaged replacement from one local
 * origin, just as a store update replaces assets without changing storage.
 *
 * Usage: bun scripts/tests/native-android-bundle-upgrade.ts OLD_PWA NEW_NATIVE NEW_VERSION
 * Build OLD_PWA with VITE_SIMULATOR=true VITE_SIMULATOR_PWA=true in simulator
 * mode, and NEW_NATIVE with VITE_SIMULATOR=true in capacitor mode. Run
 * cap copy android once so this test reads the generated Android start path.
 */
import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { extname, join, resolve, sep } from "node:path"
import { chromium, type BrowserContext, type Page } from "playwright"

const [oldBuild, nativeBuild, version] = process.argv.slice(2)
assert.ok(
  oldBuild && nativeBuild && version,
  "Pass OLD_PWA NEW_NATIVE NEW_VERSION"
)
const androidConfig = JSON.parse(
  await readFile("android/app/src/main/assets/capacitor.config.json", "utf8")
) as { server?: { appStartPath?: string } }
const startupPath = androidConfig.server?.appStartPath
assert.ok(startupPath, "Capacitor must launch at the packaged startup page")
await readFile(join(nativeBuild, startupPath))
const originalIndex = await readFile(join(oldBuild, "index.html"), "utf8")
assert.notEqual(
  await readFile(join(nativeBuild, "index.html"), "utf8"),
  originalIndex
)
await assert.rejects(readFile(join(nativeBuild, "sw.js")), { code: "ENOENT" })

const contentTypes: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
}
let current = resolve(oldBuild)
const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost")
  const path = extname(url.pathname) ? url.pathname : "/index.html"
  const file = resolve(current, `.${path}`)
  if (!file.startsWith(current + sep)) {
    response.writeHead(404).end()
    return
  }
  try {
    const body = await readFile(file)
    response.writeHead(200, {
      "content-type": contentTypes[extname(file)] ?? "application/octet-stream",
      "cache-control": "no-cache",
    })
    response.end(body)
  } catch {
    response.writeHead(404).end()
  }
})
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
const origin = `http://localhost:${(server.address() as AddressInfo).port}`
const profiles = await mkdtemp(join(tmpdir(), "ditto-native-upgrade-"))

const launch = async (profile: string): Promise<BrowserContext> => {
  const context = await chromium.launchPersistentContext(
    join(profiles, profile),
    {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
      headless: true,
      viewport: { width: 448, height: 997 },
      serviceWorkers: "allow",
      // Only the loopback server representing packaged assets is reachable.
      proxy: { server: "http://127.0.0.1:1", bypass: "localhost" },
    }
  )
  context.setDefaultTimeout(20_000)
  return context
}

const boot = (page: Page) =>
  page.waitForFunction(() => window.__dittoBooted === true, null, {
    timeout: 60_000,
  })

const addNativeBridge = (page: Page, launchUrl?: string) =>
  page.addInitScript((launchUrl) => {
    Object.assign(window, {
      androidBridge: {},
      Capacitor: {
        PluginHeaders: [
          {
            name: "App",
            methods: [
              { name: "addListener", rtype: "callback" },
              { name: "getLaunchUrl", rtype: "promise" },
            ],
          },
          {
            name: "FirebaseMessaging",
            methods: [
              { name: "addListener", rtype: "callback" },
              { name: "checkPermissions", rtype: "promise" },
              { name: "createChannel", rtype: "promise" },
            ],
          },
        ],
        nativeCallback: () => "fixture-listener",
        async nativePromise(_plugin: string, method: string) {
          if (method === "checkPermissions") return { receive: "denied" }
          if (method === "getLaunchUrl" && launchUrl) return { url: launchUrl }
          return undefined
        },
      },
    })
  }, launchUrl)

async function verifyStartup(
  page: Page,
  workers: "available" | "fail-once" | "unsupported" = "available"
) {
  await addNativeBridge(page)
  await page.addInitScript(
    ({ path, workers }) => {
      if (location.pathname !== path) return
      if (workers === "unsupported") {
        Object.defineProperty(navigator, "serviceWorker", { value: undefined })
      }
      if (workers !== "fail-once") return
      const getRegistration = navigator.serviceWorker.getRegistration.bind(
        navigator.serviceWorker
      )
      const unregister = ServiceWorkerRegistration.prototype.unregister
      let lookupFailed = false
      let unregisterFailed = false
      navigator.serviceWorker.getRegistration = async (url) => {
        if (!lookupFailed) {
          lookupFailed = true
          throw new Error("Fixture: lookup failed")
        }
        return getRegistration(url)
      }
      ServiceWorkerRegistration.prototype.unregister = async function () {
        if (!unregisterFailed) {
          unregisterFailed = true
          throw new Error("Fixture: unregister failed")
        }
        return unregister.call(this)
      }
    },
    { path: startupPath, workers }
  )
  const workerFailure = (operation: string) =>
    page.waitForEvent("console", (message) =>
      message.text().includes(`Fixture: ${operation} failed`)
    )
  const lookupFailed =
    workers === "fail-once" ? workerFailure("lookup") : undefined
  await page.goto(origin + startupPath, { waitUntil: "commit" })
  if (workers === "fail-once") {
    const retry = page.getByRole("button", { name: "Retry" })
    // Lookup and unregister failures each keep the stale shell from opening.
    await lookupFailed
    await page.getByRole("alert").waitFor()
    assert.equal(page.url(), origin + startupPath)
    const unregisterFailed = workerFailure("unregister")
    await retry.click()
    await unregisterFailed
    await page.getByRole("alert").waitFor()
    assert.equal(page.url(), origin + startupPath)
    await retry.click()
  }
  await page.waitForURL(origin + "/")
  await boot(page)
  await page.waitForFunction(
    (expected) => localStorage.getItem("app-version") === expected,
    version
  )
  await page.locator("#mobile-sidebar .mobile-home__bar").waitFor()
  assert.equal(await page.locator(".desktop-sidebar").count(), 0)
  assert.deepEqual(
    await page.evaluate(async () => ({
      controlled: Boolean(navigator.serviceWorker.controller),
      registrations: (await navigator.serviceWorker.getRegistrations()).length,
    })),
    { controlled: false, registrations: 0 }
  )
  // App routing can create its own entries. Back must never reopen the startup page.
  const devtools = await page.context().newCDPSession(page)
  const { entries } = await devtools.send("Page.getNavigationHistory")
  assert.ok(entries.every(({ url }) => url !== origin + startupPath))
  await devtools.detach()
}

let context: BrowserContext | undefined

try {
  context = await launch("upgrade")
  let page = context.pages()[0]
  await page.goto(origin)
  await boot(page)
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js")
    localStorage.setItem("upgrade-test-session", "preserve")
    document.cookie = "upgrade-test-cookie=preserve; Path=/; Max-Age=3600"
    const request = indexedDB.open("upgrade-test-drafts", 1)
    request.onupgradeneeded = () => request.result.createObjectStore("drafts")
    await new Promise<void>((done, reject) => {
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const transaction = db.transaction("drafts", "readwrite")
        transaction.objectStore("drafts").put("unsent draft", "chat")
        transaction.oncomplete = () => {
          db.close()
          done()
        }
        transaction.onerror = () => reject(transaction.error)
      }
    })
  })
  await page.evaluate(async () => {
    const active = (await navigator.serviceWorker.ready).active
    if (active?.state === "activated") return
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("Old Workbox worker did not activate")),
        20_000
      )
      active?.addEventListener("statechange", () => {
        if (active.state !== "activated") return
        clearTimeout(timeout)
        resolve()
      })
    })
  })
  console.log("Legacy Workbox worker activated.")
  await context.close()

  current = resolve(nativeBuild)
  context = await launch("upgrade")
  page = context.pages()[0]
  // Prove the pre-fix launch still loads the old HTML from Cache Storage
  // even after the embedded files have been replaced and Chromium restarted.
  const stale = await page.goto(origin)
  assert.ok(stale && stale.fromServiceWorker())
  assert.equal(await stale.text(), originalIndex)
  console.log(
    "The old launch path still serves the old HTML after replacement."
  )
  // The same URL in a browser must leave the current PWA worker installed.
  await page.goto(origin + startupPath, { waitUntil: "commit" })
  await page.waitForURL(origin + "/")
  assert.ok(
    await page.evaluate(async () =>
      Boolean((await navigator.serviceWorker.getRegistration("/"))?.active)
    )
  )
  console.log(
    "Visiting the startup URL in the browser leaves its PWA worker installed."
  )
  await context.close()

  context = await launch("upgrade")
  page = context.pages()[0]
  await verifyStartup(page, "fail-once")
  console.log(
    "Both worker failures held startup until Retry reached the new bundle."
  )
  assert.deepEqual(
    await page.evaluate(async () => {
      const request = indexedDB.open("upgrade-test-drafts", 1)
      const draft = await new Promise<unknown>((done, reject) => {
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const transaction = db.transaction("drafts")
          const value = transaction.objectStore("drafts").get("chat")
          transaction.oncomplete = () => db.close()
          value.onsuccess = () => done(value.result)
          value.onerror = () => reject(value.error)
        }
      })
      return {
        session: localStorage.getItem("upgrade-test-session"),
        cookie: document.cookie,
        draft,
      }
    }),
    {
      session: "preserve",
      cookie: "upgrade-test-cookie=preserve",
      draft: "unsent draft",
    }
  )
  await context.close()

  context = await launch("upgrade")
  await verifyStartup(context.pages()[0])
  await context.close()

  context = await launch("fresh")
  await verifyStartup(context.pages()[0])
  await context.close()

  context = await launch("unsupported-worker-api")
  await verifyStartup(context.pages()[0], "unsupported")
  await context.close()

  context = await launch("launch-link")
  page = context.pages()[0]
  await page.addInitScript(() => {
    localStorage.setItem(
      "connector-oauth-native:slack",
      JSON.stringify({
        state: "fixture-challenge",
        oauthState: "fixture-state",
        expiresAt: Date.now() + 60_000,
      })
    )
  })
  await addNativeBridge(
    page,
    "ai.omniaura.ditto://slack/callback?state=fixture-state&error=access_denied"
  )
  await page.goto(origin + startupPath, { waitUntil: "commit" })
  await page.waitForURL(/\/connect\/oauth\/slack\?/)
  await page
    .getByText("Authorization was cancelled.", { exact: true })
    .waitFor()
  console.log(
    "Passed upgrade, cold relaunch, fresh native launch, and native launch URL routing."
  )
} finally {
  await context?.close()
  server.closeAllConnections()
  await new Promise<void>((done) => server.close(() => done()))
  await rm(profiles, { recursive: true, force: true })
}
