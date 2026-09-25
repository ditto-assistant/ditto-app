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

const WAIT_FOR_SIMULATOR_ATTEMPTS = 3
const WAIT_FOR_SIMULATOR_ATTEMPT_TIMEOUT_MS = 15_000

const isGoodReading = (reading: ScrollReading): reading is GoodScrollReading =>
  !("error" in reading)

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
      await page
        .waitForFunction(
          () => !document.querySelector('[data-slot="dialog-overlay"]'),
          undefined,
          { timeout: 5_000 }
        )
        .catch(() => {
          trace("dismissBlockingOverlays: TOS overlay still present")
        })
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
  await prepareSimulatorContext(page)

  let lastError: unknown
  let lastDiagnostics: unknown = null

  for (let attempt = 1; attempt <= WAIT_FOR_SIMULATOR_ATTEMPTS; attempt += 1) {
    trace(`waitForSimulator: goto attempt ${attempt}`)
    try {
      await page.goto(process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/", {
        waitUntil: "commit",
        timeout: 20_000,
      })
      trace(`waitForSimulator: waiting for globals attempt ${attempt}`)
      await page.waitForFunction(
        () => !!window.__dittoSimulator && !!window.__dittoReadChatScroll,
        undefined,
        { timeout: WAIT_FOR_SIMULATOR_ATTEMPT_TIMEOUT_MS }
      )
      lastError = undefined
      lastDiagnostics = null
      break
    } catch (error) {
      lastError = error
    }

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
    lastDiagnostics = diagnostics

    if (attempt < WAIT_FOR_SIMULATOR_ATTEMPTS) {
      trace(
        `waitForSimulator: globals unavailable on attempt ${attempt}`,
        diagnostics
      )
      await page.waitForTimeout(1_000)
    }
  }

  if (lastError) {
    throw new Error(
      `simulator globals unavailable after ${WAIT_FOR_SIMULATOR_ATTEMPTS} attempts: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }; diagnostics=${JSON.stringify(lastDiagnostics)}`
    )
  }

  trace("waitForSimulator: dismissing overlays")
  await dismissBlockingOverlays(page)
  trace("waitForSimulator: ready")
}

async function openLongThread(page: Page) {
  trace("openLongThread: opening sim-history-long")
  // A dev-server reload can land after the scenario-level readiness check.
  // Wait for the simulator controller again at the point where we use it so
  // setup does not race module evaluation under a loaded validation run.
  await page.waitForFunction(() => !!window.__dittoSimulator, undefined, {
    timeout: WAIT_FOR_SIMULATOR_ATTEMPT_TIMEOUT_MS,
  })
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
      `scrollTop moved ${delta.toFixed(1)}px (${before.scrollTop.toFixed(1)} -> ${after.scrollTop.toFixed(1)})`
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
  fn: () => Promise<Record<string, unknown> | void>
): Promise<ScenarioResult> {
  const started = Date.now()
  try {
    trace(`${viewport}/${id}: waitForSimulator`)
    await waitForSimulator(page)
    trace(`${viewport}/${id}: openLongThread`)
    await openLongThread(page)
    trace(`${viewport}/${id}: run`)
    const metrics = (await fn()) ?? {}
    trace(`${viewport}/${id}: pass`)
    return {
      id,
      viewport,
      pass: true,
      durationMs: Date.now() - started,
      metrics,
    }
  } catch (error) {
    return {
      id,
      viewport,
      pass: false,
      durationMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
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
      run: () => Promise<Record<string, unknown> | void>
    }> = [
      {
        id: "inference-thousand-tools-bounded",
        run: async () => {
          await page.evaluate(() =>
            window.__dittoSimulator!.openThread("external:inference-sim-named")
          )
          const activity = page.getByRole("region", {
            name: "Agent activity browser",
          })
          await activity.waitFor({ state: "visible" })
          const rows = activity.getByTestId("trace-activity-row")
          if ((await rows.count()) !== 25)
            throw new Error("Initial activity DOM is not bounded to 25 rows")
          if ((await activity.locator("pre").count()) !== 0)
            throw new Error("Unselected tool bodies mounted eagerly")
          const start = Date.now()
          await activity
            .getByRole("button", { name: "Latest", exact: true })
            .click()
          await rows.last().click()
          await activity
            .getByText('"command":"inspect fixture 997"', { exact: false })
            .waitFor()
          const selectionMs = Date.now() - start
          if ((await activity.locator("pre").count()) !== 2)
            throw new Error("Expected only selected arguments and result")
          await activity
            .getByRole("button", { name: "First", exact: true })
            .click()
          await rows.nth(1).click()
          await activity
            .getByText('"file_path":"src/auth/callback.ts"', { exact: false })
            .waitFor()
          if (
            await activity
              .getByText("Fixture 997 completed.", { exact: false })
              .count()
          )
            throw new Error("Previous tool detail retained")
          await activity
            .getByRole("textbox", { name: "Filter activity" })
            .fill("Bash")
          if ((await rows.count()) !== 25)
            throw new Error("Filtered rows accumulated")
          const horizontalOverflow = await activity.evaluate(
            (element) => element.scrollWidth > element.clientWidth + 1
          )
          if (horizontalOverflow)
            throw new Error("Activity overflows horizontally")
          return {
            calls: 1000,
            mountedRows: await rows.count(),
            selectedTextNodes: await activity.locator("pre").count(),
            latestSelectionMs: selectionMs,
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
        id: "programmatic-top-reset-guard",
        run: async () => {
          const before = await setScrollFraction(page, 0.45)
          const result = await page.evaluate(async () => {
            return window.__dittoSimulateChatScrollReset?.()
          })
          if (!result || "error" in result.after) {
            throw new Error("programmatic reset probe failed")
          }
          const after = result.after
          assertNotTopReset(before, after)
          assertScrollTopStable(before, after, 120)
          return {
            beforeTop: before.scrollTop,
            immediateTop:
              "error" in result.immediate ? null : result.immediate.scrollTop,
            afterTop: after.scrollTop,
            anchor: before.anchor?.messageId,
          }
        },
      },
      {
        id: "silent-top-reset-resume-guard",
        run: async () => {
          const before = await setScrollFraction(page, 0.45)
          const immediate = await page.evaluate(() => {
            return window.__dittoSilentlyResetChatScroll?.()
          })
          if (!immediate || "error" in immediate) {
            throw new Error("silent reset probe failed")
          }
          await page.evaluate(() => {
            document.dispatchEvent(new Event("visibilitychange"))
            window.dispatchEvent(new Event("focus"))
            window.dispatchEvent(new PageTransitionEvent("pageshow"))
          })
          await page.waitForTimeout(250)
          const after = await readScroll(page)
          assertNotTopReset(before, after)
          assertScrollTopStable(before, after, 120)
          return {
            beforeTop: before.scrollTop,
            immediateTop: immediate.scrollTop,
            afterTop: after.scrollTop,
            anchor: before.anchor?.messageId,
          }
        },
      },
      {
        id: "desktop-agent-task-modal-close-preserves-chat-scroll",
        run: async () => {
          if (viewport.id !== "desktop") {
            return { skipped: "desktop-only right-pane modal path" }
          }
          const before = await setScrollFraction(page, 0.45)
          await page.evaluate(() => {
            window.__dittoSimulator!.openAgentTasks()
          })
          await page.getByRole("button", { name: "New Task" }).click()
          await page.getByRole("dialog", { name: "New Task" }).waitFor({
            state: "visible",
            timeout: 45_000,
          })
          await page.getByRole("button", { name: "Close" }).last().click()
          await page.getByRole("dialog", { name: "New Task" }).waitFor({
            state: "detached",
            timeout: 45_000,
          })
          await page.waitForTimeout(600)
          const after = await readScroll(page)
          assertNotTopReset(before, after)
          assertScrollTopStable(before, after, 120)
          return {
            beforeTop: before.scrollTop,
            afterTop: after.scrollTop,
            anchor: before.anchor?.messageId,
          }
        },
      },
      {
        id: "desktop-files-agent-task-cancel-preserves-chat-scroll",
        run: async () => {
          if (viewport.id !== "desktop") {
            return { skipped: "desktop-only files-to-tasks modal path" }
          }
          const before = await setScrollFraction(page, 0.45)
          await page.evaluate(() => {
            window.__dittoSimulator!.openFilesPreview()
          })
          await page
            .locator(".widescreen-sidebar-view-header")
            .getByRole("button", { name: /^Tasks/ })
            .click()
          await page.getByRole("button", { name: "New Task" }).click()
          await page.getByRole("dialog", { name: "New Task" }).waitFor({
            state: "visible",
            timeout: 45_000,
          })
          await page.getByRole("button", { name: "Cancel" }).click()
          await page.getByRole("dialog", { name: "New Task" }).waitFor({
            state: "detached",
            timeout: 45_000,
          })
          await page.waitForTimeout(600)
          const after = await readScroll(page)
          assertNotTopReset(before, after)
          assertScrollTopStable(before, after, 120)
          return {
            beforeTop: before.scrollTop,
            afterTop: after.scrollTop,
            anchor: before.anchor?.messageId,
          }
        },
      },
      {
        id: "remote-stream-preserves-existing-reader-position",
        run: async () => {
          const before = await setScrollFraction(page, 0.3)
          const streamID = `scroll-reader-${viewport.id}`
          const frame = {
            topic: `thread:sim-user-001${String.fromCharCode(0)}sim-history-long`,
            graphID: "",
            threadID: "sim-history-long",
            agentID: "sim-history-long",
            streamID,
            turnID: streamID,
          }
          const emit = (type: string, content = "") =>
            page.evaluate(
              ({ type, content, frame }) =>
                window.__dittoSimulator?.emitChatFrame({
                  ...frame,
                  type,
                  content,
                  data: { content },
                }) ?? false,
              { type, content, frame }
            )

          if (!(await emit("stream.start", "Remote reply"))) {
            throw new Error("simulator chat socket did not accept stream.start")
          }
          await page.locator(".follow-button--streaming").waitFor({
            state: "visible",
            timeout: 5_000,
          })
          // Make an older row grow above the visible anchor. Native anchoring
          // is disabled here so this checks ChatFeed's explicit stream restore.
          await page.evaluate(() => {
            const scrollView = document.querySelector<HTMLElement>(
              ".messages-scroll-view"
            )
            const list =
              scrollView?.querySelector<HTMLElement>(".messages-list")
            if (!scrollView || !list) throw new Error("missing message list")
            scrollView.style.overflowAnchor = "none"
            list.style.paddingTop = "240px"
          })
          await emit("chat.content", "A new streamed paragraph below history.")
          await page.waitForTimeout(200)
          const during = await readScroll(page)
          assertAnchorPreserved(before, during)
          await emit("stream.done")
          await page.evaluate(() => {
            const scrollView = document.querySelector<HTMLElement>(
              ".messages-scroll-view"
            )
            scrollView?.style.removeProperty("overflow-anchor")
            scrollView
              ?.querySelector<HTMLElement>(".messages-list")
              ?.style.removeProperty("padding-top")
          })
          return {
            beforeTop: before.scrollTop,
            duringTop: during.scrollTop,
            anchor: before.anchor?.messageId,
          }
        },
      },
      {
        id: "stream-end-reader-position",
        run: async () => {
          await sendMessage(page, `stream-end ${viewport.id}`)
          await page.waitForTimeout(700)
          const before = await setScrollFraction(page, 0.3)
          await page.locator(".follow-button--streaming").waitFor({
            state: "visible",
            timeout: 5_000,
          })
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
        id: "usage-footer-late-delta-order",
        run: async () => {
          const expectedResponse =
            "Hey Nick — good to hear from you again. Want another story tonight?"
          await sendMessage(page, "usage footer race")

          const latestPair = page.locator(".message-pair").last()
          const usageFooter = latestPair.locator(
            'button[title="Token usage and billing for this message"]'
          )
          await usageFooter.waitFor({ state: "visible", timeout: 45_000 })
          await page.waitForTimeout(500)

          const rendered = await latestPair.evaluate((pair, expected) => {
            const messageParts = pair.querySelector<HTMLElement>(
              ".chat-text-agent > .mb-2.space-y-2"
            )
            const children = Array.from(messageParts?.children ?? [])
            return {
              footerCount: pair.querySelectorAll(
                'button[title="Token usage and billing for this message"]'
              ).length,
              footerIsLast:
                children.length > 0 &&
                !!children
                  .at(-1)
                  ?.querySelector(
                    'button[title="Token usage and billing for this message"]'
                  ),
              continuousTextBlock: children.some(
                (child) => child.textContent?.trim() === expected
              ),
              parts: children.map((child) => child.textContent?.trim() ?? ""),
            }
          }, expectedResponse)

          if (rendered.footerCount !== 1) {
            throw new Error(
              `expected one usage footer, got ${rendered.footerCount}`
            )
          }
          if (!rendered.footerIsLast) {
            throw new Error(
              `usage footer was not last: ${JSON.stringify(rendered.parts)}`
            )
          }
          if (!rendered.continuousTextBlock) {
            throw new Error(
              `response split across rendered parts: ${JSON.stringify(rendered.parts)}`
            )
          }

          return rendered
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
        id: "agents-sidebar-fast-scroll-keeps-rows-filled",
        run: async () => {
          if (viewport.id !== "desktop") {
            return { skipped: "persistent agents sidebar is desktop-only" }
          }

          const sidebar = page.getByTestId("agent-sidebar-scroll")
          // The sidebar initially loads a bounded page. Explicitly page in the
          // large fixture before exercising the long-list fast-scroll invariant.
          const loadMore = sidebar.getByRole("button", {
            name: "Load older chats",
            exact: true,
          })
          for (let pageIndex = 0; pageIndex < 5; pageIndex++) {
            if (!(await loadMore.isVisible())) break
            await loadMore.click()
            await page.waitForTimeout(300)
          }
          await page.waitForFunction(
            () => {
              const element = document.querySelector<HTMLElement>(
                '[data-testid="agent-sidebar-scroll"]'
              )
              return !!element && element.scrollHeight > 5_000
            },
            undefined,
            { timeout: 45_000 }
          )

          await sidebar.evaluate((element) => {
            element.scrollTop = element.scrollHeight
          })
          await page.waitForTimeout(100)

          const reading = await sidebar.evaluate((element) => {
            element.scrollTop = 0
            const viewportRect = element.getBoundingClientRect()
            const visibleNamedRows = Array.from(
              element.querySelectorAll<HTMLElement>(
                'div[role="button"][aria-label]'
              )
            ).filter((row) => {
              if (row.getAttribute("aria-label") === "Main Agent") return false
              const rect = row.getBoundingClientRect()
              return (
                rect.bottom > viewportRect.top && rect.top < viewportRect.bottom
              )
            })

            return {
              scrollTop: element.scrollTop,
              visibleNamedRows: visibleNamedRows.map((row) =>
                row.getAttribute("aria-label")
              ),
            }
          })

          if (reading.visibleNamedRows.length < 4) {
            throw new Error(
              `agents sidebar exposed a blank viewport after a fast scroll: ${JSON.stringify(reading)}`
            )
          }

          return reading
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
        id: "surface-return-thread-scrolls-to-bottom",
        run: async () => {
          await setScrollFraction(page, 0.35)
          await page.evaluate(() => {
            window.__dittoSimulator!.openFilesSurface()
          })
          await page.waitForFunction(
            () => !document.querySelector(".messages-scroll-view"),
            undefined,
            { timeout: 45_000 }
          )
          await page.evaluate(() => {
            window.__dittoSimulator!.openThread("sim-history-long")
          })
          await page.locator('[data-message-id="sim-long-40"]').waitFor({
            state: "attached",
            timeout: 45_000,
          })
          await page.waitForTimeout(800)
          const after = await readScroll(page)
          if (!after.wasAtBottom && after.fractionFromTop < 0.85) {
            throw new Error(
              `expected bottom after returning from surface, got fraction ${after.fractionFromTop.toFixed(3)}`
            )
          }
          return {
            fractionFromTop: after.fractionFromTop,
            wasAtBottom: after.wasAtBottom,
          }
        },
      },
      {
        id: "surface-return-same-thread-scrolls-to-bottom",
        run: async () => {
          await setScrollFraction(page, 0.35)
          await page.evaluate(() => {
            window.__dittoSimulator!.openFilesSurfacePreservingThread()
          })
          await page.waitForFunction(
            () => !document.querySelector(".messages-scroll-view"),
            undefined,
            { timeout: 45_000 }
          )
          await page.evaluate(() => {
            window.__dittoSimulator!.openThread("sim-history-long")
          })
          await page.locator('[data-message-id="sim-long-40"]').waitFor({
            state: "attached",
            timeout: 45_000,
          })
          await page.waitForTimeout(800)
          const after = await readScroll(page)
          if (!after.wasAtBottom && after.fractionFromTop < 0.85) {
            throw new Error(
              `expected bottom after returning to same thread from surface, got fraction ${after.fractionFromTop.toFixed(3)}`
            )
          }
          return {
            fractionFromTop: after.fractionFromTop,
            wasAtBottom: after.wasAtBottom,
          }
        },
      },
      {
        id: "surface-switch-thread-scrolls-to-bottom",
        run: async () => {
          await setScrollFraction(page, 0.35)
          await page.evaluate(() => {
            window.__dittoSimulator!.openFilesSurfacePreservingThread()
          })
          await page.waitForFunction(
            () => !document.querySelector(".messages-scroll-view"),
            undefined,
            { timeout: 45_000 }
          )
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
              `expected bottom after switching threads from surface, got fraction ${after.fractionFromTop.toFixed(3)}`
            )
          }
          return {
            fractionFromTop: after.fractionFromTop,
            wasAtBottom: after.wasAtBottom,
          }
        },
      },
      {
        id: "mobile-drawer-surface-thread-scrolls-to-bottom",
        run: async () => {
          if (viewport.id === "desktop") {
            return { skipped: "mobile drawer is not present on desktop" }
          }
          await setScrollFraction(page, 0.35)
          await page.locator('button[aria-label="Open menu"]').last().click()
          await page.getByRole("button", { name: "Memories" }).click()
          await page.waitForFunction(
            () => !document.querySelector(".messages-scroll-view"),
            undefined,
            { timeout: 45_000 }
          )
          await page.locator('button[aria-label="Open menu"]').last().click()
          await page
            .getByRole("button", { name: "Launch", exact: true })
            .click()
          await page.locator('[data-message-id="sim-long-40"]').waitFor({
            state: "attached",
            timeout: 45_000,
          })
          await page.waitForTimeout(800)
          const after = await readScroll(page)
          if (!after.wasAtBottom && after.fractionFromTop < 0.85) {
            throw new Error(
              `expected bottom after selecting thread from mobile drawer, got fraction ${after.fractionFromTop.toFixed(3)}`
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
        id: "automation-proposal-card-visible",
        run: async () => {
          await page.evaluate(() => {
            window.__dittoSimulator!.setEndpointOverride(
              "/api/v2/users/sim-user-001/automations",
              {
                method: "POST",
                status: 200,
                times: 1,
                body: {
                  id: "sim-created-automation",
                  userId: "sim-user-001",
                  kgId: "",
                  name: "Hourly Market Prices Tracker",
                  description: "Fetches current market prices every hour",
                  enabled: true,
                  status: "active",
                  triggerType: "cron",
                  cronExpr: "0 * * * *",
                  timezone: "UTC",
                  runAt: null,
                  executionMode: "agentic",
                  goal: "Fetch market prices and append them to an artifact",
                  script: "",
                  model: "",
                  recipeId: "",
                  allowedTools: null,
                  autoApproveTools: ["save_artifact"],
                  createdAt: "2026-04-30T01:20:00.000Z",
                  updatedAt: "2026-04-30T01:20:00.000Z",
                },
              }
            )
          })
          await page.evaluate(() => {
            window.__dittoSimulator!.openThread("sim-automation-proposal")
          })
          const message = page.locator(
            '[data-message-id="sim-automation-proposal-memory"]'
          )
          await message.waitFor({ state: "attached", timeout: 45_000 })
          const applyButton = message.getByRole("button", { name: /^Apply$/i })
          await applyButton.waitFor({ state: "visible", timeout: 45_000 })
          const activityToggle = message.getByRole("button", {
            name: /Worked/i,
          })
          if ((await activityToggle.getAttribute("aria-expanded")) !== "true") {
            throw new Error(
              "automation proposal rendered inside a collapsed activity group"
            )
          }
          const dismissButton = message.getByRole("button", {
            name: /^Dismiss$/i,
          })
          const pendingLayout = await dismissButton.evaluate((button) => {
            const rect = (element: Element | null) => {
              if (!element) return null
              const { left, right, top, bottom, width, height } =
                element.getBoundingClientRect()
              return { left, right, top, bottom, width, height }
            }
            return {
              actionRow: rect(button.parentElement),
              dismissButton: rect(button),
              approvalCard: rect(button.closest(".my-2")),
              messageBubble: rect(button.closest('[data-slot="card"]')),
            }
          })
          await applyButton.click()
          const cancelButton = message.getByRole("button", {
            name: /Cancel workflow/i,
          })
          await cancelButton.waitFor({ state: "visible", timeout: 45_000 })
          const layout = await cancelButton.evaluate((button) => {
            const rect = (element: Element | null) => {
              if (!element) return null
              const { left, right, top, bottom, width, height } =
                element.getBoundingClientRect()
              return { left, right, top, bottom, width, height }
            }
            const actionRow = button.parentElement
            const approvalCard = button.closest(".my-2")
            const messageBubble = button.closest('[data-slot="card"]')
            return {
              actionRow: rect(actionRow),
              approvalCard: rect(approvalCard),
              cancelButton: rect(button),
              scheduledStatus: rect(actionRow?.querySelector("span") ?? null),
              messageBubble: rect(messageBubble),
            }
          })
          const overflowRight = (
            container: { right: number } | null,
            child: { right: number } | null
          ) => {
            if (!container || !child) {
              throw new Error("missing workflow approval action layout")
            }
            return child.right - container.right
          }
          const pendingOverflow = overflowRight(
            pendingLayout.actionRow,
            pendingLayout.dismissButton
          )
          const appliedOverflow = Math.max(
            overflowRight(layout.actionRow, layout.cancelButton),
            overflowRight(layout.actionRow, layout.scheduledStatus)
          )
          if (pendingOverflow > 1 || appliedOverflow > 1) {
            throw new Error(
              `workflow approval actions overflowed their mobile row (pending ${pendingOverflow.toFixed(1)}px, applied ${appliedOverflow.toFixed(1)}px)`
            )
          }
          if (
            viewport.id === "mobile" &&
            layout.cancelButton &&
            layout.scheduledStatus &&
            layout.cancelButton.top <= layout.scheduledStatus.top
          ) {
            throw new Error(
              "Cancel workflow did not move below the scheduled status on mobile"
            )
          }
          return {
            cardVisible: true,
            activityExpanded: true,
            pendingLayout,
            appliedLayout: layout,
          }
        },
      },
      {
        id: "workflow-review-actions-inside-card",
        run: async () => {
          if (viewport.id === "mobile") {
            await page.evaluate(() => {
              // Match the enlarged system text in the Android report. The
              // actions still need to remain inside the approval card.
              document.documentElement.style.fontSize = "20px"
            })
          }
          await page.evaluate(() => {
            window.__dittoSimulator!.openThread("sim-workflow-proposal")
          })
          const message = page.locator(
            '[data-message-id="sim-workflow-proposal-memory"]'
          )
          await message.waitFor({ state: "attached", timeout: 45_000 })
          const dismissButton = message.getByRole("button", {
            name: /^Dismiss$/i,
          })
          await dismissButton.waitFor({ state: "visible", timeout: 45_000 })
          const layout = await dismissButton.evaluate((button) => {
            const rect = (element: Element | null) => {
              if (!element) return null
              const { left, right, top, bottom, width, height } =
                element.getBoundingClientRect()
              return { left, right, top, bottom, width, height }
            }
            const actionRow = button.parentElement
            const buttons = actionRow?.querySelectorAll("button")
            return {
              actionRow: rect(actionRow),
              approvalCard: rect(button.closest(".my-2")),
              createButton: rect(buttons?.item(0) ?? null),
              editButton: rect(buttons?.item(1) ?? null),
              dismissButton: rect(button),
            }
          })
          if (
            !layout.approvalCard ||
            !layout.createButton ||
            !layout.editButton ||
            !layout.dismissButton
          ) {
            throw new Error("missing workflow review action layout")
          }
          const overflowRight =
            layout.dismissButton.right - layout.approvalCard.right
          if (overflowRight > 1) {
            throw new Error(
              `workflow Dismiss action overflowed its approval card by ${overflowRight.toFixed(1)}px`
            )
          }
          if (
            viewport.id === "mobile" &&
            layout.dismissButton.top <= layout.createButton.top + 1
          ) {
            throw new Error(
              "workflow Dismiss action did not wrap onto a new line on mobile"
            )
          }
          return layout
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
      {
        // Switching back to a thread whose feed is already cached must paint
        // at the bottom on its FIRST frame. Regression: the feed-ready latch
        // reset on the key change but never re-armed (message count and
        // loading state were unchanged between two cached threads), so the
        // ready scroll never fired and the thread sat at scrollTop 0 until
        // something else nudged it — the "top then jump to bottom" flash.
        id: "thread-switch-cached-starts-at-bottom",
        run: async () => {
          await openLongThread(page)
          await openImageGalleryThread(page)
          await page.waitForTimeout(400)
          const samples = await page.evaluate(
            () =>
              new Promise<
                Array<{
                  frame: number
                  scrollTop: number
                  maxScroll: number
                  rows: number
                }>
              >((resolve) => {
                const out: Array<{
                  frame: number
                  scrollTop: number
                  maxScroll: number
                  rows: number
                }> = []
                const read = (frame: number) => {
                  const el = document.querySelector(
                    ".messages-scroll-view"
                  ) as HTMLElement | null
                  out.push({
                    frame,
                    scrollTop: el?.scrollTop ?? -1,
                    maxScroll: el
                      ? Math.max(0, el.scrollHeight - el.clientHeight)
                      : 0,
                    rows: el
                      ? el.querySelectorAll(".message-pair[data-message-id]")
                          .length
                      : 0,
                  })
                }
                window.__dittoSimulator!.openThread("sim-history-long")
                read(0)
                let frame = 0
                const tick = () => {
                  frame += 1
                  read(frame)
                  if (frame < 30) requestAnimationFrame(tick)
                  else resolve(out)
                }
                requestAnimationFrame(tick)
              })
          )
          const topFrames = samples.filter(
            (s) =>
              s.frame > 0 && s.rows > 0 && s.maxScroll > 100 && s.scrollTop < 50
          )
          if (topFrames.length > 0) {
            throw new Error(
              `cached thread switch painted at the top on frame(s) ${topFrames
                .map((s) => s.frame)
                .join(",")}: ${JSON.stringify(topFrames[0])}`
            )
          }
          const after = await readScroll(page)
          if (!after.wasAtBottom && after.fractionFromTop < 0.85) {
            throw new Error(
              `expected bottom after cached thread switch, got fraction ${after.fractionFromTop.toFixed(3)}`
            )
          }
          return {
            firstFrame: samples[0],
            secondFrame: samples[1],
            fractionFromTop: after.fractionFromTop,
            wasAtBottom: after.wasAtBottom,
          }
        },
      },
      {
        // Home/End belong to the caret, not the feed. On Apple platforms the
        // native binding scrolls the document instead of moving the caret, so
        // the composer claims the keys; everywhere else the browser already
        // moves the caret. Either way the reader's position must not move.
        id: "composer-line-boundary-keys-keep-chat-scroll",
        run: async () => {
          await openLongThread(page)
          await setScrollFraction(page, 0.45)

          const composer = page.getByTestId("message-textarea")
          await composer.waitFor({ state: "visible", timeout: 15_000 })
          await composer.click()
          const draft = "first line of the draft\nsecond line of the draft"
          const lineStart = draft.indexOf("\n") + 1
          await composer.fill(draft)
          await composer.evaluate(
            (node, caret) =>
              (node as HTMLTextAreaElement).setSelectionRange(caret, caret),
            lineStart + 7
          )
          // Baseline after the composer has grown, so only the keystrokes are
          // under test.
          const before = await readScroll(page)

          const readCaret = () =>
            composer.evaluate((node) => ({
              start: (node as HTMLTextAreaElement).selectionStart,
              end: (node as HTMLTextAreaElement).selectionEnd,
            }))

          await page.keyboard.press("Home")
          const home = await readCaret()
          if (home.start !== lineStart || home.end !== lineStart) {
            throw new Error(
              `Home left the caret at ${home.start}-${home.end}, expected ${lineStart}`
            )
          }

          await page.keyboard.press("End")
          const end = await readCaret()
          if (end.start !== draft.length || end.end !== draft.length) {
            throw new Error(
              `End left the caret at ${end.start}-${end.end}, expected ${draft.length}`
            )
          }

          const after = await readScroll(page)
          assertNotTopReset(before, after)
          assertScrollTopStable(before, after, 8)
          await composer.fill("")

          return {
            caretAfterHome: home.start,
            caretAfterEnd: end.start,
            scrollTopBefore: before.scrollTop,
            scrollTopAfter: after.scrollTop,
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
          await runScenario(page, viewport.id, scenario.id, scenario.run)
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
