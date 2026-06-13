#!/usr/bin/env bun
/**
 * ChatFeed scroll verification harness for the Ditto simulator.
 *
 * Prerequisites:
 *   bun run simulator --host 127.0.0.1 --port 3001
 *   bunx playwright install chromium   # first run only
 *
 * Usage:
 *   SIMULATOR_URL=http://127.0.0.1:3001/ bun scripts/tests/simulator-scroll-harness.ts
 *   bun scripts/tests/simulator-scroll-harness.ts --json > scroll-harness-report.json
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
      anchor?: { messageId: string; offsetTop: number }
      visibleMessageIds: string[]
    }
  | { error: "no_scroll_view" }

type GoodScrollReading = Exclude<ScrollReading, { error: "no_scroll_view" }>

type ScenarioResult = {
  id: string
  viewport: string
  pass: boolean
  durationMs: number
  notes?: string
  metrics?: Record<string, unknown>
  error?: string
}

type HarnessReport = {
  generatedAt: string
  simulatorUrl: string
  summary: {
    total: number
    passed: number
    failed: number
    passRate: string
  }
  results: ScenarioResult[]
}

const parseCsvSet = (value: string | undefined): Set<string> | null => {
  if (!value) return null
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
  return items.length > 0 ? new Set(items) : null
}

const ALL_VIEWPORTS = [
  { id: "mobile", width: 390, height: 844 },
  { id: "tablet", width: 768, height: 1024 },
  { id: "desktop", width: 1600, height: 900 },
] as const

const VIEWPORT_FILTER = parseCsvSet(process.env.SCROLL_HARNESS_VIEWPORTS)
const SCENARIO_FILTER = parseCsvSet(process.env.SCROLL_HARNESS_SCENARIOS)
const VIEWPORTS = VIEWPORT_FILTER
  ? ALL_VIEWPORTS.filter((viewport) => VIEWPORT_FILTER.has(viewport.id))
  : ALL_VIEWPORTS

const SHOULD_TRACE = !!process.env.SCROLL_HARNESS_TRACE
const trace = (...args: unknown[]) => {
  if (SHOULD_TRACE) {
    console.error("[scroll-harness]", ...args)
  }
}

const isGoodReading = (reading: ScrollReading): reading is GoodScrollReading =>
  !("error" in reading)

const LOG_PROGRESS = process.env.SCROLL_HARNESS_PROGRESS === "1"

function logProgress(message: string) {
  if (LOG_PROGRESS) {
    console.error(`[scroll-harness] ${message}`)
  }
}

async function readScroll(page: Page): Promise<GoodScrollReading> {
  const reading = await page.evaluate(() => {
    return (
      window.__dittoReadChatScroll?.() ?? {
        error: "no_scroll_view" as const,
      }
    )
  })
  if (!isGoodReading(reading)) {
    throw new Error("missing .messages-scroll-view")
  }
  return reading
}

async function traceScrollState(
  page: Page,
  label: string,
  extra: Record<string, unknown> = {}
) {
  if (!SHOULD_TRACE) return
  trace(label, {
    ...extra,
    scroll: await readScroll(page),
    streamSnapshot: await page.evaluate(
      () => window.__dittoChatStreamReaderSnapshot ?? null
    ),
  })
}

async function setScrollFraction(
  page: Page,
  fractionFromTop: number
): Promise<GoodScrollReading> {
  const reading = await page.evaluate((fraction) => {
    return (
      window.__dittoSetChatScrollFraction?.(fraction) ?? {
        error: "no_scroll_view" as const,
      }
    )
  }, fractionFromTop)
  if (!isGoodReading(reading)) {
    throw new Error(`setScrollFraction(${fractionFromTop}) failed`)
  }
  return reading
}

const { version: APP_VERSION } = await import("../../package.json")

async function prepareSimulatorContext(page: Page) {
  await page.addInitScript((dismissedVersion: string) => {
    localStorage.setItem(
      "whats-new-dismissed-versions",
      JSON.stringify([dismissedVersion])
    )
    localStorage.removeItem("show-whats-new-version")
  }, APP_VERSION)
}

async function dismissBlockingOverlays(page: Page) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const tosDialog = page.getByRole("alertdialog").filter({
      hasText: "Terms of Service",
    })
    if (await tosDialog.count()) {
      trace("dismissBlockingOverlays: accepting Terms of Service")
      try {
        await page.evaluate(() => {
          const input = document.querySelector<HTMLInputElement>(
            "#tos-age-acknowledgement"
          )
          if (!input) return
          input.checked = true
          input.dispatchEvent(new Event("input", { bubbles: true }))
          input.dispatchEvent(new Event("change", { bubbles: true }))
        })
        trace("dismissBlockingOverlays: TOS checkbox acknowledged")
        const acceptButton = page.getByRole("button", { name: "Accept" })
        await page.waitForFunction(
          () => {
            const buttons = Array.from(document.querySelectorAll("button"))
            const button = buttons.find(
              (item) => item.textContent?.trim() === "Accept"
            ) as HTMLButtonElement | undefined
            return !!button && !button.disabled
          },
          undefined,
          { timeout: 5_000 }
        )
        await acceptButton.evaluate((button) => {
          ;(button as HTMLButtonElement).click()
        })
        await page.waitForFunction(
          () => !document.querySelector('[data-slot="dialog-overlay"]'),
          undefined,
          { timeout: 5_000 }
        )
      } catch (error) {
        trace(
          "dismissBlockingOverlays: falling back to overlay removal",
          error instanceof Error ? error.message : String(error)
        )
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
      }
      await page.waitForTimeout(400)
      continue
    }

    const overlayCount = await page
      .locator('[data-slot="dialog-overlay"]')
      .count()
    if (overlayCount === 0) return

    trace(`dismissBlockingOverlays: closing ${overlayCount} overlay(s)`)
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
}

async function waitForSimulator(page: Page) {
  logProgress("prepare simulator context")
  await prepareSimulatorContext(page)
  logProgress("goto simulator")
  trace("waitForSimulator: goto")
  await page.goto(process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/", {
    waitUntil: "commit",
    timeout: 20_000,
  })
  logProgress("wait simulator helpers")
  trace("waitForSimulator: waiting for globals")
  try {
    await page.waitForFunction(
      () => !!window.__dittoSimulator && !!window.__dittoReadChatScroll,
      undefined,
      { timeout: 45_000 }
    )
  } catch (error) {
    const diagnostics = await page
      .evaluate(() => ({
        title: document.title,
        readyState: document.readyState,
        hasRoot: !!document.querySelector("#root"),
        bodyText: document.body?.innerText.slice(0, 500) ?? "",
        hasSimulator: !!window.__dittoSimulator,
        hasScrollReader: !!window.__dittoReadChatScroll,
      }))
      .catch(() => null)
    throw new Error(
      `simulator globals unavailable: ${
        error instanceof Error ? error.message : String(error)
      }; diagnostics=${JSON.stringify(diagnostics)}`
    )
  }
  logProgress("dismiss overlays")
  trace("waitForSimulator: dismissing overlays")
  await dismissBlockingOverlays(page)
  logProgress("simulator ready")
  trace("waitForSimulator: ready")
}

async function openLongThread(page: Page) {
  logProgress("open long thread")
  trace("openLongThread: opening sim-history-long")
  await page.evaluate(() => {
    window.__dittoSimulatorStreamConfig = { paragraphs: 4, chunkMs: 25 }
    window.__dittoSimulator!.openThread("sim-history-long")
  })
  await page.waitForTimeout(500)
  await page.evaluate(() => {
    window.__dittoSimulator!.openThread("sim-history-long")
  })
  try {
    await page.locator('[data-message-id="sim-long-40"]').waitFor({
      state: "attached",
      timeout: 45_000,
    })
  } catch (error) {
    const bodyText = await page
      .locator("body")
      .innerText({ timeout: 1_000 })
      .catch(() => "")
    const diagnostics = await page
      .evaluate(() => ({
        hasSimulator: !!window.__dittoSimulator,
        scroll: window.__dittoReadChatScroll?.(),
        messageIds: Array.from(
          document.querySelectorAll<HTMLElement>("[data-message-id]")
        ).map((item) => item.dataset.messageId),
      }))
      .catch(() => null)
    throw new Error(
      `sim-history-long did not render sim-long-40: ${
        error instanceof Error ? error.message : String(error)
      }; diagnostics=${JSON.stringify(diagnostics)}; body=${bodyText.slice(
        0,
        500
      )}`
    )
  }
  logProgress("wait long thread message")
  logProgress("wait long thread scroll")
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
  logProgress("long thread ready")
}

async function openImageGalleryThread(page: Page) {
  await page.evaluate(() => {
    window.__dittoSimulator!.openThread("sim-images-gallery")
  })
  await page.locator('[data-message-id="sim-image-gallery-8"]').waitFor({
    state: "attached",
    timeout: 45_000,
  })
  await page.waitForFunction(
    () => {
      const reading = window.__dittoReadChatScroll?.()
      return (
        !!reading &&
        !("error" in reading) &&
        reading.maxScroll > 100 &&
        reading.visibleMessageIds.length > 0
      )
    },
    undefined,
    { timeout: 45_000 }
  )
  // Isolate image mutation assertions from the initial thread-open bottom pin.
  await page.waitForTimeout(950)
}

async function sendMessage(page: Page, text: string) {
  trace("sendMessage: waiting for textarea")
  const textarea = page.getByPlaceholder("Message Ditto")
  await textarea.waitFor({ state: "visible", timeout: 45_000 })
  trace("sendMessage: filling textarea")
  await textarea.fill(text)
  trace("sendMessage: waiting for send button")
  const sendButton = page.locator('button[aria-label="Send message"]')
  await sendButton.waitFor({ state: "visible", timeout: 45_000 })
  trace("sendMessage: dismissing overlays")
  await dismissBlockingOverlays(page)
  trace("sendMessage: clicking send button")
  await sendButton.click({ force: true, timeout: 5_000 })
  trace("sendMessage: clicked send button")
}

async function clickLoadOlderMessages(page: Page) {
  await page.evaluate(() => window.__dittoSetChatScrollTop?.(0))
  await page.waitForTimeout(200)
  const clicked = await page.evaluate(() => {
    const button = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Load older messages"]'
    )
    if (!button || button.disabled) return false
    button.click()
    return true
  })
  if (!clicked) {
    throw new Error("Load older messages button not found or disabled")
  }
}

async function waitForStreamParagraph(page: Page, n = 4) {
  await page
    .getByText(new RegExp(`Simulator streamed response paragraph ${n}`))
    .waitFor({
      state: "visible",
      timeout: 45_000,
    })
}

function assertNotTopReset(
  before: GoodScrollReading,
  after: GoodScrollReading
) {
  if (
    before.fractionFromTop > 0.12 &&
    after.maxScroll > 300 &&
    after.fractionFromTop < 0.08
  ) {
    throw new Error(
      `snap to top (${before.fractionFromTop.toFixed(3)} -> ${after.fractionFromTop.toFixed(3)})`
    )
  }
}

function assertScrollTopStable(
  before: GoodScrollReading,
  after: GoodScrollReading,
  maxDelta = 100
) {
  const delta = Math.abs(after.scrollTop - before.scrollTop)
  if (delta > maxDelta) {
    throw new Error(
      `scrollTop moved ${delta.toFixed(1)}px (${before.scrollTop.toFixed(1)} -> ${after.scrollTop.toFixed(1)}), anchors ${before.anchor?.messageId ?? "none"} -> ${after.anchor?.messageId ?? "none"}`
    )
  }
}

function assertAnchorPreserved(
  before: GoodScrollReading,
  after: GoodScrollReading,
  maxOffsetDelta = 140
) {
  assertNotTopReset(before, after)
  if (!before.anchor || !after.anchor) return
  if (before.anchor.messageId !== after.anchor.messageId) return
  const offsetDelta = Math.abs(before.anchor.offsetTop - after.anchor.offsetTop)
  if (offsetDelta > maxOffsetDelta) {
    throw new Error(
      `anchor ${before.anchor.messageId} shifted ${offsetDelta.toFixed(1)}px`
    )
  }
}

async function runScenario(
  page: Page,
  viewport: (typeof VIEWPORTS)[number]["id"],
  id: string,
  fn: () => Promise<Record<string, unknown> | void>,
  options: { openThread?: boolean } = {}
): Promise<ScenarioResult> {
  const started = Date.now()
  if (LOG_PROGRESS) {
    console.error(`[scroll-harness] start [${viewport}] ${id}`)
  }
  try {
    trace(`${viewport}/${id}: waitForSimulator`)
    await waitForSimulator(page)
    if (options.openThread !== false) {
      trace(`${viewport}/${id}: openLongThread`)
      await openLongThread(page)
    }
    trace(`${viewport}/${id}: run`)
    const metrics = (await fn()) ?? {}
    trace(`${viewport}/${id}: pass`)
    if (LOG_PROGRESS) {
      console.error(
        `[scroll-harness] pass  [${viewport}] ${id} (${Date.now() - started}ms)`
      )
    }
    return {
      id,
      viewport,
      pass: true,
      durationMs: Date.now() - started,
      metrics,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (LOG_PROGRESS) {
      console.error(
        `[scroll-harness] fail  [${viewport}] ${id} (${Date.now() - started}ms): ${message}`
      )
    }
    return {
      id,
      viewport,
      pass: false,
      durationMs: Date.now() - started,
      error: message,
    }
  }
}

async function main() {
  if (VIEWPORTS.length === 0) {
    throw new Error(
      `No matching viewports for SCROLL_HARNESS_VIEWPORTS=${process.env.SCROLL_HARNESS_VIEWPORTS}`
    )
  }

  const browser = await chromium.launch({ headless: true })
  const results: ScenarioResult[] = []

  for (const viewport of VIEWPORTS) {
    let page: Page
    const createScenarioPage = async () => {
      const nextPage = await browser.newPage({
        viewport: { width: viewport.width, height: viewport.height },
      })
      const throttle = Number(process.env.SCROLL_HARNESS_CPU_THROTTLE ?? "0")
      if (throttle > 1) {
        const cdp = await nextPage.context().newCDPSession(nextPage)
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle })
      }
      nextPage.on("console", (message) => {
        if (message.type() === "error") {
          console.error(`[${viewport.id}] ${message.text()}`)
        }
      })
      nextPage.on("pageerror", (error) => {
        console.error(`[${viewport.id}] page error ${error.message}`)
      })
      nextPage.on("requestfailed", (request) => {
        const failure = request.failure()?.errorText ?? "unknown"
        if (failure === "net::ERR_ABORTED") return
        console.error(
          `[${viewport.id}] request failed ${request.url()} ${failure}`
        )
      })
      return nextPage
    }

    const scenarios: Array<{
      id: string
      openThread?: boolean
      run: () => Promise<Record<string, unknown> | void>
    }> = [
      {
        id: "home-open-main-preserves-focus-bottom",
        openThread: false,
        run: async () => {
          await page.evaluate(() => {
            window.__dittoSimulator!.openNewChat()
          })

          const textarea = page.getByPlaceholder("Message Ditto")
          await textarea.waitFor({ state: "visible", timeout: 45_000 })

          const initialText =
            "I'm about to queue up several test messages you can just ack."
          const continuedText = " Still typing after opening Main Agent."

          await textarea.fill(initialText)
          await page
            .locator('button[aria-label="Open Main Agent chat"]')
            .click()
          await page.keyboard.type(continuedText, { delay: 8 })

          await page.locator('[data-message-id="sim-main-4"]').waitFor({
            state: "attached",
            timeout: 45_000,
          })
          await page.waitForTimeout(1300)

          const focusState = await page.evaluate(() => {
            const textarea =
              document.querySelector<HTMLTextAreaElement>("textarea")
            const active = document.activeElement
            return {
              activeTagName: active?.tagName ?? null,
              activeIsTextarea: active === textarea,
              textareaValue: textarea?.value ?? "",
            }
          })
          if (!focusState.activeIsTextarea) {
            throw new Error(
              `expected composer focus after opening main, active=${focusState.activeTagName}`
            )
          }

          const expectedText = `${initialText}${continuedText}`
          if (focusState.textareaValue !== expectedText) {
            throw new Error(
              `composer dropped typing after open: expected ${expectedText.length} chars, got ${focusState.textareaValue.length}`
            )
          }

          const reading = await readScroll(page)
          if (reading.maxScroll > 100 && reading.wasAtTop) {
            throw new Error("chat feed snapped to top after opening main")
          }
          if (
            reading.maxScroll > 300 &&
            !reading.wasAtBottom &&
            reading.fractionFromTop < 0.85
          ) {
            throw new Error(
              `expected bottom after opening main, got fraction ${reading.fractionFromTop.toFixed(3)}`
            )
          }

          return {
            activeIsTextarea: focusState.activeIsTextarea,
            textLength: focusState.textareaValue.length,
            maxScroll: reading.maxScroll,
            fractionFromTop: reading.fractionFromTop,
            wasAtBottom: reading.wasAtBottom,
          }
        },
      },
      {
        id: "invalidate-mid-scroll",
        run: async () => {
          const before = await setScrollFraction(page, 0.45)
          await page.evaluate(() =>
            window.__dittoSimulator!.invalidateConversations()
          )
          await page.waitForTimeout(900)
          const after = await readScroll(page)
          assertAnchorPreserved(before, after)
          return {
            before: before.fractionFromTop,
            after: after.fractionFromTop,
          }
        },
      },
      {
        id: "reset-conversations-mid-scroll",
        run: async () => {
          const before = await setScrollFraction(page, 0.5)
          await page.evaluate(() =>
            window.__dittoSimulator!.resetConversations()
          )
          await page.locator('[data-message-id="sim-long-40"]').waitFor({
            state: "attached",
            timeout: 45_000,
          })
          await page.waitForTimeout(900)
          const after = await readScroll(page)
          assertAnchorPreserved(before, after)
          return {
            before: before.fractionFromTop,
            after: after.fractionFromTop,
          }
        },
      },
      {
        id: "stream-end-reader-position",
        run: async () => {
          await sendMessage(page, `stream-end ${viewport.id}`)
          await page.waitForTimeout(700)
          const before = await setScrollFraction(page, 0.3)
          trace(`${viewport.id}/stream-end-reader-position: before`, before)
          await waitForStreamParagraph(page, 4)
          await page.waitForTimeout(150)
          const atFinalize = await readScroll(page)
          trace(
            `${viewport.id}/stream-end-reader-position: at finalize`,
            atFinalize
          )
          assertNotTopReset(before, atFinalize)
          assertScrollTopStable(before, atFinalize, 120)
          await page.waitForTimeout(1100)
          const afterCollapse = await readScroll(page)
          trace(
            `${viewport.id}/stream-end-reader-position: after collapse`,
            afterCollapse
          )
          assertNotTopReset(before, afterCollapse)
          assertScrollTopStable(before, afterCollapse, 120)
          return {
            beforeTop: before.scrollTop,
            finalizeTop: atFinalize.scrollTop,
            afterCollapseTop: afterCollapse.scrollTop,
            anchor: before.anchor?.messageId,
          }
        },
      },
      {
        id: "stream-invalidate-while-reading",
        run: async () => {
          await sendMessage(page, `stream-invalidate ${viewport.id}`)
          await page.waitForTimeout(500)
          const before = await setScrollFraction(page, 0.35)
          await page
            .getByText(/Simulator streamed response paragraph 1/)
            .waitFor({
              state: "visible",
              timeout: 45_000,
            })
          await page.evaluate(() =>
            window.__dittoSimulator!.invalidateConversations()
          )
          await page.waitForTimeout(900)
          const after = await readScroll(page)
          assertNotTopReset(before, after)
          return { before: before.scrollTop, after: after.scrollTop }
        },
      },
      {
        id: "pagination-load-older",
        run: async () => {
          await page.evaluate(() => window.__dittoSetChatScrollTop?.(24))
          const before = await readScroll(page)
          await clickLoadOlderMessages(page)
          await page.locator('[data-message-id="sim-long-35"]').waitFor({
            state: "attached",
            timeout: 45_000,
          })
          await page.waitForTimeout(800)
          const after = await readScroll(page)
          assertAnchorPreserved(before, after)
          return { beforeTop: before.scrollTop, afterTop: after.scrollTop }
        },
      },
      {
        id: "sidebar-open-mid-scroll",
        run: async () => {
          const before = await setScrollFraction(page, 0.45)
          await page.evaluate(() => {
            window.__dittoSimulator!.openFilesPreview()
          })
          await page.waitForTimeout(900)
          const after = await readScroll(page)
          assertAnchorPreserved(before, after)
          return {
            beforeTop: before.scrollTop,
            afterTop: after.scrollTop,
            anchor: before.anchor?.messageId,
          }
        },
      },
      {
        id: "sidebar-open-while-streaming",
        run: async () => {
          await sendMessage(page, `sidebar-stream ${viewport.id}`)
          await page.waitForTimeout(500)
          const before = await setScrollFraction(page, 0.35)
          await traceScrollState(
            page,
            `${viewport.id}/sidebar-open-while-streaming: before`,
            { before }
          )
          await page.evaluate(() => {
            window.__dittoSimulator!.openFilesPreview()
          })
          await page.waitForTimeout(120)
          await traceScrollState(
            page,
            `${viewport.id}/sidebar-open-while-streaming: after open`
          )
          await page
            .getByText(/Simulator streamed response paragraph 1/)
            .waitFor({
              state: "visible",
              timeout: 45_000,
            })
          await page.waitForTimeout(900)
          const after = await readScroll(page)
          assertNotTopReset(before, after)
          assertScrollTopStable(before, after, 180)
          return {
            beforeTop: before.scrollTop,
            afterTop: after.scrollTop,
            anchor: before.anchor?.messageId,
          }
        },
      },
      {
        id: "thread-switch-scrolls-to-bottom",
        run: async () => {
          await setScrollFraction(page, 0.35)
          await page.evaluate(() => {
            window.__dittoSimulator!.openThread("sim-images-gallery")
          })
          await page
            .locator('[data-message-id="sim-image-gallery-8"]')
            .waitFor({
              state: "attached",
              timeout: 45_000,
            })
          await page.waitForTimeout(800)
          const after = await readScroll(page)
          if (!after.wasAtBottom && after.fractionFromTop < 0.85) {
            throw new Error(
              `expected bottom after thread switch, got fraction ${after.fractionFromTop.toFixed(3)}`
            )
          }
          return {
            fractionFromTop: after.fractionFromTop,
            wasAtBottom: after.wasAtBottom,
          }
        },
      },
      {
        id: "initial-load-at-bottom",
        run: async () => {
          await page.waitForTimeout(600)
          const reading = await readScroll(page)
          if (!reading.wasAtBottom && reading.fractionFromTop < 0.85) {
            throw new Error(
              `expected initial bottom, got fraction ${reading.fractionFromTop.toFixed(3)}`
            )
          }
          return {
            fractionFromTop: reading.fractionFromTop,
            wasAtBottom: reading.wasAtBottom,
          }
        },
      },
      {
        id: "image-mutation-mid-scroll",
        run: async () => {
          await openImageGalleryThread(page)
          const before = await setScrollFraction(page, 0.25)
          await page.evaluate(() => {
            window.__dittoSimulator!.mutateImageInConversation({
              threadId: "sim-images-gallery",
              messageId: "sim-image-gallery-3",
              newImageUrl:
                "/assets/simulator/slow-portrait.svg?variant=mutated-v2",
            })
          })
          await page.waitForTimeout(800)
          const after = await readScroll(page)
          assertNotTopReset(before, after)
          assertScrollTopStable(before, after, 120)
          return {
            beforeTop: before.scrollTop,
            afterTop: after.scrollTop,
            delta: Math.abs(after.scrollTop - before.scrollTop),
          }
        },
      },
      {
        id: "image-mutation-at-bottom",
        run: async () => {
          await openImageGalleryThread(page)
          await setScrollFraction(page, 1.0)
          await page.evaluate(() => {
            window.__dittoSimulator!.mutateImageInConversation({
              threadId: "sim-images-gallery",
              messageId: "sim-image-gallery-3",
              newImageUrl:
                "/assets/simulator/slow-portrait.svg?variant=mutated-bottom",
            })
          })
          await page.waitForTimeout(800)
          const after = await readScroll(page)
          if (!after.wasAtBottom && after.fractionFromTop < 0.9) {
            throw new Error(
              `expected bottom after image mutation, got fraction ${after.fractionFromTop.toFixed(3)}`
            )
          }
          return {
            wasAtBottom: after.wasAtBottom,
            distanceFromBottom: after.distanceFromBottom,
          }
        },
      },
      {
        id: "rapid-image-mutations",
        run: async () => {
          await openImageGalleryThread(page)
          const before = await setScrollFraction(page, 0.35)
          for (let i = 0; i < 3; i++) {
            await page.evaluate((idx) => {
              window.__dittoSimulator!.mutateImageInConversation({
                threadId: "sim-images-gallery",
                messageId: "sim-image-gallery-3",
                newImageUrl: `/assets/simulator/slow-portrait.svg?variant=rapid-${idx}`,
              })
            }, i)
            await page.waitForTimeout(400)
          }
          await page.waitForTimeout(600)
          const after = await readScroll(page)
          assertNotTopReset(before, after)
          assertScrollTopStable(before, after, 150)
          return {
            beforeTop: before.scrollTop,
            afterTop: after.scrollTop,
            delta: Math.abs(after.scrollTop - before.scrollTop),
          }
        },
      },
      {
        id: "thread-switch-image-scrolls-to-bottom",
        run: async () => {
          await openLongThread(page)
          await setScrollFraction(page, 0.3)
          await page.evaluate(() => {
            window.__dittoSimulator!.openThread("sim-images-gallery")
          })
          await page
            .locator('[data-message-id="sim-image-gallery-8"]')
            .waitFor({ state: "attached", timeout: 45_000 })
          await page.waitForTimeout(800)
          const after = await readScroll(page)
          if (!after.wasAtBottom && after.fractionFromTop < 0.85) {
            throw new Error(
              `expected bottom after image thread switch, got fraction ${after.fractionFromTop.toFixed(3)}`
            )
          }
          return {
            fractionFromTop: after.fractionFromTop,
            wasAtBottom: after.wasAtBottom,
          }
        },
      },
    ]

    const selectedScenarios = SCENARIO_FILTER
      ? scenarios.filter((scenario) => SCENARIO_FILTER.has(scenario.id))
      : scenarios
    if (selectedScenarios.length === 0) {
      throw new Error(
        `No matching scenarios for SCROLL_HARNESS_SCENARIOS=${process.env.SCROLL_HARNESS_SCENARIOS}`
      )
    }

    for (const scenario of selectedScenarios) {
      page = await createScenarioPage()
      try {
        results.push(
          await runScenario(page, viewport.id, scenario.id, scenario.run, {
            openThread: scenario.openThread,
          })
        )
      } finally {
        await page.close().catch(() => undefined)
      }
    }
  }

  await browser.close()

  const passed = results.filter((r) => r.pass).length
  const report: HarnessReport = {
    generatedAt: new Date().toISOString(),
    simulatorUrl: process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/",
    summary: {
      total: results.length,
      passed,
      failed: results.length - passed,
      passRate: `${((passed / results.length) * 100).toFixed(1)}%`,
    },
    results,
  }

  const json = JSON.stringify(report, null, 2)
  if (process.argv.includes("--json")) {
    console.log(json)
  } else {
    console.log("\nChatFeed Scroll Harness Report")
    console.log("==============================")
    console.log(`URL: ${report.simulatorUrl}`)
    console.log(
      `Result: ${report.summary.passed}/${report.summary.total} passed (${report.summary.passRate})\n`
    )
    for (const result of results) {
      const status = result.pass ? "PASS" : "FAIL"
      console.log(
        `${status} [${result.viewport}] ${result.id} (${result.durationMs}ms)`
      )
      if (result.error) console.log(`       ${result.error}`)
      if (result.metrics) {
        console.log(`       ${JSON.stringify(result.metrics)}`)
      }
    }
    console.log("")
  }

  if (report.summary.failed > 0) {
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
