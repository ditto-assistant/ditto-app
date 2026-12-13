#!/usr/bin/env bun
/**
 * The `determinism` simulator gate ([simulator.gates] in .ditto/config.toml):
 * the simulator renders the same page twice. For every scenario in
 * [simulator] scenarios it opens the simulator build twice, each time in a
 * fresh browser context with the same frozen clock and seeded Math.random,
 * and compares a hash of the rendered DOM and a perceptual hash (dHash) of a
 * screenshot. Any difference fails, naming the scenario and the first
 * differing DOM node.
 *
 *   bun scripts/simulator-gates/determinism.ts               # serves build/ itself
 *   SIM_URL=http://127.0.0.1:3011 bun scripts/simulator-gates/determinism.ts
 *
 * Run after the `build` gate (it serves build/ with the [simulator] serve
 * command). Needs Playwright's Chromium.
 */
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, openSync, readFileSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import { chromium, type Browser, type Page } from "playwright"
import { PNG } from "pngjs"

const root = join(import.meta.dir, "..", "..")
const FROZEN = new Date("2026-03-10T14:30:00Z").getTime()
const SETTLE_MS = 1500
const STABLE_MS = 750
const MAX_SAMPLES = 14
const READY_TIMEOUT_MS = 120_000

interface SimulatorConfig {
  serve: string
  ready?: string
  scenarios?: string[]
  viewport?: { width: number; height: number }
}

function simulatorConfig(): SimulatorConfig {
  const doc = Bun.TOML.parse(
    readFileSync(join(root, ".ditto/config.toml"), "utf8")
  ) as {
    simulator?: SimulatorConfig
  }
  if (!doc.simulator?.serve)
    throw new Error(".ditto/config.toml has no [simulator] serve")
  return doc.simulator
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address()
      srv.close(() =>
        typeof addr === "object" && addr
          ? resolve(addr.port)
          : reject(new Error("no port"))
      )
    })
  })
}

async function waitReady(url: string): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return
    } catch {
      // not up yet
    }
    await Bun.sleep(500)
  }
  throw new Error(
    `the simulator did not answer ${url} within ${READY_TIMEOUT_MS / 1000}s`
  )
}

/** 64-bit difference hash of a PNG: 9x8 grayscale, adjacent comparisons. */
export function dHash(png: Buffer): string {
  const img = PNG.sync.read(png)
  const w = 9
  const h = 8
  const gray: number[] = []
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      // Box-average the source cell.
      const x0 = Math.floor((x * img.width) / w)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * img.width) / w))
      const y0 = Math.floor((y * img.height) / h)
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * img.height) / h))
      let sum = 0
      let n = 0
      for (let yy = y0; yy < y1; yy += 4)
        for (let xx = x0; xx < x1; xx += 4) {
          const i = (yy * img.width + xx) * 4
          sum +=
            0.299 * img.data[i] +
            0.587 * img.data[i + 1] +
            0.114 * img.data[i + 2]
          n++
        }
      gray.push(sum / Math.max(n, 1))
    }
  let bits = ""
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w - 1; x++)
      bits += gray[y * w + x] > gray[y * w + x + 1] ? "1" : "0"
  return BigInt(`0b${bits}`).toString(16).padStart(16, "0")
}

interface Render {
  domHash: string
  dom: string[]
  dhash: string
}

// One line per element: tag, stable attributes and own text. Caret and
// animation styles are not content. Two kinds of token are numbered in order
// of first appearance instead of compared raw, so references between
// elements (id / aria-controls / src) must still line up:
//   - blob: URLs, whose id the browser assigns at random per object URL;
//   - Solid's createUniqueId ids (cl-<n>), a global counter that depends on
//     how many components mounted before, not on what the page shows.
function serializeDOM(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = []
    const tokens = new Map<string, number>()
    const ordinal = (prefix: string) => (token: string) => {
      if (!tokens.has(token)) tokens.set(token, tokens.size)
      return `${prefix}#${tokens.get(token)}`
    }
    const stable = (v: string) =>
      v
        .replace(/blob:[^\s"')]+/g, ordinal("blob:"))
        .replace(/\bcl-\d+(?:-\d+)*\b/g, ordinal("cl-"))
    const walk = (el: Element, depth: number) => {
      const attrs = [...el.attributes]
        .filter((a) => a.name !== "style" || !/caret|animation/.test(a.value))
        .map((a) => `${a.name}=${stable(a.value)}`)
        .sort()
        .join(" ")
      const text = [...el.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent?.trim() ?? "")
        .filter(Boolean)
        .join(" ")
      out.push(
        `${"  ".repeat(depth)}<${el.tagName.toLowerCase()} ${attrs}>${text}`
      )
      for (const child of el.children) walk(child, depth + 1)
    }
    walk(document.body, 0)
    return out
  })
}

async function render(
  browser: Browser,
  url: string,
  viewport: { width: number; height: number }
): Promise<Render> {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    locale: "en-US",
    timezoneId: "America/Chicago",
    reducedMotion: "reduce",
  })
  try {
    const page = await ctx.newPage()
    // Date.now() and new Date() always read FROZEN; timers still run, so the
    // app settles as usual.
    await page.clock.setFixedTime(FROZEN)
    await page.addInitScript(() => {
      // Seeded Math.random (mulberry32) so ids and jitter repeat.
      let a = 118
      Math.random = () => {
        a |= 0
        a = (a + 0x6d2b79f5) | 0
        let t = Math.imul(a ^ (a >>> 15), 1 | a)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
    })
    await page.goto(url, { waitUntil: "load" })
    await page.waitForLoadState("networkidle").catch(() => {})
    await page.waitForTimeout(SETTLE_MS)
    await page.evaluate(() =>
      (
        window as unknown as { __dittoSim?: { ready?: () => Promise<void> } }
      ).__dittoSim?.ready?.()
    )
    // Settled means two identical DOM samples STABLE_MS apart: a scripted
    // notification or stream that lands a moment after load must be in both
    // renders, not in whichever happened to be sampled later.
    let dom = await serializeDOM(page)
    for (let i = 0; i < MAX_SAMPLES; i++) {
      await page.waitForTimeout(STABLE_MS)
      const next = await serializeDOM(page)
      const same =
        next.length === dom.length && next.every((line, j) => line === dom[j])
      dom = next
      if (same) break
    }
    const shot = await page.screenshot({
      type: "png",
      animations: "disabled",
      caret: "hide",
    })
    return {
      dom,
      domHash: createHash("sha256").update(dom.join("\n")).digest("hex"),
      dhash: dHash(shot),
    }
  } finally {
    await ctx.close()
  }
}

/** render, retried once when the tab crashed (an infrastructure failure,
 * not a difference between renders). */
async function renderOnce(
  browser: Browser,
  url: string,
  viewport: { width: number; height: number }
): Promise<Render> {
  try {
    return await render(browser, url, viewport)
  } catch (err) {
    if (
      !/Page crashed|Target (page, context or browser )?(has been )?closed/i.test(
        String(err)
      )
    )
      throw err
    console.error(
      `determinism: the tab crashed rendering ${url}; rendering it again`
    )
    return render(browser, url, viewport)
  }
}

function firstDifference(a: string[], b: string[]): string {
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    if (a[i] !== b[i])
      return `node ${i}:\n    first:  ${(a[i] ?? "<none>").trim().slice(0, 240)}\n    second: ${(b[i] ?? "<none>").trim().slice(0, 240)}`
  return "no node differs"
}

async function main(): Promise<number> {
  const cfg = simulatorConfig()
  const viewport = cfg.viewport ?? { width: 1600, height: 900 }
  const scenarios = cfg.scenarios?.length ? cfg.scenarios : ["default"]
  let base = process.env.SIM_URL?.replace(/\/$/, "") ?? ""
  let server: ReturnType<typeof spawn> | undefined
  let serveLogPath = ""
  if (!base) {
    const port = await freePort()
    mkdirSync(join(root, ".tmp"), { recursive: true })
    serveLogPath = join(root, ".tmp", `determinism-serve-${process.pid}.log`)
    const serveLog = openSync(serveLogPath, "w")
    server = spawn(
      "bash",
      ["-c", cfg.serve.replaceAll("{port}", String(port))],
      { cwd: root, stdio: ["ignore", serveLog, serveLog], detached: true }
    )
    base = `http://127.0.0.1:${port}`
  }
  let browser: Browser | undefined
  let failures = 0
  try {
    // Containers ship a small /dev/shm, which crashes Chromium tabs. Launched
    // inside the try so a failed launch still stops the server below.
    browser = await chromium.launch({ args: ["--disable-dev-shm-usage"] })
    try {
      await waitReady(base + (cfg.ready ?? "/"))
    } catch (err) {
      // Say why the simulator never came up (a missing binary, a crash).
      if (serveLogPath) {
        const tail = readFileSync(serveLogPath, "utf8")
          .split("\n")
          .slice(-20)
          .join("\n")
        console.error(
          `determinism: the [simulator] serve command printed:\n${tail}`
        )
      }
      throw err
    }
    for (const scenario of scenarios) {
      const url = `${base}/?scenario=${encodeURIComponent(scenario)}`
      const first = await renderOnce(browser, url, viewport)
      const second = await renderOnce(browser, url, viewport)
      if (first.domHash === second.domHash && first.dhash === second.dhash) {
        console.log(
          `determinism: ${scenario} ok (dom ${first.domHash.slice(0, 12)}, dhash ${first.dhash})`
        )
        continue
      }
      failures++
      console.error(`determinism: ${scenario} differs between two renders`)
      if (first.domHash !== second.domHash)
        console.error(`  DOM ${firstDifference(first.dom, second.dom)}`)
      if (first.dhash !== second.dhash)
        console.error(`  screenshot dHash ${first.dhash} != ${second.dhash}`)
    }
  } finally {
    await browser?.close()
    if (server?.pid) {
      try {
        process.kill(-server.pid)
      } catch {
        // already gone
      }
    }
  }
  if (failures) {
    console.error(
      `determinism: ${failures} of ${scenarios.length} scenario(s) differ`
    )
    return 1
  }
  console.log(`determinism: ${scenarios.length} scenario(s) render identically`)
  return 0
}

if (import.meta.main) process.exit(await main())
