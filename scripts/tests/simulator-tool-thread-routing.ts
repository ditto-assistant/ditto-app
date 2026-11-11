#!/usr/bin/env bun
/**
 * Tool steps stay in the thread whose turn produced them (DITTO-1986).
 *
 * SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-tool-thread-routing.ts
 * TOOL_THREAD_PATHS=socket,local
 * TOOL_THREAD_MOVES=agent,thread,new-chat,refetch,reset,stay
 *
 * A turn that calls tools is sent in one chat, and once its first tool step is
 * on screen the reader moves: to another agent's chat, another thread, a new
 * chat, or stays while the feed refetches or resets. Every painted frame until
 * the turn ends is sampled. It fails when:
 *   - a chat other than the turn's own shows the turn, or shows more tool
 *     (Details) cards than it does once everything has settled;
 *   - the turn's own chat, back in view and settled, does not show the turn
 *     exactly once with its tool steps inside it;
 *   - a Details card is on screen in a row that has no prompt of its own.
 * `socket` sends over the simulated agent-chat socket (`?simWs=1`), the
 * production path; `local` uses the simulator's in-page prompt stream.
 */
import { type Browser, chromium, type Page } from "playwright"

const BASE = process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173"
const list = (value: string | undefined, fallback: string) =>
  (value ?? fallback)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
const PATHS = list(process.env.TOOL_THREAD_PATHS, "socket,local")
const MOVES = list(
  process.env.TOOL_THREAD_MOVES,
  "agent,thread,new-chat,refetch,reset,stay"
)
const COMPOSER = "textarea[data-testid='chat-composer-textarea']"
const ORIGIN = "main"
const AGENT_CHAT = "sim-agent-ops-main"
const OTHER_THREAD = "sim-history-long"

interface Sample {
  t: number
  thread: string
  ownRows: number
  details: number
  orphanDetails: number
  ownDetails: number
}

declare global {
  interface Window {
    __toolThreadProbe?: {
      start: (marker: string) => void
      stop: () => Sample[]
    }
  }
}

async function installSampler(page: Page) {
  await page.evaluate(() => {
    let samples: Sample[] = []
    let running = false
    const read = (marker: string): Sample => {
      const pairs = [
        ...document.querySelectorAll<HTMLElement>(
          "#main-content .message-pair"
        ),
      ]
      let ownRows = 0
      let ownDetails = 0
      let orphanDetails = 0
      let details = 0
      for (const pair of pairs) {
        const cards = pair.querySelectorAll(
          "[data-chat-card='activity']"
        ).length
        details += cards
        const prompt = pair.querySelector(".chat-text-user")?.textContent ?? ""
        if (prompt.includes(marker)) {
          ownRows++
          ownDetails += cards
        } else if (cards && !prompt.trim()) orphanDetails += cards
      }
      // Set by the test around each move: "main" is the turn's own chat,
      // anything else is where the reader went (a new chat also reports
      // thread null, so the active thread id cannot tell it apart).
      const thread =
        (window as unknown as { __toolThreadWhere?: string })
          .__toolThreadWhere ?? "main"
      return {
        t: performance.now(),
        thread,
        ownRows,
        details,
        orphanDetails,
        ownDetails,
      }
    }
    window.__toolThreadProbe = {
      start(marker) {
        samples = []
        running = true
        const tick = () => {
          if (!running) return
          // After paint: rAF runs before it, the message task after it.
          requestAnimationFrame(() => {
            const channel = new MessageChannel()
            channel.port1.onmessage = () => {
              samples.push(read(marker))
              tick()
            }
            channel.port2.postMessage(null)
          })
        }
        tick()
      },
      stop() {
        running = false
        return samples
      },
    }
  })
}

const debug = (...args: unknown[]) => {
  if (process.env.TOOL_THREAD_DEBUG) console.log("  ·", ...args)
}

// `label` relabels the sampled frames in the same task as the call, so no
// painted frame can carry the old label after the view moved, or the reverse.
const sim = (page: Page, call: string, label?: string) => {
  debug(call)
  return page.evaluate(
    ({ call, label }) => {
      if (label)
        (
          window as unknown as { __toolThreadWhere?: string }
        ).__toolThreadWhere = label
      // eslint-disable-next-line no-new-func
      return new Function(`return window.__dittoSimulator.${call}`)() as unknown
    },
    { call, label }
  )
}

async function open(page: Page, thread: string, label?: string) {
  await sim(page, `openThread(${JSON.stringify(thread)})`, label)
  await page.waitForFunction(
    (thread) =>
      ((
        window as unknown as {
          __dittoSimulator?: { activeChat: () => { threadId: string | null } }
        }
      ).__dittoSimulator?.activeChat().threadId ?? "main") === thread,
    thread
  )
  await page.waitForTimeout(600)
}

async function settledDetails(page: Page) {
  await page.waitForTimeout(800)
  return page.evaluate(
    () =>
      document.querySelectorAll(
        "#main-content .message-pair [data-chat-card='activity']"
      ).length
  )
}

async function runCase(browser: Browser, path: string, move: string) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  const page = await context.newPage()
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(String(error)))
  const failures: string[] = []
  try {
    await page.goto(
      `${BASE}/${path === "socket" ? "?simWs=1&scenario=agent-chat-slow" : ""}`
    )
    await page.waitForFunction(() => !!window.__dittoSimulator)
    await installSampler(page)
    // Where the reader goes, with its settled Details count before the turn.
    const destination =
      move === "agent"
        ? AGENT_CHAT
        : move === "thread"
          ? OTHER_THREAD
          : move === "new-chat"
            ? "new-chat"
            : ORIGIN
    const baseline: Record<string, number> = {}
    if (destination === AGENT_CHAT || destination === OTHER_THREAD) {
      await open(page, destination)
      baseline[destination] = await settledDetails(page)
    }
    await open(page, ORIGIN)
    const marker = `probe-${path}-${move}-${Date.now().toString(36)}`
    const prompt =
      path === "socket" ? `sim:tools ${marker}` : `many tool steps ${marker}`
    await page.locator(COMPOSER).first().fill(prompt)
    await page.keyboard.press("Enter")
    // The first tool step is on screen in the turn's own row.
    await page.waitForFunction(
      (marker) =>
        [...document.querySelectorAll("#main-content .message-pair")].some(
          (pair) =>
            (pair.querySelector(".chat-text-user")?.textContent ?? "").includes(
              marker
            ) && !!pair.querySelector("[data-chat-card='activity']")
        ),
      marker,
      { timeout: 20_000 }
    )
    await page.evaluate((m) => window.__toolThreadProbe!.start(m), marker)
    if (move === "agent" || move === "thread")
      await open(page, destination, destination)
    else if (move === "new-chat") await sim(page, "openNewChat()", destination)
    else if (move === "refetch") await sim(page, "invalidateConversations()")
    else if (move === "reset") await sim(page, "resetConversations()")
    // Let the turn finish while the reader is wherever the move left them.
    await page
      .waitForFunction(
        () =>
          !document.querySelector(
            "#main-content .message-pair[data-message-id^='pending-'], #main-content .message-pair[data-message-id^='remote-']"
          ),
        undefined,
        { timeout: 30_000 }
      )
      .catch(() => undefined)
    await page.waitForTimeout(path === "socket" ? 2500 : 4500)
    const away = await page.evaluate(() => window.__toolThreadProbe!.stop())
    const settledAway =
      destination === ORIGIN ? null : await settledDetails(page)

    // While the reader was elsewhere, nothing of the turn shows there.
    const foreign = away.filter((s) => s.thread !== ORIGIN)
    const leakedRows = foreign.filter((s) => s.ownRows > 0)
    if (leakedRows.length)
      failures.push(
        `turn visible in ${leakedRows[0].thread} for ${leakedRows.length} frames`
      )
    const ceiling = Math.max(
      settledAway ?? 0,
      baseline[destination] ?? settledAway ?? 0
    )
    const extra = foreign.filter((s) => s.details > ceiling)
    if (extra.length)
      failures.push(
        `${extra[0].thread} showed ${Math.max(...extra.map((s) => s.details))} Details cards (settled ${ceiling}) for ${extra.length} frames`
      )
    const orphans = away.filter((s) => s.orphanDetails > 0)
    if (orphans.length)
      failures.push(`Details without a prompt for ${orphans.length} frames`)
    // In the turn's own chat, the turn never doubled or lost its steps.
    const own = away.filter((s) => s.thread === ORIGIN)
    if (own.some((s) => s.ownRows > 1))
      failures.push("turn shown twice in its own chat")
    if (own.some((s) => s.ownRows === 1 && s.ownDetails === 0))
      failures.push(
        `turn shown without its Details for ${own.filter((s) => s.ownRows === 1 && s.ownDetails === 0).length} frames`
      )

    // Back in the turn's own chat after it settled: once, with its steps.
    await open(page, ORIGIN, ORIGIN)
    for (const label of ["settled", "after reset"]) {
      if (label === "after reset") await sim(page, "resetConversations()")
      // Give the feed until it shows the turn with its steps; a feed that
      // never does is caught by the frame read below.
      await page
        .waitForFunction(
          (marker) =>
            [...document.querySelectorAll("#main-content .message-pair")].some(
              (pair) =>
                (
                  pair.querySelector(".chat-text-user")?.textContent ?? ""
                ).includes(marker) &&
                !!pair.querySelector("[data-chat-card='activity']")
            ),
          marker,
          { timeout: 10_000 }
        )
        .catch(() => undefined)
      await page.evaluate((m) => window.__toolThreadProbe!.start(m), marker)
      await page.waitForTimeout(300)
      const [last] = (
        await page.evaluate(() => window.__toolThreadProbe!.stop())
      ).slice(-1)
      if (!last || last.ownRows !== 1 || last.ownDetails < 1)
        failures.push(
          `${label}: own chat shows the turn ${last?.ownRows ?? 0}x with ${last?.ownDetails ?? 0} Details`
        )
    }
    if (errors.length) failures.push(`page errors: ${errors.join(" | ")}`)
    console.log(
      `${failures.length ? "FAIL" : "PASS"} ${path}/${move}: frames=${away.length} foreignFrames=${foreign.length}${failures.length ? ` — ${failures.join("; ")}` : ""}`
    )
    return failures.length === 0
  } finally {
    await context.close()
  }
}

let failed = 0
let ran = 0
const browser = await chromium.launch()
for (const path of PATHS) {
  for (const move of MOVES) {
    ran++
    try {
      const passed = await Promise.race([
        runCase(browser, path, move),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error("case timed out after 120s")),
            120_000
          )
        ),
      ])
      if (!passed) failed++
    } catch (error) {
      failed++
      console.log(`FAIL ${path}/${move}: ${String(error).split("\n")[0]}`)
    }
  }
}
await browser.close()
console.log(`cases=${ran} failed=${failed}`)
process.exit(failed ? 1 : 0)
