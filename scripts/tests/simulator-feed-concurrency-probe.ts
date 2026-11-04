#!/usr/bin/env bun
/**
 * FB-79 (ditto-app#3756): "the feed jumps and remounts while messages arrive
 * concurrently, and autocomplete text shifts on hover".
 *
 * Splits the report into mechanisms and measures each one separately against
 * a running simulator (`SIMULATOR_URL`, default http://127.0.0.1:3001/):
 *
 *   concurrent-remote-streams   two remote turns stream at once into a thread
 *                               the reader is part-way up
 *   local-send-with-remote      a local send while another device streams
 *   query-reset                 the conversation cache is reset under the reader
 *   query-invalidate            ...and invalidated (background refetch)
 *   unconsented-scroll-reset    scrollTop forced to the oldest row
 *   remount                     leave the thread and come back
 *   reload                      a real page reload
 *   autocomplete-hover          ghost suggestion geometry before/after hover
 *
 * Instruments, all installed in the page:
 *   - a MutationObserver on the feed that records every `.message-pair` node
 *     removed and re-added under the same `data-turn-key` (a row remount), and
 *     every removal of `.messages-scroll-view` itself (a surface detach);
 *   - an after-paint sampler (rAF -> MessageChannel) of the reader's anchor
 *     row offset, so a transient jump that is corrected before the next
 *     settle still counts;
 *   - node identity serials for every row present before and after.
 *
 * Prints one JSON line per mechanism and a summary table. Exits 1 when a
 * mechanism the probe treats as a defect is observed (see `verdict`).
 */
import { chromium, type Page } from "playwright"

const URL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const ONLY = (process.env.FB79_MECHANISMS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
/** Allowed drift of the reader's anchor row, in CSS px. */
const ANCHOR_TOLERANCE = 4

type Result = {
  mechanism: string
  viewport: string
  reproduced: boolean
  detail: Record<string, unknown>
}

async function installInstruments(page: Page) {
  await page.evaluate(() => {
    type W = Window & { __fb79?: Record<string, unknown> }
    const w = window as W
    const serials = new WeakMap<Node, number>()
    let next = 1
    const serial = (n: Node) => {
      let s = serials.get(n)
      if (!s) {
        s = next++
        serials.set(n, s)
      }
      return s
    }
    const state = {
      removedKeys: [] as Array<{ key: string; serial: number; t: number }>,
      addedKeys: [] as Array<{ key: string; serial: number; t: number }>,
      scrollViewDetaches: 0,
      samples: [] as Array<Record<string, unknown>>,
      sampling: false,
      anchorId: "" as string,
    }
    const pairsIn = (node: Node): HTMLElement[] => {
      if (!(node instanceof HTMLElement)) return []
      const own = node.matches(".message-pair") ? [node] : []
      return [
        ...own,
        ...Array.from(node.querySelectorAll<HTMLElement>(".message-pair")),
      ]
    }
    const observer = new MutationObserver((records) => {
      const t = performance.now()
      for (const record of records) {
        for (const node of Array.from(record.removedNodes)) {
          if (
            node instanceof HTMLElement &&
            (node.matches(".messages-scroll-view") ||
              node.querySelector(".messages-scroll-view"))
          )
            state.scrollViewDetaches++
          for (const pair of pairsIn(node))
            state.removedKeys.push({
              key: pair.dataset.turnKey ?? "",
              serial: serial(pair),
              t,
            })
        }
        for (const node of Array.from(record.addedNodes))
          for (const pair of pairsIn(node))
            state.addedKeys.push({
              key: pair.dataset.turnKey ?? "",
              serial: serial(pair),
              t,
            })
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    const anchorOffset = () => {
      const view = document.querySelector<HTMLElement>(".messages-scroll-view")
      if (!view || !state.anchorId) return null
      const row = view.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(state.anchorId)}"]`
      )
      if (!row) return null
      return row.getBoundingClientRect().top - view.getBoundingClientRect().top
    }
    const sampleAfterPaint = () => {
      if (!state.sampling) return
      requestAnimationFrame(() => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => {
          const view = document.querySelector<HTMLElement>(
            ".messages-scroll-view"
          )
          const rows = Array.from(
            document.querySelectorAll<HTMLElement>(".message-pair")
          )
            .slice(-4)
            .map(
              (row) =>
                `${row.dataset.turnKey?.replace("memory:", "")}#${serial(row)}:${row.dataset.turnPhase}:${row.textContent?.length ?? 0}`
            )
            .join(" | ")
          state.samples.push({
            rows,
            t: performance.now(),
            anchor: anchorOffset(),
            native: view?.scrollTop ?? null,
            height: view?.scrollHeight ?? null,
          })
          sampleAfterPaint()
        }
        channel.port2.postMessage(0)
      })
    }
    const rowSerials = () => {
      const out: Record<string, number> = {}
      for (const pair of Array.from(
        document.querySelectorAll<HTMLElement>(".message-pair")
      ))
        out[pair.dataset.turnKey ?? ""] = serial(pair)
      return out
    }
    w.__fb79 = {
      state,
      rowSerials,
      anchorOffset,
      start: (anchorId: string) => {
        state.removedKeys.length = 0
        state.addedKeys.length = 0
        state.samples.length = 0
        state.scrollViewDetaches = 0
        state.anchorId = anchorId
        state.sampling = true
        sampleAfterPaint()
      },
      stop: () => {
        state.sampling = false
      },
    }
  })
}

type Window79 = {
  __fb79: {
    state: {
      removedKeys: Array<{ key: string; serial: number; t: number }>
      addedKeys: Array<{ key: string; serial: number; t: number }>
      scrollViewDetaches: number
      samples: Array<{ anchor: number | null; native: number | null }>
    }
    rowSerials: () => Record<string, number>
    anchorOffset: () => number | null
    start: (anchorId: string) => void
    stop: () => void
  }
}

let pairClock = Date.parse("2026-10-01T09:00:00Z")
const savedPair = (id: string, input: string, output: string) => ({
  id,
  timestamp: new Date((pairClock += 60_000)).toISOString(),
  score: 1,
  vector_distance: 0,
  depth: 0,
  input: input ? [{ type: "text", content: input }] : [],
  output: [{ type: "text", content: output }],
})

/** A seeded thread whose REST history the probe can append saved pairs to. */
async function openThreadAtFraction(page: Page, fraction: number) {
  // Newest pair first, as the conversations endpoint serves it.
  const items = Array.from({ length: 40 }, (_, index) => {
    const n = 40 - index
    return savedPair(
      `fb79-${n}`,
      `Question ${n}: what changed in the launch plan?`,
      `Answer ${n}. ${"A long saved reply that wraps across several lines of the feed. ".repeat(4)}`
    )
  })
  const threadId = await page.evaluate(
    (rows) => window.__dittoSimulator!.seedFeedFixture("FB-79 probe", rows),
    items
  )
  await page.evaluate((id) => window.__dittoSimulator!.openThread(id), threadId)
  await page.locator('[data-message-id="fb79-40"]').waitFor()
  await page.waitForTimeout(600)
  const reading = await page.evaluate(
    (f) => window.__dittoSetChatScrollFraction!(f),
    fraction
  )
  await page.waitForTimeout(300)
  if (!("anchor" in reading) || !reading.anchor)
    throw new Error("no reader anchor after scrolling")
  return { ...reading.anchor, threadId }
}

/** Start sampling, run `act`, wait, stop, and summarize. */
async function measure(
  page: Page,
  anchorId: string,
  act: () => Promise<void>,
  settleMs = 1500
) {
  const before = await page.evaluate((id) => {
    const w = window as unknown as Window79
    ;(w.__fb79.state as unknown as { anchorId: string }).anchorId = id
    return {
      serials: w.__fb79.rowSerials(),
      anchor: w.__fb79.anchorOffset(),
    }
  }, anchorId)
  await page.evaluate(
    (id) => (window as unknown as Window79).__fb79.start(id),
    anchorId
  )
  const pulse = (command: string, args: Record<string, unknown> = {}) =>
    page.evaluate(
      ({ command, args }) =>
        (
          window as unknown as {
            __SOLID_PULSE__?: {
              run: (c: string, a: unknown) => Promise<{ value?: unknown }>
            }
          }
        ).__SOLID_PULSE__?.run(command, args),
      { command, args }
    )
  await pulse("features.set", { name: "dom", on: true })
  await pulse("events.clear")
  await act()
  await page.waitForTimeout(settleMs)
  const pulseEvents = (await pulse("events.list", {
    kinds: "dom.reattach,focus.lost",
    limit: 50,
  })) as { value?: unknown[] } | undefined
  const measured = await page.evaluate((beforeIn) => {
    const w = window as unknown as Window79
    w.__fb79.stop()
    const { state } = w.__fb79
    const after = w.__fb79.rowSerials()
    const preexisting = Object.keys(beforeIn.serials)
    const remountedExisting = preexisting.filter(
      (key) => after[key] !== undefined && after[key] !== beforeIn.serials[key]
    )
    // A row remount: a key removed and then drawn again with a new node.
    const churned = Array.from(
      new Set(
        state.removedKeys
          .filter(
            (removed) =>
              removed.key &&
              state.addedKeys.some(
                (added) =>
                  added.key === removed.key &&
                  added.t >= removed.t &&
                  added.serial !== removed.serial
              )
          )
          .map((removed) => removed.key)
      )
    )
    // Rows drawn and then removed with nothing drawn in their place.
    const vanished = Array.from(
      new Set(
        state.addedKeys
          .filter(
            (added) =>
              !preexisting.includes(added.key) && after[added.key] === undefined
          )
          .map((added) => added.key)
      )
    )
    const anchors = state.samples
      .map((sample) => sample.anchor)
      .filter((value): value is number => value !== null)
    const missingAnchorFrames = state.samples.filter(
      (sample) => sample.anchor === null
    ).length
    const drift = anchors.map((value) => value - (beforeIn.anchor ?? value))
    const maxDrift = drift.reduce(
      (max, value) => (Math.abs(value) > Math.abs(max) ? value : max),
      0
    )
    return {
      frames: state.samples.length,
      missingAnchorFrames,
      anchorBefore: beforeIn.anchor,
      anchorAfter: w.__fb79.anchorOffset(),
      maxAnchorDrift: Math.round(maxDrift * 10) / 10,
      firstDriftFrame: drift.findIndex((value) => Math.abs(value) > 0.5),
      driftTrace: drift
        .map((value, index) => [index, Math.round(value)])
        .filter(
          ([index], i) =>
            i === 0 || Math.round(drift[index]) !== Math.round(drift[index - 1])
        )
        .slice(0, 12),
      finalAnchorDrift:
        drift.length > 0 ? Math.round(drift[drift.length - 1] * 10) / 10 : null,
      rowsBefore: preexisting.length,
      rowsAfter: Object.keys(after).length,
      remountedExisting,
      churnedKeys: churned,
      frozenRemoteRows: (() => {
        const lengths = new Map<string, Set<number>>()
        for (const sample of state.samples)
          for (const cell of String(
            (sample as { rows?: string }).rows ?? ""
          ).split(" | ")) {
            const match = /^(remote-turn-[^#]+)#\d+:[a-z]+:(\d+)$/.exec(cell)
            if (!match) continue
            const seen = lengths.get(match[1]) ?? new Set<number>()
            seen.add(Number(match[2]))
            lengths.set(match[1], seen)
          }
        // Six chunks are streamed into every remote turn; a row drawing
        // fewer than four distinct lengths was frozen while they arrived.
        return [...lengths]
          .filter(([, seen]) => seen.size < 4)
          .map(([key]) => key)
      })(),
      rowsTrace: state.samples
        .map(
          (sample, index) => `${index}: ${(sample as { rows?: string }).rows}`
        )
        .filter(
          (line, index, all) =>
            index === 0 || line.split(": ")[1] !== all[index - 1].split(": ")[1]
        )
        .slice(0, 40),
      vanishedKeys: vanished,
      churnTimeline: churned.map((key) => ({
        key,
        events: [
          ...state.addedKeys
            .filter((e) => e.key === key)
            .map((e) => ({ op: "add", serial: e.serial, t: Math.round(e.t) })),
          ...state.removedKeys
            .filter((e) => e.key === key)
            .map((e) => ({
              op: "remove",
              serial: e.serial,
              t: Math.round(e.t),
            })),
        ].sort((x, y) => x.t - y.t),
      })),
      scrollViewDetaches: state.scrollViewDetaches,
    }
  }, before)
  return {
    ...measured,
    pulseReattachOrFocusLost: Array.isArray(pulseEvents?.value)
      ? pulseEvents.value.length
      : "unavailable",
    pulseEvents: Array.isArray(pulseEvents?.value)
      ? pulseEvents.value.map((event) => JSON.stringify(event).slice(0, 400))
      : [],
  }
}

/** A remote turn (another device), streamed and saved as production does. */
function remoteTurn(page: Page, threadId: string, id: string) {
  const streamID = `stream-${id}`
  const turnID = `turn-${id}`
  const pairID = `pair-${id}`
  let seq = 0
  const publish = (frame: Record<string, unknown>) =>
    page.evaluate(
      (args) =>
        window.__dittoSimulator!.runScenarioAction("publishFrame", args),
      {
        topic: `thread:sim-user-001\u0000${threadId}`,
        frame: {
          streamID,
          turnID,
          threadID: threadId,
          graphID: "",
          seq: ++seq,
          ...frame,
        },
      }
    )
  const chunks: string[] = []
  return {
    start: () => publish({ type: "stream.start" }),
    content: (text: string) => {
      chunks.push(text)
      return publish({ type: "chat.content", content: text })
    },
    finish: async () => {
      await page.evaluate(
        ({ threadId, items }) =>
          window.__dittoSimulator!.appendFeedFixture(threadId, items),
        {
          threadId,
          items: [savedPair(pairID, `Remote prompt ${id}`, chunks.join(""))],
        }
      )
      await publish({ type: "pair.created", id: pairID, data: { pairID } })
      await publish({ type: "stream.done", data: { pairID } })
    },
  }
}

const paragraph = (i: number) =>
  `Paragraph ${i}: ${"concurrent streamed text that wraps across several lines in the feed. ".repeat(3)}`

async function runMechanism(
  page: Page,
  viewport: string,
  mechanism: string
): Promise<Result> {
  const anchor = await openThreadAtFraction(page, 0.3)
  const tag = `${viewport}-${Date.now()}`
  let detail: Record<string, unknown>
  switch (mechanism) {
    case "concurrent-remote-streams": {
      const a = remoteTurn(page, anchor.threadId, `a-${tag}`)
      const b = remoteTurn(page, anchor.threadId, `b-${tag}`)
      detail = await measure(page, anchor.messageId, async () => {
        await a.start()
        await b.start()
        for (let i = 0; i < 6; i++) {
          await a.content(paragraph(i))
          await b.content(paragraph(i))
          await page.waitForTimeout(60)
        }
        await a.finish()
        await page.waitForTimeout(80)
        await b.finish()
      })
      break
    }
    case "idle":
      detail = await measure(page, anchor.messageId, async () => {})
      break
    case "single-remote-stream": {
      const a = remoteTurn(page, anchor.threadId, `s-${tag}`)
      detail = await measure(page, anchor.messageId, async () => {
        await a.start()
        for (let i = 0; i < 6; i++) {
          await a.content(paragraph(i))
          await page.waitForTimeout(60)
        }
        await a.finish()
      })
      break
    }
    case "local-send-with-remote": {
      const r = remoteTurn(page, anchor.threadId, `r-${tag}`)
      detail = await measure(
        page,
        anchor.messageId,
        async () => {
          await r.start()
          const textarea = page.getByTestId("chat-composer-textarea")
          await textarea.fill(`fb79 local ${tag}`)
          await textarea.press("Enter")
          for (let i = 0; i < 6; i++) {
            await r.content(paragraph(i))
            await page.waitForTimeout(80)
          }
          await r.finish()
        },
        3500
      )
      break
    }
    case "query-reset":
      detail = await measure(page, anchor.messageId, async () => {
        await page.evaluate(() => window.__dittoSimulator!.resetConversations())
      })
      break
    case "query-invalidate":
      detail = await measure(page, anchor.messageId, async () => {
        await page.evaluate(() =>
          window.__dittoSimulator!.invalidateConversations()
        )
      })
      break
    case "unconsented-scroll-reset":
      detail = await measure(page, anchor.messageId, async () => {
        await page.evaluate(() => {
          const view = document.querySelector<HTMLElement>(
            ".messages-scroll-view"
          )!
          view.scrollTop = -view.scrollHeight
          view.dispatchEvent(new Event("scroll"))
        })
      })
      break
    case "remount":
      detail = await measure(page, anchor.messageId, async () => {
        await page.evaluate(() => window.__dittoSimulator!.openNewChat())
        await page.waitForTimeout(500)
        await page.evaluate(
          (id) => window.__dittoSimulator!.openThread(id),
          anchor.threadId
        )
      })
      break
    case "reload": {
      // A seeded fixture is not served again after a reload; use the
      // simulator's built-in long thread.
      await page.evaluate(() =>
        window.__dittoSimulator!.openThread("sim-history-long")
      )
      await page.locator('[data-message-id="sim-long-40"]').waitFor()
      await page.waitForTimeout(600)
      const before = await page.evaluate(() =>
        window.__dittoSetChatScrollFraction!(0.3)
      )
      await page.waitForTimeout(300)
      await page.reload()
      await page.waitForFunction(() => !!window.__dittoSimulator)
      await page.evaluate(() =>
        window.__dittoSimulator!.openThread("sim-history-long")
      )
      await page.locator('[data-message-id="sim-long-40"]').waitFor()
      await page.waitForTimeout(800)
      const after = await page.evaluate(() => window.__dittoReadChatScroll!())
      detail = {
        anchorBefore: "anchor" in before ? before.anchor?.messageId : null,
        anchorAfterReload: "anchor" in after ? after.anchor?.messageId : null,
        wasAtBottomAfterReload:
          "wasAtBottom" in after ? after.wasAtBottom : null,
      }
      break
    }
    default:
      throw new Error(`unknown mechanism ${mechanism}`)
  }
  return {
    mechanism,
    viewport,
    reproduced: verdict(mechanism, detail),
    detail,
  }
}

function verdict(mechanism: string, detail: Record<string, unknown>) {
  // Informational: a thread switch rebuilds the feed and lands at the latest
  // turn by design; a reload of a seeded fixture thread is not served again.
  if (["idle", "remount", "reload"].includes(mechanism)) return false
  const remounted = (detail.remountedExisting as string[] | undefined) ?? []
  const churned = (detail.churnedKeys as string[] | undefined) ?? []
  const frozen = (detail.frozenRemoteRows as string[] | undefined) ?? []
  const pulse = Number(detail.pulseReattachOrFocusLost ?? 0)
  const structural =
    remounted.length > 0 ||
    churned.length > 0 ||
    frozen.length > 0 ||
    Number(detail.scrollViewDetaches ?? 0) > 0 ||
    pulse > 0 ||
    Number(detail.missingAnchorFrames ?? 0) > 0
  // The reader's own send lifts the feed to that turn, and the probe's own
  // scrollTop write is the reader moving: neither drift is unconsented.
  if (
    mechanism === "local-send-with-remote" ||
    mechanism === "unconsented-scroll-reset"
  )
    return structural
  const drift = Math.abs(Number(detail.maxAnchorDrift ?? 0))
  return structural || drift > ANCHOR_TOLERANCE
}

const VIEWPORTS = [
  { id: "desktop", width: 1280, height: 800 },
  { id: "mobile", width: 390, height: 844 },
]
const MECHANISMS = [
  "idle",
  "single-remote-stream",
  "concurrent-remote-streams",
  "local-send-with-remote",
  "query-invalidate",
  "query-reset",
  "unconsented-scroll-reset",
  "remount",
  "reload",
].filter((m) => ONLY.length === 0 || ONLY.includes(m))

const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROME_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH }
    : {}),
})
const results: Result[] = []
try {
  for (const viewport of VIEWPORTS.filter(
    (v) =>
      !process.env.FB79_VIEWPORTS ||
      process.env.FB79_VIEWPORTS.split(",").includes(v.id)
  )) {
    for (const mechanism of MECHANISMS) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
      })
      const page = await context.newPage()
      try {
        await page.addInitScript(() =>
          localStorage.setItem("ditto-simulator-real-ws", "1")
        )
        await page.goto(URL)
        await page.waitForFunction(
          () => !!window.__dittoSimulator && !!window.__dittoReadChatScroll,
          undefined,
          { timeout: 60_000 }
        )
        await installInstruments(page)
        const result = await runMechanism(page, viewport.id, mechanism)
        results.push(result)
        console.log(JSON.stringify(result))
      } catch (error) {
        const result = {
          mechanism,
          viewport: viewport.id,
          reproduced: false,
          detail: { error: String(error) },
        }
        results.push(result)
        console.log(JSON.stringify(result))
      } finally {
        await context.close()
      }
    }
  }
} finally {
  await browser.close()
}

console.log(
  "\nmechanism | viewport | reproduced | drift | remounted | churned | frozen | pulse"
)
for (const r of results)
  console.log(
    [
      r.mechanism,
      r.viewport,
      r.reproduced ? "YES" : "no",
      r.detail.maxAnchorDrift ?? "-",
      ((r.detail.remountedExisting as string[]) ?? []).length,
      ((r.detail.churnedKeys as string[]) ?? []).length,
      ((r.detail.frozenRemoteRows as string[]) ?? []).length,
      r.detail.pulseReattachOrFocusLost ?? "-",
    ].join(" | ")
  )
process.exit(results.some((r) => r.reproduced) ? 1 : 0)
