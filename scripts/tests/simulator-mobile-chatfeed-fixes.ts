import { chromium, type Page } from "playwright"

/**
 * Mobile ChatFeed regressions from 2026-11-28 Android captures:
 *
 * 1. Opening the mobile keyboard while at the latest message must keep the
 *    scroller pinned to the bottom (scrollTop === 0), suppress a spurious
 *    "Jump to latest" pill, and keep the last message clear above the floating
 *    Pixel mascot even when typing a multiline draft. When intentionally
 *    scrolled up so "Jump to latest" is visible, Pixel must tuck away so the
 *    two overlays never collide on narrow phones (360-412px) or cover scrolled
 *    transcript content.
 *
 * 2. Queued user messages sent while an earlier turn is streaming must never
 *    jump out of chronological order when the earlier turn retires, receives
 *    tool/text output, or refetches from the server with a later completion
 *    timestamp.
 */

const SIM_USER_ID = "sim-user-001"
const THREAD_TOPIC_SEPARATOR = "\x00"

interface RectSnapshot {
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
}

interface MobileOverlaySnapshot {
  scrollTop: number
  fromLatest: number
  atLatest: boolean
  jumpVisible: boolean
  pixelVisible: boolean
  jumpRect: RectSnapshot | null
  pixelRect: RectSnapshot | null
  lastMessageRect: RectSnapshot | null
  jumpCollidesPixel: boolean
  pixelOverlapsLastMessage: boolean
  scrollWrites: Record<string, number> | null
}

async function measureMobileOverlays(
  page: Page
): Promise<MobileOverlaySnapshot> {
  return page.evaluate(() => {
    const rectOf = (el: Element | null): RectSnapshot | null => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) return null
      return {
        left: Math.round(r.left),
        right: Math.round(r.right),
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        width: Math.round(r.width),
        height: Math.round(r.height),
      }
    }
    const intersects = (a: RectSnapshot | null, b: RectSnapshot | null) => {
      if (!a || !b) return false
      return (
        Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
        Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
      )
    }

    const feed = document.querySelector<HTMLElement>(".messages-scroll-view")!
    const maxScroll = Math.max(0, feed.scrollHeight - feed.clientHeight)
    const fromLatest = Math.min(maxScroll, Math.max(0, -feed.scrollTop))
    const jump = document.querySelector<HTMLElement>(".chat-jump-latest")
    const jumpRect = rectOf(jump)
    const jumpVisible =
      !!jump &&
      !!jumpRect &&
      getComputedStyle(jump).visibility !== "hidden" &&
      Number(getComputedStyle(jump).opacity) > 0.05

    const pixelClip = document.querySelector<HTMLElement>(
      ".pixel-companion-clip"
    )
    const pixelSvg = document.querySelector<SVGElement>(
      ".pixel-companion-clip svg"
    )
    const pixelStyle = pixelClip ? getComputedStyle(pixelClip) : null
    const pixelRect = rectOf(pixelSvg ?? pixelClip)
    const pixelVisible =
      !!pixelClip &&
      !!pixelStyle &&
      !!pixelRect &&
      pixelStyle.display !== "none" &&
      pixelStyle.visibility !== "hidden" &&
      Number(pixelStyle.opacity) > 0.05

    const pairs = Array.from(
      document.querySelectorAll<HTMLElement>(".message-pair")
    )
    const lastMessageRect = rectOf(pairs.at(-1) ?? null)

    return {
      scrollTop: Math.round(feed.scrollTop),
      fromLatest: Math.round(fromLatest),
      atLatest: fromLatest <= 24,
      jumpVisible,
      pixelVisible,
      jumpRect,
      pixelRect,
      lastMessageRect,
      jumpCollidesPixel:
        jumpVisible && pixelVisible && intersects(jumpRect, pixelRect),
      pixelOverlapsLastMessage:
        pixelVisible && intersects(pixelRect, lastMessageRect),
      scrollWrites: window.__dittoChatScrollWrites
        ? { ...window.__dittoChatScrollWrites }
        : null,
    }
  })
}

export async function prepareMobileKeyboardBottomPin(
  page: Page
): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem("ditto-simulator-real-ws", "1")
    ;(
      window as Window & { __dittoSimReplyMarkdown?: string }
    ).__dittoSimReplyMarkdown =
      "Got it — you can type your email, password, and any 2FA directly here."
  })
}

export async function runMobileKeyboardBottomPinAndPixelClearance(
  page: Page,
  viewportId: string
): Promise<Record<string, unknown>> {
  if (viewportId !== "mobile") {
    return { skipped: "mobile keyboard bottom-pinning is a phone scenario" }
  }

  const composer = page.getByTestId("chat-composer-textarea")
  await composer.waitFor({ state: "visible", timeout: 30_000 })
  await page.waitForTimeout(300)

  // Send a short turn first so post-send liftLatest() is armed on a finished
  // reply, matching Peyton's flow when tapping the composer right after Ditto
  // replies.
  await composer.fill("Quick mobile check")
  await page.locator(".composer-submit-button").first().click()
  await page.waitForFunction(
    () => {
      const pairs = document.querySelectorAll<HTMLElement>(".message-pair")
      const last = pairs[pairs.length - 1]
      return (
        !!last &&
        (last.innerText ?? "").includes("type your email") &&
        !document.querySelector(".composer-interrupt-icon")
      )
    },
    { timeout: 15_000 }
  )
  await page.waitForTimeout(400)

  const widths = [
    { width: 360, height: 800 },
    { width: 390, height: 844 },
    { width: 412, height: 915 },
  ]
  const readings: Record<string, unknown>[] = []
  const errors: string[] = []

  for (const size of widths) {
    const label = `${size.width}x${size.height}`
    await page.setViewportSize(size)
    await page.waitForTimeout(250)

    // Ensure at latest and re-arm lift on the latest turn.
    await page.evaluate(() => {
      const feed = document.querySelector<HTMLElement>(".messages-scroll-view")!
      feed.scrollTop = 0
      feed.dispatchEvent(new Event("scroll"))
      window.__dittoChatScrollWrites = undefined
    })
    await page.waitForTimeout(200)

    const beforeOpen = await measureMobileOverlays(page)
    if (!beforeOpen.atLatest || beforeOpen.jumpVisible) {
      errors.push(
        `${label} before-open not pinned at latest: ${JSON.stringify(beforeOpen)}`
      )
    }

    // Tap composer & shrink layout viewport by 350px (Android soft keyboard).
    await composer.focus()
    await page.setViewportSize({
      width: size.width,
      height: size.height - 350,
    })
    await page.waitForTimeout(300)

    const afterOpen = await measureMobileOverlays(page)
    if (!afterOpen.atLatest || afterOpen.fromLatest > 1) {
      errors.push(
        `${label} keyboard-open broke bottom-stickiness: ${JSON.stringify(afterOpen)}`
      )
    }
    if (afterOpen.jumpVisible) {
      errors.push(
        `${label} keyboard-open showed spurious Jump to latest: ${JSON.stringify(afterOpen)}`
      )
    }
    if (afterOpen.scrollWrites?.lift) {
      errors.push(
        `${label} keyboard-open triggered lift write: ${JSON.stringify(afterOpen.scrollWrites)}`
      )
    }
    if (afterOpen.pixelOverlapsLastMessage) {
      errors.push(
        `${label} keyboard-open Pixel overlapped latest message: ${JSON.stringify(afterOpen)}`
      )
    }

    // Type a 4-line multiline draft with keyboard open; Pixel must stay below
    // the latest message as the composer grows upward.
    await composer.fill("Line 1\nLine 2\nLine 3\nLine 4")
    await page.waitForTimeout(250)
    const multilineOpen = await measureMobileOverlays(page)
    if (multilineOpen.pixelOverlapsLastMessage) {
      errors.push(
        `${label} multiline draft Pixel overlapped latest message: ${JSON.stringify(multilineOpen)}`
      )
    }
    await composer.fill("")
    await page.waitForTimeout(200)

    // Scroll up while keyboard is open: Jump to latest appears, Pixel hides
    // cleanly so there is zero collision and no mascot covering scrolled text.
    await page.evaluate(() => {
      const feed = document.querySelector<HTMLElement>(".messages-scroll-view")!
      feed.scrollTop = -400
      feed.dispatchEvent(new Event("scroll"))
    })
    await page.waitForTimeout(250)

    const scrolledUpKeyboardOpen = await measureMobileOverlays(page)
    if (!scrolledUpKeyboardOpen.jumpVisible) {
      errors.push(
        `${label} scrolled-up did not show Jump to latest: ${JSON.stringify(scrolledUpKeyboardOpen)}`
      )
    }
    if (scrolledUpKeyboardOpen.pixelVisible) {
      errors.push(
        `${label} scrolled-up kept Pixel visible next to Jump to latest: ${JSON.stringify(scrolledUpKeyboardOpen)}`
      )
    }
    if (scrolledUpKeyboardOpen.jumpCollidesPixel) {
      errors.push(
        `${label} Jump to latest collided with Pixel: ${JSON.stringify(scrolledUpKeyboardOpen)}`
      )
    }

    // Tap Jump to latest -> smooth-scrolls to bottom, Jump hides, Pixel returns.
    await page.locator(".chat-jump-latest").click()
    await page.waitForFunction(
      () => {
        const feed = document.querySelector<HTMLElement>(
          ".messages-scroll-view"
        )
        return !!feed && Math.abs(feed.scrollTop) <= 1
      },
      { timeout: 5_000 }
    )
    await page.waitForTimeout(200)
    const afterJump = await measureMobileOverlays(page)
    if (
      !afterJump.atLatest ||
      afterJump.jumpVisible ||
      afterJump.pixelOverlapsLastMessage
    ) {
      errors.push(
        `${label} after Jump to latest state invalid: ${JSON.stringify(afterJump)}`
      )
    }

    // Close keyboard.
    await page.setViewportSize(size)
    await page.waitForTimeout(200)

    readings.push({
      size: label,
      afterOpenFromLatest: afterOpen.fromLatest,
      multilineOverlap: multilineOpen.pixelOverlapsLastMessage,
      scrolledPixelVisible: scrolledUpKeyboardOpen.pixelVisible,
      afterJumpAtLatest: afterJump.atLatest,
    })
  }

  if (errors.length > 0) {
    throw new Error(errors.join("\n"))
  }

  return { widthsChecked: widths.length, readings }
}

export async function prepareQueuedTurnOrdering(_page: Page): Promise<void> {
  // Default simulator stub socket delivers emitChatFrame directly into
  // ChatSocketContext -> useConversationHistory.
}

async function readOrderedTurnPrompts(
  page: Page
): Promise<Array<{ id: string | null; key: string | null; text: string }>> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>(".message-pair")).map(
      (row) => ({
        id: row.getAttribute("data-message-id"),
        key: row.getAttribute("data-turn-key"),
        text: (row.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
      })
    )
  )
}

function assertSubsequenceOrder(
  step: string,
  rows: Array<{ id: string | null; text: string }>,
  expectedSnippets: string[]
) {
  let cursor = -1
  for (const snippet of expectedSnippets) {
    const found = rows.findIndex(
      (row, idx) => idx > cursor && row.text.includes(snippet)
    )
    if (found < 0) {
      throw new Error(
        `${step}: expected chronological order ${JSON.stringify(expectedSnippets)}, got ${JSON.stringify(
          rows.map((r) => ({ id: r.id, text: r.text.slice(0, 60) }))
        )}`
      )
    }
    cursor = found
  }
}

export async function runQueuedTurnOrderingDuringStreaming(
  page: Page,
  _viewportId: string
): Promise<Record<string, unknown>> {
  const composer = page.getByTestId("chat-composer-textarea")
  await composer.waitFor({ state: "visible", timeout: 30_000 })
  await page.waitForTimeout(400)

  const promptA = "ORDER_A: No interrupt button on mobile"
  const promptB = "ORDER_B: Two remote computer cards noticed"
  const promptC = "ORDER_C: Also check these output blocks"

  // Create a fresh seeded thread so we control exact frame ordering for
  // Sequence 1 (retire Turn A when Turn B starts) and Sequence 2 (server
  // completion timestamps newer than queued Turn C during refetch).
  const threadId = await page.evaluate(() => {
    const sim = window.__dittoSimulator!
    const baseTime = Date.now() - 120_000
    const tid = sim.seedFeedFixture("Queued Turn Order Check", [
      {
        id: "pair-seed-0",
        input: [{ type: "text", content: "Seed message" }],
        output: [{ type: "text", content: "Seed reply" }],
        timestamp: new Date(baseTime).toISOString(),
        score: 0,
        vector_distance: 0,
        depth: 0,
      },
    ])
    sim.openThread(tid)
    return tid
  })

  await page
    .locator('.message-pair[data-message-id="pair-seed-0"]')
    .waitFor({ state: "visible", timeout: 15_000 })
  await page.waitForTimeout(250)

  const topic = `thread:${SIM_USER_ID}${THREAD_TOPIC_SEPARATOR}${threadId}`
  let seq = 1
  const emit = async (frame: Record<string, unknown>) => {
    const accepted = await page.evaluate(
      (payload) => window.__dittoSimulator?.emitChatFrame(payload) ?? false,
      {
        topic,
        graphID: "",
        threadID: threadId,
        agentID: threadId,
        ...frame,
      }
    )
    if (!accepted) {
      throw new Error(`chat socket refused ${String(frame.type)}`)
    }
  }

  // Sequence 1: Turn A starts streaming at T_A, then Turn B starts streaming
  // at T_B > T_A (retiring Turn A while Turn A continues receiving output).
  await emit({
    type: "stream.start",
    streamID: "stream-order-a",
    turnID: "turn-order-a",
    messageID: "turn-order-a",
    content: promptA,
    seq: seq++,
  })
  await emit({
    type: "chat.content",
    streamID: "stream-order-a",
    turnID: "turn-order-a",
    messageID: "turn-order-a",
    content: "Working through turn A...",
    seq: seq++,
  })
  await page.waitForTimeout(300)

  await emit({
    type: "stream.start",
    streamID: "stream-order-b",
    turnID: "turn-order-b",
    messageID: "turn-order-b",
    content: promptB,
    seq: seq++,
  })
  await emit({
    type: "chat.content",
    streamID: "stream-order-b",
    turnID: "turn-order-b",
    messageID: "turn-order-b",
    content: "Thinking through turn B...",
    seq: seq++,
  })
  // Late content arriving for retired Turn A must stay attached to A above B.
  await emit({
    type: "chat.content",
    streamID: "stream-order-a",
    turnID: "turn-order-a",
    messageID: "turn-order-a",
    content: " Tool result arrived.",
    seq: seq++,
  })
  await page.waitForTimeout(350)

  const afterRetireA = await readOrderedTurnPrompts(page)
  assertSubsequenceOrder("after-retire-A", afterRetireA, [
    "Seed message",
    promptA,
    promptB,
  ])

  // Sequence 2: Turn C starts streaming while Turn A & Turn B finish and
  // refetch from the server with completion timestamps AFTER Turn C's start
  // timestamp (reproducing Sequence 2 from the 2026-11-28 capture).
  await emit({
    type: "stream.start",
    streamID: "stream-order-c",
    turnID: "turn-order-c",
    messageID: "turn-order-c",
    content: promptC,
    seq: seq++,
  })
  await emit({
    type: "chat.content",
    streamID: "stream-order-c",
    turnID: "turn-order-c",
    messageID: "turn-order-c",
    content: "Thinking through turn C...",
    seq: seq++,
  })
  await page.waitForTimeout(300)

  const afterQueueC = await readOrderedTurnPrompts(page)
  assertSubsequenceOrder("after-queue-C", afterQueueC, [
    "Seed message",
    promptA,
    promptB,
    promptC,
  ])

  await page.evaluate(
    ({ threadId, promptA, promptB }) => {
      const sim = window.__dittoSimulator!
      const futureCompletionA = new Date(Date.now() + 8_000).toISOString()
      const futureCompletionB = new Date(Date.now() + 15_000).toISOString()
      sim.appendFeedFixture(threadId, [
        {
          id: "pair-order-b",
          input: [{ type: "text", content: promptB }],
          output: [{ type: "text", content: "That explains the two cards." }],
          timestamp: futureCompletionB,
          score: 0,
          vector_distance: 0,
          depth: 0,
        },
        {
          id: "pair-order-a",
          input: [{ type: "text", content: promptA }],
          output: [{ type: "text", content: "Removed the interrupt button." }],
          timestamp: futureCompletionA,
          score: 0,
          vector_distance: 0,
          depth: 0,
        },
      ])
    },
    { threadId, promptA, promptB }
  )
  await emit({
    type: "stream.done",
    streamID: "stream-order-a",
    turnID: "turn-order-a",
    messageID: "turn-order-a",
    pairID: "pair-order-a",
    seq: seq++,
  })
  await emit({
    type: "stream.done",
    streamID: "stream-order-b",
    turnID: "turn-order-b",
    messageID: "turn-order-b",
    pairID: "pair-order-b",
    seq: seq++,
  })
  await page.evaluate(() => window.__dittoSimulator!.refetchConversations())
  await page.waitForTimeout(700)

  const afterRefetchWithLaterServerTs = await readOrderedTurnPrompts(page)
  assertSubsequenceOrder(
    "after-refetch-with-later-server-timestamp",
    afterRefetchWithLaterServerTs,
    ["Seed message", promptA, promptB, promptC]
  )

  return {
    afterRetireACount: afterRetireA.length,
    afterQueueCCount: afterQueueC.length,
    finalIds: afterRefetchWithLaterServerTs.map((r) => r.id),
  }
}

if (import.meta.main) {
  const simulatorUrl = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
  const browser = await chromium.launch({ headless: true })
  let failed = 0
  try {
    // 1. Mobile keyboard bottom-pin & Pixel clearance (Android PWA emulation)
    {
      const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
      })
      const page = await ctx.newPage()
      await prepareMobileKeyboardBottomPin(page)
      await page.addInitScript(() => {
        const orig = window.matchMedia.bind(window)
        window.matchMedia = ((q: string) =>
          q.includes("display-mode: standalone")
            ? ({
                matches: true,
                media: q,
                onchange: null,
                addEventListener() {},
                removeEventListener() {},
                addListener() {},
                removeListener() {},
                dispatchEvent: () => false,
              } as MediaQueryList)
            : orig(q)) as typeof window.matchMedia
      })
      try {
        await page.goto(simulatorUrl, { waitUntil: "domcontentloaded" })
        await page
          .getByTestId("chat-composer-textarea")
          .waitFor({ state: "visible", timeout: 30_000 })
        await page.evaluate(() =>
          window.__dittoSimulator?.openThread("sim-history-long")
        )
        await page
          .locator('.message-pair[data-message-id="sim-long-40"]')
          .waitFor({ state: "visible", timeout: 15_000 })
        const res = await runMobileKeyboardBottomPinAndPixelClearance(
          page,
          "mobile"
        )
        console.log(
          "PASS v2-mobile-keyboard-keeps-bottom-pin-and-clears-pixel",
          JSON.stringify(res)
        )
      } catch (err) {
        failed += 1
        console.error(
          "FAIL v2-mobile-keyboard-keeps-bottom-pin-and-clears-pixel:",
          err instanceof Error ? err.message : String(err)
        )
      } finally {
        await ctx.close()
      }
    }

    // 2. Queued turns keep chronological order during streaming & refetch
    {
      const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      })
      const page = await ctx.newPage()
      await prepareQueuedTurnOrdering(page)
      try {
        await page.goto(simulatorUrl, { waitUntil: "domcontentloaded" })
        const res = await runQueuedTurnOrderingDuringStreaming(page, "mobile")
        console.log(
          "PASS v2-queued-turns-keep-chronological-order-during-streaming",
          JSON.stringify(res)
        )
      } catch (err) {
        failed += 1
        console.error(
          "FAIL v2-queued-turns-keep-chronological-order-during-streaming:",
          err instanceof Error ? err.message : String(err)
        )
      } finally {
        await ctx.close()
      }
    }
  } finally {
    await browser.close()
  }
  if (failed > 0) process.exit(1)
}
