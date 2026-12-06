/**
 * `video-engine sim-snapshot` and `sim-control`: one-shot Playwright sessions
 * against a running simulator. The browser may reach only the simulator's own
 * origin, which must be on this machine.
 *
 * Each call opens a fresh page, and simulator state lives in the page. So
 * `sim-control --journal <file>` appends every stateful op that succeeded to a
 * journal, and `sim-snapshot --journal` / `record --sim-journal` replay it on
 * their fresh page before doing anything else (see record-lib.ts).
 */
import { appendFileSync } from "node:fs"
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from "playwright"

import { writeFileAtomic } from "./atomic-write"
import {
  applySimJournal,
  runSimOp,
  SIM_OPS,
  type SimOp,
  simReady,
  withScenario,
  STATEFUL_SIM_OPS,
  VIEWPORT,
} from "./record-lib"

export const MAX_A11Y_CHARS = 200_000
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"])

/** Test seam: how `open` launches Chromium. */
export const simLauncher = { launch: () => chromium.launch() }

export class SimError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly exitCode = 1
  ) {
    super(message)
  }
}

/** A simulator URL: http(s) on loopback. Returns its origin. */
export function simOrigin(url: string): string {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    throw new SimError("usage", "--sim-url must be a URL", 2)
  }
  if (
    (u.protocol !== "http:" && u.protocol !== "https:") ||
    !LOOPBACK.has(u.hostname)
  ) {
    throw new SimError(
      "usage",
      "--sim-url must be an http(s) URL on 127.0.0.1 or localhost",
      2
    )
  }
  return u.origin
}

/** A route inside the simulator: an absolute path, never another origin. */
export function simRoute(origin: string, route = "/"): string {
  if (
    !route.startsWith("/") ||
    route.startsWith("//") ||
    /[\s\\]/.test(route)
  ) {
    throw new SimError(
      "usage",
      "--route must be an app path starting with /",
      2
    )
  }
  const u = new URL(route, origin)
  if (u.origin !== origin)
    throw new SimError("usage", "--route must stay on the simulator", 2)
  return u.toString()
}

export function isSimOp(op: string): op is SimOp {
  return (SIM_OPS as readonly string[]).includes(op)
}

interface Session {
  browser: Browser
  ctx: BrowserContext
  page: Page
  inflight: Map<object, { method: string; url: string; started: number }>
}

export async function open(origin: string): Promise<Session> {
  const browser = await simLauncher.launch()
  try {
    const ctx = await browser.newContext({
      viewport: VIEWPORT,
      colorScheme: "dark",
      deviceScaleFactor: 1,
    })
    // The simulator's origin only, plus inline data.
    await ctx.route("**/*", (r) => {
      const url = r.request().url()
      if (url.startsWith("data:") || url.startsWith("blob:"))
        return r.continue()
      let ok = false
      try {
        ok = new URL(url).origin === origin
      } catch {
        ok = false
      }
      return ok ? r.continue() : r.abort()
    })
    const page = await ctx.newPage()
    const inflight: Session["inflight"] = new Map()
    page.on("request", (q) =>
      inflight.set(q, { method: q.method(), url: q.url(), started: Date.now() })
    )
    page.on("requestfinished", (q) => inflight.delete(q))
    page.on("requestfailed", (q) => inflight.delete(q))
    return { browser, ctx, page, inflight }
  } catch (e) {
    // Setup failed before withSim's finally owns the browser.
    await browser.close().catch(() => {})
    throw e
  }
}

/**
 * Opens `route` (default: the URL itself) in `scenario` (`?scenario=`), waits
 * for ready, replays the journal.
 */
async function withSim<T>(
  url: string,
  route: string | undefined,
  journal: string | undefined,
  fn: (s: Session) => Promise<T>,
  scenario?: string
): Promise<T> {
  const origin = simOrigin(url)
  const start = withScenario(
    route ? simRoute(origin, route) : new URL(url).toString(),
    scenario
  )
  const s = await open(origin)
  try {
    try {
      await s.page.goto(start, { waitUntil: "load", timeout: 30_000 })
    } catch {
      throw new SimError(
        "sim_unreachable",
        `the simulator at ${origin} did not load`
      )
    }
    try {
      await simReady(s.page)
    } catch (e) {
      throw new SimError(
        "sim_unreachable",
        `the simulator at ${origin} did not become ready: ${e instanceof Error ? e.message : String(e)}`
      )
    }
    await applySimJournal(s.page, journal ?? "")
    return await fn(s)
  } finally {
    await s.browser.close().catch(() => {})
  }
}

/**
 * Re-encodes a PNG as a JPEG no larger than maxBytes, in an isolated blank
 * page: lower quality first, then smaller scales.
 */
export async function fitJpeg(
  ctx: BrowserContext,
  png: Buffer,
  maxBytes: number
): Promise<Buffer> {
  const page = await ctx.newPage()
  try {
    const b64: string | null = await page.evaluate(
      async ([src, max]) => {
        const img = new Image()
        img.src = src
        await img.decode()
        for (const scale of [1, 0.75, 0.5, 0.35, 0.25]) {
          const c = document.createElement("canvas")
          c.width = Math.max(1, Math.round(img.width * scale))
          c.height = Math.max(1, Math.round(img.height * scale))
          c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height)
          for (const q of [0.85, 0.7, 0.55, 0.4]) {
            const data = c.toDataURL("image/jpeg", q).split(",")[1]
            if (Math.floor((data.length * 3) / 4) <= max) return data
          }
        }
        return null
      },
      [`data:image/png;base64,${png.toString("base64")}`, maxBytes] as const
    )
    if (!b64)
      throw new SimError(
        "result_too_large",
        `the screenshot does not fit in ${maxBytes} bytes`
      )
    return Buffer.from(b64, "base64")
  } finally {
    await page.close()
  }
}

export interface SnapshotResult {
  a11yTree: string
  screenshot: string
  inflight: { method: string; path: string; ageMs: number }[]
}

export async function snapshot(opts: {
  url: string
  route?: string
  out: string
  maxBytes: number
  journal?: string
  scenario?: string
}): Promise<SnapshotResult> {
  return withSim(
    opts.url,
    opts.route,
    opts.journal,
    async (s) => {
      await s.page
        .waitForLoadState("networkidle", { timeout: 3000 })
        .catch(() => {})
      let tree = await s.page.locator("body").ariaSnapshot({ timeout: 10_000 })
      if (tree.length > MAX_A11Y_CHARS)
        tree = `${tree.slice(0, MAX_A11Y_CHARS)}\n# … truncated`
      const now = Date.now()
      const inflight = [...s.inflight.values()].map((r) => {
        const u = new URL(r.url)
        return {
          method: r.method,
          path: `${u.pathname}${u.search}`,
          ageMs: now - r.started,
        }
      })
      const png = await s.page.screenshot({ type: "png" })
      // Atomic: a kill mid-write never leaves a partial JPEG at opts.out.
      writeFileAtomic(opts.out, await fitJpeg(s.ctx, png, opts.maxBytes))
      return { a11yTree: tree, screenshot: opts.out, inflight }
    },
    opts.scenario
  )
}

export interface ControlResult {
  ok: boolean
  state?: unknown
}

export async function control(opts: {
  url: string
  op: string
  args: unknown
  journal?: string
  scenario?: string
}): Promise<ControlResult> {
  if (!isSimOp(opts.op))
    throw new SimError("usage", `--op must be one of ${SIM_OPS.join(", ")}`, 2)
  const op = opts.op
  return withSim(
    opts.url,
    undefined,
    opts.journal,
    async (s) => {
      const r = await runSimOp(s.page, op, opts.args)
      if (!r.ok) {
        throw new SimError(
          "sim_op_unsupported",
          `the simulator has no ${op} control`,
          2
        )
      }
      if (opts.journal && STATEFUL_SIM_OPS.includes(op)) {
        appendFileSync(
          opts.journal,
          `${JSON.stringify({ op, args: opts.args })}\n`
        )
      }
      return r.state === undefined ? { ok: true } : { ok: true, state: r.state }
    },
    opts.scenario
  )
}
