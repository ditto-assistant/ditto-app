const { app, BrowserWindow, screen } = require("electron")
const { execFileSync } = require("node:child_process")
const path = require("node:path")
const { registerLauncher } = require(process.env.LAUNCHER)
app.setPath("userData", path.join(process.env.RUNNER_TEMP, "ud-" + process.env.NAME))
app.dock?.hide()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const sh = (...a) => { try { return execFileSync(a[0], a.slice(1), { encoding: "utf8", timeout: 20000 }).trim() } catch (e) { return "ERR " + String(e.stderr || e).slice(0, 200) } }
const front = () => sh("lsappinfo", "info", "-only", "name", sh("lsappinfo", "front"))
const esc = () => sh("osascript", "-e", 'tell application "System Events" to key code 53')
const say = (k, v) => console.log(`PROBE ${process.env.NAME} | ${k} | ${JSON.stringify(v)}`)
app.whenReady().then(async () => {
  const host = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false } })
  const launcher = registerLauncher({
    page: process.env.PAGE, preload: process.env.PRELOAD, computerHelper: "", boxPicker: "",
    computer: () => ({}), askAccessibility: () => undefined, trustedSender: () => true,
    openAppWindow: () => {}, isQuitting: () => false, logError: (m, e) => console.log("ERR", m, e?.message), log: () => {},
    appRoots: [], readHistory: async () => new Map(), readSpotlight: async () => "none",
  })
  await launcher.start()
  await host.loadURL("data:text/html,x")
  await host.webContents.executeJavaScript(`require("electron").ipcRenderer.invoke("desktop:launcher","ready")`)
  launcher.open(); await wait(3000)
  const bar = BrowserWindow.getAllWindows().find((w) => w !== host)
  const events = []
  for (const e of ["focus", "blur", "show", "hide"]) bar.on(e, () => events.push(e))
  const now = () => ({ visible: bar.isVisible(), focused: bar.isFocused(), events: events.splice(0), front: front() })
  const open = async () => { sh("open", "-a", "TextEdit"); await wait(1500); if (bar.isVisible()) bar.hide(); await wait(500); events.length = 0; launcher.open(); await wait(1000) }
  sh("osascript", "-e", 'tell application "TextEdit" to make new document')
  const page = (js) => bar.webContents.executeJavaScript(js)
  for (const gap of [0, 20, 60, 150, 400]) {
    await open(); events.length = 0
    bar.hide(); if (gap) await wait(gap)
    launcher.open(); await wait(900); say(`reopened after ${gap}ms`, now())
    sh("open", "-a", "Finder"); await wait(800); say("  then switched app", now())
    esc(); await wait(500); say("  then esc", now())
  }
  await open(); events.length = 0
  const cover = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, show: false, frame: false, focusable: false, type: "panel", backgroundColor: "#000" })
  cover.setAlwaysOnTop(true, "screen-saver"); cover.showInactive(); await wait(1000); say("covered by another window", now())
  cover.destroy(); await wait(700); say("  uncovered", now())
  sh("open", "-a", "Finder"); await wait(800); say("  then switched app", now())
  esc(); await wait(500); say("  then esc", now())
  app.exit(0)
}).catch((e) => { console.log("PROBE FAIL", e); app.exit(1) })
setTimeout(() => { console.log("PROBE TIMEOUT"); app.exit(1) }, 120000)
