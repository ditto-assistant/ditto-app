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
 * The simulator answers turn.submit the way the backend does: the queued row
 * goes out on the user and thread topics, then the answer (`starting` when the
 * thread has no unfinished turn, otherwise `queued`, holding the reply until
 * the turn ahead ends), then `running`, `stream.start` and `prompt.status`.
 * The answer is held COMMAND_ACK_MS behind the broadcast, as a preview showed.
 */

type Frame = {
  t: number
  height: number | null
  feed: number | null
  panel: boolean
  mode: string | null
}
type ProbeState = {
  frames: Frame[]
  resizes: number[]
  /** Panel insertions seen by a MutationObserver, whether or not painted. */
  mounts: number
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
const FEED = ".messages-scroll-view"
const SEND_SLOT = ".composer-send-slot"
/** The bound the preview check uses for a resting phone composer. */
const PHONE_FORM_MAX_PX = 120
const ORDINARY_SENDS = 3
/** Broadcast-to-answer gap modelled for turn.submit (a network round trip). */
const COMMAND_ACK_MS = 60

// Keep the reply streaming while the parallel viewport suites compete for
// CPU; the previous 34 chunks could finish before the queued click.
const LONG_REPLY = Array.from(
  { length: 40 },
  (_, index) =>
    `Paragraph ${index + 1} keeps this reply streaming long enough for a follow-up to queue behind it.`
).join("\n\n")

const installProbe = (page: Page) =>
  page.evaluate(
    ({ formSelector, panelSelector, slotSelector, feedSelector }) => {
      if (window.__queuePanelProbe) return
      const probe = {
        frames: [] as Frame[],
        resizes: [] as number[],
        mounts: 0,
        sampling: false,
        start() {
          probe.frames = []
          probe.resizes = []
          probe.mounts = 0
          probe.sampling = true
          const form = document.querySelector<HTMLElement>(formSelector)
          if (form) resizes.observe(form)
          requestAnimationFrame(tick)
        },
      }
      window.__queuePanelProbe = probe
      const resizes = new ResizeObserver((entries) => {
        if (!probe.sampling) return
        for (const entry of entries)
          probe.resizes.push(entry.target.getBoundingClientRect().height)
      })
      let panelPresent = false
      new MutationObserver(() => {
        const present = !!document.querySelector(panelSelector)
        if (present && !panelPresent && probe.sampling) probe.mounts += 1
        panelPresent = present
      }).observe(document.body, { childList: true, subtree: true })
      const channel = new MessageChannel()
      channel.port1.onmessage = () => {
        const form = document.querySelector<HTMLElement>(formSelector)
        const feed = document.querySelector<HTMLElement>(feedSelector)
        probe.frames.push({
          t: performance.now(),
          height: form ? form.getBoundingClientRect().height : null,
          feed: feed ? feed.clientHeight : null,
          panel: !!document.querySelector(panelSelector),
          mode:
            document
              .querySelector(slotSelector)
              ?.getAttribute("data-composer-mode") ?? null,
        })
      }
      const tick = () => {
        if (!probe.sampling) {
          resizes.disconnect()
          return
        }
        channel.port2.postMessage(null)
        requestAnimationFrame(tick)
      }
    },
    {
      formSelector: FORM,
      panelSelector: PANEL,
      slotSelector: SEND_SLOT,
      feedSelector: FEED,
    }
  )

const startSampling = (page: Page) =>
  page.evaluate(() => window.__queuePanelProbe!.start())

const stopSampling = (page: Page) =>
  page.evaluate(() => {
    const probe = window.__queuePanelProbe!
    probe.sampling = false
    return {
      frames: probe.frames,
      resizes: probe.resizes,
      mounts: probe.mounts,
    }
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

const composerState = (page: Page) =>
  page
    .locator(SEND_SLOT)
    .first()
    .evaluate((slot) =>
      ["data-composer-mode", "data-composer-draft", "data-composer-turn"]
        .map((name) => `${name}=${slot.getAttribute(name)}`)
        .join(" ")
    )
    .catch((error: unknown) => String(error))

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

const summarize = (frames: Frame[], resizes: number[], mounts: number) => {
  const heights = frames
    .map((frame) => frame.height)
    .filter((height): height is number => height !== null)
  const feeds = frames
    .map((frame) => frame.feed)
    .filter((feed): feed is number => feed !== null)
  return {
    frames: frames.length,
    panelFrames: frames.filter((frame) => frame.panel).length,
    panelMounts: mounts,
    maxFrameHeight: heights.length > 0 ? Math.max(...heights) : null,
    maxResizeHeight: resizes.length > 0 ? Math.max(...resizes) : null,
    feedRange:
      feeds.length > 0 ? [Math.min(...feeds), Math.max(...feeds)] : null,
    sawStop: frames.some((frame) => frame.mode === "stop"),
  }
}

/** Idle, with no queue panel, for a full second. */
const waitForQuietQueue = async (page: Page, timeout = 60_000) => {
  const deadline = Date.now() + timeout
  let quietSince = 0
  while (Date.now() < deadline) {
    const quiet =
      (await readMode(page)) === "idle" &&
      (await page.locator(PANEL).count()) === 0
    if (!quiet) quietSince = 0
    else if (quietSince === 0) quietSince = Date.now()
    else if (Date.now() - quietSince >= 1_000) return true
    await page.waitForTimeout(50)
  }
  return false
}

const SIMULATOR_UID = "sim-user-001"
let remoteTurns = 0

/**
 * Publish a turn as another device's send would arrive: the inserted row on
 * the user and thread topics, then (when `startAfterMs` is a number) the
 * worker's `running` row, then the row completing. Samples this page while
 * it plays.
 */
async function publishRemoteTurn(
  page: Page,
  { startAfterMs }: { startAfterMs: number | null }
) {
  remoteTurns += 1
  const id = `remote-turn-${remoteTurns}`
  const publish = (status: string) =>
    page.evaluate(
      async ({ id, status, uid }) => {
        const frame = {
          type: "message",
          id,
          messageID: id,
          turnID: id,
          clientMessageID: `${id}-client`,
          threadID: "main",
          graphID: "",
          role: "user",
          status,
          content: "Sent from another device",
          authorUID: uid,
          createdAt: new Date().toISOString(),
        }
        for (const topic of [`user:${uid}`, `thread:${uid}\u0000main`])
          await window.__dittoSimulator!.runScenarioAction("publishFrame", {
            topic,
            frame,
          })
      },
      { id, status, uid: SIMULATOR_UID }
    )
  await startSampling(page)
  await publish("queued")
  if (startAfterMs !== null) {
    await page.waitForTimeout(startAfterMs)
    await publish("running")
    await page.waitForTimeout(400)
    await publish("completed")
    await page.waitForTimeout(400)
  } else {
    // Past ABOUT_TO_START_GRACE_MS (2 s) in SendMessage.tsx.
    await page.waitForTimeout(3_000)
  }
  const sampled = await stopSampling(page)
  if (startAfterMs === null) await publish("canceled")
  return summarize(sampled.frames, sampled.resizes, sampled.mounts)
}

export async function prepareQueuePanelFlash(page: Page): Promise<void> {
  await page.addInitScript((ackMs: number) => {
    // The default simulator socket is a stub without the command protocol;
    // production sends turn.submit over the real chat socket.
    localStorage.setItem("ditto-simulator-real-ws", "1")
    // On a preview the queued row's broadcast reached the page a round trip
    // before the command's answer. The simulator answers in the same task,
    // where no frame can paint between the two.
    ;(window as { __dittoSimCommandAckMs?: number }).__dittoSimCommandAckMs =
      ackMs
  }, COMMAND_ACK_MS)
}

export async function runQueuePanelFlash(
  page: Page,
  viewportId: string
): Promise<Record<string, unknown>> {
  page.setDefaultTimeout(15_000)
  const composer = page.locator(TEXTAREA).first()
  // Phones land on the Home dashboard, whose composer is hidden: open Main.
  await page.waitForFunction(() => !!window.__dittoSimulator, undefined, {
    timeout: 45_000,
  })
  await page.evaluate(() => window.__dittoSimulator!.openMainThread())
  await composer.waitFor({ state: "visible", timeout: 45_000 })
  await installProbe(page)
  const failures: string[] = []

  const ordinary: Array<Record<string, unknown>> = []
  for (let index = 0; index < ORDINARY_SENDS; index += 1) {
    if (!(await waitForMode(page, "idle", 30_000)))
      throw new Error(
        `send ${index + 1}: the composer never settled idle (${await composerState(page)})`
      )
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
    const { frames, resizes, mounts } = await stopSampling(page)
    const summary = { restingHeight, ...summarize(frames, resizes, mounts) }
    ordinary.push(summary)
    if (summary.panelFrames > 0 || summary.panelMounts > 0)
      failures.push(
        `ordinary send ${index + 1} drew the queue panel (${summary.panelMounts} mount(s), ${summary.panelFrames} painted frame(s))`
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
  await page.evaluate((reply) => {
    ;(window as { __dittoSimReplyMarkdown?: string }).__dittoSimReplyMarkdown =
      reply
  }, LONG_REPLY)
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
  const queuedSummary = summarize(queued.frames, queued.resizes, queued.mounts)
  if (queuedSummary.panelFrames === 0)
    failures.push("a send made while a reply streamed never showed the queue")
  await waitForMode(page, "idle", 60_000)
  await page.evaluate(() => {
    delete (window as { __dittoSimReplyMarkdown?: string })
      .__dittoSimReplyMarkdown
  })

  // The queued turn above starts only once the reply ahead of it ends, and the
  // composer reads idle for a moment in between: wait for the queue to empty.
  if (!(await waitForQuietQueue(page)))
    throw new Error("the queued turn never left the queue panel")
  // A turn another device sent to this chat. This page never sent it, so only
  // the frames say what it is: the server's queued row, then `running` a
  // moment later. A preview showed every watching device drawing the panel.
  const remote = await publishRemoteTurn(page, { startAfterMs: 150 })
  if (remote.panelMounts > 0 || remote.panelFrames > 0)
    failures.push(
      `another device's ordinary send drew the queue panel (${remote.panelMounts} mount(s), ${remote.panelFrames} painted frame(s))`
    )
  // The same lone row, but the server never starts it: a real wait, which
  // must show once the about-to-start grace has passed.
  const stalled = await publishRemoteTurn(page, { startAfterMs: null })
  if (stalled.panelMounts === 0)
    failures.push("a lone queued row that never started was never shown")

  const metrics = { ordinary, queued: queuedSummary, remote, stalled }
  if (failures.length > 0)
    throw new Error(`${failures.join("; ")}: ${JSON.stringify(metrics)}`)
  return metrics
}
