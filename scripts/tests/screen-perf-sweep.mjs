/**
 * Opens every screen of the built simulator and reports what opening it costs.
 *
 *   bun run perf:screens                       build, then measure
 *   node scripts/tests/screen-perf-sweep.mjs   measure the last build again
 *
 * `perf:screens` builds with Solid's production build and no devtools. Plain
 * `build:simulator` uses the development build, which is much slower.
 *
 * Options (environment):
 *   SWEEP_PROFILES  mobile,desktop            viewports to run
 *   SWEEP_SCREENS   settings:usage,route:/mcp substring filters
 *   SWEEP_RUNS      1                         repeats; medians are reported
 *   SWEEP_CPU       4                         CPU slowdown
 *   SWEEP_QUERY     simWire=1&simLatency=70   simulator options
 *   SWEEP_BUILD     build                     build folder to measure
 *   SWEEP_OUT       .tmp/screen-perf.json     every sample as JSON
 *   SWEEP_SHOTS                               folder for a picture of each screen
 *
 * Each in-app screen is opened twice on one page: "first" loads its code and
 * data, "again" is what a returning visit costs. Numbers from different
 * machines are not comparable, so measure before and after on the same one.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { chromium } from "playwright"
import { preview } from "vite"

const env = process.env
const profiles = (env.SWEEP_PROFILES || "mobile,desktop").split(",")
const filters = (env.SWEEP_SCREENS || "").split(",").filter(Boolean)
const runs = Number(env.SWEEP_RUNS || 1)
const cpu = Number(env.SWEEP_CPU || 4)
const query = env.SWEEP_QUERY || "simWire=1&simLatency=70"
const out = env.SWEEP_OUT || ".tmp/screen-perf.json"
const buildDir = env.SWEEP_BUILD || "build"

const settingsTabs = [
  "general",
  "preferences",
  "instructions",
  "skills",
  "keyboard",
  "notifications",
  "friends",
  "groups",
  "usage",
  "receipts",
  "referrals",
  "feedback",
  "apps",
  "agents",
  "workflows",
  "email-sequences",
  "archived",
  "ditto-code",
  "local-computer",
  "models",
  "voice",
  "storage",
  "mcp",
  "ditto-mcp",
  "security",
  "approvals",
  "security-keys",
  "secrets",
  "consoles",
  "import",
  "passport",
  "teleport",
  "dev",
  "about",
  "danger",
]
const surfaces = {
  "new-chat": (sim) => sim.openNewChat(),
  files: (sim) => sim.openFilesSurface(),
  memories: (sim) => sim.openMemoriesSurface(),
  friends: (sim) => sim.openFriendsSurface(),
  "agent-tasks": (sim) => sim.openAgentTasks(),
  code: (sim) => sim.openCode(),
  "chat:long": (sim) => sim.openThread("sim-history-long"),
  "chat:images": (sim) => sim.openThread("sim-images-gallery"),
}
const routes = [
  "/",
  "/login?simSignedOut=1",
  "/todos",
  "/onboarding",
  "/rewards",
  "/r/ABC123",
  "/device",
  "/mcp",
  "/mcp/newkey",
  "/agent/claim",
  "/talk/ditto",
  "/apps/invite/sim",
  "/build/sim",
  "/companies/join/sim",
  "/apps/tryout/sim",
  "/account-export/sim",
  "/graphs/transfers",
  "/kg/claim/sim",
  "/apps/consent/sim",
  "/connect/openclaw",
  "/connect/hermes",
  "/connect/claude",
  "/not-a-page",
]
const screens = [
  ...Object.keys(surfaces).map((id) => ({ id, kind: "surface" })),
  ...settingsTabs.map((tab) => ({
    id: "settings:" + tab,
    kind: "settings",
    tab,
  })),
  ...routes.map((path) => ({ id: "route:" + path, kind: "route", path })),
].filter((s) => !filters.length || filters.some((f) => s.id.includes(f)))

const viewports = {
  mobile: {
    viewport: { width: 412, height: 915 },
    isMobile: true,
    hasTouch: true,
  },
  desktop: { viewport: { width: 1320, height: 850 } },
}

/** Runs in the page before any app code. */
function installRecorder() {
  const state = { tasks: [], shifts: [], mutated: 0, requests: [], errors: 0 }
  window.__sweep = state
  const observe = (type, add) => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(add)).observe(
        { type, buffered: true }
      )
    } catch {
      // Not every browser reports every entry type.
    }
  }
  observe("longtask", (e) => state.tasks.push([e.startTime, e.duration]))
  observe("layout-shift", (e) => {
    if (!e.hadRecentInput) state.shifts.push([e.startTime, e.value])
  })
  const watch = () =>
    new MutationObserver((records) => {
      // Attribute-only changes are usually animation state, not content.
      if (records.some((r) => r.type === "childList"))
        state.mutated = performance.now()
    }).observe(document.documentElement, { childList: true, subtree: true })
  if (document.documentElement) watch()
  else document.addEventListener("readystatechange", watch, { once: true })

  /** Wait until nothing has changed, blocked or loaded for `quiet` ms. */
  state.settle = async (start, quiet = 600, cap = 10_000) => {
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      const now = performance.now()
      const lastTask = state.tasks.at(-1)
      const last = Math.max(
        start,
        state.mutated,
        lastTask ? lastTask[0] + lastTask[1] : 0
      )
      if (now - last > quiet || now - start > cap) return last - start
    }
  }
  state.open = async (kind, arg) => {
    const sim = window.__dittoSimulator
    const resourcesBefore = performance.getEntriesByType("resource").length
    const requestsBefore = window.__dittoSimRequests?.length ?? 0
    const start = performance.now()
    if (kind === "settings") sim.openSettingsTab(arg)
    else state.surfaces[arg](sim)
    const sync = performance.now() - start
    const frame = await new Promise((resolve) =>
      requestAnimationFrame(() => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => resolve(performance.now() - start)
        channel.port2.postMessage(0)
      })
    )
    const settled = await state.settle(start)
    return state.report(
      start,
      { sync, frame, settled },
      resourcesBefore,
      requestsBefore
    )
  }
  state.report = (start, times, resourcesBefore = 0, requestsBefore = 0) => {
    const tasks = state.tasks.filter(([at, ms]) => at + ms > start)
    const scripts = performance
      .getEntriesByType("resource")
      .slice(resourcesBefore)
      .filter((r) => /\.js(\?|$)/.test(r.name))
    const seen = new Map()
    for (const r of (window.__dittoSimRequests ?? []).slice(requestsBefore)) {
      const key = (r.method ?? "GET") + " " + (r.url ?? r.path)
      seen.set(key, (seen.get(key) ?? 0) + 1)
    }
    const visible = (el) => el.checkVisibility?.() ?? true
    return {
      ...times,
      longest: Math.max(0, ...tasks.map(([, ms]) => ms)),
      blocking: tasks.reduce((sum, [, ms]) => sum + Math.max(0, ms - 50), 0),
      shift: state.shifts
        .filter(([at]) => at >= start)
        .reduce((sum, [, v]) => sum + v, 0),
      scripts: scripts.length,
      scriptKB: scripts.reduce((sum, r) => sum + r.decodedBodySize, 0) / 1024,
      requests: [...seen.values()].reduce((a, b) => a + b, 0),
      repeated: [...seen]
        .filter(([, n]) => n > 1)
        .map(([k, n]) => n + "x " + k),
      requestList: [...seen.keys()],
      nodes: document.getElementsByTagName("*").length,
      text: (
        [
          ...document.querySelectorAll(
            "[data-settings-tab], [data-main-surface], main"
          ),
        ].find(visible) ?? document.body
      ).innerText.slice(0, 90),
    }
  }
  /** Drive the largest visible scroller and record frame gaps. */
  state.scroll = async () => {
    const area = (el) => el.clientWidth * el.clientHeight
    const target = [...document.querySelectorAll("*")]
      .filter(
        (el) =>
          el.scrollHeight > el.clientHeight + 200 &&
          el.clientHeight > 200 &&
          /auto|scroll/.test(getComputedStyle(el).overflowY) &&
          (el.checkVisibility?.() ?? true)
      )
      .sort((a, b) => area(b) - area(a))[0]
    if (!target) return null
    const start = performance.now()
    const direction = target.scrollTop > 0 ? -1 : 1
    const reverse = getComputedStyle(target).flexDirection === "column-reverse"
    const gaps = []
    let last = await new Promise(requestAnimationFrame)
    for (let i = 0; i < 90; i++) {
      target.scrollTop += (reverse ? -1 : direction) * 70
      const now = await new Promise(requestAnimationFrame)
      gaps.push(now - last)
      last = now
    }
    gaps.sort((a, b) => a - b)
    const tasks = state.tasks.filter(([at]) => at >= start)
    return {
      height: target.scrollHeight,
      p95: gaps[Math.floor(gaps.length * 0.95)],
      worst: gaps.at(-1),
      slow: gaps.filter((g) => g > 32).length,
      longest: Math.max(0, ...tasks.map(([, ms]) => ms)),
    }
  }
}

const median = (values) => {
  const sorted = values.filter((v) => v != null).sort((a, b) => a - b)
  return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null
}
const round = (v) => (v == null ? "-" : String(Math.round(v)))

const server = await preview({
  configFile: false,
  build: { outDir: buildDir },
  preview: { host: "127.0.0.1", port: 0 },
})
const origin = "http://127.0.0.1:" + server.httpServer.address().port
const systemChromium = "/opt/pw-browsers/chromium"
const browser = await chromium.launch(
  existsSync(chromium.executablePath()) || !existsSync(systemChromium)
    ? {}
    : { executablePath: systemChromium }
)
const samples = []

async function measure(profile, screen, run) {
  const context = await browser.newContext({
    ...viewports[profile],
    serviceWorkers: "block",
  })
  const page = await context.newPage()
  const errors = []
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 160)))
  try {
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort()
    )
    await page.routeWebSocket(/.*/, (socket) => socket.close())
    await page.addInitScript(installRecorder)
    await page.addInitScript(
      `window.__sweep.surfaces = {${Object.entries(surfaces)
        .map(([id, open]) => JSON.stringify(id) + ":" + open)
        .join(",")}}`
    )
    const cdp = await context.newCDPSession(page)
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu })
    await cdp.send("Performance.enable")
    const styleTime = async () => {
      const { metrics } = await cdp.send("Performance.getMetrics")
      const get = (name) => metrics.find((m) => m.name === name)?.value ?? 0
      return {
        style: get("RecalcStyleDuration") * 1000,
        layout: get("LayoutDuration") * 1000,
        script: get("ScriptDuration") * 1000,
      }
    }
    const since = async (before) => {
      const after = await styleTime()
      return Object.fromEntries(
        Object.keys(after).map((k) => [k, after[k] - before[k]])
      )
    }
    const record = (phase, data) =>
      samples.push({ profile, screen: screen.id, run, phase, ...data })

    if (screen.kind === "route") {
      const before = await styleTime()
      const join = screen.path.includes("?") ? "&" : "?"
      await page.goto(origin + screen.path + join + query)
      const data = await page.evaluate(async () => {
        const settled = await window.__sweep.settle(0, 900)
        const paint = performance.getEntriesByName("first-contentful-paint")[0]
        return window.__sweep.report(0, {
          frame: paint?.startTime ?? null,
          settled,
        })
      })
      record("first", { ...data, ...(await since(before)) })
      record(
        "scroll",
        (await page.evaluate(() => window.__sweep.scroll())) ?? {}
      )
    } else {
      await page.goto(origin + "/?" + query)
      await page.waitForFunction(() => window.__dittoSimulator)
      await page.evaluate(() => window.__sweep.settle(performance.now(), 1500))
      const arg = screen.tab ?? screen.id
      const open = (kind, value) =>
        page.evaluate(([k, v]) => window.__sweep.open(k, v), [kind, value])
      let before = await styleTime()
      record("first", {
        ...(await open(screen.kind, arg)),
        ...(await since(before)),
      })
      record(
        "scroll",
        (await page.evaluate(() => window.__sweep.scroll())) ?? {}
      )
      if (env.SWEEP_SHOTS) {
        mkdirSync(env.SWEEP_SHOTS, { recursive: true })
        await page.screenshot({
          path: `${env.SWEEP_SHOTS}/${profile}-${screen.id.replace(/\W+/g, "_")}.jpg`,
          type: "jpeg",
          quality: 60,
        })
      }
      await page.evaluate(async () => {
        const start = performance.now()
        window.__dittoSimulator.openMainThread()
        await window.__sweep.settle(start)
      })
      before = await styleTime()
      record("again", {
        ...(await open(screen.kind, arg)),
        ...(await since(before)),
      })
    }
    if (errors.length) samples.at(-1).errors = errors
  } catch (error) {
    samples.push({
      profile,
      screen: screen.id,
      run,
      phase: "failed",
      error: String(error).slice(0, 300),
    })
  } finally {
    await context.close()
  }
}

try {
  for (const profile of profiles)
    for (const screen of screens)
      for (let run = 0; run < runs; run++) await measure(profile, screen, run)
} finally {
  await browser.close()
  await server.close()
}

mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, JSON.stringify({ query, cpu, runs, samples }, null, 1))

const columns = [
  "frame",
  "settled",
  "longest",
  "blocking",
  "style",
  "layout",
  "script",
  "nodes",
  "requests",
  "scriptKB",
]
for (const profile of profiles) {
  console.log(`\n${profile}, ${cpu}x CPU slowdown, median of ${runs}`)
  console.log(
    ["screen".padEnd(28), "visit", ...columns, "shift", "scroll>32ms"].join(
      "\t"
    )
  )
  for (const screen of screens) {
    const pick = (phase) =>
      samples.filter(
        (s) =>
          s.profile === profile && s.screen === screen.id && s.phase === phase
      )
    const failed = pick("failed")
    if (failed.length)
      console.log(screen.id.padEnd(28), "FAILED", failed[0].error)
    for (const phase of ["first", "again"]) {
      const rows = pick(phase)
      if (!rows.length) continue
      const m = (key) => median(rows.map((r) => r[key]))
      console.log(
        [
          screen.id.padEnd(28),
          phase,
          ...columns.map((c) => round(m(c))),
          (m("shift") ?? 0).toFixed(3),
          phase === "first"
            ? round(median(pick("scroll").map((r) => r.slow)))
            : "",
        ].join("\t")
      )
    }
  }
}
