#!/usr/bin/env bun
/** WebKit geometry checks against the running simulator's production drawers.
 * Start `bun run simulator --host 127.0.0.1 --port 3010`, or set SIMULATOR_URL.
 * This is browser geometry coverage, not proof of a physical Apple cutout.
 */
import assert from "node:assert/strict"
import { type Page, webkit } from "playwright"
import type { FeedbackReviewState } from "../../src/simulator/feedbackReview"

if (process.env.NOTIFICATION_BASELINE || process.env.NOTIFICATION_BASELINE_REF)
  throw new Error(
    "Synthetic notification baselines have been retired. Start the current simulator and set SIMULATOR_URL; review docs/design/notification-catalog/audit-live.html for actual production surfaces."
  )

const origin = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3010/"
const url = new URL(origin)
url.search = new URLSearchParams({
  snapshot: "chat",
  snapshotTheme: "light",
  feedback: "update-ready",
}).toString()
const simulatorRequired = `A running Ditto simulator is required at ${origin}. Start bun run simulator --host 127.0.0.1 --port 3010, or set SIMULATOR_URL to its address.`
try {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
} catch (error) {
  throw new Error(simulatorRequired, { cause: error })
}

const settleLayout = async (page: Page): Promise<void> => {
  await page.evaluate(async () => {
    const drawer = document.querySelector(".v2-top-drawer-peek")
    if (!drawer) throw new Error("The production drawer did not render")
    void drawer.getBoundingClientRect()
    await Promise.all(
      drawer
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished.catch(() => {}))
    )
  })
}

const states: FeedbackReviewState[] = [
  "receipt",
  "card-receipt",
  "error",
  "update-ready",
  "update-required",
]
const browser = await webkit.launch({ headless: true })
try {
  for (const width of [320, 390, 768]) {
    const page = await browser.newPage({
      viewport: { width, height: 844 },
      hasTouch: true,
      reducedMotion: "reduce",
    })
    try {
      await page.goto(url.href, { waitUntil: "domcontentloaded" })
      try {
        await page.waitForFunction(
          () =>
            !!document.getElementById("main-content") &&
            window.__dittoFeedbackReview?.snapshot().caseId ===
              "update-ready" &&
            window.__dittoFeedbackReview.snapshot().ready
        )
      } catch (error) {
        throw new Error(
          `${simulatorRequired} The real app/review API did not become ready.`,
          { cause: error }
        )
      }
      for (const state of states) {
        const ready = await page.evaluate(async (name) => {
          const review = window.__dittoFeedbackReview!
          review.show(name, { duration: 60_000 })
          await review.whenReady()
          return review.snapshot()
        }, state)
        assert(
          ready.ready && !ready.preparationError,
          `${state}: ${ready.preparationError ?? "fixture not ready"}`
        )
        const drawer = page.locator("#v2-top-drawer-root .v2-top-drawer-peek")
        await drawer.waitFor({ state: "visible" })
        await settleLayout(page)
        const geometry = await drawer.evaluate((node) => {
          const box = (element: Element) => {
            const rect = element.getBoundingClientRect()
            return {
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
              width: rect.width,
              height: rect.height,
            }
          }
          const header = document.querySelector(".v2-shell-header")
          if (!header) throw new Error("The actual app header is missing")
          const close = node.querySelector(".v2-top-drawer-dismiss")
          const actions = [
            ...node.querySelectorAll(".v2-top-drawer-feedback-actions button"),
          ]
            .filter((element) => element.getClientRects().length > 0)
            .map(box)
          return {
            drawer: box(node),
            header: box(header),
            attached: node.parentElement?.dataset.attached,
            close: close ? box(close) : null,
            actions,
            legacyCount: document.querySelectorAll(
              ".v2-card-receipt-list, .v2-island-notification, [data-sonner-toaster]"
            ).length,
          }
        })
        const label = `${width}px ${state}`
        assert.equal(
          geometry.attached,
          "true",
          `${label}: drawer must attach to the real header`
        )
        assert(
          geometry.drawer.left >= -1 && geometry.drawer.right <= width + 1,
          `${label}: drawer must fit the viewport`
        )
        assert(
          Math.abs(geometry.drawer.top - (geometry.header.bottom - 1)) < 1,
          `${label}: drawer must meet the header`
        )
        assert(
          Math.abs(geometry.drawer.left - geometry.header.left) < 1 &&
            Math.abs(geometry.drawer.right - geometry.header.right) < 1,
          `${label}: drawer must share header bounds`
        )
        assert.equal(
          geometry.legacyCount,
          0,
          `${label}: retired renderers must be absent`
        )
        if (state === "error" || state === "update-ready") {
          assert(
            geometry.close &&
              geometry.close.width >= 44 &&
              geometry.close.height >= 44,
            `${label}: dismissal must have a 44px target`
          )
          assert(
            geometry.close.left >= geometry.drawer.left &&
              geometry.close.right <= geometry.drawer.right,
            `${label}: dismissal must remain inside the drawer`
          )
        } else {
          assert.equal(
            geometry.close,
            null,
            `${label}: receipts and required updates must not have a close control`
          )
        }
        if (state === "update-required")
          assert.equal(
            geometry.actions.length,
            1,
            `${label}: required update must have only its update action`
          )
        for (const action of geometry.actions) {
          assert(
            action.width >= 44 && action.height >= 44,
            `${label}: actions must have 44px targets`
          )
          assert(
            action.left >= geometry.drawer.left &&
              action.right <= geometry.drawer.right,
            `${label}: actions must stay inside the drawer`
          )
        }
        if (width <= 390 && geometry.actions.length) {
          const left = Math.min(
            ...geometry.actions.map((action) => action.left)
          )
          const right = Math.max(
            ...geometry.actions.map((action) => action.right)
          )
          assert(
            Math.abs(
              (left + right) / 2 -
                (geometry.drawer.left + geometry.drawer.right) / 2
            ) < 1,
            `${label}: mobile actions must be centered`
          )
        }
        console.log(`PASS ${label}: production drawer geometry`)
      }
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
