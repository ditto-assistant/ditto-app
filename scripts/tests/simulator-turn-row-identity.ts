import type { CDPSession, Page } from "playwright"

/**
 * DITTO-2108 stage 3: one row per turn, and finished markdown stays mounted.
 *
 * A send through the command path (turn.submit over the real chat socket, as
 * production sends) streams a long multi-block markdown reply, is saved as a
 * pair (pair.created), finishes (stream.done) and is read back by the
 * post-turn refetch. Through all of it:
 *
 * 1. Row identity. No `.message-pair` row of the feed is removed, and the
 *    turn's row element at the end is the element first drawn for it, while
 *    its id moves from `remote-<turn>` to the saved pair id.
 * 2. No swap directly under the turn's row (the streaming -> finished
 *    ChatMessage swap a device capture reports as a "child swap").
 * 3. Finished blocks stay mounted: the reply's first heading, rendered within
 *    the first second of the stream, is the same DOM node after the reply
 *    finished and was refetched.
 *
 * It also records long tasks (PerformanceObserver "longtask") from Send to
 * the end of the stream, the cost of rendering the growing reply. Run with
 * SCROLL_HARNESS_CPU_THROTTLE=4 for the comparable figure.
 *
 * TURN_ROW_PROFILE=1 also records a CPU profile from Send to the end of the
 * stream and reports the functions with the most self time, to attribute the
 * long tasks.
 *
 * 4. Drawn at send (DITTO-2108 stage 4). The command's acknowledgement is
 *    held back 300 ms (`window.__dittoSimCommandAckMs`, longer than the
 *    simulated stream's 120 ms start, so the stream also starts before the
 *    acknowledgement). In the first frame whose composer reads empty, the
 *    turn's row is already drawn, keyed by its clientMessageID
 *    (`sending-*`), visibly inside the feed with a compact send buffer, and
 *    pinned at the top inset (`LIFT_TOP_INSET_PX`) once the long reply
 *    outgrows the viewport.
 *
 * The reply is scripted (`window.__dittoSimReplyMarkdown`, read by the
 * simulator's agent-chat world); the stream rate is the simulator's (24
 * characters per 40 ms chunk). The oracle reads ids and node identity, never
 * message text beyond finding the sent prompt.
 */

const SECTIONS = 10

/** About 7 KB of markdown in the shapes replies use. */
export const LONG_REPLY_MARKDOWN = Array.from(
  { length: SECTIONS },
  (_, index) => {
    const n = index + 1
    return [
      `## Part ${n}: what changes`,
      "",
      `This paragraph explains step ${n} in enough words to wrap across several lines on a phone, with **bold**, _emphasis_ and \`inline code\` so the inline renderers run too.`,
      "",
      `- First point of part ${n}`,
      `- Second point, with a [link](https://example.com/${n})`,
      `- Third point`,
      "",
      "```ts",
      `const part${n} = await run(${n}) // a short code block`,
      "```",
      "",
      `| Step | Cost |`,
      `| --- | --- |`,
      `| ${n} | ${n * 3} ms |`,
      "",
    ].join("\n")
  }
).join("\n")

type RowEvent = {
  t: number
  op: "add" | "rem"
  id: string | null
  key: string | null
  batch: number
}
type ChildSwap = {
  t: number
  row: string | null
  batch: number
  node: string
  /** The swap happened under the turn's own row element. */
  turn: boolean
}
/** Where the reply's first block left the DOM: the removed ancestor. */
type BlockLoss = { t: number; node: string; parent: string }
type LongTask = { start: number; duration: number }
/** One animation frame from Send on: the composer and the turn's row. */
type SendFrame = {
  t: number
  cleared: boolean
  row: boolean
  /** px between the top of the feed and the top of the turn's row. */
  rowTop: number | null
  /** Computed min-height (px) of the latest turn's send buffer. */
  rowMinHeight: number | null
  feedHeight: number
  key: string | null
}
type Probe = {
  frames: SendFrame[]
  rows: RowEvent[]
  swaps: ChildSwap[]
  blockLosses: BlockLoss[]
  longTasks: LongTask[]
  sentAt: number
  doneAt: number
}

declare global {
  interface Window {
    __turnRowProbe?: Probe
    __turnRow?: HTMLElement | null
    __turnFirstBlock?: Element | null
    __dittoSimReplyMarkdown?: string
  }
}

/** The held-back acknowledgement: a phone's round trip, past the stream start. */
const SEND_ACK_MS = 300

export async function prepareTurnRowIdentity(page: Page): Promise<void> {
  await page.addInitScript((markdown: string) => {
    // Production sends over the chat socket's command protocol.
    localStorage.setItem("ditto-simulator-real-ws", "1")
    window.__dittoSimReplyMarkdown = markdown
  }, LONG_REPLY_MARKDOWN)
  await page.addInitScript(`window.__dittoSimCommandAckMs = ${SEND_ACK_MS}`)
}

export async function runTurnRowIdentity(
  page: Page,
  viewportId: string
): Promise<Record<string, unknown>> {
  page.setDefaultTimeout(20_000)
  const composer = page.getByTestId("chat-composer-textarea")
  await composer.waitFor({ state: "visible", timeout: 45_000 })
  await page.waitForTimeout(500)
  await page.evaluate(() => {
    const feed = document.querySelector<HTMLElement>(".messages-scroll-view")
    if (!feed) throw new Error("missing .messages-scroll-view")
    const probe: Probe = {
      frames: [],
      rows: [],
      swaps: [],
      blockLosses: [],
      longTasks: [],
      sentAt: 0,
      doneAt: 0,
    }
    window.__turnRowProbe = probe
    const ROW = ".message-pair"
    let batch = 0
    const describe = (node: Node) =>
      node instanceof Element
        ? `${node.tagName.toLowerCase()}.${String(node.className).split(" ")[0]}`
        : node.nodeName
    const note = (node: Node, op: "add" | "rem", parent: Node) => {
      if (!(node instanceof Element)) return
      const block = window.__turnFirstBlock
      if (op === "rem" && block && (node === block || node.contains(block)))
        probe.blockLosses.push({
          t: performance.now(),
          node: describe(node),
          parent: describe(parent),
        })
      const rows = node.matches(ROW)
        ? [node]
        : Array.from(node.querySelectorAll(ROW))
      if (rows.length > 0) {
        for (const row of rows)
          probe.rows.push({
            t: performance.now(),
            op,
            id: row.getAttribute("data-message-id"),
            key: row.getAttribute("data-turn-key"),
            batch,
          })
        return
      }
      // A swap directly under a row (depth 1-2), as the device recorder
      // counts it: markdown re-renders deeper down stay out of it.
      const row = parent instanceof Element ? parent.closest(ROW) : null
      if (!row) return
      if (parent !== row && (parent as Element).parentElement !== row) return
      if (op === "rem")
        probe.swaps.push({
          t: performance.now(),
          row: row.getAttribute("data-message-id"),
          batch,
          node: describe(node),
          turn: row === window.__turnRow,
        })
    }
    new MutationObserver((records) => {
      batch += 1
      for (const record of records) {
        for (const node of record.removedNodes) note(node, "rem", record.target)
        for (const node of record.addedNodes) note(node, "add", record.target)
      }
    }).observe(feed, { childList: true, subtree: true })
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries())
          probe.longTasks.push({
            start: entry.startTime,
            duration: entry.duration,
          })
      }).observe({ type: "longtask", buffered: false })
    } catch {
      /* longtask is Chromium-only; the identity oracles still run. */
    }
  })

  let profiler: CDPSession | undefined
  if (process.env.TURN_ROW_PROFILE) {
    profiler = await page.context().newCDPSession(page)
    await profiler.send("Profiler.enable")
    await profiler.send("Profiler.setSamplingInterval", { interval: 200 })
    await profiler.send("Profiler.start")
  }
  const prompt = `Row identity ${viewportId} ${Date.now()}`
  await composer.fill(prompt)
  const send = page.locator('button[aria-label="Send message"]').first()
  await send.waitFor({ state: "visible" })
  await page.evaluate((text) => {
    const probe = window.__turnRowProbe!
    probe.sentAt = performance.now()
    // Sample every frame for 1.5 s from Send: is the field empty, is the
    // turn's row drawn, and where does it sit.
    const feed = document.querySelector<HTMLElement>(".messages-scroll-view")!
    const field = document.querySelector<HTMLTextAreaElement>(
      '[data-testid="chat-composer-textarea"]'
    )!
    const sample = () => {
      const row = Array.from(
        feed.querySelectorAll<HTMLElement>(".message-pair")
      ).find((node) => node.textContent?.includes(text))
      probe.frames.push({
        t: performance.now(),
        cleared: field.value.trim() === "",
        row: !!row,
        rowTop: row
          ? Math.round(
              row.getBoundingClientRect().top - feed.getBoundingClientRect().top
            )
          : null,
        rowMinHeight: row
          ? Math.round(parseFloat(getComputedStyle(row).minHeight) || 0)
          : null,
        feedHeight: Math.round(feed.clientHeight),
        key: row?.getAttribute("data-turn-key") ?? null,
      })
      if (performance.now() - probe.sentAt < 1_500)
        requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  }, prompt)
  await send.click()

  // The turn's row, first drawn: remember the element.
  await page.waitForFunction(
    (text) => {
      const rows = document.querySelectorAll<HTMLElement>(
        ".messages-scroll-view .message-pair"
      )
      const row = Array.from(rows).find((node) =>
        node.textContent?.includes(text)
      )
      if (!row) return false
      window.__turnRow ??= row
      return true
    },
    prompt,
    { timeout: 30_000, polling: "raf" }
  )
  // The reply's first block, once rendered.
  await page.waitForFunction(
    () => {
      const block = window.__turnRow?.querySelector(".markdown-content h2")
      if (!block) return false
      window.__turnFirstBlock ??= block
      return true
    },
    undefined,
    { timeout: 30_000, polling: "raf" }
  )
  const idDuringStream = await page.evaluate(() =>
    window.__turnRow?.getAttribute("data-message-id")
  )
  // Finished: the last section is in, nothing streams, the composer is idle.
  await page.waitForFunction(
    (sections) => {
      const text = window.__turnRow?.textContent ?? ""
      return (
        text.includes(`Part ${sections}: what changes`) &&
        !document.querySelector('.messages-scroll-view [data-streaming="true"]')
      )
    },
    SECTIONS,
    { timeout: 60_000 }
  )
  await page.evaluate(() => {
    window.__turnRowProbe!.doneAt = performance.now()
  })
  const hotspots = profiler ? await topSelfTime(profiler) : undefined
  // The deferred id swap and the post-turn refetch.
  await page.waitForTimeout(2_500)

  const result = await page.evaluate((text) => {
    const probe = window.__turnRowProbe!
    const feed = document.querySelector<HTMLElement>(".messages-scroll-view")
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".messages-scroll-view .message-pair"
      )
    )
    const current = rows.find((node) => node.textContent?.includes(text))
    const firstBlock = current?.querySelector(".markdown-content h2") ?? null
    const turn = window.__turnRow
    const inStream = probe.longTasks.filter(
      (task) => task.start >= probe.sentAt && task.start <= probe.doneAt
    )
    const total = inStream.reduce((sum, task) => sum + task.duration, 0)
    const since = (t: number) => Math.round(t - probe.doneAt)
    const firstCleared = probe.frames.find((frame) => frame.cleared)
    const firstRow = probe.frames.find((frame) => frame.row)
    return {
      sendFrame: firstCleared
        ? {
            msAfterSend: Math.round(firstCleared.t - probe.sentAt),
            row: firstCleared.row,
            rowTop: firstCleared.rowTop,
            rowMinHeight: firstCleared.rowMinHeight,
            feedHeight: firstCleared.feedHeight,
            key: firstCleared.key,
          }
        : null,
      endRowTop:
        current && feed
          ? Math.round(
              current.getBoundingClientRect().top -
                feed.getBoundingClientRect().top
            )
          : null,
      rowDrawnMsAfterSend: firstRow
        ? Math.round(firstRow.t - probe.sentAt)
        : null,
      framesSampled: probe.frames.length,
      rowsWithPrompt: rows.filter((node) => node.textContent?.includes(text))
        .length,
      promptRows: rows
        .filter((node) => node.textContent?.includes(text))
        .map(
          (node) =>
            `${node.getAttribute("data-message-id")}|${node.getAttribute("data-turn-key")}|${node.getAttribute("data-turn-phase")}`
        ),
      blockLosses: probe.blockLosses.map((loss) => ({
        ...loss,
        t: since(loss.t),
      })),
      rowsRemoved: probe.rows.filter((event) => event.op === "rem"),
      swapsUnderTurnRow: probe.swaps
        .filter((swap) => swap.turn)
        .map((swap) => ({ ...swap, t: since(swap.t) })),
      sameRowElement: !!turn && turn === current && turn.isConnected,
      idAtEnd: current?.getAttribute("data-message-id") ?? null,
      turnKey: current?.getAttribute("data-turn-key") ?? null,
      turnPhase: current?.getAttribute("data-turn-phase") ?? null,
      firstBlockKept:
        !!window.__turnFirstBlock &&
        window.__turnFirstBlock === firstBlock &&
        window.__turnFirstBlock.isConnected,
      streamMs: Math.round(probe.doneAt - probe.sentAt),
      longTasks: {
        count: inStream.length,
        totalMs: Math.round(total),
        maxMs: Math.round(Math.max(0, ...inStream.map((t) => t.duration))),
      },
    }
  }, prompt)

  const failures: string[] = []
  if (result.rowsRemoved.length > 0)
    failures.push(
      `${result.rowsRemoved.length} feed row(s) removed during the turn: ${JSON.stringify(result.rowsRemoved.slice(0, 4))}`
    )
  if (!result.sameRowElement)
    failures.push("the turn's row at the end is not the element first drawn")
  if (result.swapsUnderTurnRow.length > 0)
    failures.push(
      `${result.swapsUnderTurnRow.length} child swap(s) directly under the turn's row`
    )
  if (!result.firstBlockKept)
    failures.push("the reply's first finished block was rebuilt")
  if (result.rowsWithPrompt !== 1)
    failures.push(`the turn renders in ${result.rowsWithPrompt} rows`)
  const sendFrame = result.sendFrame
  if (!sendFrame) failures.push("no sampled frame showed the composer cleared")
  else {
    if (!sendFrame.row)
      failures.push(
        `the composer cleared ${sendFrame.msAfterSend} ms after Send with no row drawn (row at ${result.rowDrawnMsAfterSend} ms)`
      )
    if (!sendFrame.key?.startsWith("memory:sending-"))
      failures.push(
        `the row drawn at send is keyed ${sendFrame.key}, not by its clientMessageID`
      )
    // Drawn visibly inside the feed with a compact send buffer (never clipped
    // above the top edge by an oversized reservation).
    if (
      sendFrame.rowTop === null ||
      sendFrame.rowTop < 10 ||
      sendFrame.rowTop > sendFrame.feedHeight - 60
    )
      failures.push(
        `the row was not cleanly visible in the send frame (top ${sendFrame.rowTop} px, feed ${sendFrame.feedHeight} px)`
      )
    if (sendFrame.rowMinHeight === null || sendFrame.rowMinHeight > 220)
      failures.push(
        `the send buffer was overly large in the send frame (min-height ${sendFrame.rowMinHeight} px)`
      )
  }
  // Once the 10-section reply outgrows the viewport, liftLatest keeps the
  // prompt visible near the top instead of scrolling it off-screen with the
  // streaming tail (finalizing streaming chrome can settle it slightly below
  // the 12 px inset, never above it).
  if (
    result.endRowTop === null ||
    result.endRowTop < 10 ||
    result.endRowTop > 200
  )
    failures.push(
      `long reply did not stay anchored near the top (endRowTop ${result.endRowTop} px)`
    )
  if (!result.turnKey?.startsWith("memory:sending-"))
    failures.push(`the finished turn is keyed ${result.turnKey}`)
  const metrics = {
    idDuringStream,
    ...result,
    rowsRemoved: result.rowsRemoved.length,
    swapsUnderTurnRow: result.swapsUnderTurnRow.map(
      (swap) => `${swap.node}@${Math.round(swap.t)}`
    ),
    cpuThrottle: Number(process.env.SCROLL_HARNESS_CPU_THROTTLE ?? "1") || 1,
    ...(hotspots ? { hotspots } : {}),
  }
  if (failures.length > 0)
    throw new Error(`${failures.join("; ")}: ${JSON.stringify(metrics)}`)
  return metrics
}

type ProfileNode = {
  id: number
  callFrame: { functionName: string; url: string; lineNumber: number }
}
type Profile = {
  nodes: ProfileNode[]
  samples: number[]
  timeDeltas: number[]
}

/** The 15 functions with the most self time, in ms, from the CPU profile. */
async function topSelfTime(profiler: CDPSession): Promise<string[]> {
  const { profile } = (await profiler.send("Profiler.stop")) as unknown as {
    profile: Profile
  }
  const byNode = new Map(profile.nodes.map((node) => [node.id, node]))
  const self = new Map<string, number>()
  profile.samples.forEach((id, index) => {
    const frame = byNode.get(id)?.callFrame
    if (!frame) return
    const file = frame.url.split("/").pop() ?? ""
    const key = `${frame.functionName || "(anonymous)"} ${file}:${frame.lineNumber + 1}`
    self.set(key, (self.get(key) ?? 0) + (profile.timeDeltas[index] ?? 0))
  })
  return [...self.entries()]
    .filter(
      ([key]) => !key.startsWith("(idle)") && !key.startsWith("(program)")
    )
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([key, us]) => `${Math.round(us / 1000)}ms ${key}`)
}
