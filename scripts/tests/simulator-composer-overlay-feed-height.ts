import type { Page } from "playwright"
import { SIMULATOR_USER_ID } from "../../src/simulator/simulatorConfig"

/**
 * DITTO-2108: the model drawer, the model picker and the conversation summary
 * are overlays above the composer, so opening any of them must leave the
 * feed's height (`.messages-scroll-view` clientHeight) exactly as it was.
 * The Pixel capture that motivated this saw 147 -> 88 -> 52 -> 0 px.
 *
 * Each panel is sampled before it opens, while it is open and after it
 * closes. The context row (the chips a focus reveals) is asserted too: since
 * the owner's decision of 2026-11-01 it is an overlay over the bottom of the
 * feed, so a focus no longer shrinks the feed (Stage 1 measured 792 -> 724).
 * While it is shown the latest row must still end above it: the list
 * reserves the room in its own padding, not in the scroller's height.
 *
 * DITTO-2180 moved the chips into the composer's action line, so the context
 * stage now only proves a focus changes nothing; a growing draft is the stage
 * that lifts the composer over the feed, and it must keep the feed's height.
 */
type Sample = {
  feed: number
  layout: string | null
  flow: string | null
  /** Top of the visible context deck, or null when none is shown. */
  deckTop: number | null
  /** Bottom of the latest message row on screen. */
  lastRowBottom: number | null
  /** Top of the command region (the composer's top edge). */
  composerTop: number | null
}
type Stages = { before: Sample; open: Sample; after: Sample }

const SETTLE_MS = 400

const GROWING_DRAFT = [
  "Can you help me plan a trip to Lisbon next spring? I want to see the old town, eat well, and take a day trip to Sintra.",
  "Budget is moderate.",
  "Two adults.",
  "Five nights.",
  "We like walking, museums and seafood.",
].join("\n")

const sample = (page: Page): Promise<Sample> =>
  page.evaluate(() => {
    const form = document.querySelector(".composer-form-body")
    const deck = form?.querySelector<HTMLElement>(".composer-context-deck")
    const deckShown = !!deck && getComputedStyle(deck).visibility === "visible"
    const rows = document.querySelectorAll<HTMLElement>(
      ".messages-scroll-view .message-pair"
    )
    const last = rows[rows.length - 1]
    const region = document.querySelector<HTMLElement>(".mobile-command-region")
    return {
      feed:
        document.querySelector<HTMLElement>(".messages-scroll-view")
          ?.clientHeight ?? -1,
      layout: form?.getAttribute("data-v2-composer-layout") ?? null,
      flow: form?.getAttribute("data-v2-composer-flow") ?? null,
      deckTop: deckShown ? deck!.getBoundingClientRect().top : null,
      lastRowBottom: last ? last.getBoundingClientRect().bottom : null,
      composerTop: region ? region.getBoundingClientRect().top : null,
    }
  })

const settled = async (page: Page) => {
  await page.waitForTimeout(SETTLE_MS)
  return sample(page)
}

const seedCompaction = (page: Page) =>
  page.evaluate((userID) => {
    const items = [
      {
        id: 911,
        createdAt: "2026-10-13T12:03:00Z",
        foldedPairs: 10,
        anchorPairID: "sim-long-30",
        anchorTimestamp: "2025-01-01T12:30:00Z",
        compactedState: {
          currentObjective: "Keep the feed's height while the summary is open",
          knowledgeDiff: "The summary is an overlay above the composer.",
          activeConstraints: "Do not resize the transcript.",
          summary:
            "A summary long enough to scroll inside its overlay. ".repeat(30),
        },
      },
    ]
    window.__dittoSimulator!.setEndpointOverride(
      "/api/v5/threads/sim-history-long/compactions",
      {
        status: 200,
        method: "GET",
        body: { threadID: "sim-history-long", items },
      }
    )
    const latest = items[0]!
    window.__dittoSimulator!.emitChatFrame({
      type: "compaction.status",
      topic: `user:${userID}`,
      graphID: "",
      eventID: "overlay-feed-height-compaction",
      threadID: "sim-history-long",
      agentID: "sim-history-long",
      status: "completed",
      createdAt: latest.createdAt,
      data: {
        sessionID: "sim-history-long",
        status: "completed",
        compactionID: latest.id,
        foldedPairs: latest.foldedPairs,
        anchorPairID: latest.anchorPairID,
        anchorTimestamp: latest.anchorTimestamp,
        lastCompactedAt: latest.createdAt,
        compactedState: latest.compactedState,
      },
    })
  }, SIMULATOR_USER_ID)

export async function runComposerOverlayFeedHeight(
  page: Page,
  viewportId: string
) {
  if (viewportId === "desktop")
    return { skipped: "desktop overlays were already outside the layout" }
  page.setDefaultTimeout(15_000)
  const viewport = page.viewportSize()
  const composer = page.getByTestId("chat-composer-textarea")
  const chip = page.locator(".composer-context-panel .composer-model-chip")
  const drawer = page.getByRole("menu", { name: "Model context options" })
  const picker = page.locator(".composer-model-picker-panel")
  const results: Record<string, Stages> = {}

  // Context row: the chips a focus reveals.
  await composer.blur()
  const contextBefore = await settled(page)
  await composer.focus()
  const contextOpen = await settled(page)
  await composer.blur()
  const contextAfter = await settled(page)
  results.contextRow = {
    before: contextBefore,
    open: contextOpen,
    after: contextAfter,
  }

  // Model drawer, opened from the model chip.
  await composer.focus()
  const modelBefore = await settled(page)
  await chip.tap()
  await drawer.waitFor({ state: "visible" })
  const modelOpen = await settled(page)
  await page.keyboard.press("Escape")
  await drawer.waitFor({ state: "hidden" })
  await composer.focus()
  const modelAfter = await settled(page)
  results.modelDrawer = {
    before: modelBefore,
    open: modelOpen,
    after: modelAfter,
  }

  // Full model picker, reached through the drawer's Choose model row.
  const pickerBefore = await settled(page)
  await chip.tap()
  await drawer.waitFor({ state: "visible" })
  await drawer.getByRole("menuitem", { name: /^Choose model/ }).tap()
  await picker.waitFor({ state: "visible" })
  await picker.getByPlaceholder("Search models", { exact: true }).waitFor()
  const pickerOpen = await settled(page)
  await page.keyboard.press("Escape")
  await picker.waitFor({ state: "hidden" })
  await composer.focus()
  const pickerAfter = await settled(page)
  results.modelPicker = {
    before: pickerBefore,
    open: pickerOpen,
    after: pickerAfter,
  }

  // Conversation summary, opened from the summary chip on the context row.
  await seedCompaction(page)
  const trigger = page.locator(
    '[data-testid="compaction-drawer-trigger"]:visible'
  )
  await trigger.waitFor({ state: "visible" })
  await composer.focus()
  // Exercise the crowded combination: memory, summary and an unusually long
  // unbreakable model label beside the fixed add and send controls.
  const originalViewport = page.viewportSize()!
  const originalModelLabel = await page
    .locator(".composer-model-name")
    .textContent()
  await page.locator(".composer-model-name").evaluate((node) => {
    node.textContent = "AnExceptionallyLongUnbreakableModelNameForTestingLayout"
  })
  const crowded: unknown[] = []
  const summaryChip = page.locator(
    ".composer-context-panel .composer-summary-chip"
  )
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: originalViewport.height })
    for (const withSummary of [true, false]) {
      await summaryChip.evaluate((node, show) => {
        ;(node as HTMLElement).style.display = show ? "" : "none"
      }, withSummary)
      const boxes = await page.evaluate((showSummary) => {
        const compact =
          document
            .querySelector(".composer-form-body")
            ?.getAttribute("data-compact-mobile") === "true"
        const selectors = [
          ".composer-form-body",
          ".composer-plus-slot",
          ...(!compact
            ? [".composer-context-panel .composer-recall-chip"]
            : []),
          ".composer-context-panel .composer-model-chip",
          ...(showSummary
            ? [".composer-context-panel .composer-summary-chip"]
            : []),
          ...(compact ? [".composer-dictation-button"] : []),
          ".composer-send-slot",
        ]
        return selectors.map((selector) => {
          const node = document.querySelector<HTMLElement>(selector)
          if (!node || getComputedStyle(node).visibility !== "visible")
            return null
          const r = node.getBoundingClientRect()
          return {
            x: r.x,
            y: r.y,
            right: r.right,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
          }
        })
      }, withSummary)
      crowded.push({ width, withSummary, boxes })
      const [card, ...controls] = boxes
      if (
        !card ||
        controls.some(
          (control) => !control || !control.width || !control.height
        )
      )
        throw new Error(
          `Crowded composer fixture missing a visible control: ${JSON.stringify({ width, withSummary, boxes })}`
        )
      for (const [i, control] of controls.entries()) {
        if (
          !control ||
          control.x < card.x - 1 ||
          control.right > card.right + 1 ||
          Math.abs(control.y - controls[0]!.y) > 2 ||
          (i > 0 && control.x < controls[i - 1]!.right - 1)
        )
          throw new Error(
            `Crowded composer controls wrap, overlap or overflow: ${JSON.stringify({ width, withSummary, boxes })}`
          )
      }
      if (withSummary && width === 320) {
        if (process.env.SCROLL_HARNESS_SCREENSHOTS)
          await page.screenshot({
            path: `${process.env.SCROLL_HARNESS_SCREENSHOTS}/composer-crowded-${viewportId}.png`,
          })
        await chip.tap()
        await drawer.waitFor({ state: "visible" })
        await page.keyboard.press("Escape")
        await drawer.waitFor({ state: "hidden" })
        await trigger.tap()
        const narrowSummary = page.getByTestId("compaction-summary-drawer")
        await narrowSummary.waitFor({ state: "visible" })
        await narrowSummary
          .getByRole("button", { name: "Close", exact: true })
          .tap()
        await narrowSummary.waitFor({ state: "detached" })
      }
    }
  }
  await summaryChip.evaluate((node) => {
    ;(node as HTMLElement).style.display = ""
  })
  await page.locator(".composer-model-name").evaluate((node, text) => {
    node.textContent = text
  }, originalModelLabel)
  await page.setViewportSize(originalViewport)
  const summaryBefore = await settled(page)
  await trigger.tap()
  const summary = page.getByTestId("compaction-summary-drawer")
  await summary.waitFor({ state: "visible" })
  const summaryOpen = await settled(page)
  const summaryGeometry = await summary.evaluate((node) => {
    const header = document.querySelector(".shell-header")
    return {
      top: node.getBoundingClientRect().top,
      headerBottom: header?.getBoundingClientRect().bottom ?? 0,
    }
  })
  await summary.getByRole("button", { name: "Close", exact: true }).tap()
  await summary.waitFor({ state: "detached" })
  const summaryAfter = await settled(page)
  results.summary = {
    before: summaryBefore,
    open: summaryOpen,
    after: summaryAfter,
  }

  // DITTO-2180: a growing draft rises over the bottom of the feed. The feed
  // keeps its height and the latest row still ends above the composer.
  await composer.focus()
  const draftBefore = await settled(page)
  // The settled samples cannot see a feed that shrinks for one frame and
  // comes back; the scroll controller can, and re-anchors a held turn on it.
  // Record every size the feed's own observer reports while the draft grows.
  await page.evaluate(() => {
    const feed = document.querySelector(".messages-scroll-view")!
    const heights: number[] = []
    ;(window as unknown as { __feedHeights: number[] }).__feedHeights = heights
    new ResizeObserver(([entry]) =>
      heights.push(Math.round(entry!.contentRect.height))
    ).observe(feed)
  })
  await composer.fill(GROWING_DRAFT)
  const draftOpen = await settled(page)
  await composer.fill("")
  const draftAfter = await settled(page)
  const feedHeightsWhileTyping = await page.evaluate(
    () => (window as unknown as { __feedHeights: number[] }).__feedHeights
  )
  results.draftGrowth = {
    before: draftBefore,
    open: draftOpen,
    after: draftAfter,
  }

  const feedClientHeight = Object.fromEntries(
    Object.entries(results).map(([panel, stages]) => [
      panel,
      `${stages.before.feed} -> ${stages.open.feed} -> ${stages.after.feed}`,
    ])
  )
  const expectLayout: Record<string, string> = {
    contextRow: "context",
    modelDrawer: "model",
    modelPicker: "picker",
    summary: "summary",
    draftGrowth: "context",
  }
  const failures: string[] = []
  for (const [panel, layout] of Object.entries(expectLayout)) {
    const stages = results[panel]!
    if (stages.open.layout !== layout)
      failures.push(`${panel} did not open (layout ${stages.open.layout})`)
    else if (
      stages.before.feed < 0 ||
      stages.open.feed !== stages.before.feed ||
      stages.after.feed !== stages.before.feed
    )
      failures.push(`${panel} changed the feed's height`)
  }
  // The context row covers the bottom of the feed while it is shown; the
  // latest row must end above it (the list's reserve), not under it.
  const contextShown = results.contextRow!.open
  if (
    contextShown.deckTop !== null &&
    contextShown.lastRowBottom !== null &&
    contextShown.lastRowBottom > contextShown.deckTop + 1
  )
    failures.push(
      `the latest row ends ${Math.round(contextShown.lastRowBottom - contextShown.deckTop)}px under the context row`
    )
  const grown = results.draftGrowth!.open
  const rest = results.draftGrowth!.before
  if (
    grown.composerTop === null ||
    rest.composerTop === null ||
    grown.composerTop > rest.composerTop - 40
  )
    failures.push("the draft did not grow the composer")
  else if (
    grown.lastRowBottom !== null &&
    grown.lastRowBottom > grown.composerTop + 1
  )
    failures.push(
      `the latest row ends ${Math.round(grown.lastRowBottom - grown.composerTop)}px under the grown composer`
    )
  const resting = feedHeightsWhileTyping[0]
  if (feedHeightsWhileTyping.some((height) => height !== resting))
    failures.push(
      `the feed resized while the draft grew: ${feedHeightsWhileTyping.join(" -> ")}`
    )
  if (summaryGeometry.top < summaryGeometry.headerBottom - 1)
    failures.push("summary overlay runs under the header")
  if (failures.length)
    throw new Error(
      `${failures.join("; ")}: ${JSON.stringify({ viewport, feedClientHeight, summaryGeometry })}`
    )

  return {
    viewport,
    feedClientHeight,
    feedHeightsWhileTyping,
    stages: results,
    summaryGeometry,
    crowded,
  }
}
