import type { CDPSession, Page } from "playwright"

/**
 * DITTO-2108 stage 2: the composer's draft and turn machines, seen through
 * the browser's own input pipeline (CDP `Input.insertText` and
 * `Input.imeSetComposition`, which drive the same IME entry points Gboard
 * reaches through Chrome's ImeAdapter).
 *
 * Two device symptoms from a Pixel 8 Pro + Gboard, 2026-11-01:
 *
 * 1. The idle flash. Between Send and Stop the composer read empty and idle
 *    (data-composer-mode="idle", the Live button) for 525-700 ms, because the
 *    field cleared before anything said the turn had started. Oracle: in every
 *    painted frame from the last "ready" to the first "stop" there is no
 *    "idle" frame.
 *
 * 2. Text came back after a clear. Gboard had a word open as a composition
 *    when Send cleared the field; it kept that word in its own buffer and
 *    committed it again seconds later. Two oracles:
 *    - mechanism: the app does not empty the field while the page has seen
 *      compositionstart without compositionend;
 *    - symptom: the cleared field never regains text afterwards.
 *
 * The symptom oracle needs an IME on the other end, and CDP has none of its
 * own, so this script plays it. The model is the Android behaviour the device
 * capture showed: an IME whose composition the browser never finished keeps
 * its buffer and commits it later; an IME whose composition the browser
 * finished (compositionend, which Chrome raises when it calls
 * finishComposingText, e.g. on a focus change) starts from nothing. That
 * reaction is modelled here, not measured; only a device capture can show
 * Gboard doing it.
 *
 * The simulator's socket answers in the same task, so the gap between the
 * field clearing and the server taking the turn is shorter than a frame there.
 * On the Pixel it was a network round trip. The probe holds this page's
 * turn.submit frames for SUBMIT_LATENCY_MS (the device's 525-700 ms) before
 * the in-page server sees them; that delay is modelled, the rest is the app.
 *
 * Frames are sampled after paint (rAF, then a MessageChannel task), so a
 * state that existed only between two writes inside one task, which no user
 * can see, is not counted.
 */

type Frame = {
  t: number
  mode: string | null
  draft: string | null
  turn: string | null
  value: string | null
}
type ValueWrite = { t: number; value: string; composing: boolean }
type CompositionRecord = { t: number; type: "start" | "end"; data: string }
type ProbeState = {
  frames: Frame[]
  writes: ValueWrite[]
  compositions: CompositionRecord[]
  composing: boolean
  sampling: boolean
  /** turn.submit commands this page sent (each held SUBMIT_LATENCY_MS). */
  submits: number
  /** Socket frames this page sent, by type/name, to show the path taken. */
  sent: string[]
}

declare global {
  interface Window {
    __composerSendProbe?: ProbeState
    __composerSendSocket?: { submits: number; sent: string[] }
  }
}

const SUBMIT_LATENCY_MS = 600
const TEXTAREA = '[data-testid="chat-composer-textarea"]'
const SEND_SLOT = ".composer-send-slot"

const installProbe = (page: Page) =>
  page.evaluate(
    ({ textareaSelector, slotSelector }) => {
      if (window.__composerSendProbe) return
      const probe: ProbeState = {
        frames: [],
        writes: [],
        compositions: [],
        composing: false,
        sampling: false,
        get submits() {
          return window.__composerSendSocket?.submits ?? 0
        },
        get sent() {
          return window.__composerSendSocket?.sent ?? []
        },
      }
      window.__composerSendProbe = probe
      // The composer is a rich text field (a contenteditable that also exposes
      // `value`), so an app write shows up as a change to its contents.
      const isComposer = (node: unknown) =>
        node instanceof HTMLElement && node.matches(textareaSelector)
      const textOf = (node: HTMLElement) =>
        (node as HTMLElement & { value: string }).value
      document.addEventListener(
        "compositionstart",
        (event) => {
          if (!isComposer(event.target)) return
          probe.composing = true
          probe.compositions.push({
            t: performance.now(),
            type: "start",
            data: (event as CompositionEvent).data ?? "",
          })
        },
        true
      )
      document.addEventListener(
        "compositionend",
        (event) => {
          if (!isComposer(event.target)) return
          probe.composing = false
          probe.compositions.push({
            t: performance.now(),
            type: "end",
            data: (event as CompositionEvent).data ?? "",
          })
        },
        true
      )
      // Every time the composer is emptied, with whether a composition was open
      // from the page's point of view at that moment. The IME cases below never
      // delete text themselves, so only the app empties the field.
      let lastText = ""
      new MutationObserver(() => {
        const field = document.querySelector<HTMLElement>(textareaSelector)
        if (!field) return
        const value = textOf(field)
        if (value === "" && lastText !== "")
          probe.writes.push({
            t: performance.now(),
            value,
            composing: probe.composing,
          })
        lastText = value
      }).observe(document.body, {
        characterData: true,
        childList: true,
        subtree: true,
      })
      const channel = new MessageChannel()
      channel.port1.onmessage = () => {
        const slot = document.querySelector<HTMLElement>(slotSelector)
        const field = document.querySelector<HTMLElement>(textareaSelector)
        probe.frames.push({
          t: performance.now(),
          mode: slot?.getAttribute("data-composer-mode") ?? null,
          draft: slot?.getAttribute("data-composer-draft") ?? null,
          turn: slot?.getAttribute("data-composer-turn") ?? null,
          value: field ? textOf(field) : null,
        })
      }
      const tick = () => {
        if (!probe.sampling) return
        channel.port2.postMessage(null)
        requestAnimationFrame(tick)
      }
      ;(probe as ProbeState & { start?: () => void }).start = () => {
        probe.frames = []
        probe.sampling = true
        requestAnimationFrame(tick)
      }
    },
    { textareaSelector: TEXTAREA, slotSelector: SEND_SLOT }
  )

const startSampling = (page: Page) =>
  page.evaluate(() => {
    const probe = window.__composerSendProbe as ProbeState & {
      start: () => void
    }
    probe.start()
  })

const stopSampling = (page: Page) =>
  page.evaluate(() => {
    const probe = window.__composerSendProbe!
    probe.sampling = false
    return JSON.parse(JSON.stringify(probe)) as ProbeState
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

const sawStop = (page: Page) =>
  page.evaluate(() =>
    window.__composerSendProbe!.frames.some((frame) => frame.mode === "stop")
  )

const waitForStopFrame = async (page: Page, timeout = 15_000) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await sawStop(page)) return true
    await page.waitForTimeout(25)
  }
  return false
}

const clickSend = async (page: Page) => {
  const send = page.locator('button[aria-label="Send message"]').first()
  await send.waitFor({ state: "visible", timeout: 15_000 })
  await send.click({ timeout: 5_000 })
}

/** Modes painted from the last "ready" to the first "stop", run-length encoded. */
const sendTransition = (frames: Frame[]) => {
  const firstStop = frames.findIndex((frame) => frame.mode === "stop")
  const end = firstStop < 0 ? frames.length : firstStop
  let lastReady = -1
  for (let i = 0; i < end; i += 1) {
    if (frames[i]!.mode === "ready") lastReady = i
  }
  const window = frames.slice(Math.max(lastReady, 0), firstStop + 1)
  const runs: string[] = []
  for (const frame of window) {
    const label = `${frame.mode}${frame.value ? "+text" : ""}`
    const last = runs.at(-1)
    if (last?.startsWith(`${label}x`)) {
      runs[runs.length - 1] = `${label}x${Number(last.split("x").pop()) + 1}`
    } else runs.push(`${label}x1`)
  }
  const idle = window.filter((frame) => frame.mode === "idle")
  const idleMs = idle.length > 0 ? Math.round(idle.at(-1)!.t - idle[0]!.t) : 0
  return {
    sawStop: firstStop >= 0,
    idleFrames: idle.length,
    idleSpanMs: idleMs,
    runs: runs.join(" "),
  }
}

/** After the field first reads empty, every later frame must still be empty. */
const regainedText = (frames: Frame[]) => {
  const cleared = frames.findIndex((frame) => frame.value === "")
  if (cleared < 0) return { cleared: false, regained: null as string | null }
  const regained = frames
    .slice(cleared)
    .find((frame) => frame.value !== "" && frame.value !== null)
  return { cleared: true, regained: regained?.value ?? null }
}

const waitForIdleTurn = async (page: Page) => {
  // The simulator's reply streams for a second or two; the next case must
  // start from an idle turn so its own transition is the only one measured.
  await waitForMode(page, "idle", 30_000)
  await page.waitForTimeout(300)
}

/**
 * The simulator's default chat socket is a stub without the command
 * protocol, so a send there takes the legacy prompt-stream path, which turns
 * waiting on before it clears the field. Production takes the command path
 * (turn.submit over the chat socket); opt the page into the real socket
 * client so this probe measures that one.
 */
export async function prepareComposerSendMachines(page: Page): Promise<void> {
  await page.addInitScript((latencyMs: number) => {
    localStorage.setItem("ditto-simulator-real-ws", "1")
    // The simulator swaps in its own WebSocket class (and may restore the
    // native one later), so wrap send on whichever class is installed, as it
    // is installed. Only turn.submit is held back.
    const record = { submits: 0, sent: [] as string[] }
    window.__composerSendSocket = record
    const wrap = (ctor: unknown) => {
      const proto = (ctor as { prototype?: { send?: unknown } } | undefined)
        ?.prototype as
        | { send: (data: unknown) => void; __composerHeld?: boolean }
        | undefined
      if (!proto || typeof proto.send !== "function" || proto.__composerHeld)
        return
      const send = proto.send
      Object.defineProperty(proto, "__composerHeld", { value: true })
      proto.send = function (this: { readyState: number }, data: unknown) {
        if (typeof data === "string") {
          const match = data.match(/"type":"([^"]+)"(?:.*?"name":"([^"]+)")?/)
          if (match)
            record.sent.push(match[2] ? `${match[1]}:${match[2]}` : match[1]!)
          if (data.includes('"turn.submit"')) {
            record.submits += 1
            setTimeout(() => {
              if (this.readyState === 1) send.call(this, data)
            }, latencyMs)
            return
          }
        }
        send.call(this, data)
      }
    }
    let current: unknown = window.WebSocket
    wrap(current)
    Object.defineProperty(window, "WebSocket", {
      configurable: true,
      get: () => current,
      set: (next) => {
        current = next
        wrap(next)
      },
    })
  }, SUBMIT_LATENCY_MS)
}

export async function runComposerSendMachines(
  page: Page,
  viewportId: string
): Promise<Record<string, unknown>> {
  page.setDefaultTimeout(15_000)
  const cdp: CDPSession = await page.context().newCDPSession(page)
  const composer = page.locator(TEXTAREA).first()
  await composer.waitFor({ state: "visible", timeout: 45_000 })
  await installProbe(page)
  const failures: string[] = []

  // Case 1: an ordinary send. Text arrives through the IME's commit path.
  await composer.focus()
  await composer.fill("")
  const plainText = `Machines plain send on ${viewportId}`
  await cdp.send("Input.insertText", { text: plainText })
  if (!(await waitForMode(page, "ready")))
    throw new Error(`typed text did not make the composer ready`)
  await startSampling(page)
  await clickSend(page)
  const plainStop = await waitForStopFrame(page)
  await page.waitForTimeout(300)
  const plain = await stopSampling(page)
  const plainTransition = sendTransition(plain.frames)
  const plainField = regainedText(plain.frames)
  if (!plainStop) failures.push("plain send never painted Stop")
  if (plainTransition.idleFrames > 0)
    failures.push(
      `plain send painted ${plainTransition.idleFrames} idle frame(s) between ready and stop (${plainTransition.idleSpanMs} ms)`
    )
  if (plainField.regained !== null)
    failures.push(`plain send: cleared field regained "${plainField.regained}"`)
  await waitForIdleTurn(page)

  // Case 2: Send while a composition is still open, as Gboard leaves one.
  await composer.focus()
  await composer.fill("")
  await page.evaluate(() => {
    const probe = window.__composerSendProbe!
    probe.writes = []
    probe.compositions = []
    probe.composing = false
  })
  const committed = `Gboard keeps ${viewportId} `
  await cdp.send("Input.insertText", { text: committed })
  await cdp.send("Input.imeSetComposition", {
    text: "wor",
    selectionStart: 3,
    selectionEnd: 3,
  })
  const opened = await page.evaluate((selector) => {
    const probe = window.__composerSendProbe!
    return {
      composing: probe.composing,
      value: document.querySelector<HTMLTextAreaElement>(selector)?.value,
    }
  }, TEXTAREA)
  if (!opened.composing || opened.value !== `${committed}wor`)
    throw new Error(`composition did not open: ${JSON.stringify(opened)}`)
  if (!(await waitForMode(page, "ready")))
    throw new Error(`composing text did not make the composer ready`)
  const writesBeforeSend = await page.evaluate(
    () => window.__composerSendProbe!.writes.length
  )
  await startSampling(page)
  await clickSend(page)
  const imeStop = await waitForStopFrame(page)
  await page.waitForTimeout(300)
  // The IME's move. Did the browser finish the composition it opened?
  const finished = await page.evaluate(() =>
    window.__composerSendProbe!.compositions.some(
      (event) => event.type === "end"
    )
  )
  if (!finished) {
    // No: like Gboard, it still holds "wor" and commits the finished word.
    await cdp.send("Input.imeSetComposition", {
      text: "word",
      selectionStart: 4,
      selectionEnd: 4,
    })
    await cdp.send("Input.insertText", { text: "word" })
  }
  await page.waitForTimeout(1_000)
  const ime = await stopSampling(page)
  const imeTransition = sendTransition(ime.frames)
  const imeField = regainedText(ime.frames)
  const writesDuringComposition = ime.writes
    .slice(writesBeforeSend)
    .filter((write) => write.composing)
  const sentText = `${committed}wor`.trim()
  const sentVisible = await page
    .locator(".messages-scroll-view")
    .first()
    .evaluate(
      (node, text) => (node as HTMLElement).innerText.includes(text),
      sentText
    )
    .catch(() => false)
  if (!imeStop)
    failures.push("send with an open composition never painted Stop")
  if (imeTransition.idleFrames > 0)
    failures.push(
      `send with an open composition painted ${imeTransition.idleFrames} idle frame(s) between ready and stop (${imeTransition.idleSpanMs} ms)`
    )
  if (writesDuringComposition.length > 0)
    failures.push(
      `the app emptied the field ${writesDuringComposition.length} time(s) while a composition was open`
    )
  if (!imeField.cleared)
    failures.push("send with an open composition never cleared the field")
  if (imeField.regained !== null)
    failures.push(`cleared field regained "${imeField.regained}"`)
  if (!sentVisible)
    failures.push(
      `the sent message does not carry the composed word: "${sentText}"`
    )

  const path = await page.evaluate(() => ({
    submits: window.__composerSendProbe!.submits,
    sent: [...new Set(window.__composerSendProbe!.sent)],
  }))
  if (path.submits < 2)
    failures.push(
      `expected both sends to take the command path (turn.submit), saw ${path.submits}`
    )
  const metrics = {
    path,
    plain: { ...plainTransition, regained: plainField.regained },
    composition: {
      ...imeTransition,
      browserFinishedComposition: finished,
      compositionEvents: ime.compositions.map(
        (event) => `${event.type}:${event.data}`
      ),
      writesDuringComposition: writesDuringComposition.length,
      regained: imeField.regained,
      sentVisible,
    },
  }
  await cdp.detach().catch(() => undefined)
  if (failures.length > 0)
    throw new Error(`${failures.join("; ")}: ${JSON.stringify(metrics)}`)
  return metrics
}
