import { strict as assert } from "node:assert"
import { spawn } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "playwright"

const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Ditto Desktop Dev Smoke</title>
  </head>
  <body data-loaded="true">
    <main id="root">Desktop dev smoke route ready</main>
  </body>
</html>`

let server
let browser
let desktopDevProcess
let userDataDir
const smokeTimeoutMs = readPositiveIntegerEnv(
  "DITTO_DESKTOP_SMOKE_TIMEOUT_MS",
  180_000
)
const smokeWatchdog = setTimeout(() => {
  console.error(`Desktop dev smoke timed out after ${smokeTimeoutMs}ms`)
  browser?.close().catch(() => {})
  signalProcessTree(desktopDevProcess, "SIGKILL")
  process.exit(1)
}, smokeTimeoutMs)
smokeWatchdog.unref?.()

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

async function closeServer(server) {
  if (!server?.listening) return
  await new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error)
      else resolve()
    })
  })
}

function signalProcessTree(child, signal) {
  if (!child?.pid) return

  try {
    if (process.platform === "win32") {
      child.kill(signal)
    } else {
      process.kill(-child.pid, signal)
    }
  } catch {
    try {
      child.kill(signal)
    } catch {
      // Process cleanup should not mask the smoke test result.
    }
  }
}

async function closeProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return
  }

  await new Promise((resolve) => {
    const forceKillTimer = setTimeout(() => {
      signalProcessTree(child, "SIGKILL")
      child.unref()
      resolve()
    }, 5_000)

    child.once("exit", () => {
      clearTimeout(forceKillTimer)
      resolve()
    })

    signalProcessTree(child, "SIGTERM")
  })
}

async function getAvailablePort() {
  const server = createServer()
  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })

  const address = server.address()
  assert(address && typeof address === "object")
  const port = address.port
  await closeServer(server)
  return port
}

function getDevToolsEndpoint(devToolsWebSocketURL) {
  const url = new URL(devToolsWebSocketURL)
  url.protocol = url.protocol === "wss:" ? "https:" : "http:"
  url.pathname = ""
  url.search = ""
  url.hash = ""
  return url.toString()
}

async function waitForDevToolsURL(process, port) {
  let output = ""
  let exited = false

  process.stdout?.on("data", (chunk) => {
    output += chunk.toString()
  })
  process.stderr?.on("data", (chunk) => {
    output += chunk.toString()
  })
  process.on("exit", () => {
    exited = true
  })

  const endpoint = `http://127.0.0.1:${port}/json/version`
  const startedAt = Date.now()
  while (Date.now() - startedAt < 45_000) {
    if (exited) {
      throw new Error(
        `Desktop dev command exited before remote debugging was ready.\n${output}`
      )
    }

    try {
      const response = await fetch(endpoint)
      if (response.ok) {
        const body = await response.json()
        if (typeof body.webSocketDebuggerUrl === "string") {
          return body.webSocketDebuggerUrl
        }
      }
    } catch {
      // Electron has not opened the remote debugging endpoint yet.
    }

    await wait(250)
  }

  throw new Error(
    `Timed out waiting for Electron dev remote debugging endpoint ${endpoint}.\n${output}`
  )
}

async function waitForSmokePage(browser, expectedOrigin) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    for (const context of browser.contexts()) {
      const page = context.pages().find((page) => {
        try {
          return new URL(page.url()).origin === expectedOrigin
        } catch {
          return false
        }
      })
      if (page) return page
    }

    await wait(200)
  }

  throw new Error("Timed out waiting for the Electron dev smoke page")
}

try {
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
  const desktopURL = `http://127.0.0.1:${address.port}/`
  const debugPort = await getAvailablePort()
  const expectedOrigin = new URL(desktopURL).origin
  userDataDir = mkdtempSync(join(tmpdir(), "ditto-desktop-dev-smoke-"))

  desktopDevProcess = spawn("bun", ["scripts/desktop-dev.ts"], {
    detached: process.platform !== "win32",
    env: {
      ...process.env,
      DITTO_DESKTOP_DEV_ARGS: `--remoteDebuggingPort ${debugPort}`,
      DITTO_DESKTOP_START_VITE: "false",
      DITTO_DESKTOP_URL: desktopURL,
      DITTO_DESKTOP_USER_DATA_DIR: userDataDir,
      ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
    },
    stdio: ["ignore", "pipe", "pipe"],
  })

  const devToolsURL = await waitForDevToolsURL(desktopDevProcess, debugPort)
  browser = await chromium.connectOverCDP(getDevToolsEndpoint(devToolsURL), {
    timeout: 30_000,
  })

  const page = await waitForSmokePage(browser, expectedOrigin)
  await page.waitForLoadState("domcontentloaded")
  await page.waitForFunction(() => document.body.dataset.loaded === "true")

  const result = await page.evaluate(() => ({
    hasBridge: !!window.dittoDesktop,
    hasIpcRenderer: typeof globalThis.ipcRenderer !== "undefined",
    hasProcess: typeof globalThis.process !== "undefined",
    hasRequire: typeof globalThis.require !== "undefined",
    platform: window.dittoDesktop?.platform ?? null,
    title: document.title,
    url: location.href,
  }))

  assert.equal(new URL(result.url).origin, expectedOrigin)
  assert.equal(result.title, "Ditto Desktop Dev Smoke")
  assert.equal(result.hasBridge, true)
  assert.equal(result.platform, "electron")
  assert.equal(result.hasProcess, false)
  assert.equal(result.hasRequire, false)
  assert.equal(result.hasIpcRenderer, false)

  console.log(`Desktop dev smoke loaded ${result.url}`)
  console.log("Desktop dev smoke test passed")
} finally {
  await closeProcess(desktopDevProcess)
  await Promise.race([browser?.close().catch(() => {}), wait(2_000)])
  await closeServer(server).catch(() => {})
  if (userDataDir) {
    rmSync(userDataDir, {
      force: true,
      maxRetries: 5,
      recursive: true,
      retryDelay: 100,
    })
  }
  clearTimeout(smokeWatchdog)
}
