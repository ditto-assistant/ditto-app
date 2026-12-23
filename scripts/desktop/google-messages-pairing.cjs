// Manual provider compatibility check. Run with node, not inside the Desktop app.
// The parent owns one disposable profile across two independent Electron runs.
const { spawn } = require("node:child_process")
const { mkdtemp, rm } = require("node:fs/promises")
const { tmpdir } = require("node:os")
const { join } = require("node:path")
const { createInterface } = require("node:readline/promises")

const origins = new Set([
  "https://messages.google.com",
  "https://accounts.google.com",
  "https://myaccount.google.com",
])

function allowsNavigation(raw) {
  try {
    const url = new URL(raw)
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      origins.has(url.origin)
    )
  } catch {
    return false
  }
}

async function showWindow() {
  const { app, BrowserWindow, session } = require("electron")
  const profile = process.env.DITTO_GM_TEST_PROFILE
  if (!profile) throw new Error("Run this check with node.")
  app.setPath("userData", profile)
  app.setPath("sessionData", profile)
  await app.whenReady()
  const isolated = session.fromPartition("persist:google-messages-qa")
  isolated.setPermissionRequestHandler((_contents, _permission, answer) =>
    answer(false)
  )
  isolated.setPermissionCheckHandler(() => false)
  isolated.on("will-download", (event) => event.preventDefault())
  const win = new BrowserWindow({
    width: 1024,
    height: 800,
    webPreferences: {
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false,
    },
  })
  const contents = win.webContents
  contents.setWindowOpenHandler(() => ({ action: "deny" }))
  for (const event of ["will-navigate", "will-redirect"]) {
    contents.on(event, (e, url) => {
      if (!allowsNavigation(url)) e.preventDefault()
    })
  }
  // Only show the trusted origin. Titles, URLs and page contents can identify users.
  win.on("page-title-updated", (e) => e.preventDefault())
  win.setTitle("Google Messages pairing QA")
  contents.on("did-navigate", (_event, url) => {
    if (allowsNavigation(url))
      win.setTitle("Pairing QA — " + new URL(url).origin)
  })
  let closing = false
  win.on("close", () => {
    closing = true
  })
  win.on("closed", () => app.quit())
  win.center()
  win.show()
  win.focus()
  try {
    await contents.loadURL("https://messages.google.com/web/")
  } catch (error) {
    if (!closing) throw error
  }
}

function launch(profile) {
  return new Promise((resolve, reject) => {
    const child = spawn(require("electron"), [__filename], {
      env: { ...process.env, DITTO_GM_TEST_PROFILE: profile },
      stdio: "ignore",
    })
    child.once("error", reject)
    child.once("close", (code) => {
      if (code === 0) resolve()
      else reject(new Error("Electron did not exit cleanly."))
    })
  })
}

async function probe(open, confirm) {
  const profile = await mkdtemp(join(tmpdir(), "ditto-gm-qa-"))
  try {
    await open(profile)
    if (!(await confirm("Did the emoji match and did conversations load?")))
      return false
    await open(profile)
    return await confirm("Did conversations return without signing in again?")
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
}

async function main() {
  if (!process.stdin.isTTY || process.env.ELECTRON_RUN_AS_NODE) {
    throw new Error("Run from an interactive Node terminal.")
  }
  console.log(
    "Use a test account. Close the first window after pairing. On restart verify the session and unpair before closing. If interrupted, remove the test pairing on the phone."
  )
  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  })
  try {
    const passed = await probe(
      launch,
      async (question) =>
        (await terminal.question(question + " [y/N] ")).trim().toLowerCase() ===
        "y"
    )
    console.log(
      passed
        ? "Pairing and restart confirmed."
        : "Pairing or restart unconfirmed."
    )
    if (!passed) process.exitCode = 1
  } finally {
    terminal.close()
  }
}

// Electron can import the entry script from its own bootstrap module, so
// require.main === module only identifies the Node side reliably.
function isPairingChild(runtime) {
  return Boolean(
    runtime.versions.electron &&
    runtime.type === "browser" &&
    runtime.env.DITTO_GM_TEST_PROFILE
  )
}

if (isPairingChild(process)) {
  showWindow().catch(() => require("electron").app.exit(1))
} else if (
  process.type === "browser" &&
  process.versions.electron &&
  process.argv[1] === __filename
) {
  console.error("Run this check with node.")
  require("electron").app.exit(1)
} else if (require.main === module && !process.versions.electron) {
  main().catch(() => {
    console.error(
      "Pairing check failed. Check the Electron installation and temporary profile cleanup."
    )
    process.exitCode = 1
  })
}

module.exports = { allowsNavigation, isPairingChild, probe }
