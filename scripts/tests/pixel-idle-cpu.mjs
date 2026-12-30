/**
 * Compares the CPU cost of Pixels that rest still with ones that move.
 *
 *   PIXEL_MAIN=<build of main> PIXEL_TEST=<build of this branch> \
 *     node scripts/tests/pixel-idle-cpu.mjs
 *
 * Both are simulator builds, so every arm shows the same agents. Processor
 * time is the browser's own count per process, over a page left alone.
 * Options: PIXEL_RUNS (3), PIXEL_CHROME (browser to use), PIXEL_HEADED=1,
 * PIXEL_SOFT=1 (allow drawing without a graphics card, to try the script).
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { cpus, loadavg } from "node:os"
import { chromium } from "playwright"
import { preview } from "vite"

const env = process.env
const soft = env.PIXEL_SOFT === "1"
const quick = Number(env.PIXEL_QUICK || 1)
const ARMS = [
  { id: "main", build: env.PIXEL_MAIN, query: "", seconds: 20 },
  { id: "off", build: env.PIXEL_TEST, query: "?pixelIdle=off", seconds: 20 },
  { id: "on", build: env.PIXEL_TEST, query: "?pixelIdle=on", seconds: 60 },
  { id: "busy", build: env.PIXEL_TEST, query: "?pixelIdle=busy", seconds: 30 },
]
const serve = async (outDir) => {
  const server = await preview({
    configFile: false,
    build: { outDir },
    preview: { host: "127.0.0.1", port: 0 },
  })
  return "http://127.0.0.1:" + server.httpServer.address().port
}
const origins = {}
for (const { build } of ARMS) origins[build] ??= await serve(build)

const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b)
  return sorted[Math.floor((sorted.length - 1) / 2)]
}

/** Self time by what the code was doing, in ms for each second. */
function sort(profile) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]))
  const self = new Map()
  profile.samples.forEach((id, i) =>
    self.set(id, (self.get(id) ?? 0) + profile.timeDeltas[i])
  )
  const total = {}
  const names = {}
  for (const [id, us] of self) {
    const { functionName: name, url } = nodes.get(id).callFrame
    const kind =
      name === "(idle)" || name === "(garbage collector)"
        ? name
        : name === "(program)"
          ? "browser"
          : name === "drawImage"
            ? "copy to page"
            : url === "" && /^tex|^bufferData|^bufferSub/.test(name)
              ? "upload"
              : url === "" && /^draw(Elements|Arrays)/.test(name)
                ? "draw calls"
                : url === ""
                  ? "other browser calls"
                  : "our code and three.js"
    total[kind] = (total[kind] ?? 0) + us
    names[name] = (names[name] ?? 0) + us
  }
  const span = (profile.endTime - profile.startTime) / 1e6
  const perSecond = (o) =>
    Object.fromEntries(
      Object.entries(o)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 14)
        .map(([k, us]) => [k, +(us / 1000 / span).toFixed(2)])
    )
  return { kinds: perSecond(total), names: perSecond(names) }
}

async function measure(arm, profiled) {
  // A new browser each time, so no arm inherits the last one's work.
  const browser = await chromium.launch({
    headless: env.PIXEL_HEADED !== "1",
    ...(env.PIXEL_CHROME ? { executablePath: env.PIXEL_CHROME } : {}),
    args: soft
      ? ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist"]
      : ["--ignore-gpu-blocklist", "--enable-gpu"],
  })
  try {
    const context = await browser.newContext({
      viewport: { width: 1320, height: 850 },
      deviceScaleFactor: 2,
      serviceWorkers: "block",
    })
    const page = await context.newPage()
    await page.addInitScript((soft) => {
      window.__draws = 0
      const { getContext } = HTMLCanvasElement.prototype
      HTMLCanvasElement.prototype.getContext = function (kind, options) {
        if (soft && options) options.failIfMajorPerformanceCaveat = false
        const got = getContext.call(this, kind, options)
        if (got && /webgl/.test(kind)) {
          const info = got.getExtension("WEBGL_debug_renderer_info")
          window.__card ??=
            info && got.getParameter(info.UNMASKED_RENDERER_WEBGL)
          if (soft) {
            const ask = got.getParameter.bind(got)
            got.getParameter = (p) => {
              const v = ask(p)
              return typeof v === "string"
                ? v.replace(/SwiftShader|llvmpipe/gi, "Card")
                : v
            }
          }
        }
        return got
      }
      const { drawImage } = CanvasRenderingContext2D.prototype
      CanvasRenderingContext2D.prototype.drawImage = function (...args) {
        window.__draws++
        return drawImage.apply(this, args)
      }
    }, soft)
    const origin = origins[arm.build]
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort()
    )
    await page.routeWebSocket(/.*/, (socket) => socket.close())
    await page.goto(origin + "/" + arm.query)
    await page.waitForTimeout(9000 * Math.max(quick, 0.6))
    const root = await browser.newBrowserCDPSession()
    const cdp = await context.newCDPSession(page)
    const read = async () => {
      const { processInfo } = await root.send("SystemInfo.getProcessInfo")
      const of = (type) =>
        processInfo
          .filter((p) => p.type === type)
          .reduce((sum, p) => sum + p.cpuTime, 0)
      return {
        at: performance.now(),
        page: of("renderer"),
        gpu: of("GPU"),
        all: processInfo.reduce((sum, p) => sum + p.cpuTime, 0),
        draws: await page.evaluate(() => window.__draws),
      }
    }
    if (profiled) {
      await cdp.send("Profiler.enable")
      await cdp.send("Profiler.setSamplingInterval", { interval: 200 })
      await cdp.send("Profiler.start")
      await page.waitForTimeout(12000 * quick)
      const { profile } = await cdp.send("Profiler.stop")
      return sort(profile)
    }
    const before = await read()
    await page.waitForTimeout(arm.seconds * 1000 * quick)
    const after = await read()
    const seconds = (after.at - before.at) / 1000
    const share = (key) =>
      +((100 * (after[key] - before[key])) / seconds).toFixed(2)
    const info = await page.evaluate(() => ({
      card: window.__card,
      pixels: document.querySelectorAll("[data-pixel] canvas").length,
      calm: document.documentElement.dataset.pixels ?? "",
    }))
    if (env.PIXEL_SHOT)
      await page.screenshot({ path: `${env.PIXEL_SHOT}/${arm.id}.png` })
    return {
      arm: arm.id,
      page: share("page"),
      gpu: share("gpu"),
      all: share("all"),
      drawsPerSecond: +((after.draws - before.draws) / seconds).toFixed(2),
      load: +loadavg()[0].toFixed(2),
      ...info,
    }
  } finally {
    await browser.close()
  }
}

const samples = []
const runs = Number(env.PIXEL_RUNS || 3)
for (let run = 0; run < runs; run++)
  for (const arm of run % 2 ? [...ARMS].reverse() : ARMS) {
    const sample = await measure(arm)
    samples.push(sample)
    console.log(JSON.stringify(sample))
  }
const summary = ARMS.map(({ id }) => {
  const mine = samples.filter((s) => s.arm === id)
  const of = (key) => median(mine.map((s) => s[key]))
  return {
    arm: id,
    page: of("page"),
    gpu: of("gpu"),
    all: of("all"),
    drawsPerSecond: of("drawsPerSecond"),
  }
})
const profile = await measure(ARMS[3], true)
console.table(summary)
console.log("ms per second on the page's main thread while always moving:")
console.log(JSON.stringify(profile, null, 1))
mkdirSync(".tmp", { recursive: true })
writeFileSync(
  ".tmp/pixel-idle-cpu.json",
  JSON.stringify({ cpu: cpus()[0].model, samples, summary, profile }, null, 1)
)
process.exit(0)
