import type { Page } from "playwright"

/**
 * An ordinary send must never draw the "N queued" panel inside the composer.
 *
 * Pixel 8 Pro, 2026-11-03: on 4 of 7 sends with no reply streaming, the
 * composer card grew 94 -> 223 px for one frame and the feed shrank by the
 * same amount, then both snapped back. The backend inserts every turn as
 * `queued` and publishes that row (and returns it in the turn.submit result)
 * before its scheduler claims the turn, so for a moment the queue cache holds
 * one queued row that is about to run, and the composer drew the queue panel
 * for it.
 *
 * Oracles, sampled on every painted frame (rAF, then a MessageChannel task)
 * and by a ResizeObserver on `.composer-form-body`, through the send until
 * the turn is running:
 * - ordinary send: no frame shows `chat-queue-panel`, and the form never grows
 *   past the height it had with the text in it;
 * - a send made while a reply streams: the panel does show, because that turn
 *   really waits behind the reply.
 *
 * The simulator answers turn.submit the way the backend does (`starting` when
 * the thread has no unfinished turn, otherwise `queued`, holding the reply
 * until the turn ahead ends), so this probe runs on the real socket client.
 */

type Frame = {
  t: number
  height: number | null
  panel: boolean
  mode: string | null
}
type ProbeState = {
  frames: Frame[]
  resizes: number[]
  sampling: boolean
}

declare global {
  interface Window {
    __queuePanelProbe?: ProbeState & { start: () => void }
  }
}

const TEXTAREA = '[data-testid="chat-composer-textarea"]'
const FORM = ".composer-form-body"
const PANEL = '[data-testid="chat-queue-panel"]'
const SEND_SLOT = ".composer-send-slot"
/** The bound the preview check uses for a resting phone composer. */
const PHONE_FORM_MAX_PX = 120
const ORDINARY_SENDS = 3

// A reply long enough (about 4 s in the simulator) to send behind it.
const LONG_REPLY = Array.from(
  { length: 24 },
  (_, index) =>
    `Paragraph ${index + 1} keeps this reply streaming long enough for a follow-up to queue behind it.`
).join("\n\n")

const installProbe = (page: Page) =>
  page.evaluate(
    ({ formSelector, panelSelector, slotSelector }) => {
      if (window.__queuePanelProbe) return
      const probe = {
        frames: [] as Frame[],
        resizes: [] as number[],
        sampling: false,
        start() {
          probe.frames = []
          probe.resizes = []
          probe.sampling = true
          const form = document.querySelector<HTMLElement>(formSelector)
          if (form) observer.observe(form)
          requestAnimationFrame(tick)
        },
      }
      window.__queuePanelProbe = probe
      const observer = new ResizeObserver((entries) => {
        if (!probe.sampling) return
        for (const entry of entries)
          probe.resizes.push(entry.target.getBoundingClientRect().height)
      })
      const channel = new MessageChannel()
      channel.port1.onmessage = () => {
        const form = document.querySelector<HTMLElement>(formSelector)
        probe.frames.push({
          t: performance.now(),
          height: form ? form.getBoundingClientRect().height : null,
          panel: !!document.querySelector(panelSelector),
          mode:
            document
              .querySelector(slotSelector)
              ?.getAttribute("data-composer-mode") ?? null,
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
    },
    { formSelector: FORM, panelSelector: PANEL, slotSelector: SEND_SLOT }
  )

const startSampling = (page: Page) =>
  page.evaluate(() => window.__queuePanelProbe!.start())

const stopSampling = (page: Page) =>
  page.evaluate(() => {
    const probe = window.__queuePanelProbe!
    probe.sampling = false
    return { frames: probe.frames, resizes: probe.resizes }
  })

const readMode = (page: Page) =>
  page
    .locator(SEND_SLOT)
    .first()
    .getAttribute("data-composer-mode")
    .catch(() => null)

const waitForMode = async (page: Page, mode: string, timeout = 15_000) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if ((await readMode(page)) === mode) return true
    await page.waitForTimeout(25)
  }
  return false
}

const formHeight = (page: Page) =>
  page
    .locator(FORM)
    .first()
    .evaluate((node) => node.getBoundingClientRect().height)

const typeDraft = async (page: Page, text: string) => {
  const composer = page.locator(TEXTAREA).first()
  await composer.focus()
  await composer.fill(text)
}

const clickSubmit = async (page: Page, label: string) => {
  const button = page.locator(`button[aria-label="${label}"]`).first()
  await button.waitFor({ state: "visible", timeout: 15_000 })
  await button.click({ timeout: 5_000 })
}

const summarize = (frames: Frame[], resizes: number[]) => {
  const heights = frames
    .map((frame) => frame.height)
    .filter((height): height is number => height !== null)
  return {
    frames: frames.length,
    panelFrames: frames.filter((frame) => frame.panel).length,
    maxFrameHeight: heights.length > 0 ? Math.max(...heights) : null,
    maxResizeHeight: resizes.length > 0 ? Math.max(...resizes) : null,
    sawStop: frames.some((frame) => frame.mode === "stop"),
  }
}

export async function prepareQueuePanelFlash(page: Page): Promise<void> {
  await page.addInitScript((reply: string) => {
    // The default simulator socket is a stub without the command protocol;
    // production sends turn.submit over the real chat socket.
    localStorage.setItem("ditto-simulator-real-ws", "1")
    ;(window as { __dittoSimReplyMarkdown?: string }).__dittoSimReplyMarkdown =
      reply
  }, LONG_REPLY)
}

export async function runQueuePanelFlash(
  page: Page,
  viewportId: string
): Promise<Record<string, unknown>> {
  page.setDefaultTimeout(15_000)
  const composer = page.locator(TEXTAREA).first()
  await composer.waitFor({ state: "visible", timeout: 45_000 })
  await installProbe(page)
  const failures: string[] = []

  const ordinary: Array<Record<string, unknown>> = []
  for (let index = 0; index < ORDINARY_SENDS; index += 1) {
    if (!(await waitForMode(page, "idle", 30_000)))
      throw new Error(`send ${index + 1}: the composer never settled idle`)
    await typeDraft(page, `Ordinary send ${index + 1} on ${viewportId}`)
    if (!(await waitForMode(page, "ready")))
      throw new Error(`send ${index + 1}: typed text did not make it ready`)
    const restingHeight = await formHeight(page)
    await startSampling(page)
    await clickSubmit(page, "Send message")
    // The flash lives between the click and the turn starting; sample well
    // past the start so a late queued frame is caught too.
    if (!(await waitForMode(page, "stop")))
      failures.push(`send ${index + 1} never painted Stop`)
    await page.waitForTimeout(600)
    const { frames, resizes } = await stopSampling(page)
    const summary = { restingHeight, ...summarize(frames, resizes) }
    ordinary.push(summary)
    if (summary.panelFrames > 0)
      failures.push(
        `ordinary send ${index + 1} drew the queue panel in ${summary.panelFrames} frame(s)`
      )
    const grew = Math.max(
      summary.maxFrameHeight ?? 0,
      summary.maxResizeHeight ?? 0
    )
    if (grew > restingHeight + 1)
      failures.push(
        `ordinary send ${index + 1} grew the composer form ${restingHeight.toFixed(1)} -> ${grew.toFixed(1)} px`
      )
    if (viewportId === "mobile" && grew > PHONE_FORM_MAX_PX)
      failures.push(
        `ordinary send ${index + 1}: phone composer form reached ${grew.toFixed(1)} px (> ${PHONE_FORM_MAX_PX})`
      )
    // Let the reply finish so the next send is ordinary again.
    await waitForMode(page, "idle", 30_000)
  }

  // A send made while a reply streams joins the queue, and the panel says so.
  if (!(await waitForMode(page, "idle", 30_000)))
    throw new Error("the composer never settled idle before the queued case")
  await typeDraft(page, `First of two on ${viewportId}`)
  await waitForMode(page, "ready")
  await clickSubmit(page, "Send message")
  if (!(await waitForMode(page, "stop")))
    throw new Error("the first reply never started")
  await page.waitForTimeout(400)
  await typeDraft(page, `Queued behind the reply on ${viewportId}`)
  await startSampling(page)
  await clickSubmit(page, "Queue message")
  await page.waitForTimeout(1_200)
  const queued = await stopSampling(page)
  const queuedSummary = summarize(queued.frames, queued.resizes)
  if (queuedSummary.panelFrames === 0)
    failures.push("a send made while a reply streamed never showed the queue")
  await waitForMode(page, "idle", 60_000)

  const metrics = { ordinary, queued: queuedSummary }
  if (failures.length > 0)
    throw new Error(`${failures.join("; ")}: ${JSON.stringify(metrics)}`)
  return metrics
}
