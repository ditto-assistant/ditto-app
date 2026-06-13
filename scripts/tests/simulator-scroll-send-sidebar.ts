#!/usr/bin/env bun
/**
 * Simulator scroll regression scenarios. Requires:
 *   bun run simulator --host 127.0.0.1 --port 3001
 */
import { chromium, type Page } from "playwright"

type ScrollReading =
  | {
      scrollTop: number
      maxScroll: number
      distanceFromBottom: number
      fractionFromTop: number
      wasAtBottom: boolean
      wasAtTop: boolean
      anchor?: {
        messageId: string
        offsetTop: number
      }
      visibleMessageIds: string[]
      visibleNodeSerials: Array<{
        messageId: string
        nodeSerial: number
      }>
    }
  | { error: "no_scroll_view" }

type GoodScrollReading = Exclude<ScrollReading, { error: "no_scroll_view" }>

const isGoodReading = (reading: ScrollReading): reading is GoodScrollReading =>
  !("error" in reading)

async function readScroll(page: Page, label: string) {
  const reading = await page.evaluate(() => {
    return (
      window.__dittoReadChatScroll?.() ?? {
        error: "no_scroll_view" as const,
      }
    )
  })
  if (!isGoodReading(reading)) {
    throw new Error(`${label}: missing .messages-scroll-view`)
  }
  return reading
}

async function setScrollFraction(page: Page, fractionFromTop: number) {
  const reading = await page.evaluate((fraction) => {
    return (
      window.__dittoSetChatScrollFraction?.(fraction) ?? {
        error: "no_scroll_view" as const,
      }
    )
  }, fractionFromTop)
  if (!isGoodReading(reading)) {
    throw new Error(
      `setScrollFraction(${fractionFromTop}): missing scroll view`
    )
  }
  return reading
}

async function waitForScrollableFeed(page: Page) {
  await page.waitForFunction(
    () => {
      const reading = window.__dittoReadChatScroll?.()
      return (
        !!reading &&
        !("error" in reading) &&
        reading.maxScroll > 300 &&
        reading.visibleMessageIds.length > 0
      )
    },
    undefined,
    { timeout: 45_000 }
  )
}

function assertNotTopReset(
  label: string,
  before: GoodScrollReading,
  after: GoodScrollReading
) {
  if (
    before.fractionFromTop > 0.12 &&
    after.maxScroll > 300 &&
    after.fractionFromTop < 0.08
  ) {
    throw new Error(
      `${label}: scroll snapped near top (${before.fractionFromTop.toFixed(
        3
      )} -> ${after.fractionFromTop.toFixed(3)})`
    )
  }
}

function assertAnchorPreserved(
  label: string,
  before: GoodScrollReading,
  after: GoodScrollReading,
  maxOffsetDelta = 140
) {
  assertNotTopReset(label, before, after)
  if (!before.anchor || !after.anchor) return
  if (before.anchor.messageId !== after.anchor.messageId) return

  const offsetDelta = Math.abs(before.anchor.offsetTop - after.anchor.offsetTop)
  if (offsetDelta > maxOffsetDelta) {
    throw new Error(
      `${label}: anchor ${before.anchor.messageId} moved ${offsetDelta.toFixed(
        1
      )}px`
    )
  }
}

function assertSharedVisibleNodesRetained(
  label: string,
  before: GoodScrollReading,
  after: GoodScrollReading
) {
  const beforeSerials = new Map(
    before.visibleNodeSerials.map((entry) => [
      entry.messageId,
      entry.nodeSerial,
    ])
  )
  const recreated = after.visibleNodeSerials.filter((entry) => {
    const beforeSerial = beforeSerials.get(entry.messageId)
    return beforeSerial !== undefined && beforeSerial !== entry.nodeSerial
  })

  if (recreated.length > 0) {
    throw new Error(
      `${label}: visible message DOM nodes were recreated: ${recreated
        .map((entry) => entry.messageId)
        .join(", ")}`
    )
  }
}

function assertScrollExtentStable(
  label: string,
  before: GoodScrollReading,
  after: GoodScrollReading,
  maxDelta = 2
) {
  const delta = Math.abs(before.maxScroll - after.maxScroll)
  if (delta > maxDelta) {
    throw new Error(
      `${label}: scroll extent changed by ${delta.toFixed(
        1
      )}px while delayed images loaded`
    )
  }
}

function assertImageFrameHeightsStable(
  label: string,
  before: number[],
  after: number[],
  maxDelta = 1
) {
  if (before.length === 0) {
    throw new Error(`${label}: no chat image frames were rendered`)
  }
  if (before.length !== after.length) {
    throw new Error(
      `${label}: image frame count changed ${before.length} -> ${after.length}`
    )
  }
  before.forEach((height, index) => {
    const delta = Math.abs(height - after[index]!)
    if (delta > maxDelta) {
      throw new Error(
        `${label}: image frame ${index} height changed by ${delta.toFixed(1)}px`
      )
    }
  })
}

async function readImageFrameHeights(page: Page) {
  return await page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>("[data-chat-image-frame]")
    )
      .map((node) => node.getBoundingClientRect().height)
      .filter((height) => height > 0)
  )
}

async function installSlowImageGate(page: Page) {
  let released = false
  let releaseGate!: () => void
  const gate = new Promise<void>((resolve) => {
    releaseGate = resolve
  })
  let pendingCount = 0

  await page.route("**/assets/simulator/slow-*", async (route) => {
    pendingCount += 1
    if (!released) {
      await gate
    }
    try {
      await route.continue()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (
        !message.includes("Target page, context or browser has been closed")
      ) {
        throw error
      }
    }
  })

  return {
    pendingCount: () => pendingCount,
    releaseAll: () => {
      if (released) return
      released = true
      releaseGate()
    },
  }
}

async function waitForPendingSlowImages(
  page: Page,
  slowImages: { pendingCount: () => number },
  minCount: number
) {
  const startedAt = Date.now()
  while (slowImages.pendingCount() < minCount) {
    if (Date.now() - startedAt > 15_000) {
      throw new Error(
        `Timed out waiting for ${minCount} delayed image requests; saw ${slowImages.pendingCount()}`
      )
    }
    await page.waitForTimeout(50)
  }
}

async function waitForCompletedSlowImages(page: Page, minCount: number) {
  await page.waitForFunction(
    (expected) => {
      const images = Array.from(
        document.querySelectorAll<HTMLImageElement>(
          'img[src*="/assets/simulator/slow-"]'
        )
      )
      const loaded = images.filter(
        (image) => image.complete && image.naturalWidth > 0
      )
      return loaded.length >= expected
    },
    minCount,
    { timeout: 45_000 }
  )
}

async function main() {
  const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({
    viewport: { width: 1600, height: 900 },
  })
  const slowImages = await installSlowImageGate(page)
  page.on("console", (message) => {
    if (message.type() === "error") {
      console.error(`[browser console] ${message.text()}`)
    }
  })
  page.on("pageerror", (error) => {
    console.error(`[browser pageerror] ${error.message}`)
  })
  const results: Record<string, unknown> = {}

  try {
    const { version: appVersion } = await import("../../package.json")
    await page.addInitScript((dismissedVersion: string) => {
      localStorage.setItem(
        "whats-new-dismissed-versions",
        JSON.stringify([dismissedVersion])
      )
      localStorage.removeItem("show-whats-new-version")
    }, appVersion)
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 })
    await page.waitForFunction(
      () => !!window.__dittoSimulator && !!window.__dittoReadChatScroll,
      undefined,
      { timeout: 45_000 }
    )
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const tosDialog = page.getByRole("alertdialog").filter({
        hasText: "Terms of Service",
      })
      if (await tosDialog.count()) {
        await page.evaluate(() => {
          document
            .querySelectorAll(
              '[role="alertdialog"], [data-slot="dialog-overlay"]'
            )
            .forEach((node) => node.remove())
          document
            .querySelectorAll('[aria-hidden="true"]')
            .forEach((node) => node.removeAttribute("aria-hidden"))
          document.body.style.pointerEvents = ""
        })
        await page.waitForTimeout(400)
        continue
      }
      if ((await page.locator('[data-slot="dialog-overlay"]').count()) === 0) {
        break
      }
      const closeButton = page.getByRole("button", { name: "Close" })
      if (await closeButton.count()) {
        await closeButton
          .first()
          .click({ force: true, timeout: 2_000 })
          .catch(() => {})
      } else {
        await page.keyboard.press("Escape")
      }
      await page.waitForTimeout(250)
    }
    const remainingOverlays = await page
      .locator('[data-slot="dialog-overlay"]')
      .count()
    if (remainingOverlays > 0) {
      throw new Error(
        `Blocking overlay still present after dismissal attempts (${remainingOverlays} remaining)`
      )
    }
    await page.evaluate(() => {
      window.__dittoSimulatorStreamConfig = {
        paragraphs: 4,
        chunkMs: 5,
      }
    })

    await page.evaluate(() => {
      window.__dittoSimulator!.openThread("sim-history-long")
    })
    await page.locator('[data-message-id="sim-long-40"]').waitFor({
      state: "attached",
      timeout: 45_000,
    })
    await waitForScrollableFeed(page)

    const beforeInvalidate = await setScrollFraction(page, 0.45)
    await page.evaluate(async () => {
      await window.__dittoSimulator!.invalidateConversations()
    })
    await page.waitForTimeout(800)
    const afterInvalidate = await readScroll(page, "after invalidate")
    assertAnchorPreserved(
      "same-thread conversation invalidation",
      beforeInvalidate,
      afterInvalidate
    )
    assertSharedVisibleNodesRetained(
      "same-thread conversation invalidation",
      beforeInvalidate,
      afterInvalidate
    )
    results.invalidate = { beforeInvalidate, afterInvalidate }

    const beforeReset = await setScrollFraction(page, 0.55)
    await page.evaluate(async () => {
      await window.__dittoSimulator!.resetConversations()
    })
    await page.locator('[data-message-id="sim-long-40"]').waitFor({
      state: "attached",
      timeout: 45_000,
    })
    await page.waitForTimeout(1000)
    const afterReset = await readScroll(page, "after reset")
    assertAnchorPreserved("same-thread query reset", beforeReset, afterReset)
    assertSharedVisibleNodesRetained(
      "same-thread query reset",
      beforeReset,
      afterReset
    )
    results.reset = { beforeReset, afterReset }

    await page.evaluate(() => {
      window.__dittoSimulator!.openThread("sim-images-gallery")
    })
    await page.locator('[data-message-id="sim-image-gallery-8"]').waitFor({
      state: "attached",
      timeout: 45_000,
    })
    await waitForScrollableFeed(page)
    await waitForPendingSlowImages(page, slowImages, 2)
    const beforeImageThreadSwitch = await setScrollFraction(page, 0.42)

    await page.evaluate(() => {
      window.__dittoSimulator!.openThread("sim-history-long")
    })
    await page.locator('[data-message-id="sim-long-40"]').waitFor({
      state: "attached",
      timeout: 45_000,
    })
    await waitForScrollableFeed(page)

    await page.evaluate(() => {
      window.__dittoSimulator!.openThread("sim-images-gallery")
    })
    await page.locator('[data-message-id="sim-image-gallery-8"]').waitFor({
      state: "attached",
      timeout: 45_000,
    })
    await waitForScrollableFeed(page)
    const beforeSlowImages = await readScroll(page, "before slow images")
    const frameHeightsBeforeImages = await readImageFrameHeights(page)

    slowImages.releaseAll()
    await waitForCompletedSlowImages(page, 2)
    await page.waitForTimeout(500)

    const afterSlowImages = await readScroll(page, "after slow images")
    const frameHeightsAfterImages = await readImageFrameHeights(page)
    assertAnchorPreserved(
      "thread switch with pending image attachments",
      beforeImageThreadSwitch,
      beforeSlowImages
    )
    assertScrollExtentStable(
      "slow image attachment load",
      beforeSlowImages,
      afterSlowImages
    )
    assertImageFrameHeightsStable(
      "slow image attachment load",
      frameHeightsBeforeImages,
      frameHeightsAfterImages
    )
    assertAnchorPreserved(
      "slow image attachment load",
      beforeSlowImages,
      afterSlowImages,
      4
    )
    results.slowImages = {
      beforeImageThreadSwitch,
      beforeSlowImages,
      afterSlowImages,
      frameHeightsBeforeImages,
      frameHeightsAfterImages,
      delayedRequests: slowImages.pendingCount(),
    }

    await page.evaluate(() => {
      window.__dittoSimulator!.openThread("sim-history-long")
    })
    await page.locator('[data-message-id="sim-long-40"]').waitFor({
      state: "attached",
      timeout: 45_000,
    })
    await waitForScrollableFeed(page)

    const beforePagination = await page.evaluate(() => {
      return (
        window.__dittoSetChatScrollTop?.(24) ?? {
          error: "no_scroll_view" as const,
        }
      )
    })
    if (!isGoodReading(beforePagination)) {
      throw new Error("pagination setup: missing scroll view")
    }
    await page.evaluate(() => {
      const button = document.querySelector<HTMLButtonElement>(
        'button[aria-label="Load older messages"]'
      )
      if (!button) throw new Error("Load older messages button missing")
      if (button.disabled) {
        throw new Error("Load older messages button is disabled")
      }
      window.__dittoSetChatScrollTop?.(0)
      button.click()
    })
    await page.locator('[data-message-id="sim-long-35"]').waitFor({
      state: "attached",
      timeout: 45_000,
    })
    await page.waitForTimeout(800)
    const afterPagination = await readScroll(page, "after pagination")
    assertAnchorPreserved(
      "load older messages pagination",
      beforePagination,
      afterPagination
    )
    results.pagination = { beforePagination, afterPagination }

    const atBottomBeforeSend = await setScrollFraction(page, 1)
    const textarea = page.getByPlaceholder("Message Ditto")
    await textarea.waitFor({ state: "visible", timeout: 45_000 })
    await textarea.fill(
      "Simulator scroll regression: stream, refetch, and open Files."
    )
    await page.locator('button[aria-label="Send message"]').click()
    await page.getByText(/Simulator streamed response paragraph 2/).waitFor({
      state: "visible",
      timeout: 45_000,
    })

    const beforeStreamRefetch = await readScroll(page, "before stream refetch")
    await page.evaluate(async () => {
      await window.__dittoSimulator!.invalidateConversations()
    })
    await page.waitForTimeout(800)
    const afterStreamRefetch = await readScroll(page, "after stream refetch")
    assertNotTopReset(
      "streaming conversation invalidation",
      beforeStreamRefetch,
      afterStreamRefetch
    )

    await page.evaluate(() => {
      window.__dittoSimulator!.openFilesPreview()
    })
    await page.waitForTimeout(1200)
    const afterFilesPreview = await readScroll(page, "after files preview")
    assertNotTopReset(
      "streaming Files sidebar open",
      beforeStreamRefetch,
      afterFilesPreview
    )

    await page.getByText(/Simulator streamed response paragraph 4/).waitFor({
      state: "visible",
      timeout: 45_000,
    })
    await page.waitForTimeout(800)
    const afterFinalize = await readScroll(page, "after finalize")
    assertNotTopReset("stream finalization", atBottomBeforeSend, afterFinalize)
    results.streaming = {
      atBottomBeforeSend,
      beforeStreamRefetch,
      afterStreamRefetch,
      afterFilesPreview,
      afterFinalize,
    }

    console.log(JSON.stringify(results, null, 2))
    console.log("PASS: simulator scroll scenarios did not snap to top.")
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
