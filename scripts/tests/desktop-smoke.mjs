import { strict as assert } from "node:assert"
import { spawn, spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { chromium } from "playwright"

const mainEntry = resolve("dist-electron/main/main.js")
const require = createRequire(import.meta.url)
const electronPath = require("electron")
const packagedExecutable = process.env.DITTO_DESKTOP_EXECUTABLE
const metricsPath = process.env.DITTO_DESKTOP_METRICS_PATH
const smokeMode = process.argv.includes("--simulator")
  ? "simulator"
  : process.argv.includes("--bundled")
    ? "bundled"
    : (process.argv.find((arg) => arg.startsWith("--mode="))?.slice(7) ??
      process.env.DITTO_DESKTOP_SMOKE_MODE ??
      "local")
const bundledSmokeURL = "ditto-desktop://app/"
const simulatorSmokeURL = process.env.DITTO_DESKTOP_SMOKE_URL
const extraLaunchArgs = (process.env.DITTO_DESKTOP_EXTRA_ARGS ?? "")
  .split(/\s+/)
  .filter(Boolean)
const smokeTimeoutMs = readPositiveIntegerEnv(
  "DITTO_DESKTOP_SMOKE_TIMEOUT_MS",
  180_000
)

let server
let desktopURL
let simulatorProcess
let simulatorProcessShutdownExpected = false
let browser
let electronProcess
let page

if (!["bundled", "local", "simulator"].includes(smokeMode)) {
  console.error(
    `Invalid DITTO_DESKTOP_SMOKE_MODE: ${smokeMode}. Expected local, bundled, or simulator.`
  )
  process.exit(1)
}

const smokeWatchdog = setTimeout(() => {
  console.error(
    `Desktop smoke timed out after ${smokeTimeoutMs}ms in ${smokeMode} mode`
  )
  browser?.close().catch(() => {})
  electronProcess?.kill("SIGKILL")
  simulatorProcess?.kill("SIGKILL")
  process.exit(1)
}, smokeTimeoutMs)
smokeWatchdog.unref?.()

if (packagedExecutable && !existsSync(packagedExecutable)) {
  console.error(`Missing packaged desktop executable: ${packagedExecutable}`)
  process.exit(1)
}

if (!packagedExecutable && !existsSync(mainEntry)) {
  console.error("Missing dist-electron/main/main.js")
  console.error("Run `bun run desktop:build` before the desktop smoke test.")
  process.exit(1)
}

const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Ditto Desktop Smoke</title>
  </head>
  <body data-loaded="true">
    <main id="root">Desktop smoke route ready</main>
  </body>
</html>`

const OAUTH_PROVIDER_SMOKE_FIXTURES = [
  {
    host: "accounts.google.com",
    label: "Google",
    navigationPath: "/v3/signin/identifier",
    navigationURL: "https://accounts.google.com/v3/signin/identifier",
    startPath: "/o/oauth2/v2/auth",
    startURL:
      "https://accounts.google.com/o/oauth2/v2/auth?client_id=ditto-smoke",
    title: "Google OAuth Fixture",
  },
  {
    host: "github.com",
    label: "GitHub",
    navigationPath: "/login",
    navigationURL: "https://github.com/login",
    startPath: "/login/oauth/authorize",
    startURL: "https://github.com/login/oauth/authorize?client_id=ditto-smoke",
    title: "GitHub OAuth Fixture",
  },
  {
    host: "appleid.apple.com",
    label: "Apple",
    navigationPath: "/sign-in",
    navigationURL: "https://appleid.apple.com/sign-in",
    startPath: "/auth/authorize",
    startURL: "https://appleid.apple.com/auth/authorize?client_id=ditto-smoke",
    title: "Apple OAuth Fixture",
  },
  {
    host: "x.com",
    label: "Twitter/X",
    navigationPath: "/i/flow/login",
    navigationURL: "https://x.com/i/flow/login",
    startPath: "/i/oauth2/authorize",
    startURL: "https://x.com/i/oauth2/authorize?client_id=ditto-smoke",
    title: "Twitter/X OAuth Fixture",
  },
]

// FB-13: the connect flows open a blank window inside the click and point it
// at the provider once the backend has minted a link.
const CONNECTION_POPUP_SMOKE_FIXTURE = {
  host: "connect.composio.dev",
  path: "/link/lk_ditto_smoke",
  title: "Composio Connect Fixture",
  url: "https://connect.composio.dev/link/lk_ditto_smoke",
}

const FIREBASE_AUTH_CALLBACK_SMOKE_FIXTURE = {
  host: "heyditto.ai",
  path: "/__/auth/handler",
  title: "Firebase Auth Callback Fixture",
  url: "https://heyditto.ai/__/auth/handler?apiKey=ditto-smoke",
}

if (smokeMode === "local") {
  server = createServer((_request, response) => {
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
    })
    response.end(html)
  })

  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })

  const address = server.address()
  assert(address && typeof address === "object")
  desktopURL = `http://127.0.0.1:${address.port}/`
} else if (smokeMode === "simulator") {
  desktopURL = simulatorSmokeURL ?? (await startSimulatorForSmoke())
  if (simulatorSmokeURL) {
    await waitForURL(desktopURL)
  }
} else {
  desktopURL = bundledSmokeURL
}

function getURLOrigin(rawURL) {
  const parsed = new URL(rawURL)
  if (
    parsed.protocol === "ditto-desktop:" &&
    parsed.hostname === "app" &&
    !parsed.port &&
    !parsed.username &&
    !parsed.password
  ) {
    return "ditto-desktop://app"
  }
  return parsed.origin
}

const expectedDesktopOrigin = getURLOrigin(desktopURL)
const userDataDir = mkdtempSync(join(tmpdir(), "ditto-desktop-smoke-"))
const externalOpenLogPath = join(userDataDir, "external-open.jsonl")
const channelFixtureDir = join(userDataDir, "channel-fixtures")
mkdirSync(channelFixtureDir)
const quoteFixture = (value) => `'${value.replaceAll("'", "'\\''")}'`
const channelFixtureScript = resolve(
  "desktop/runtime/tests/fixtures/channel-sidecar.cjs"
)
for (const service of ["discord", "telegram"]) {
  if (process.platform === "win32") {
    writeFileSync(
      join(channelFixtureDir, `ditto-${service}-sidecar.cmd`),
      `@echo off\r\nsetlocal\r\nset "DITTO_CHANNEL_FIXTURE_SERVICE=${service}"\r\n"${process.execPath}" "${channelFixtureScript}" %*\r\n`
    )
  } else {
    writeFileSync(
      join(channelFixtureDir, `ditto-${service}-sidecar`),
      `#!/bin/sh\nexport DITTO_CHANNEL_FIXTURE_SERVICE=${service}\nexec ${quoteFixture(process.execPath)} ${quoteFixture(channelFixtureScript)} "$@"\n`,
      { mode: 0o700 }
    )
  }
}
const env = {
  ...process.env,
  DITTO_DESKTOP_ENABLE_SMOKE_HOOKS: "true",
  DITTO_DESKTOP_EXTERNAL_OPEN_LOG_PATH: externalOpenLogPath,
  // In packaged bundled mode, explicitly try passing a remote URL to prove
  // packaged builds refuse it and load the local bundled UI instead.
  DITTO_DESKTOP_URL:
    smokeMode === "bundled" && packagedExecutable
      ? "https://assistant.heyditto.ai/"
      : desktopURL,
  DITTO_DESKTOP_USER_DATA_DIR: userDataDir,
  DITTO_DESKTOP_CHANNEL_FIXTURE_DIR: channelFixtureDir,
  ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
}

delete env.ELECTRON_RUN_AS_NODE

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function readPositiveIntegerEnv(name, fallback) {
  const rawValue = process.env[name]
  if (!rawValue) return fallback

  const value = Number(rawValue)
  if (Number.isInteger(value) && value > 0) return value

  console.error(
    `Invalid ${name}: ${rawValue}. Expected a positive integer millisecond value.`
  )
  process.exit(1)
}

function logSimulatorSmokeStep(message) {
  if (smokeMode === "simulator") {
    console.log(`Desktop simulator smoke: ${message}`)
  }
}

async function findAvailableLoopbackPort() {
  const portServer = createServer()
  await new Promise((resolve, reject) => {
    portServer.once("error", reject)
    portServer.listen(0, "127.0.0.1", resolve)
  })

  const address = portServer.address()
  assert(address && typeof address === "object")
  const port = address.port

  await new Promise((resolve, reject) => {
    portServer.close((error) => {
      if (error) reject(error)
      else resolve()
    })
  })

  return port
}

async function isURLAvailable(url) {
  try {
    const response = await fetch(url, { method: "GET" })
    return response.status < 500
  } catch {
    return false
  }
}

async function waitForURL(url, timeoutMs = 45_000) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (await isURLAvailable(url)) return
    await wait(500)
  }

  throw new Error(`Timed out waiting for ${url}`)
}

async function startSimulatorForSmoke() {
  const port =
    process.env.DITTO_DESKTOP_SIMULATOR_PORT ??
    String(await findAvailableLoopbackPort())
  const url = `http://127.0.0.1:${port}/?desktopSmoke=1`

  logSimulatorSmokeStep(`starting simulator at ${url}`)
  simulatorProcess = spawn(
    "bun",
    ["run", "simulator", "--host", "127.0.0.1", "--port", port, "--strictPort"],
    {
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    }
  )

  let simulatorOutput = ""
  const appendOutput = (chunk) => {
    simulatorOutput += chunk.toString()
    if (simulatorOutput.length > 8_000) {
      simulatorOutput = simulatorOutput.slice(-8_000)
    }
  }
  simulatorProcess.stdout?.on("data", appendOutput)
  simulatorProcess.stderr?.on("data", appendOutput)

  simulatorProcess.once("exit", (code, signal) => {
    if (simulatorProcessShutdownExpected) return
    if (code === 0 || signal) return
    console.error(
      `Desktop simulator smoke server exited early: code=${code} signal=${signal}\n${simulatorOutput}`
    )
  })

  try {
    await waitForURL(url)
  } catch (error) {
    throw new Error(`${error.message}\n${simulatorOutput}`)
  }

  logSimulatorSmokeStep("simulator server is ready")
  return url
}

function getDirectorySize(path) {
  const stats = statSync(path)
  if (!stats.isDirectory()) return stats.size

  return readdirSync(path).reduce(
    (total, entry) => total + getDirectorySize(join(path, entry)),
    0
  )
}

function getPathSizeBytes(path) {
  if (process.platform !== "win32") {
    const output = runText("du", ["-sk", path])
    const kib = Number(output.split(/\s+/)[0])
    if (Number.isFinite(kib)) return kib * 1024
  }

  return getDirectorySize(path)
}

function findPackagedAppRoot(executable) {
  if (!executable) return null

  let current = resolve(executable)
  while (current !== dirname(current)) {
    if (current.endsWith(".app")) return current
    current = dirname(current)
  }

  return dirname(resolve(executable))
}

function runText(command, args) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: "pipe",
  })

  if (result.status !== 0) return ""
  return result.stdout.trim()
}

function readExternalOpenRecords(path) {
  if (!existsSync(path)) return []

  return readFileSync(path, "utf8")
    .trim()
    .split(/\n+/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

function getUnixChildPids(pid) {
  const childPids = runText("pgrep", ["-P", String(pid)])
    .split(/\s+/)
    .filter(Boolean)
    .map((value) => Number(value))
    .filter(Number.isFinite)

  return childPids.flatMap((childPid) => [
    childPid,
    ...getUnixChildPids(childPid),
  ])
}

function getProcessTreePids(pid) {
  if (!pid) return []
  if (process.platform === "win32") return [pid]
  return [pid, ...getUnixChildPids(pid)]
}

function getRssBytes(pids) {
  if (pids.length === 0) return null

  if (process.platform === "win32") {
    const output = runText("powershell", [
      "-NoProfile",
      "-Command",
      `$ids=@(${pids.join(",")}); ` +
        "(Get-Process -Id $ids -ErrorAction SilentlyContinue | " +
        "Measure-Object -Property WorkingSet64 -Sum).Sum",
    ])
    const bytes = Number(output)
    return Number.isFinite(bytes) ? bytes : null
  }

  const output = runText("ps", ["-o", "rss=", "-p", pids.join(",")])
  const kib = output
    .split(/\s+/)
    .filter(Boolean)
    .map((value) => Number(value))
    .filter(Number.isFinite)
    .reduce((total, value) => total + value, 0)

  return kib > 0 ? kib * 1024 : null
}

function writeMetrics(metrics) {
  if (!metricsPath) return

  mkdirSync(dirname(metricsPath), { recursive: true })
  writeFileSync(metricsPath, `${JSON.stringify(metrics, null, 2)}\n`)
}

async function closeServer(server) {
  if (!server?.listening) return
  await new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error)
      else resolve()
    })
  })
}

async function closeChildProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return
  }

  await new Promise((resolve) => {
    const forceKillTimer = setTimeout(() => {
      if (process.platform === "win32" && child.pid) {
        spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
          stdio: "ignore",
        })
      }
      child.kill("SIGKILL")
    }, 5_000)

    child.once("exit", () => {
      clearTimeout(forceKillTimer)
      resolve()
    })

    child.kill()
  })
}

const closeElectronProcess = closeChildProcess

async function waitForDevToolsURL(process) {
  let stderr = ""
  let stdout = ""

  return await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(
        new Error(
          `Timed out waiting for Electron remote debugging URL.\n${stderr}\n${stdout}`
        )
      )
    }, 30_000)

    process.stderr?.on("data", (chunk) => {
      stderr += chunk.toString()
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/)
      if (match) {
        clearTimeout(timeout)
        resolve(match[1])
      }
    })
    process.stdout?.on("data", (chunk) => {
      stdout = (stdout + chunk.toString()).slice(-8000)
    })

    process.on("exit", (code, signal) => {
      clearTimeout(timeout)
      reject(
        new Error(
          `Electron exited before remote debugging was ready: code=${code} signal=${signal}\n${stderr}\n${stdout}`
        )
      )
    })
  })
}

function getDevToolsEndpoint(devToolsWebSocketURL) {
  const url = new URL(devToolsWebSocketURL)
  url.protocol = url.protocol === "wss:" ? "https:" : "http:"
  url.pathname = ""
  url.search = ""
  url.hash = ""
  return url.toString()
}

function getPageCount(browser) {
  return browser
    .contexts()
    .reduce((total, context) => total + context.pages().length, 0)
}

async function waitForSmokePage(browser) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    for (const context of browser.contexts()) {
      const page = context.pages().find((page) => {
        try {
          return getURLOrigin(page.url()) === expectedDesktopOrigin
        } catch {
          return false
        }
      })
      if (page) return page
    }

    await wait(200)
  }

  throw new Error("Timed out waiting for the Electron smoke page")
}

async function routeAuthPopupFixtures(browser) {
  for (const context of browser.contexts()) {
    await context.route(
      `https://${FIREBASE_AUTH_CALLBACK_SMOKE_FIXTURE.host}/**`,
      (route) => {
        route.fulfill({
          body: `<!doctype html>
<html>
  <head><title>${FIREBASE_AUTH_CALLBACK_SMOKE_FIXTURE.title}</title></head>
  <body data-auth-callback-fixture="true">
    <main id="firebase-auth-callback-fixture">Firebase auth callback fixture</main>
  </body>
</html>`,
          contentType: "text/html; charset=utf-8",
          status: 200,
        })
      }
    )

    await context.route(
      `https://${CONNECTION_POPUP_SMOKE_FIXTURE.host}/**`,
      (route) => {
        route.fulfill({
          body: `<!doctype html>
<html>
  <head><title>${CONNECTION_POPUP_SMOKE_FIXTURE.title}</title></head>
  <body data-connection-popup-fixture="true">
    <main id="connection-popup-fixture">Composio connect fixture</main>
  </body>
</html>`,
          contentType: "text/html; charset=utf-8",
          status: 200,
        })
      }
    )

    for (const fixture of OAUTH_PROVIDER_SMOKE_FIXTURES) {
      await context.route(`https://${fixture.host}/**`, (route) => {
        const url = new URL(route.request().url())

        route.fulfill({
          body: `<!doctype html>
<html>
  <head><title>${fixture.title}</title></head>
  <body data-auth-popup-fixture="true" data-auth-popup-host="${url.hostname}">
    <main id="${fixture.host.replaceAll(".", "-")}-auth-fixture">${fixture.label} OAuth fixture</main>
  </body>
</html>`,
          contentType: "text/html; charset=utf-8",
          status: 200,
        })
      })
    }
  }
}

async function assertAuthCallbackPopupFixture(browser, page) {
  const pageCountBeforePopup = getPageCount(browser)

  await page.evaluate((url) => {
    window.open(url, "_blank")
  }, FIREBASE_AUTH_CALLBACK_SMOKE_FIXTURE.url)
  await waitForPageCount(browser, pageCountBeforePopup + 1)

  const authPopup = await waitForAuthPopupPage(
    browser,
    FIREBASE_AUTH_CALLBACK_SMOKE_FIXTURE.host
  )
  await authPopup.waitForFunction(
    () => document.body.dataset.authCallbackFixture === "true"
  )
  const authPopupState = await authPopup.evaluate(() => ({
    hasIpcRenderer: typeof globalThis.ipcRenderer !== "undefined",
    hasProcess: typeof globalThis.process !== "undefined",
    hasRequire: typeof globalThis.require !== "undefined",
    title: document.title,
    url: location.href,
  }))

  const callbackURL = new URL(authPopupState.url)
  assert.equal(authPopupState.title, FIREBASE_AUTH_CALLBACK_SMOKE_FIXTURE.title)
  assert.equal(callbackURL.hostname, FIREBASE_AUTH_CALLBACK_SMOKE_FIXTURE.host)
  assert.equal(callbackURL.pathname, FIREBASE_AUTH_CALLBACK_SMOKE_FIXTURE.path)
  assert.equal(authPopupState.hasProcess, false)
  assert.equal(authPopupState.hasRequire, false)
  assert.equal(authPopupState.hasIpcRenderer, false)

  await authPopup.close()
  await waitForPageCount(browser, pageCountBeforePopup)
}

async function assertConnectionPopupFixture(browser, page) {
  const pageCountBeforePopup = getPageCount(browser)

  // As openComposioConnectPopup does: a blank window opened in the click,
  // which must exist for the connect flow to continue at all.
  const opened = await page.evaluate(() => {
    const popup = window.open(
      "",
      "ditto-composio-connect-smoke",
      "popup,width=560,height=760"
    )
    window.__dittoSmokeConnectionPopup = popup
    return popup !== null
  })
  assert.equal(opened, true, "blank connection popup was denied")
  await waitForPageCount(browser, pageCountBeforePopup + 1)

  await page.evaluate((url) => {
    window.__dittoSmokeConnectionPopup.location.href = url
  }, CONNECTION_POPUP_SMOKE_FIXTURE.url)
  const popup = await waitForAuthPopupPage(
    browser,
    CONNECTION_POPUP_SMOKE_FIXTURE.host
  )
  await popup.waitForFunction(
    () => document.body.dataset.connectionPopupFixture === "true"
  )
  const popupState = await popup.evaluate(() => ({
    hasDesktopBridge: typeof globalThis.dittoDesktop !== "undefined",
    hasIpcRenderer: typeof globalThis.ipcRenderer !== "undefined",
    hasProcess: typeof globalThis.process !== "undefined",
    hasRequire: typeof globalThis.require !== "undefined",
    // A provider page must not chain its own blank windows.
    nestedBlankOpened: window.open("", "_blank") !== null,
    title: document.title,
    url: location.href,
  }))
  assert.equal(popupState.title, CONNECTION_POPUP_SMOKE_FIXTURE.title)
  assert.equal(
    new URL(popupState.url).pathname,
    CONNECTION_POPUP_SMOKE_FIXTURE.path
  )
  assert.equal(popupState.hasDesktopBridge, false)
  assert.equal(popupState.hasProcess, false)
  assert.equal(popupState.hasRequire, false)
  assert.equal(popupState.hasIpcRenderer, false)
  assert.equal(popupState.nestedBlankOpened, false)
  await wait(300)
  assert.equal(getPageCount(browser), pageCountBeforePopup + 1)

  // The hosted flow ends on Ditto's own callback inside the same window.
  const callbackURL = new URL(page.url())
  callbackURL.search = "?composio_connection=complete"
  await popup.evaluate((url) => {
    location.href = url
  }, callbackURL.toString())
  await popup.waitForURL((url) => url.searchParams.has("composio_connection"))
  await popup.evaluate(() => window.close())
  await waitForPageCount(browser, pageCountBeforePopup)
}

async function assertSizedProviderPopupFixture(browser, page) {
  const pageCountBeforePopup = getPageCount(browser)
  // As useSlack and useDiscord do: the authorize URL itself, as a sized popup.
  const opened = await page.evaluate(
    (url) =>
      window.open(url, "slack-oauth", "width=500,height=600,popup=1") !== null,
    CONNECTION_POPUP_SMOKE_FIXTURE.url
  )
  assert.equal(opened, true, "sized provider popup was denied")
  const popup = await waitForAuthPopupPage(
    browser,
    CONNECTION_POPUP_SMOKE_FIXTURE.host
  )
  await popup.waitForFunction(
    () => document.body.dataset.connectionPopupFixture === "true"
  )
  assert.equal(
    await popup.evaluate(() => typeof globalThis.dittoDesktop),
    "undefined"
  )
  await popup.close()
  await waitForPageCount(browser, pageCountBeforePopup)
}

async function assertAuthPopupFixture(browser, page, fixture) {
  const pageCountBeforePopup = getPageCount(browser)

  await page.evaluate((url) => {
    window.open(url, "_blank")
  }, fixture.startURL)
  await waitForPageCount(browser, pageCountBeforePopup + 1)

  const authPopup = await waitForAuthPopupPage(browser, fixture.host)
  await authPopup.waitForFunction(
    () => document.body.dataset.authPopupFixture === "true"
  )
  const authPopupState = await authPopup.evaluate(() => ({
    hasIpcRenderer: typeof globalThis.ipcRenderer !== "undefined",
    hasProcess: typeof globalThis.process !== "undefined",
    hasRequire: typeof globalThis.require !== "undefined",
    title: document.title,
    url: location.href,
  }))
  assert.equal(authPopupState.title, fixture.title)
  assert.equal(new URL(authPopupState.url).hostname, fixture.host)
  assert.equal(new URL(authPopupState.url).pathname, fixture.startPath)
  assert.equal(authPopupState.hasProcess, false)
  assert.equal(authPopupState.hasRequire, false)
  assert.equal(authPopupState.hasIpcRenderer, false)

  await authPopup.goto(fixture.navigationURL)
  await authPopup.waitForFunction(
    () => document.body.dataset.authPopupFixture === "true"
  )
  assert.equal(new URL(authPopup.url()).hostname, fixture.host)
  assert.equal(new URL(authPopup.url()).pathname, fixture.navigationPath)
  await authPopup.close()
  await waitForPageCount(browser, pageCountBeforePopup)
}

async function dismissSimulatorBlockingOverlays(page) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const tosDialog = page.getByRole("alertdialog").filter({
      hasText: "Terms of Service",
    })
    if (await tosDialog.count()) {
      await page.locator("#tos-age-acknowledgement").check({ force: true })
      await page.getByRole("button", { name: "Accept" }).click({ force: true })
      await page.waitForTimeout(400)
      continue
    }

    const overlayCount = await page
      .locator('[data-slot="dialog-overlay"]')
      .count()
    if (overlayCount === 0) return

    const closeButton = page.getByRole("button", { name: "Close" })
    if (await closeButton.count()) {
      await closeButton
        .first()
        .click({ force: true, timeout: 2_000 })
        .catch(() => {})
    } else {
      await page.keyboard.press("Escape")
    }
    await page.waitForTimeout(250)
  }

  const remainingOverlays = await page
    .locator('[data-slot="dialog-overlay"]')
    .count()
  assert.equal(remainingOverlays, 0)
}

async function assertSimulatorAppSmoke(page) {
  logSimulatorSmokeStep("waiting for real app desktop UI")
  await page.locator("body.platform-desktop-app").waitFor({
    state: "attached",
    timeout: 45_000,
  })

  await dismissSimulatorBlockingOverlays(page)

  logSimulatorSmokeStep(
    "verifying the current Ditto app and native Settings integration"
  )
  await page.waitForFunction(
    () => Boolean(window.__dittoSimulator?.openSettingsTab),
    null,
    { timeout: 15000 }
  )
  await page.evaluate(() =>
    window.__dittoSimulator.openSettingsTab("local-computer")
  )
  await page.getByTestId("local-computer-open-engines").click()
  const group = page.getByRole("region", { name: "On this computer" })
  // V2SettingsGroup is a labelled section, exposed as a region to assistive tech.
  await group.getByRole("button", { name: "Choose project" }).waitFor()
  const task = group.getByRole("textbox", { name: "Local coding task" })
  const draft = "Desktop fixture draft: preserve this across reloads. ✓"
  await task.fill(draft)
  await page.reload()
  await page.waitForFunction(
    () => Boolean(window.__dittoSimulator?.openSettingsTab),
    null,
    { timeout: 15000 }
  )
  await page.evaluate(() =>
    window.__dittoSimulator.openSettingsTab("local-computer")
  )
  await page.getByTestId("local-computer-open-engines").click()
  await task.waitFor()
  assert.equal(await task.inputValue(), draft)
  assert.equal(
    await group.getByRole("button", { name: "Run locally" }).isDisabled(),
    true
  )
  const geometry = await group.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return {
      width: rect.width,
      height: rect.height,
      right: rect.right,
      viewport: innerWidth,
    }
  })
  assert.ok(
    geometry.width > 0 && geometry.height > 0,
    "Native controls must actually render"
  )
  assert.ok(
    geometry.right <= geometry.viewport + 1,
    "Native controls must fit the app viewport"
  )
  const screenshot = resolve(".tmp/desktop-current-app.png")
  await page.screenshot({ path: screenshot })
  logSimulatorSmokeStep(
    "current-app native Settings and reload-safe draft passed; screenshot " +
      screenshot
  )
  assert.equal(
    existsSync(join(userDataDir, "local-channels", "fixture-requests.jsonl")),
    false,
    "Opening Ditto must not access provider accounts before a local service is managed"
  )
  await page.evaluate(() => window.__dittoSimulator.openNewChat())
  for (const service of ["discord", "telegram"]) {
    const label = service === "discord" ? "Discord" : "Telegram"
    const row = page
      .getByRole("button", {
        name: `${service} fixture conversation, Local ${label}`,
        exact: true,
      })
      .first()
    if (service === "discord") {
      await page
        .getByRole("button", { name: /^Discord\b/ })
        .first()
        .click()
    } else {
      await page.getByRole("button", { name: "Tools" }).first().click()
      await page
        .getByRole("menuitem", { name: `${label} on this Mac`, exact: true })
        .first()
        .click()
    }
    const expand = page.getByRole("button", {
      name: `Expand ${label} chats`,
      exact: true,
    })
    if (await expand.count()) await expand.first().click()
    await page
      .getByRole("button", { name: `Manage ${label} on this Mac`, exact: true })
      .first()
      .click()
    await row.click({ timeout: 15000 })
    const chat = page.getByRole("region", {
      name: `${label} local chat`,
      exact: true,
    })
    await chat
      .getByText(`${service} local fixture`, { exact: true })
      .waitFor({ timeout: 15000 })
    const field = chat.locator("textarea")
    const text = `Disposable ${label} native send fixture`
    await field.fill(text)
    await chat
      .getByRole("button", { name: "Send message", exact: true })
      .click()
    await chat.getByText(text, { exact: true }).waitFor({ timeout: 15000 })
    await page.waitForFunction(
      (name) => {
        const root = [...document.querySelectorAll("section")].find(
          (el) => el.getAttribute("aria-label") === name
        )
        return root?.querySelector("textarea")?.value === ""
      },
      `${label} local chat`,
      { timeout: 15000 }
    )
    const ambiguous = `${label} fixture ambiguous send`
    await field.fill(ambiguous)
    await chat
      .getByRole("button", { name: "Send message", exact: true })
      .click()
    await chat.getByText(ambiguous, { exact: true }).waitFor({ timeout: 15000 })
    assert.equal(
      await field.inputValue(),
      ambiguous,
      "An uncertain receipt must preserve the native draft"
    )
    await page.waitForFunction(
      (name) => {
        const root = [...document.querySelectorAll("section")].find(
          (el) => el.getAttribute("aria-label") === name
        )
        return (
          root?.querySelector('button[aria-label="Send message"]')?.disabled ===
          false
        )
      },
      `${label} local chat`,
      { timeout: 15000 }
    )
    await chat
      .getByRole("button", { name: "Send message", exact: true })
      .click()
    await page.waitForFunction(
      (name) => {
        const root = [...document.querySelectorAll("section")].find(
          (el) => el.getAttribute("aria-label") === name
        )
        return root?.querySelector("textarea")?.value === ""
      },
      `${label} local chat`,
      { timeout: 15000 }
    )
    const requests = readFileSync(
      join(userDataDir, "local-channels", "fixture-requests.jsonl"),
      "utf8"
    )
      .trim()
      .split("\n")
      .map(JSON.parse)
    const sends = requests.filter(
      (r) =>
        r.service === service &&
        r.method === "message.send" &&
        r.params?.content === ambiguous
    )
    assert.equal(
      sends.length,
      1,
      "Uncertain UI retry must not submit a second native send"
    )
    assert.equal(
      requests.filter(
        (r) =>
          r.service === service &&
          r.method === "message.receipt" &&
          r.params?.idempotencyKey === sends[0].params.idempotencyKey
      ).length,
      1
    )
    await page.screenshot({
      path: resolve(`.tmp/desktop-local-${service}.png`),
    })
    logSimulatorSmokeStep(
      `${label} native transcript, confirmed send, lost-response receipt recovery and composer cleanup passed using disposable peer`
    )
  }
}

async function waitForPageCount(browser, expectedCount) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (getPageCount(browser) === expectedCount) return
    await wait(100)
  }

  throw new Error(
    `Timed out waiting for ${expectedCount} Electron pages; saw ${getPageCount(browser)}`
  )
}

async function waitForAuthPopupPage(browser, hostname) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    for (const context of browser.contexts()) {
      const page = context.pages().find((page) => {
        try {
          return new URL(page.url()).hostname === hostname
        } catch {
          return false
        }
      })
      if (page) return page
    }

    await wait(100)
  }

  throw new Error("Timed out waiting for the Electron auth popup page")
}

async function setElectronWindowBounds(browser, page, bounds) {
  if (typeof browser.newBrowserCDPSession === "function") {
    let session
    try {
      session = await browser.newBrowserCDPSession()
      const targets = await session.send("Target.getTargets")
      const target = targets.targetInfos.find((targetInfo) => {
        return targetInfo.type === "page" && targetInfo.url === page.url()
      })

      if (!target) {
        throw new Error(`No CDP page target found for ${page.url()}`)
      }

      const { windowId } = await session.send("Browser.getWindowForTarget", {
        targetId: target.targetId,
      })

      await session.send("Browser.setWindowBounds", {
        bounds: {
          height: bounds.height,
          left: bounds.x,
          top: bounds.y,
          width: bounds.width,
          windowState: "normal",
        },
        windowId,
      })
      await wait(500)

      const result = await session.send("Browser.getWindowBounds", {
        windowId,
      })

      return {
        height: result.bounds.height ?? bounds.height,
        width: result.bounds.width ?? bounds.width,
        x: result.bounds.left ?? bounds.x,
        y: result.bounds.top ?? bounds.y,
      }
    } catch {
      // Fall through to the DOM APIs below for older Chromium/Electron builds.
    } finally {
      await session?.detach().catch(() => {})
    }
  }

  return await page.evaluate((nextBounds) => {
    window.moveTo(nextBounds.x, nextBounds.y)
    window.resizeTo(nextBounds.width, nextBounds.height)

    return {
      height: window.outerHeight,
      width: window.outerWidth,
      x: window.screenX,
      y: window.screenY,
    }
  }, bounds)
}

async function waitForPersistedWindowState(path) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (existsSync(path)) {
      try {
        const state = JSON.parse(readFileSync(path, "utf8"))
        const hasValidBounds =
          typeof state.width === "number" &&
          typeof state.height === "number" &&
          state.width >= 900 &&
          state.height >= 640

        if (hasValidBounds) {
          return state
        }
      } catch {
        // Keep polling while Electron finishes writing the state file.
      }
    }

    await wait(100)
  }

  throw new Error(
    `Timed out waiting for persisted Electron window state ${path}`
  )
}

try {
  const launchStartedAt = performance.now()
  electronProcess = spawn(
    packagedExecutable ?? electronPath,
    [
      ...extraLaunchArgs,
      ...(smokeMode === "local" ? ["--use-fake-device-for-media-stream"] : []),
      "--remote-debugging-port=0",
      ...(packagedExecutable ? [] : [mainEntry]),
      `--user-data-dir=${userDataDir}`,
    ],
    {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    }
  )

  const devToolsURL = await waitForDevToolsURL(electronProcess)
  browser = await chromium.connectOverCDP(getDevToolsEndpoint(devToolsURL), {
    timeout: 30_000,
  })
  if (smokeMode === "local") {
    await routeAuthPopupFixtures(browser)
  }

  page = await waitForSmokePage(browser)
  page.on("console", (message) => {
    if (smokeMode === "simulator" && message.type() === "error") {
      console.error(`Desktop simulator page error: ${message.text()}`)
    }
  })
  page.on("pageerror", (error) => {
    if (smokeMode === "simulator") {
      console.error(`Desktop simulator page exception: ${error.message}`)
    }
  })
  await page.waitForLoadState("domcontentloaded")

  if (smokeMode === "local") {
    await page.waitForFunction(() => document.body.dataset.loaded === "true")
  } else {
    await page.waitForFunction(
      () =>
        document.title.trim().length > 0 &&
        document.body.childElementCount > 0 &&
        !!document.querySelector("#root"),
      null,
      {
        timeout: 45_000,
      }
    )
  }

  const readyAt = performance.now()

  if (smokeMode === "simulator") {
    await assertSimulatorAppSmoke(page)
  }

  const result = await page.evaluate(async () => {
    const bridge = window.dittoDesktop
    const allowedExternal = bridge
      ? await bridge.openExternal("https://checkout.stripe.com/desktop-smoke")
      : null
    const allowedDocsExternal = bridge
      ? await bridge.openExternal("https://developers.openai.com/codex/mcp")
      : null
    // Any web link opens; a credential-bearing one is still refused.
    const chatLinkExternal = bridge
      ? await bridge.openExternal("https://cadmind.ai/desktop-smoke")
      : null
    const blockedExternal = bridge
      ? await bridge.openExternal(
          "https://smoke-user:smoke-pass@example.com/blocked?token=secret-token#id_token=secret-id"
        )
      : null
    const authSessionClear = bridge ? await bridge.clearAuthSession() : null

    return {
      allowedExternal,
      allowedDocsExternal,
      authSessionClear,
      blockedExternal,
      chatLinkExternal,
      hasBridge: !!bridge,
      hasIpcRenderer: typeof globalThis.ipcRenderer !== "undefined",
      hasProcess: typeof globalThis.process !== "undefined",
      hasRequire: typeof globalThis.require !== "undefined",
      hasRoot: !!document.querySelector("#root"),
      platform: bridge?.platform ?? null,
      title: document.title,
      url: location.href,
    }
  })

  if (smokeMode === "local") {
    assert.equal(result.title, "Ditto Desktop Smoke")
  } else {
    assert.equal(getURLOrigin(result.url), expectedDesktopOrigin)
    assert.ok(result.title.trim().length > 0)
    assert.equal(result.hasRoot, true)
  }

  assert.equal(result.hasBridge, true)
  assert.equal(result.platform, "electron")
  const localRuntime = await page.evaluate(async () => {
    const local = window.dittoDesktop?.local
    return local ? await local.status() : null
  })
  assert.equal(
    localRuntime?.ok,
    true,
    "Native runtime must load in the actual Electron process"
  )
  assert.equal(localRuntime.value.workspace, null)
  assert.deepEqual(localRuntime.value.active, [])
  assert.equal(localRuntime.value.providers.length, 4)
  assert.deepEqual(localRuntime.value.runs, [])
  assert.equal(result.hasProcess, false)
  assert.equal(result.hasRequire, false)
  assert.equal(result.hasIpcRenderer, false)
  assert.deepEqual(result.allowedExternal, { ok: true })
  assert.deepEqual(result.allowedDocsExternal, { ok: true })
  assert.deepEqual(result.chatLinkExternal, { ok: true })
  assert.deepEqual(result.authSessionClear, { ok: true })
  assert.deepEqual(result.blockedExternal, {
    error: "URL is not allowlisted for external navigation",
    ok: false,
  })

  const externalOpenRecords = readExternalOpenRecords(externalOpenLogPath)
  assert.deepEqual(
    externalOpenRecords.map((record) => record.url),
    [
      "https://checkout.stripe.com/desktop-smoke",
      "https://developers.openai.com/codex/mcp",
      "https://cadmind.ai/desktop-smoke",
    ]
  )
  assert.equal(typeof externalOpenRecords[0]?.timestamp, "string")

  const logPath = join(userDataDir, "logs", "desktop.log")
  assert.ok(existsSync(logPath), `Expected desktop log at ${logPath}`)
  const desktopLog = readFileSync(logPath, "utf8")
  assert.match(desktopLog, /Blocked external URL/)
  assert.match(desktopLog, /\?\[redacted\]#\[redacted\]/)
  assert.doesNotMatch(
    desktopLog,
    /secret-token|secret-id|token=|id_token=|smoke-pass/
  )

  if (smokeMode === "local") {
    const expectedWindowState = {
      height: 720,
      width: 1040,
      x: 80,
      y: 80,
    }
    const localWindowStatePath = join(userDataDir, "window-state.json")
    await setElectronWindowBounds(browser, page, expectedWindowState)
    const persistWindowStateResult = await page.evaluate(() => {
      return window.dittoDesktop?.persistWindowStateForSmoke()
    })
    assert.deepEqual(persistWindowStateResult, { ok: true })
    const persistedWindowState =
      await waitForPersistedWindowState(localWindowStatePath)
    assert.ok(persistedWindowState.width >= 900)
    assert.ok(persistedWindowState.height >= 640)

    // A chat link is a target="_blank" anchor: whatever its host, it goes to
    // the system browser and never opens an Electron window. A blocked scheme
    // opens nothing at all.
    const pageCountBeforePopup = getPageCount(browser)
    await page.evaluate(() => {
      const link = document.createElement("a")
      link.href = "https://cadmind.ai/desktop-smoke-link"
      link.target = "_blank"
      link.rel = "noopener noreferrer"
      document.body.append(link)
      link.click()
      link.remove()
      window.open("file:///etc/passwd", "_blank")
    })
    await wait(500)
    assert.equal(getPageCount(browser), pageCountBeforePopup)

    for (const fixture of OAUTH_PROVIDER_SMOKE_FIXTURES) {
      await assertAuthPopupFixture(browser, page, fixture)
    }
    await assertAuthCallbackPopupFixture(browser, page)
    await assertConnectionPopupFixture(browser, page)
    await assertSizedProviderPopupFixture(browser, page)

    const urlBeforeNavigation = page.url()
    await page.evaluate(() => {
      location.href = "https://example.com/external-navigation"
    })
    await wait(500)
    assert.equal(page.url(), urlBeforeNavigation)
    assert.deepEqual(
      readExternalOpenRecords(externalOpenLogPath)
        .map((record) => record.url)
        .slice(3),
      [
        "https://cadmind.ai/desktop-smoke-link",
        "https://example.com/external-navigation",
      ]
    )

    const mediaPermissionResult = await page.evaluate(async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        return { supported: false }
      }

      const audioStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      })
      const audioTrackCount = audioStream.getAudioTracks().length
      audioStream.getTracks().forEach((track) => track.stop())

      let videoDenied = false
      try {
        const videoStream = await navigator.mediaDevices.getUserMedia({
          video: true,
        })
        videoStream.getTracks().forEach((track) => track.stop())
      } catch {
        videoDenied = true
      }

      return {
        audioTrackCount,
        supported: true,
        videoDenied,
      }
    })
    assert.deepEqual(mediaPermissionResult, {
      audioTrackCount: 1,
      supported: true,
      videoDenied: true,
    })

    const clipboardWriteResult = await page.evaluate(async () => {
      if (!navigator.clipboard?.writeText) {
        return { supported: false }
      }

      await navigator.clipboard.writeText("ditto desktop clipboard smoke")
      return { supported: true, writeSucceeded: true }
    })
    assert.deepEqual(clipboardWriteResult, {
      supported: true,
      writeSucceeded: true,
    })
  }

  const processTreePids = getProcessTreePids(electronProcess.pid)
  const appRoot = findPackagedAppRoot(packagedExecutable)
  const metrics = {
    appRoot,
    appRootBytes: appRoot ? getPathSizeBytes(appRoot) : null,
    coldStartMs: Math.round(readyAt - launchStartedAt),
    executable: packagedExecutable ?? electronPath,
    processCount: processTreePids.length,
    processTreePids,
    rssBytes: getRssBytes(processTreePids),
    timestamp: new Date().toISOString(),
  }

  writeMetrics(metrics)

  if (metricsPath) {
    console.log(`Desktop smoke metrics written to ${metricsPath}`)
  }

  if (smokeMode === "bundled") {
    const bundledChecks = await page.evaluate(async () => {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode("ditto-bundled-ui")
      )
      localStorage.setItem("ditto-bundled-smoke", "ok")
      const stored = localStorage.getItem("ditto-bundled-smoke")
      localStorage.removeItem("ditto-bundled-smoke")
      const missingAsset = await fetch("/assets/does-not-exist-smoke.js")
      return {
        digestBytes: digest.byteLength,
        isSecureContext: window.isSecureContext,
        missingAssetStatus: missingAsset.status,
        origin: window.location.origin,
        stored,
      }
    })
    assert.equal(bundledChecks.origin, "ditto-desktop://app")
    assert.equal(bundledChecks.isSecureContext, true)
    assert.equal(bundledChecks.digestBytes, 32)
    assert.equal(bundledChecks.stored, "ok")
    assert.equal(bundledChecks.missingAssetStatus, 404)

    // SPA deep route reload must serve index.html inside ditto-desktop://app.
    await page.goto("ditto-desktop://app/login", {
      waitUntil: "domcontentloaded",
    })
    await page.waitForFunction(() => !!document.querySelector("#root"), null, {
      timeout: 15_000,
    })
    assert.equal(getURLOrigin(page.url()), "ditto-desktop://app")
    assert.equal(new URL(page.url()).pathname, "/login")

    // Navigating the main window to a remote Ditto origin must stay in
    // ditto-desktop://app and hand off externally instead of loading remote UI.
    const urlBeforeRemoteNav = page.url()
    await page.evaluate(() => {
      location.href = "https://assistant.heyditto.ai/chat"
    })
    await wait(500)
    assert.equal(page.url(), urlBeforeRemoteNav)
    assert.ok(
      readExternalOpenRecords(externalOpenLogPath).some(
        (record) => record.url === "https://assistant.heyditto.ai/chat"
      ),
      "Remote assistant.heyditto.ai navigation must hand off externally"
    )
    console.log(`Desktop bundled smoke loaded ${result.url} (${result.title})`)
  } else if (smokeMode === "simulator") {
    console.log(`Desktop simulator smoke loaded ${result.url}`)
  }

  console.log("Desktop smoke test passed")
} catch (error) {
  if (smokeMode === "simulator" && page) {
    const screenshotPath = join(
      tmpdir(),
      `ditto-desktop-simulator-smoke-${Date.now()}.png`
    )
    await page
      .screenshot({ fullPage: true, path: screenshotPath, timeout: 5_000 })
      .then(() => {
        console.error(`Desktop simulator smoke screenshot: ${screenshotPath}`)
      })
      .catch((screenshotError) => {
        console.error(
          `Failed to capture desktop simulator smoke screenshot: ${
            screenshotError instanceof Error
              ? screenshotError.message
              : String(screenshotError)
          }`
        )
      })
  }
  throw error
} finally {
  await browser?.close().catch(() => {})
  await closeElectronProcess(electronProcess)
  simulatorProcessShutdownExpected = true
  await closeChildProcess(simulatorProcess)
  await closeServer(server).catch(() => {})
  rmSync(userDataDir, {
    force: true,
    maxRetries: 5,
    recursive: true,
    retryDelay: 100,
  })
  clearTimeout(smokeWatchdog)
}
