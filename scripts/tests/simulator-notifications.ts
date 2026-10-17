#!/usr/bin/env bun
import { strict as assert } from "node:assert"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { chromium, type Page } from "playwright"
import type { FeedbackReviewState } from "../../src/simulator/feedbackReview"

const origin = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3004/"
const output =
  process.env.NOTIFICATION_SCREENSHOT_DIR ??
  "/private/tmp/ditto-notification-catalog"
const states: FeedbackReviewState[] = [
  "receipt",
  "loading",
  "success",
  "error",
  "warning",
  "update-ready",
  "update-required",
  "update-completed",
  "approval",
  "confirmation",
  "release-notes",
  "long-message",
  "queue",
]
const browser = await chromium.launch({ headless: true })
const evidence: unknown[] = []
const behaviorChecks: unknown[] = []
const colorChecks: unknown[] = []
await mkdir(output, { recursive: true })

declare global {
  interface Window {
    __notificationReviewProbe?: {
      main: Element | null
      focus: Element | null
      scroll: number
      removals: number
      observer: MutationObserver
    }
  }
}

async function show(
  page: Page,
  state: FeedbackReviewState,
  duration?: number
): Promise<void> {
  await page.evaluate(
    ({ name, lifetime }) =>
      window.__dittoFeedbackReview!.show(name, { duration: lifetime }),
    { name: state, lifetime: duration }
  )
  if (state === "confirmation")
    await page
      .getByRole("dialog")
      .filter({ hasText: "Delete this memory?" })
      .waitFor({ state: "visible" })
  else if (state === "release-notes")
    await page.locator(".whats-new-drawer").waitFor({ state: "visible" })
  else await page.locator(".v2-top-drawer-peek").waitFor({ state: "visible" })
  await page.waitForTimeout(220)
}

async function beginProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__notificationReviewProbe?.observer.disconnect()
    const main = document.getElementById("main-content")
    const input = document.querySelector<HTMLTextAreaElement>(
      '[data-testid="chat-composer-textarea"]'
    )
    input?.focus({ preventScroll: true })
    if (main)
      main.scrollTop = Math.min(
        120,
        Math.max(0, main.scrollHeight - main.clientHeight)
      )
    const probe = {
      main,
      focus: document.activeElement,
      scroll: main?.scrollTop ?? 0,
      removals: 0,
      observer: new MutationObserver((records) => {
        for (const record of records)
          for (const removed of record.removedNodes) {
            if (
              removed instanceof Element &&
              (removed.id === "main-content" ||
                removed.querySelector("#main-content"))
            )
              probe.removals += 1
          }
      }),
    }
    probe.observer.observe(document.getElementById("root")!, {
      childList: true,
      subtree: true,
    })
    window.__notificationReviewProbe = probe
  })
}

async function inspect(page: Page, automatic: boolean) {
  const result = await page.evaluate((keepFocus) => {
    const header = document
      .querySelector(".v2-shell-header")!
      .getBoundingClientRect()
    const drawer = document.querySelector<HTMLElement>(
      '.v2-top-drawer-peek, .v2-top-drawer-dialog[data-expanded], .whats-new-drawer, #v2-top-drawer-root [role="dialog"]'
    )
    const rect = drawer?.getBoundingClientRect()
    const peek = document.querySelector<HTMLElement>(".v2-top-drawer-peek")
    let peekSurface: {
      backgroundColor: string
      expectedSurface: string
      status: string | undefined
      palette: string | null
      mode: string | null
    } | null = null
    if (peek) {
      // Resolve the existing content-surface token in the same portal scope.
      // This probe adds no UI, stylesheets, focus changes or screenshot content.
      const reference = document.createElement("span")
      reference.hidden = true
      reference.style.backgroundColor = "var(--ditto-surface)"
      peek.parentElement!.appendChild(reference)
      peekSurface = {
        backgroundColor: getComputedStyle(peek).backgroundColor,
        expectedSurface: getComputedStyle(reference).backgroundColor,
        status: peek.dataset.feedbackStatus,
        palette: document.documentElement.getAttribute("data-ditto-theme"),
        mode: document.documentElement.getAttribute("data-ditto-mode"),
      }
      reference.remove()
    }
    const main = document.getElementById("main-content")
    const probe = window.__notificationReviewProbe!
    return {
      header: { left: header.left, right: header.right, bottom: header.bottom },
      drawer: rect
        ? {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
            width: rect.width,
          }
        : null,
      viewport: { width: innerWidth, height: innerHeight },
      peekSurface,
      sonner: document.querySelectorAll(
        "[data-sonner-toaster], [data-sonner-toast], .v2-island-notification"
      ).length,
      mainStable: probe.main === main && probe.removals === 0,
      focusStable: !keepFocus || probe.focus === document.activeElement,
      scrollStable:
        !keepFocus || Math.abs((main?.scrollTop ?? 0) - probe.scroll) <= 1,
      review: window.__dittoFeedbackReview!.snapshot(),
    }
  }, automatic)
  assert.equal(
    result.sonner,
    0,
    "No competing toast or liquid notification surface"
  )
  assert.equal(result.mainStable, true, "#main-content must keep its identity")
  assert.equal(
    result.focusStable,
    true,
    "Automatic arrivals must preserve focus"
  )
  assert.equal(
    result.scrollStable,
    true,
    "Automatic arrivals must preserve scroll"
  )
  assert.ok(result.drawer, "The real top drawer is visible")
  assert.ok(
    Math.abs(result.drawer.top - (result.header.bottom - 1)) <= 3,
    `Drawer meets the header edge: ${JSON.stringify(result)}`
  )
  assert.ok(
    result.drawer.left >= -1 &&
      result.drawer.right <= result.viewport.width + 1,
    "Drawer fits the viewport"
  )
  return result
}

function checkPeekSurface(
  metrics: Awaited<ReturnType<typeof inspect>>,
  baseline: string | undefined,
  label: string
): string | undefined {
  const surface = metrics.peekSurface
  if (!surface) return baseline // Modal dialogs have separate geometry/content.
  assert.notEqual(surface.backgroundColor, "rgba(0, 0, 0, 0)", label)
  assert.equal(
    surface.backgroundColor,
    surface.expectedSurface,
    `${label}: feedback uses the neutral content surface, never the header/action color`
  )
  assert.equal(
    surface.backgroundColor,
    baseline ?? surface.backgroundColor,
    `${label}: severity must not recolor the receipt surface`
  )
  return baseline ?? surface.backgroundColor
}

try {
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 390, height: 844 },
  ]) {
    for (const theme of ["light", "dark"] as const) {
      const device = viewport.width < 500 ? "mobile" : "desktop"
      const page = await browser.newPage({
        viewport,
        hasTouch: device === "mobile",
        reducedMotion: "reduce",
      })
      const errors: string[] = []
      let navigations = 0
      page.on("framenavigated", (frame) => {
        if (frame === page.mainFrame()) {
          navigations += 1
          if (navigations > 1)
            console.log(`Page navigation during review: ${frame.url()}`)
        }
      })
      page.on("pageerror", (error) => {
        errors.push(error.message)
        console.log(`Uncaught browser error: ${error.message}`)
      })
      page.on("console", (message) => {
        if (
          /\[vite\].*(reload|updated)/.test(message.text()) ||
          ["warning", "error"].includes(message.type())
        )
          console.log(`Browser ${message.type()}: ${message.text()}`)
      })
      await page.addInitScript(() => {
        localStorage.clear()
        localStorage.setItem(
          "ditto-simulator-email",
          "notifications-review@omniaura.ai"
        )
        localStorage.setItem(
          "whats-new-dismissed-versions",
          JSON.stringify(["0.42.0"])
        )
      })
      const url = new URL(origin)
      url.search = new URLSearchParams({
        snapshot: "chat",
        snapshotTheme: theme,
        feedback: "receipt",
      }).toString()
      await page.goto(url.href, { waitUntil: "domcontentloaded" })
      await page.waitForFunction(
        () =>
          !!window.__dittoFeedbackReview &&
          !!document.getElementById("main-content")
      )
      await page.locator(".v2-top-drawer-peek").waitFor({ state: "visible" })
      // Use the devtools' public teardown/feature APIs. Source: initDevtools.ts
      // and the installed solid-pulse/solid-grab type declarations. Screenshots
      // show the app itself without development instrumentation overlays.
      await page.evaluate(() => {
        const pulse = window.__SOLID_PULSE__
        for (const feature of ["dom", "flash", "queryOverlay"] as const)
          pulse?.controller.setFeature(feature, false)
        pulse?.overlay?.unmount()
        ;(
          window as typeof window & { __SOLID_GRAB__?: { destroy: () => void } }
        ).__SOLID_GRAB__?.destroy()
      })
      await page.waitForTimeout(700)
      let receiptSurface: string | undefined
      for (const state of states) {
        await page.evaluate(() => window.__dittoFeedbackReview!.clear())
        await page.waitForTimeout(350)
        await beginProbe(page)
        await show(page, state)
        const metrics = await inspect(
          page,
          state !== "confirmation" && state !== "release-notes"
        )
        receiptSurface = checkPeekSurface(
          metrics,
          receiptSurface,
          `${device}/${theme}/${state}`
        )
        const file = `${device}-${theme}-${state}.png`
        await page.screenshot({ path: join(output, file) })
        evidence.push({
          device,
          theme,
          state,
          url: url.href.replace("feedback=receipt", `feedback=${state}`),
          file,
          metrics,
        })
        console.log(`${device} ${theme}: ${state}`)
      }
      // Exercise the same service transitions shown in the images.
      console.log(`${device} ${theme}: checking action and queue lifecycles`)
      await show(page, "loading")
      const before = await page.evaluate(
        () => window.__dittoFeedbackReview!.snapshot().activeId
      )
      await page.evaluate(() => window.__dittoFeedbackReview!.resolveLoading())
      await page
        .getByText("Memories imported", { exact: true })
        .first()
        .waitFor()
      assert.equal(
        await page.evaluate(
          () => window.__dittoFeedbackReview!.snapshot().activeId
        ),
        before,
        "Loading resolves in place"
      )
      await show(page, "success")
      await page
        .locator(".v2-top-drawer-peek")
        .getByRole("button", { name: "Undo", exact: true })
        .click()
      assert.deepEqual(
        await page.evaluate(
          () => window.__dittoFeedbackReview!.snapshot().actions
        ),
        ["undo"]
      )
      await show(page, "error")
      await page
        .locator(".v2-top-drawer-peek")
        .getByRole("button", { name: "Try again", exact: true })
        .click()
      assert.deepEqual(
        await page.evaluate(
          () => window.__dittoFeedbackReview!.snapshot().actions
        ),
        ["retry"]
      )
      // The Retry click leaves the pointer over the shared drawer. Move it and
      // restore composer focus so the real hover/focus pause policy allows expiry.
      await page.mouse.move(20, viewport.height - 20)
      await page.locator('[data-testid="chat-composer-textarea"]').focus()
      await show(page, "queue", 500)
      await page.evaluate(() => window.__dittoFeedbackReview!.pause(false))
      await page.waitForFunction(
        () =>
          window.__dittoFeedbackReview!.snapshot().activeTitle ===
          "Changes saved"
      )
      console.log(`${device} ${theme}: queue advanced to saved`)
      await page.waitForFunction(
        () =>
          window.__dittoFeedbackReview!.snapshot().activeTitle ===
          "GitHub needs your attention"
      )
      console.log(`${device} ${theme}: queue advanced to warning`)
      await page.waitForFunction(
        () => !window.__dittoFeedbackReview!.snapshot().activeId
      )
      const rows = await page.evaluate(
        () => window.__dittoFeedbackReview!.snapshot().rows
      )
      assert.ok(
        rows.some((row) => row.id === "feedback:review:queue-3"),
        "Warning remains in history"
      )
      assert.ok(
        !rows.some(
          (row) =>
            row.id === "feedback:review:queue-1" ||
            row.id === "feedback:review:queue-2"
        ),
        "Receipts expire"
      )
      assert.deepEqual(
        errors,
        [],
        `No uncaught browser errors on ${device}/${theme}`
      )
      behaviorChecks.push({
        device,
        theme,
        loadingResolvesInPlace: true,
        undoAction: true,
        retryAction: true,
        queueAdvances: true,
        receiptsExpire: true,
        warningRetainedInHistory: true,
        uncaughtBrowserErrors: errors,
      })
      if (theme === "dark") {
        // The real appearance contract in src/lib/appearance.ts:applyAppearance.
        // Exercise the palette whose coral header must not tint the drawer.
        await page.evaluate(() => {
          const root = document.documentElement
          root.classList.remove("light")
          root.classList.add("dark")
          root.setAttribute("data-theme", "vermilion-dark")
          root.setAttribute("data-ditto-theme", "vermilion")
          root.setAttribute("data-ditto-mode", "dark")
          root.style.removeProperty("--accent-hue")
        })
        let vermilionReceiptSurface: string | undefined
        for (const state of states.filter(
          (entry) => entry !== "confirmation" && entry !== "release-notes"
        )) {
          await page.evaluate(() => window.__dittoFeedbackReview!.clear())
          await page.mouse.move(20, viewport.height - 20)
          await beginProbe(page)
          await show(page, state)
          const metrics = await inspect(page, true)
          assert.equal(metrics.peekSurface?.palette, "vermilion")
          assert.equal(metrics.peekSurface?.mode, "dark")
          vermilionReceiptSurface = checkPeekSurface(
            metrics,
            vermilionReceiptSurface,
            `${device}/vermilion-dark/${state}`
          )
          colorChecks.push({
            device,
            theme: "vermilion-dark",
            state,
            surface: metrics.peekSurface,
          })
        }
        console.log(
          `${device} vermilion-dark: every peek keeps its neutral surface`
        )
      }
      await page.close()
    }
  }
  await writeFile(
    join(output, "evidence.json"),
    JSON.stringify(
      {
        mode: "simulator",
        source: origin,
        capturedAt: new Date().toISOString(),
        evidence,
        behaviorChecks,
        colorChecks,
      },
      null,
      2
    )
  )
  console.log(
    `Saved ${evidence.length} current-app screenshots and evidence to ${output}`
  )
} finally {
  await browser.close()
}
