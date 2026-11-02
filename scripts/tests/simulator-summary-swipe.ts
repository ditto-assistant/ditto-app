#!/usr/bin/env bun
/** Real touch-input regression for the summary drawer. Requires simulator :3001. */
import { type CDPSession, chromium } from "playwright"
import { SIMULATOR_USER_ID } from "../../src/simulator/simulatorConfig"

const browser = await chromium.launch({ headless: true })
const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const fixtures = [3, 2, 1].map((id) => ({
  id,
  createdAt: `2026-09-22T12:0${id}:00Z`,
  foldedPairs: 10,
  anchorPairID: `sim-long-${id * 10}`,
  anchorTimestamp: `2025-01-01T12:${id * 10}:00Z`,
  compactedState: {
    currentObjective: `Summary ${id}: review the plan`,
    knowledgeDiff: "Keep all the earlier decisions available.",
    activeConstraints: "Stay within the agreed budget.",
    summary:
      "A long summary must remain vertically scrollable without changing the selected pass. ".repeat(
        35
      ),
  },
}))

async function drag(
  cdp: CDPSession,
  x: number,
  y: number,
  dx: number,
  dy: number,
  beforeRelease?: () => Promise<void>
) {
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  })
  for (let step = 1; step <= 8; step++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + (dx * step) / 8, y: y + (dy * step) / 8 }],
    })
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  await beforeRelease?.()
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  })
}

try {
  for (const width of [320, 390, 768]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      hasTouch: true,
      isMobile: true,
      reducedMotion: width === 768 ? "reduce" : "no-preference",
    })
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    console.log(`Checking ${width}px summary drawer`)
    await page.addInitScript(
      (theme) => {
        localStorage.setItem(
          "ditto-simulator-email",
          "summary-swipe@heyditto.ai"
        )
        localStorage.setItem("ditto-ui-theme", theme)
      },
      width === 768 ? "dark" : "light"
    )
    await page.goto(url, { waitUntil: "commit" })
    await page.waitForFunction(
      () =>
        !!window.__dittoSimulator && !!document.querySelector("#main-content")
    )
    for (let attempt = 0; attempt < 4; attempt++) {
      if (!(await page.locator('[data-slot="dialog-overlay"]').count())) break
      await page.keyboard.press("Escape")
      await page.waitForTimeout(150)
    }
    await page.evaluate(() =>
      window.__dittoSimulator!.openThread("sim-history-long")
    )
    console.log("Opened simulator thread")
    await page.evaluate(
      ({ items, userID }) => {
        window.__dittoSimulator!.setEndpointOverride(
          "/api/v5/threads/sim-history-long/compactions",
          { status: 200, body: { threadID: "sim-history-long", items } }
        )
        const latest = items[0]!
        window.__dittoSimulator!.emitChatFrame({
          type: "compaction.status",
          topic: `user:${userID}`,
          graphID: "",
          threadID: "sim-history-long",
          agentID: "sim-history-long",
          status: "completed",
          data: {
            sessionID: "sim-history-long",
            status: "completed",
            compactionID: latest.id,
            lastCompactedAt: latest.createdAt,
            foldedPairs: latest.foldedPairs,
            anchorPairID: latest.anchorPairID,
            anchorTimestamp: latest.anchorTimestamp,
            compactedState: latest.compactedState,
          },
        })
      },
      { items: fixtures, userID: SIMULATOR_USER_ID }
    )
    const trigger = page.locator(
      '[data-testid="compaction-drawer-trigger"]:visible'
    )
    await trigger.waitFor({ state: "visible" })
    await trigger.tap()
    const dialog = page.getByTestId("compaction-summary-drawer")
    const body = page.getByTestId("compaction-summary-body")
    const counter = page.getByTestId("compaction-index")
    await dialog.waitFor()
    const assertPage = async (n: number) => {
      console.log(`Expecting summary ${n}: ${await counter.textContent()}`)
      await page.waitForFunction(
        (expected) =>
          document
            .querySelector('[data-testid="compaction-index"]')
            ?.textContent?.includes(expected),
        `Compaction ${n} of 3`
      )
    }
    await assertPage(3)
    // Wait for the attached footer expansion before capturing touch coordinates.
    await page.waitForTimeout(350)
    const cdp = await context.newCDPSession(page)
    const box = await body.evaluate((node) => {
      const rect = node.getBoundingClientRect()
      let top = rect.top
      let bottom = rect.bottom
      for (
        let parent = node.parentElement;
        parent;
        parent = parent.parentElement
      ) {
        const style = getComputedStyle(parent)
        if (["auto", "scroll", "hidden", "clip"].includes(style.overflowY)) {
          const clip = parent.getBoundingClientRect()
          top = Math.max(top, clip.top)
          bottom = Math.min(bottom, clip.bottom)
        }
      }
      return {
        x: rect.left,
        width: rect.width,
        top,
        bottom,
        fullTop: rect.top,
        fullHeight: rect.height,
      }
    })
    if (box.bottom - box.top < 20)
      throw new Error(
        `Summary has no visible touch area: ${JSON.stringify(box)}`
      )
    const x = box.x + box.width / 2
    const y = box.top + (box.bottom - box.top) / 2
    const hitsBody = await page.evaluate(
      ({ x, y }) =>
        document
          .querySelector('[data-testid="compaction-summary-body"]')
          ?.contains(document.elementFromPoint(x, y)),
      { x, y }
    )
    if (!hitsBody)
      throw new Error(
        `Summary touch coordinates hit another control: ${JSON.stringify(box)}`
      )
    await drag(cdp, x, y, 95, 0, async () => {
      const track = page.getByTestId("compaction-summary-track")
      const translation = await track.evaluate(
        (el) => new DOMMatrix(getComputedStyle(el).transform).m41
      )
      const expected = width === 768 ? 0 : 95
      if (Math.abs(translation - expected) > 2)
        throw new Error(
          `Finger tracking: expected ${expected}px, saw ${translation}px`
        )
      if (width !== 768) {
        const adjacent = page.getByTestId("compaction-summary-neighbor")
        if (!(await adjacent.textContent())?.includes("Summary 2"))
          throw new Error("Missing adjacent summary preview")
        await page.screenshot({
          path: `/private/tmp/ditto-summary-drag-${width}.png`,
        })
      }
      await assertPage(3) // The selected page changes on release, not during drag.
    })
    await assertPage(2)
    await drag(cdp, x, y, 95, 0)
    await assertPage(1)
    await drag(cdp, x, y, 95, 0)
    await assertPage(1)
    await drag(cdp, x, y, -95, 0)
    await assertPage(2)
    await drag(cdp, x, y, 0, -85)
    await assertPage(2)
    if ((await body.evaluate((el) => el.scrollTop)) < 20)
      throw new Error("Vertical touch did not scroll the summary")
    // Let native inertial scrolling finish before beginning a new gesture.
    await page.waitForTimeout(700)
    await drag(cdp, x, y, -95, 0)
    await assertPage(3)
    if ((await body.evaluate((el) => el.scrollTop)) !== 0)
      throw new Error("New summary did not reset to its top")
    const close = dialog.getByRole("button", { name: "Close", exact: true })
    const geometry = await close.evaluate((el) => {
      const button = el.getBoundingClientRect()
      const modal = el
        .closest('[data-testid="compaction-summary-drawer"]')!
        .getBoundingClientRect()
      const title = el
        .parentElement!.querySelector("h2")!
        .getBoundingClientRect()
      return {
        width: button.width,
        height: button.height,
        top: button.top - modal.top,
        right: modal.right - button.right,
        overlaps: title.right > button.left && title.top < button.bottom,
      }
    })
    if (
      geometry.width < 44 ||
      geometry.height < 44 ||
      geometry.top > 16 ||
      geometry.right > 16 ||
      geometry.overlaps
    )
      throw new Error(`Bad close geometry: ${JSON.stringify(geometry)}`)
    await page.screenshot({
      path: `/private/tmp/ditto-summary-swipe-${width}.png`,
    })
    await close.tap()
    await dialog.waitFor({ state: "hidden" })
    console.log(
      `PASS ${width}px: bidirectional swipes, bounds, vertical scroll, scroll reset, close ${JSON.stringify(geometry)}, counter=${await counter.count()}`
    )
    await context.close()
  }
} finally {
  await browser.close()
}
