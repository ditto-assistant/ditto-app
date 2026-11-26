/**
 * Hosted-preview check that an ordinary send never draws the "N queued" panel
 * inside the phone composer (DITTO-2212).
 *
 *   PREVIEW_URL=https://… QA_EMAIL=prN-hero@preview-test.heyditto.ai \
 *   QA_PASSWORD=… bun scripts/tests/preview-queue-panel-flash.ts
 *
 * At 412x915 with touch, it signs in, puts a ResizeObserver on
 * `.composer-form-body` and samples every painted frame, then makes
 * ORDINARY_SENDS sends, each after the previous reply ended. No ordinary send
 * may draw `chat-queue-panel` or take the form above FORM_MAX_PX. It then makes
 * one send while a reply streams, which must draw the panel: that is the
 * positive control showing the observer can see the panel at all.
 *
 * It also logs the order of the chat socket frames for each send (the queued
 * `message` row, `command.ack` with its disposition, `stream.start`), which is
 * the mechanism behind the flash on the real backend.
 *
 * It sends real prompts to the account's own Main chat on whatever backend the
 * preview is bound to. Run it only with minted preview accounts.
 */
import { chromium, type Page } from "playwright"
import { passOnboardingIfShown } from "./onboardingFlow"

const BASE = requiredEnv("PREVIEW_URL").replace(/\/$/, "")
const EMAIL = requiredEnv("QA_EMAIL")
const PASSWORD = requiredEnv("QA_PASSWORD")
const ORDINARY_SENDS = Number(process.env.ORDINARY_SENDS ?? 7)
/** Sends fired the moment the previous reply ends (no settle time). */
const QUICK_SENDS = Number(process.env.QUICK_SENDS ?? 3)
/** A second signed-in page of the same account that only watches. */
const OBSERVER = process.env.OBSERVER === "1"
const FORM_MAX_PX = 120
const TEXTAREA = '[data-testid="chat-composer-textarea"]'
const SEND_SLOT = ".composer-send-slot"

function requiredEnv(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is required`)
  return value
}

type Sample = { t: number; height: number; panel: boolean }
type FrameLog = { t: number; frame: string }

async function signIn(page: Page): Promise<void> {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" })
  await page.waitForSelector("#login-email", { timeout: 60_000 })
  await page.fill("#login-email", EMAIL)
  await page.fill("#login-password", PASSWORD)
  await page
    .getByRole("button", { name: "Sign in", exact: false })
    .first()
    .click()
  await passOnboardingIfShown(page, { timeoutMs: 60_000 })
  await page.waitForTimeout(4000)
  await page.keyboard.press("Escape").catch(() => undefined)
}

// Phones land on the Home dashboard, whose composer is hidden; open Main the
// way a person does.
async function openMainChat(page: Page): Promise<void> {
  const composer = page.locator(TEXTAREA).first()
  if (await composer.isVisible().catch(() => false)) return
  const chat = page
    .getByRole("button", { name: /^(Chat with Ditto|Open a full chat)$/ })
    .first()
  const offered = await chat
    .waitFor({ state: "visible", timeout: 15_000 })
    .then(() => true)
    .catch(() => false)
  if (offered) await chat.click()
  await composer.waitFor({ state: "visible", timeout: 60_000 })
}

const installProbe = (page: Page) =>
  page.evaluate(() => {
    const win = window as unknown as {
      __qp?: {
        samples: Sample[]
        resizes: Sample[]
        sampling: boolean
        start(): void
      }
    }
    if (win.__qp) return
    const probe = {
      samples: [] as Sample[],
      resizes: [] as Sample[],
      sampling: false,
      start() {
        probe.samples = []
        probe.resizes = []
        probe.sampling = true
        const form = document.querySelector(".composer-form-body")
        if (form) observer.observe(form)
        requestAnimationFrame(tick)
      },
    }
    win.__qp = probe
    const panel = () =>
      !!document.querySelector('[data-testid="chat-queue-panel"]')
    const observer = new ResizeObserver((entries) => {
      if (!probe.sampling) return
      for (const entry of entries)
        probe.resizes.push({
          t: performance.now(),
          height: entry.target.getBoundingClientRect().height,
          panel: panel(),
        })
    })
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      const form = document.querySelector(".composer-form-body")
      if (!form) return
      probe.samples.push({
        t: performance.now(),
        height: form.getBoundingClientRect().height,
        panel: panel(),
      })
    }
    const tick = () => {
      if (!probe.sampling) {
        observer.disconnect()
        return
      }
      channel.port2.postMessage(null)
      requestAnimationFrame(tick)
    }
  })

const start = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __qp: { start(): void } }).__qp.start()
  )

const stop = (page: Page) =>
  page.evaluate(() => {
    const probe = (
      window as unknown as {
        __qp: { samples: Sample[]; resizes: Sample[]; sampling: boolean }
      }
    ).__qp
    probe.sampling = false
    return { samples: probe.samples, resizes: probe.resizes }
  })

const mode = (page: Page) =>
  page
    .locator(SEND_SLOT)
    .first()
    .getAttribute("data-composer-mode")
    .catch(() => null)

const waitForMode = async (page: Page, wanted: string, timeout: number) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if ((await mode(page)) === wanted) return true
    await page.waitForTimeout(50)
  }
  return false
}

const send = async (page: Page, text: string, label: string) => {
  const composer = page.locator(TEXTAREA).first()
  await composer.focus()
  await composer.fill(text)
  const button = page.locator(`button[aria-label="${label}"]`).first()
  await button.waitFor({ state: "visible", timeout: 15_000 })
  await button.click()
}

const summarize = (samples: Sample[], resizes: Sample[]) => ({
  frames: samples.length,
  panelFrames: samples.filter((sample) => sample.panel).length,
  maxFrameHeight: Math.max(0, ...samples.map((sample) => sample.height)),
  maxResizeHeight: Math.max(0, ...resizes.map((sample) => sample.height)),
  resizeHeights: resizes.map((sample) => Math.round(sample.height)),
})

async function main(): Promise<void> {
  const browser = await chromium.launch({
    ...(process.env.PLAYWRIGHT_CHROME_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH }
      : {}),
  })
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2.625,
    isMobile: true,
    hasTouch: true,
  })
  const page = await context.newPage()
  const frames: FrameLog[] = []
  // The watcher has its own browser context: a second device on the account.
  const watcher = OBSERVER
    ? await (
        await browser.newContext({
          viewport: { width: 412, height: 915 },
          deviceScaleFactor: 2.625,
          isMobile: true,
          hasTouch: true,
        })
      ).newPage()
    : null
  page.on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string") return
      try {
        const event = JSON.parse(payload) as Record<string, unknown>
        const data = event.data as Record<string, unknown> | undefined
        const type = String(event.type ?? "")
        if (
          type === "message" ||
          type === "command.ack" ||
          type === "stream.start" ||
          type === "stream.done"
        )
          frames.push({
            t: Date.now(),
            frame:
              type === "message"
                ? `message:${event.role}:${event.status}`
                : type === "command.ack"
                  ? `command.ack:${data?.disposition ?? ""}`
                  : type,
          })
      } catch {
        // Not JSON: not a chat frame.
      }
    })
  })

  await signIn(page)
  await openMainChat(page).catch(async (error: unknown) => {
    if (process.env.QA_SCREENSHOT)
      await page.screenshot({ path: process.env.QA_SCREENSHOT })
    throw new Error(`composer never became visible at ${page.url()}`, {
      cause: error,
    })
  })
  await installProbe(page)
  // A minted account may carry a durable draft from earlier QA.
  await page.locator(TEXTAREA).first().fill("")
  if (watcher) {
    await signIn(watcher)
    await openMainChat(watcher)
    await installProbe(watcher)
  }
  const failures: string[] = []
  const ordinary = []
  const watched: ReturnType<typeof summarize>[] = []
  const startBoth = async () => {
    await start(page)
    if (watcher) await start(watcher)
  }
  const stopWatcher = async (label: string) => {
    if (!watcher) return
    const seen = await stop(watcher)
    const summary = summarize(seen.samples, seen.resizes)
    watched.push(summary)
    console.log(`watcher during ${label}: ${JSON.stringify(summary)}`)
    if (summary.panelFrames > 0)
      failures.push(
        `the watching page drew the panel during ${label} in ${summary.panelFrames} frame(s)`
      )
  }

  for (let index = 0; index < ORDINARY_SENDS; index += 1) {
    if (!(await waitForMode(page, "idle", 120_000))) {
      if (process.env.QA_SCREENSHOT)
        await page.screenshot({ path: process.env.QA_SCREENSHOT })
      throw new Error(
        `send ${index + 1}: composer never settled idle (mode=${await mode(page)}, url=${page.url()})`
      )
    }
    await page.waitForTimeout(500)
    const firstFrame = frames.length
    await startBoth()
    await send(
      page,
      `Reply with the single word "ok" (${index + 1}).`,
      "Send message"
    )
    if (!(await waitForMode(page, "stop", 15_000)))
      failures.push(`ordinary send ${index + 1} never started a reply`)
    await page.waitForTimeout(1_500)
    const { samples, resizes } = await stop(page)
    await stopWatcher(`ordinary send ${index + 1}`)
    const summary = {
      ...summarize(samples, resizes),
      socket: frames.slice(firstFrame).map((entry) => entry.frame),
    }
    ordinary.push(summary)
    console.log(`ordinary ${index + 1}: ${JSON.stringify(summary)}`)
    if (summary.panelFrames > 0)
      failures.push(
        `ordinary send ${index + 1} drew the panel in ${summary.panelFrames} frame(s)`
      )
    const peak = Math.max(summary.maxFrameHeight, summary.maxResizeHeight)
    if (peak > FORM_MAX_PX)
      failures.push(
        `ordinary send ${index + 1}: form reached ${peak.toFixed(1)} px`
      )
  }

  // A send fired the moment the previous reply ends, before anything settles.
  for (let index = 0; index < QUICK_SENDS; index += 1) {
    if (!(await waitForMode(page, "idle", 120_000)))
      throw new Error(`quick send ${index + 1}: composer never settled idle`)
    const firstFrame = frames.length
    await startBoth()
    await send(
      page,
      `Reply with the single word "fast" (${index + 1}).`,
      "Send message"
    )
    if (!(await waitForMode(page, "stop", 15_000)))
      failures.push(`quick send ${index + 1} never started a reply`)
    await page.waitForTimeout(1_500)
    const { samples, resizes } = await stop(page)
    await stopWatcher(`quick send ${index + 1}`)
    const summary = {
      ...summarize(samples, resizes),
      socket: frames.slice(firstFrame).map((entry) => entry.frame),
    }
    ordinary.push(summary)
    console.log(`quick ${index + 1}: ${JSON.stringify(summary)}`)
    if (summary.panelFrames > 0)
      failures.push(
        `quick send ${index + 1} drew the panel in ${summary.panelFrames} frame(s)`
      )
    const peak = Math.max(summary.maxFrameHeight, summary.maxResizeHeight)
    if (peak > FORM_MAX_PX)
      failures.push(
        `quick send ${index + 1}: form reached ${peak.toFixed(1)} px`
      )
  }

  // A follow-up sent during a streaming reply steers directly in the chat feed
  // and must never draw the removed queue panel.
  await waitForMode(page, "idle", 120_000)
  await page.waitForTimeout(500)
  await send(
    page,
    "Write twelve numbered sentences about lighthouses, one per line.",
    "Send message"
  )
  if (!(await waitForMode(page, "stop", 15_000)))
    failures.push("the reply to steer behind never started")
  await page.waitForTimeout(800)
  const firstFrame = frames.length
  await start(page)
  await send(
    page,
    'Then reply with the single word "done".',
    "Interrupt and redirect"
  )
  await page.waitForTimeout(2_000)
  const steered = await stop(page)
  const steeredSummary = {
    ...summarize(steered.samples, steered.resizes),
    socket: frames.slice(firstFrame).map((entry) => entry.frame),
  }
  console.log(`steered behind a reply: ${JSON.stringify(steeredSummary)}`)
  if (steeredSummary.panelFrames > 0)
    failures.push("the send made during a reply drew the removed queue panel")
  if (!(await waitForMode(page, "idle", 180_000)))
    failures.push("the steered turn never finished (composer never idle)")

  await browser.close()
  if (ordinary.length === 0)
    failures.push("no ordinary sends ran (ORDINARY_SENDS=0?)")
  const verdict = failures.length === 0 ? "PASS" : "FAIL"
  const maxOrdinaryPx =
    ordinary.length > 0
      ? Math.max(
          ...ordinary.map((entry) =>
            Math.max(entry.maxFrameHeight, entry.maxResizeHeight)
          )
        ).toFixed(1)
      : "n/a"
  console.log(
    `${verdict} sends=${ordinary.length} maxOrdinaryPx=${maxOrdinaryPx} steeredPanelFrames=${steeredSummary.panelFrames} watcherPanelFrames=${watcher ? watched.reduce((n, entry) => n + entry.panelFrames, 0) : "n/a"}`
  )
  if (failures.length > 0) {
    console.log(failures.join("\n"))
    process.exit(1)
  }
}

await main()
