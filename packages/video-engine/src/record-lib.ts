/**
 * Shared recorder for Ditto demo videos (see ../README.md).
 *
 * - A fake macOS cursor drawn into the page (headless has none), moved on a
 *   slight arc with easing, with a press ripple on every click.
 * - Scene: CDP screencast frames (JPEG, real timestamps) + an event log of
 *   clicks, keys, url changes and cues that build.py turns into sound.
 * - The browser can reach only 127.0.0.1/localhost, file:// and Google Fonts.
 *
 * Headless screencast captures at CSS pixels, so record at 1600x900: build.py
 * places it 1:1 inside a browser window on a 1920x1080 canvas.
 */
import { type Browser, type BrowserContext, chromium, type Locator, type Page } from "playwright"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { mkdir, rm, writeFile } from "node:fs/promises"

import { addressOf, confined, fence, onlyAddresses, outputFile } from "./confine"

export const VIEWPORT = { width: 1600, height: 900 }

/**
 * VIDEO_ENGINE_ACTION_TIMEOUT_MS bounds every Playwright action and wait in a
 * recording (Playwright's default is 30 s). A drift dry run sets it low, so a
 * locator that no longer matches fails fast instead of stalling the job.
 */
export function actionTimeout(env: Record<string, string | undefined> = process.env): number | undefined {
  const n = Number(env.VIDEO_ENGINE_ACTION_TIMEOUT_MS)
  return Number.isInteger(n) && n > 0 && n <= 600_000 ? n : undefined
}

/** The file a scene writes when one of its targets cannot be acted on. */
export const LOCATOR_FAILURE_FILE = "locator-failure.json"

/**
 * What `video-engine record` reports for a target that failed: the scene,
 * the Scene action, the locator as Playwright prints it and the first line of
 * the error.
 */
export interface LocatorFailure {
  scene: string
  action: string
  locator: string
  message: string
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** Scene.upload allocates the file whole; scene-compile keeps the same cap. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024

/** The drawn macOS cursor (`window.__cur`), installed into every recorded page. */
export const CURSOR_INIT = () => {
  if (window.top !== window) return
  const install = () => {
    if (document.getElementById("__cur")) return
    const c = document.createElement("div")
    c.id = "__cur"
    c.innerHTML = `<svg width="26" height="32" viewBox="0 0 26 32"><path d="M2 2 L2 25 L8 19.5 L12.5 29.5 L16.5 27.8 L12 18 L20 18 Z" fill="#111" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>`
    Object.assign(c.style, {
      position: "fixed", left: "0px", top: "0px", zIndex: "2147483647", pointerEvents: "none",
      transform: "translate(-2px,-2px)", filter: "drop-shadow(0 2px 3px rgba(0,0,0,.45))",
      transition: "scale .08s", transformOrigin: "2px 2px",
    })
    document.documentElement.appendChild(c)
    const st = (window as any).__curState ?? { x: 1200, y: 700 }
    c.style.left = st.x + "px"
    c.style.top = st.y + "px"
  }
  ;(window as any).__cur = {
    install,
    set(x: number, y: number) {
      install()
      const c = document.getElementById("__cur")!
      c.style.left = x + "px"
      c.style.top = y + "px"
      ;(window as any).__curState = { x, y }
    },
    move(x: number, y: number, ms: number) {
      install()
      const c = document.getElementById("__cur")!
      const sx = parseFloat(c.style.left), sy = parseFloat(c.style.top)
      const t0 = performance.now()
      const mx = (sx + x) / 2 + (y - sy) * 0.08, my = (sy + y) / 2 - (x - sx) * 0.08
      return new Promise<void>((res) => {
        const step = (t: number) => {
          const k = Math.min(1, (t - t0) / ms)
          const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2
          const px = (1 - e) * (1 - e) * sx + 2 * (1 - e) * e * mx + e * e * x
          const py = (1 - e) * (1 - e) * sy + 2 * (1 - e) * e * my + e * e * y
          c.style.left = px + "px"
          c.style.top = py + "px"
          ;(window as any).__curState = { x: px, y: py }
          if (k < 1) requestAnimationFrame(step)
          else res()
        }
        requestAnimationFrame(step)
      })
    },
    press() {
      install()
      const c = document.getElementById("__cur")!
      c.style.scale = "0.85"
      const r = document.createElement("div")
      Object.assign(r.style, {
        position: "fixed", left: c.style.left, top: c.style.top, width: "10px", height: "10px",
        marginLeft: "-5px", marginTop: "-5px", borderRadius: "50%",
        border: "2px solid rgba(255,255,255,.9)", zIndex: "2147483646", pointerEvents: "none",
      })
      document.documentElement.appendChild(r)
      r.animate([{ transform: "scale(1)", opacity: 0.9 }, { transform: "scale(4)", opacity: 0 }], { duration: 420, easing: "ease-out" }).onfinish = () => r.remove()
      setTimeout(() => (c.style.scale = "1"), 120)
    },
  }
  document.addEventListener("DOMContentLoaded", install)
  // External links open nothing while recording; the next scene shows them.
  document.addEventListener("click", (e) => {
    const a = (e.target as Element)?.closest?.("a[target=_blank]")
    if (a) e.preventDefault()
  }, true)
}

const LOOPBACK = ["127.0.0.1", "localhost"]
const FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"]

/** Other local sites a hand-written record.ts serves itself, as URLs. */
export interface RecordOptions {
  sites?: string[]
}

const portOf = (url: string) => addressOf(url).split(":").pop()

/** The browser to record in. Confined, it reaches only the simulator and `sites`. */
export async function launch({ sites = [] }: RecordOptions = {}): Promise<{ browser: Browser; ctx: BrowserContext; errors: string[] }> {
  const local = confined()
    ? [SIM_URL, ...sites].flatMap((site) => LOOPBACK.map((host) => `${host}:${portOf(site)}`))
    : LOOPBACK
  const browser = await chromium.launch({ args: onlyAddresses(...local, ...FONT_HOSTS.map((host) => `${host}:443`)) })
  return { browser, ctx: await newContext(browser, { sites }), errors: [] }
}

/**
 * Whether a recorded page may load `url`: this computer, a file or Google
 * Fonts. Confined, of this computer only the simulator and the `sites` a
 * hand-written record.ts serves itself.
 */
export function mayRecord(url: URL, sites: string[] = []): boolean {
  if (!/^(https?|wss?):$/.test(url.protocol)) return true
  if (FONT_HOSTS.includes(url.hostname)) return url.protocol === "https:"
  if (!LOOPBACK.includes(url.hostname)) return false
  // Both names of this computer, for http and web sockets, by port.
  return !confined() || [SIM_URL, ...sites].some((site) => portOf(site) === portOf(url.href))
}

/**
 * A recording context: local-only network, clipboard, drawn cursor. Pages in
 * one context share storage (and so the app's persisted query cache); a video
 * that shows a second person needs a second context, like a second laptop.
 */
export async function newContext(browser: Browser, { sites }: RecordOptions = {}): Promise<BrowserContext> {
  const ctx = await browser.newContext({ viewport: VIEWPORT, colorScheme: "dark" })
  const timeout = actionTimeout()
  if (timeout) ctx.setDefaultTimeout(timeout)
  // Local only. Fonts are the one exception, for the third-party renders.
  await fence(ctx, (url) => mayRecord(url, sites))
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"])
  await ctx.addInitScript(CURSOR_INIT)
  return ctx
}

export async function newPage(ctx: BrowserContext, errors: string[], label: string): Promise<Page> {
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(`${label}: ${e.message}`))
  return page
}

/**
 * Opens the simulator in `?demo` mode on a fresh Main Ditto chat and hides
 * the "Jump to latest" pill, which otherwise covers inline cards while they
 * scroll. The page must stay open: simulator state lives in it.
 */
/** The simulator build to record: SIM_URL, else the skill's usual port. */
export const SIM_URL = (process.env.SIM_URL ?? "http://127.0.0.1:3011").replace(/\/+$/, "")

/**
 * The simulator scenario to open every page in (`record --scenario`, set by
 * Video Studio from video_sim_start). Simulators read it from `?scenario=` on
 * load, so every navigation carries it.
 */
export const SIM_SCENARIO = process.env.SIM_SCENARIO || undefined

/**
 * `url` with `?scenario=<scenario>` added, unless it already names one. The
 * query is appended as text so flags such as `?demo` keep their spelling.
 */
export function withScenario(url: string, scenario = SIM_SCENARIO): string {
  if (!scenario) return url
  const u = new URL(url)
  if (u.searchParams.has("scenario")) return url
  u.search = `${u.search ? `${u.search}&` : "?"}scenario=${encodeURIComponent(scenario)}`
  return u.toString()
}

/** A simulator route as a full URL, in the run's scenario. */
export function simPage(route = "/", base = SIM_URL, scenario = SIM_SCENARIO): string {
  return withScenario(new URL(route, `${base}/`).toString(), scenario)
}

/** What the address bar shows for a simulator route: its host and path. */
export function addressFor(route: string, base = SIM_URL): string {
  const u = new URL(route, `${base}/`)
  return `${u.host}${u.pathname === "/" ? "" : u.pathname}`
}

/**
 * The simulator control ops (docs/architecture/video-studio-bridge.md). A
 * generated simulator exposes them on `window.__dittoSim`; Ditto's own
 * simulator has `window.__dittoSimulator`, whose methods are called by name
 * (or `override` -> setEndpointOverride, `emit` -> emitChatFrame). On both,
 * `args.params` is spread positionally when it is an array, so a two-argument
 * op such as `override(matcher, response)` can be called.
 */
export const SIM_OPS = ["scenario", "setFlags", "override", "clock", "latency", "emit"] as const
export type SimOp = (typeof SIM_OPS)[number]
/** Ops that change simulator state and are replayed on a fresh page. `emit` is a one-off event. */
export const STATEFUL_SIM_OPS: readonly SimOp[] = ["scenario", "setFlags", "override", "clock", "latency"]

/**
 * Waits for the control API to appear, then for `__dittoSim.ready()` when it
 * exists. `timeout` bounds the whole wait, and a page that never exposes a
 * control API fails here instead of being recorded or replayed against.
 */
export async function simReady(page: Page, timeout = 30_000) {
  const deadline = Date.now() + timeout
  await page
    .waitForFunction(() => !!((window as any).__dittoSim || (window as any).__dittoSimulator), undefined, {
      timeout: Math.min(timeout, 10_000),
    })
    .catch((e) => {
      throw new Error(`simulator control API did not appear: ${e instanceof Error ? e.message : String(e)}`)
    })
  const remaining = Math.max(0, deadline - Date.now())
  await page.evaluate(
    (ms) =>
      Promise.race([
        Promise.resolve((window as any).__dittoSim?.ready?.()),
        new Promise((_, no) => setTimeout(() => no(new Error("simulator ready() timed out")), ms)),
      ]).then(() => undefined),
    remaining,
  )
}

export interface SimOpResult {
  ok: boolean
  api: "__dittoSim" | "__dittoSimulator" | null
  state?: unknown
}

/** Runs one control op in the page. `ok: false` means no API offers it. */
export async function runSimOp(page: Page, op: SimOp, args: unknown): Promise<SimOpResult> {
  return page.evaluate(
    async ([op, args]) => {
      const plain = (v: unknown) => {
        if (v === undefined) return undefined
        try {
          return JSON.parse(JSON.stringify(v))
        } catch {
          return undefined
        }
      }
      const w = window as any
      // Only override(matcher, override) and emit(event, payload) take more
      // than one parameter; their args arrive as `args.params`, spread in
      // order. Every other op receives `args` as its single argument.
      const multi = op === "override" || op === "emit"
      const params = multi && args && typeof args === "object" && Array.isArray((args as any).params) ? (args as any).params : [args]
      const sim = w.__dittoSim
      if (sim && typeof sim[op] === "function") {
        const r = await sim[op](...params)
        const state = r !== undefined ? r : typeof sim.state === "function" ? await sim.state() : undefined
        return { ok: true, api: "__dittoSim" as const, state: plain(state) }
      }
      const legacy = w.__dittoSimulator
      const alias: Record<string, string> = { override: "setEndpointOverride", emit: "emitChatFrame" }
      const name = legacy && typeof legacy[op] === "function" ? op : alias[op]
      if (legacy && name && typeof legacy[name] === "function") {
        return { ok: true, api: "__dittoSimulator" as const, state: plain(await legacy[name](...params)) }
      }
      return { ok: false, api: null }
    },
    [op, args] as const,
  )
}

/**
 * The control journal: one `{op, args}` JSON line per stateful op that
 * succeeded. Each engine process opens a fresh page, so simulator state that
 * lives in the page would be lost between calls; replaying the journal on
 * every new page (snapshot, record) carries it over. The owner of the
 * simulator (Ditto Desktop) keeps one journal per running simulator and
 * deletes it when the simulator stops.
 */
export function readSimJournal(file: string | undefined): { op: SimOp; args: unknown }[] {
  if (!file || !existsSync(file)) return []
  const text = readFileSync(file, "utf8")
  const lines = text.split("\n")
  // Every record ends in "\n". A last line without one may be an append in
  // progress: skip it when it does not parse, but say so on stderr, since it
  // may also be a damaged journal. Malformed complete lines stay fatal.
  const tail = text.endsWith("\n") ? undefined : lines.pop()
  const entries: { op: SimOp; args: unknown }[] = []
  const check = (l: string, i: number, torn: boolean) => {
    let e: unknown
    try {
      e = JSON.parse(l)
    } catch {
      if (torn) {
        console.error(
          `simulator journal ${file}: skipping incomplete last line ${i + 1} (an append in progress or a damaged journal)`
        )
        return
      }
      throw new Error(`simulator journal ${file}: line ${i + 1} is not JSON`)
    }
    const op = (e as { op?: unknown } | null)?.op
    if (typeof e !== "object" || e === null || typeof op !== "string" || !(SIM_OPS as readonly string[]).includes(op))
      throw new Error(`simulator journal ${file}: line ${i + 1} has an unsupported op`)
    entries.push(e as { op: SimOp; args: unknown })
  }
  lines.forEach((l, i) => {
    if (l) check(l, i, false)
  })
  if (tail) check(tail, lines.length, true)
  return entries
}

export async function applySimJournal(page: Page, file = process.env.SIM_CONTROL_JOURNAL) {
  for (const { op, args } of readSimJournal(file)) {
    const r = await runSimOp(page, op, args)
    if (!r.ok) throw new Error(`simulator journal: ${op} is not supported`)
  }
}

/** Opens the simulator, waits until it is ready and replays the journal. */
export async function openSim(page: Page, route = "/") {
  await page.goto(simPage(route))
  await simReady(page)
  await applySimJournal(page)
}

/**
 * Navigates within the simulator during a scene. A full `page.goto` resets
 * in-page simulator state, so the journal is replayed, as in `openSim`.
 */
export async function simGoto(page: Page, route: string) {
  await page.goto(simPage(route))
  await simReady(page)
  await applySimJournal(page)
}

export async function openDittoChat(page: Page, simURL = `${SIM_URL}/?demo`) {
  await page.goto(withScenario(simURL))
  if (process.env.SIM_CONTROL_JOURNAL) {
    await simReady(page)
    await applySimJournal(page)
  }
  await page.getByRole("button", { name: "Ditto actions for Ditto" }).waitFor({ timeout: 30_000 })
  await sleep(1500)
  await page.getByRole("button", { name: "Ditto actions for Ditto" }).click()
  await page.getByRole("menuitem", { name: "New chat" }).click()
  await sleep(1500)
  await page.evaluate(() => {
    const hide = () => document.querySelectorAll("button").forEach((b) => {
      if (b.textContent?.trim() === "Jump to latest") (b as HTMLElement).style.visibility = "hidden"
    })
    new MutationObserver(hide).observe(document.body, { subtree: true, childList: true })
    hide()
  })
}

export async function setCursor(page: Page, x: number, y: number) {
  await page.evaluate(([x, y]) => (window as any).__cur.set(x, y), [x, y] as const)
}

export async function scrollTo(loc: Locator, block: "start" | "center" | "end" = "center") {
  await loc.evaluate((el, block) => el.scrollIntoView({ behavior: "smooth", block }), block)
  await sleep(700)
}

/** The path of an http(s) page URL; null for about:blank and the like. */
export function pathOf(url: string): string | null {
  try {
    const u = new URL(url)
    return u.protocol === "http:" || u.protocol === "https:" ? u.pathname : null
  } catch {
    return null
  }
}

/**
 * What a scene's `flags` event records: the simulator's flag state when the
 * scene started. `flags` are the flags set by hand (`__dittoSim.state().flags`),
 * `effective` the full effective map when the simulator knows its registry,
 * and `defaultOn` what an unlisted flag reads as (sim-runtime: on). `api` is
 * null when the page has no control API, so nothing was captured.
 */
export interface SimFlagCapture {
  api: "__dittoSim" | "__dittoSimulator" | null
  flags: Record<string, boolean> | null
  effective: Record<string, boolean> | null
  defaultOn: boolean
}

export async function captureSimFlags(page: Page): Promise<SimFlagCapture> {
  try {
    return await page.evaluate(async () => {
      const bools = (v: unknown): Record<string, boolean> | null => {
        if (!v || typeof v !== "object" || Array.isArray(v)) return null
        const out: Record<string, boolean> = {}
        for (const [k, b] of Object.entries(v)) if (typeof b === "boolean") out[k] = b
        return out
      }
      const w = window as any
      const sim = w.__dittoSim
      if (sim && typeof sim.state === "function") {
        const st = await sim.state()
        return {
          api: "__dittoSim" as const,
          flags: bools(st?.flags),
          effective: bools(st?.flagsEffective),
          defaultOn: st?.flagsDefault !== false,
        }
      }
      return { api: w.__dittoSimulator ? ("__dittoSimulator" as const) : null, flags: null, effective: null, defaultOn: true }
    })
  } catch {
    return { api: null, flags: null, effective: null, defaultOn: true }
  }
}

/** Where a simulator serves third-party renders (`@heyditto/sim-runtime/render`). */
export const RENDER_ROUTE_PREFIX = "/__ditto_sim/render/"

/**
 * The third-party render a URL shows, or null. `brandAssets` is "official"
 * only when the URL asked for real brand marks; `qa` flags those cuts for
 * human review.
 */
export function renderOf(url: string): { kind: string; brandAssets: "none" | "official" } | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (!u.pathname.startsWith(RENDER_ROUTE_PREFIX)) return null
  const kind = u.pathname.slice(RENDER_ROUTE_PREFIX.length).replace(/\/$/, "")
  if (!kind) return null
  return { kind, brandAssets: u.searchParams.get("brandAssets") === "official" ? "official" : "none" }
}

export class Scene {
  frames: { ts: number; file: string }[] = []
  events: { t: number; type: string; data?: unknown }[] = []
  t0 = 0
  private n = 0
  private cdp: any
  private pending: Promise<unknown>[] = []
  private lastPath: string | null = null
  private lastRender: string | null = null
  private quietNav = false
  private onNav?: (frame: unknown) => void
  readonly dir: string

  constructor(private workDir: string, public name: string, public page: Page) {
    this.dir = `${workDir}/rec/${name}`
  }

  private file(name: string): string {
    return outputFile(this.workDir, "rec", this.name, name)
  }

  /**
   * Cue for build.py: click | key | paste | send | success | card | answer |
   * message | url. `cursor` ({x, y, ms, box?}) and `focus` ({box}) carry
   * viewport positions for `video-engine reframe`. `render` ({kind,
   * brandAssets}) marks a third-party render on screen, for `qa`.
   */
  ev(type: string, data?: unknown) {
    this.events.push({ t: Date.now() / 1000 - this.t0, type, data })
  }

  /** `url` is what the address bar shows; build.py picks the chrome from it. */
  async start(url: string) {
    await this.page.bringToFront()
    this.file("frames.json") // Checks the folder before anything in it is removed.
    await rm(this.dir, { recursive: true, force: true })
    await mkdir(this.dir, { recursive: true })
    this.cdp = await this.page.context().newCDPSession(this.page)
    this.cdp.on("Page.screencastFrame", (f: any) => {
      const file = `f${String(this.n++).padStart(5, "0")}.jpg`
      this.frames.push({ ts: f.metadata.timestamp, file })
      this.pending.push(writeFile(this.file(file), Buffer.from(f.data, "base64")))
      this.cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {})
    })
    await this.cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 })
    await this.page.evaluate(() => (window as any).__cur?.install())
    await sleep(150)
    this.t0 = this.frames[0]?.ts ?? Date.now() / 1000
    // The flag state this scene was recorded with, for qa's flagAudit.
    this.events.push({ t: 0, type: "flags", data: await captureSimFlags(this.page) })
    this.ev("url", url)
    this.noteRender(this.page.url())
    this.followAddressBar()
  }

  /** Logs a `render` event when the page moves onto (another) render. */
  private noteRender(url: string) {
    const r = renderOf(url)
    const key = r ? `${r.kind}:${r.brandAssets}` : null
    if (key === this.lastRender) return
    this.lastRender = key
    if (r) this.ev("render", r)
  }

  /**
   * Keeps the address bar on the page: when the page moves to another path by
   * itself (a click on a link, a client-side route change), emits a `url`
   * event with the new address, so build.py picks the matching chrome.
   */
  followAddressBar() {
    if (this.onNav) return
    this.lastPath = pathOf(this.page.url())
    this.onNav = (frame) => {
      if (frame !== this.page.mainFrame() || this.quietNav) return
      const url = (frame as { url(): string }).url()
      this.noteRender(url)
      const p = pathOf(url)
      if (p === null || p === this.lastPath) return
      this.lastPath = p
      this.ev("url", addressFor(p, new URL(url).origin))
    }
    this.page.on("framenavigated", this.onNav)
  }

  /**
   * Navigates within the simulator (as `simGoto`); the address bar reads
   * `show`, else the route's address.
   */
  async goto(route: string, show?: string) {
    this.quietNav = true
    try {
      await simGoto(this.page, route)
    } finally {
      this.quietNav = false
    }
    this.lastPath = pathOf(this.page.url())
    this.ev("url", show ?? addressFor(route))
    this.noteRender(this.page.url())
  }

  async stop() {
    if (this.onNav) this.page.off("framenavigated", this.onNav)
    this.onNav = undefined
    const end = Date.now() / 1000
    await this.cdp.send("Page.stopScreencast")
    await Promise.all(this.pending)
    if (!this.frames.length) throw new Error(`${this.name}: no frames captured`)
    await writeFile(this.file("frames.json"), JSON.stringify({ t0: this.t0, end, frames: this.frames }))
    await writeFile(this.file("events.json"), JSON.stringify(this.events, null, 1))
    console.log(`${this.name}: ${this.frames.length} frames, ${(end - this.t0).toFixed(2)}s`)
  }

  /**
   * Runs one action on a locator. When it throws (the target is gone,
   * hidden or renamed), the scene writes rec/<scene>/locator-failure.json
   * before the error ends the recording, so `video-engine record` can name
   * the locator that rotted.
   */
  private async acting<T>(action: string, target: Locator, run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (e) {
      const failure: LocatorFailure = {
        scene: this.name,
        action,
        locator: String(target),
        message: (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 300),
      }
      try {
        writeFileSync(this.file(LOCATOR_FAILURE_FILE), JSON.stringify(failure))
      } catch {}
      throw e
    }
  }

  async moveTo(target: Locator | { x: number; y: number }, ms = 650) {
    if (!("x" in target)) return this.acting("moveTo", target, () => this.moveToXY(target, ms))
    return this.moveToXY(target, ms)
  }

  private async moveToXY(target: Locator | { x: number; y: number }, ms: number) {
    let x: number, y: number
    let box: { x: number; y: number; w: number; h: number } | undefined
    if ("x" in target) ({ x, y } = target)
    else {
      await target.scrollIntoViewIfNeeded()
      const b = await target.boundingBox()
      if (!b) throw new Error(`moveTo: ${target} has no box (hidden or detached)`)
      x = b.x + b.width / 2
      y = b.y + b.height / 2
      box = { x: b.x, y: b.y, w: b.width, h: b.height }
    }
    // Where the cursor is going and what it points at, in viewport pixels:
    // `video-engine reframe` keeps both in a narrow crop.
    this.ev("cursor", { x, y, ms, ...(box ? { box } : {}) })
    await this.page.evaluate(([x, y, ms]) => (window as any).__cur.move(x, y, ms), [x, y, ms] as const)
  }

  async click(target: Locator, ms = 650, pause = 140) {
    await this.moveTo(target, ms)
    await sleep(pause)
    await this.page.evaluate(() => (window as any).__cur.press())
    this.ev("click")
    await this.acting("click", target, () => target.click())
  }

  /**
   * Chooses an option of a native <select> by its label. Headless Chromium
   * draws no popup, so the cursor moves and presses, then the value changes.
   */
  async select(target: Locator, option: string, ms = 650, pause = 140) {
    await this.moveTo(target, ms)
    await sleep(pause)
    await this.page.evaluate(() => (window as any).__cur.press())
    this.ev("click")
    await this.acting("select", target, () => target.selectOption({ label: option }))
  }

  /**
   * Picks a file the way a person does: the cursor moves to `target` (the
   * control that opens the file chooser) and clicks it, and the chooser is
   * answered with a generated file. Headless Chromium draws no chooser. The
   * file is `sizeBytes` zero bytes (default 0, at most 50 MiB) under `name`; no path is read,
   * so a scene cannot pull a file off the Mac.
   */
  async upload(
    target: Locator,
    file: { name: string; mimeType?: string; sizeBytes?: number },
    ms = 650,
    pause = 140,
  ) {
    // The buffer is allocated whole; scene-compile caps it the same way, this
    // covers a hand-written scene.
    const size = file.sizeBytes ?? 0
    if (!Number.isInteger(size) || size < 0 || size > MAX_UPLOAD_BYTES)
      throw new Error(`upload: sizeBytes must be a whole number from 0 to ${MAX_UPLOAD_BYTES} (50 MiB)`)
    await this.moveTo(target, ms)
    await sleep(pause)
    await this.page.evaluate(() => (window as any).__cur.press())
    this.ev("click")
    // A click that opens no file chooser fails the step in 10 s with a clear
    // message instead of hanging until the job's time limit.
    const [chooser] = await Promise.all([
      this.page.waitForEvent("filechooser", { timeout: 10_000 }).catch((e: unknown) => {
        // Only a timeout means "no chooser"; a closed page or browser keeps
        // its own error.
        if (e instanceof Error && e.name === "TimeoutError")
          throw new Error("upload: the click did not open a file chooser within 10 s")
        throw e
      }),
      target.click(),
    ])
    await chooser.setFiles({
      name: file.name,
      mimeType: file.mimeType ?? "application/octet-stream",
      buffer: Buffer.alloc(size),
    })
  }

  /** Real keystrokes with human jitter; each one is a key sound. */
  async type(text: string, min = 40, max = 95) {
    const box = await this.page.evaluate(() => {
      const el = document.activeElement
      if (!el || el === document.body) return null
      const r = el.getBoundingClientRect()
      return r.width && r.height ? { x: r.x, y: r.y, w: r.width, h: r.height } : null
    })
    if (box) this.ev("focus", { box })
    for (const ch of text) {
      await this.page.keyboard.type(ch)
      this.ev("key", ch)
      await sleep(min + Math.random() * (max - min))
    }
  }

  hold(ms: number) {
    return sleep(ms)
  }
}
