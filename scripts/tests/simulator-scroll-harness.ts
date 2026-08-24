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
const remountErrorsByPage = new WeakMap<Page, string[]>()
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
  const textarea = page.getByTestId("chat-composer-textarea")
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
    // Route/setup transitions happen before the invariant window. Scenarios
    // start from a stable mounted conversation and must not remount from here.
    remountErrorsByPage.set(page, [])
    trace(`${viewport}/${id}: run`)
    const metrics = (await fn()) ?? {}
    const remountErrors = remountErrorsByPage.get(page) ?? []
    if (remountErrors.length > 0) {
      throw new Error(
        `#main-content remounted ${remountErrors.length} time(s): ${remountErrors.join(" | ")}`
      )
    }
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

  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROME_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH }
      : {}),
  })
  const results: ScenarioResult[] = []
  const closingPages = new WeakSet<Page>()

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
          if (
            closingPages.has(nextPage) &&
            message.text().includes("#main-content remounted")
          ) {
            return
          }
          console.error(`[${viewport.id}] ${message.text()}`)
          if (message.text().includes("#main-content remounted")) {
            const errors = remountErrorsByPage.get(nextPage) ?? []
            errors.push(message.text())
            remountErrorsByPage.set(nextPage, errors)
          }
          if (
            SHOULD_TRACE &&
            message.text().includes("#main-content remounted")
          ) {
            void Promise.all(
              message
                .args()
                .map((argument) =>
                  argument.jsonValue().catch(() => "[unserializable]")
                )
            ).then((values) => {
              console.error(
                `[${viewport.id}] remount details ${JSON.stringify(values)}`
              )
            })
          }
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
        id: "v2-mobile-message-actions-dismiss",
        run: async () => {
          if (viewport.id !== "mobile") {
            return { skipped: "mobile touch interaction" }
          }

          const touchPage = await browser.newPage({
            viewport: { width: viewport.width, height: viewport.height },
            hasTouch: true,
            isMobile: true,
          })
          try {
            await touchPage
              .context()
              .grantPermissions(["clipboard-read", "clipboard-write"])
            await waitForSimulator(touchPage)
            await openLongThread(touchPage)

            const message = touchPage.locator('[data-message-id="sim-long-40"]')
            await message.scrollIntoViewIfNeeded()
            const actionGroup = message
              .getByRole("group", { name: "Message actions" })
              .first()
            const trigger = actionGroup.locator(".v2-response-actions-toggle")
            await trigger.waitFor({ state: "visible", timeout: 15_000 })

            const restingBackground = await trigger.evaluate(
              (button) => getComputedStyle(button).backgroundColor
            )
            await trigger.tap()
            // Let the 190ms pressed-state transition fully return to rest. A
            // sticky iOS :hover state remains raised indefinitely instead.
            await touchPage.waitForTimeout(500)
            const releasedState = await trigger.evaluate((button) => ({
              background: getComputedStyle(button).backgroundColor,
              active: button.matches(":active"),
              focus: button.matches(":focus"),
              focusVisible: button.matches(":focus-visible"),
              hover: button.matches(":hover"),
              hoverFine: window.matchMedia("(hover: hover) and (pointer: fine)")
                .matches,
              touchCoarse: window.matchMedia(
                "(hover: none) and (pointer: coarse)"
              ).matches,
            }))
            if (releasedState.background !== restingBackground) {
              throw new Error(
                `message action trigger retained a touch background (${restingBackground} -> ${releasedState.background}; ${JSON.stringify(releasedState)})`
              )
            }

            const copyButton = actionGroup.getByRole("button", {
              name: "Copy message",
            })
            await copyButton.tap()
            if ((await trigger.getAttribute("aria-expanded")) !== "false") {
              throw new Error("copy did not dismiss the message action rail")
            }
            await touchPage
              .getByText("Copied!", { exact: true })
              .waitFor({ state: "visible", timeout: 5_000 })

            await trigger.tap()
            await touchPage.locator(".messages-scroll-view").tap({
              position: { x: 8, y: 8 },
            })
            if ((await trigger.getAttribute("aria-expanded")) !== "false") {
              throw new Error(
                "outside touch did not dismiss the message action rail"
              )
            }

            await trigger.tap()
            const moreTrigger = actionGroup.getByRole("button", {
              name: "More actions",
            })
            await moreTrigger.tap()
            if ((await trigger.getAttribute("aria-expanded")) !== "true") {
              throw new Error(
                "nested More trigger dismissed the message action rail"
              )
            }
            const bookmarkAction = touchPage.getByText("Bookmark", {
              exact: true,
            })
            await bookmarkAction.waitFor({ state: "visible", timeout: 5_000 })
            await bookmarkAction.tap()
            if ((await trigger.getAttribute("aria-expanded")) !== "false") {
              throw new Error(
                "nested menu action did not dismiss the message action rail"
              )
            }

            return {
              restingBackground,
              releasedBackground: releasedState.background,
              copiedFeedback: true,
              outsideDismissed: true,
              nestedActionDismissed: true,
            }
          } finally {
            await touchPage.close()
          }
        },
      },
      {
        id: "v2-ios-native-composer-insets-and-edit-layout",
        run: async () => {
          if (viewport.id !== "mobile") {
            return { skipped: "native iOS mobile composer geometry" }
          }

          const iosPage = await browser.newPage({
            viewport: { width: viewport.width, height: viewport.height },
            hasTouch: true,
            isMobile: true,
          })
          try {
            await waitForSimulator(iosPage)
            await openLongThread(iosPage)
            await iosPage.evaluate(() => {
              document.body.classList.add("platform-ios", "platform-native")
            })

            const textarea = iosPage.getByTestId("chat-composer-textarea")
            await textarea.waitFor({ state: "visible", timeout: 45_000 })

            const readGeometry = () =>
              iosPage.evaluate(() => {
                const box = (selector: string) => {
                  const element = document.querySelector(selector)
                  if (!element) throw new Error(`${selector} is missing`)
                  const rect = element.getBoundingClientRect()
                  return {
                    left: rect.left,
                    top: rect.top,
                    right: rect.right,
                    bottom: rect.bottom,
                    width: rect.width,
                    height: rect.height,
                  }
                }
                const command = box(".v2-mobile-command-region")
                const form = box(".composer-form-body")
                const dock = box(".v2-tab-bar")
                return {
                  command,
                  form,
                  dock,
                  topPadding: form.top - command.top,
                  dockGap: dock.top - form.bottom,
                  bottomPadding: command.bottom - dock.bottom,
                }
              })

            const resting = await readGeometry()
            if (Math.abs(resting.bottomPadding - 8) > 1) {
              throw new Error(
                `native iOS bottom clearance is ${resting.bottomPadding.toFixed(1)}px; expected 8px`
              )
            }

            await setScrollFraction(iosPage, 0.45)
            const followButton = iosPage.locator(".follow-button")
            await followButton.waitFor({ state: "visible", timeout: 5_000 })
            await textarea.fill("Keyboard geometry check")
            await textarea.focus()
            await iosPage.evaluate(() => {
              document.body.classList.add("ios-keyboard-open", "kb-open")
            })
            await iosPage.waitForTimeout(250)

            const keyboard = await readGeometry()
            const followDisplayWithKeyboard = await followButton.evaluate(
              (button) => getComputedStyle(button).display
            )
            if (Math.abs(keyboard.topPadding - 4) > 1) {
              throw new Error(
                `keyboard-open composer top padding is ${keyboard.topPadding.toFixed(1)}px; expected 4px`
              )
            }
            if (Math.abs(keyboard.dockGap - 4) > 1) {
              throw new Error(
                `keyboard-open composer-to-dock gap is ${keyboard.dockGap.toFixed(1)}px; expected 4px`
              )
            }
            if (Math.abs(keyboard.bottomPadding - 4) > 1) {
              throw new Error(
                `keyboard-open bottom clearance is ${keyboard.bottomPadding.toFixed(1)}px; expected 4px`
              )
            }
            if (keyboard.form.height > 100) {
              throw new Error(
                `keyboard-open composer is ${keyboard.form.height.toFixed(1)}px tall; expected no more than 100px`
              )
            }
            if (followDisplayWithKeyboard !== "none") {
              throw new Error(
                `scroll-to-bottom remained ${followDisplayWithKeyboard} while the iOS keyboard was open`
              )
            }

            await iosPage.evaluate(() => {
              document.body.classList.remove("ios-keyboard-open", "kb-open")
            })
            await textarea.fill("")
            await textarea.blur()

            const message = iosPage.locator('[data-message-id="sim-long-40"]')
            await message.scrollIntoViewIfNeeded()
            const actionGroup = message
              .getByRole("group", { name: "Message actions" })
              .first()
            await actionGroup.locator(".v2-response-actions-toggle").tap()
            await actionGroup
              .getByRole("button", { name: "Edit message" })
              .tap()
            const editStatus = iosPage.locator("#message-edit-status")
            await editStatus.waitFor({ state: "visible", timeout: 5_000 })
            await setScrollFraction(iosPage, 0.45)
            await iosPage.waitForTimeout(250)

            const editing = await iosPage.evaluate(() => {
              const form = document.querySelector<HTMLElement>(
                ".composer-form-body"
              )
              const status = document.querySelector<HTMLElement>(
                "#message-edit-status"
              )
              const cancel = document.querySelector<HTMLElement>(
                '#message-edit-status button[aria-label="Cancel message edit"]'
              )
              const dock = document.querySelector<HTMLElement>(".v2-tab-bar")
              const command = document.querySelector<HTMLElement>(
                ".v2-mobile-command-region"
              )
              const follow =
                document.querySelector<HTMLElement>(".follow-button")
              if (!form || !status || !cancel || !dock || !command) {
                throw new Error("message-edit composer geometry is incomplete")
              }
              const formBox = form.getBoundingClientRect()
              const statusBox = status.getBoundingClientRect()
              const cancelBox = cancel.getBoundingClientRect()
              const dockBox = dock.getBoundingClientRect()
              const commandBox = command.getBoundingClientRect()
              return {
                formWidth: formBox.width,
                statusWidth: statusBox.width,
                statusLeft: statusBox.left,
                statusRight: statusBox.right,
                formLeft: formBox.left,
                formRight: formBox.right,
                cancelHeight: cancelBox.height,
                cancelInside:
                  cancelBox.left >= statusBox.left - 1 &&
                  cancelBox.right <= statusBox.right + 1 &&
                  cancelBox.top >= statusBox.top - 1 &&
                  cancelBox.bottom <= statusBox.bottom + 1,
                bottomPadding: commandBox.bottom - dockBox.bottom,
                editingAttribute: form.dataset.editingMessage,
                followDisplay: follow ? getComputedStyle(follow).display : null,
              }
            })

            if (
              Math.abs(editing.statusLeft - editing.formLeft) > 1 ||
              Math.abs(editing.statusRight - editing.formRight) > 1 ||
              Math.abs(editing.statusWidth - editing.formWidth) > 1
            ) {
              throw new Error(
                `edit status is ${editing.statusWidth.toFixed(1)}px wide inside a ${editing.formWidth.toFixed(1)}px composer`
              )
            }
            if (!editing.cancelInside || editing.cancelHeight < 44) {
              throw new Error(
                `Cancel is not framed as a complete touch target (${editing.cancelHeight.toFixed(1)}px high, inside=${editing.cancelInside})`
              )
            }
            if (editing.editingAttribute !== "true") {
              throw new Error("composer did not expose its message-edit state")
            }
            if (editing.followDisplay && editing.followDisplay !== "none") {
              throw new Error(
                `scroll-to-bottom remained ${editing.followDisplay} during message editing`
              )
            }
            if (Math.abs(editing.bottomPadding - 8) > 1) {
              throw new Error(
                `edit-mode bottom clearance is ${editing.bottomPadding.toFixed(1)}px; expected 8px`
              )
            }

            await iosPage
              .getByRole("button", { name: "Cancel message edit" })
              .tap()
            await editStatus.waitFor({ state: "detached", timeout: 5_000 })

            return { resting, keyboard, editing }
          } finally {
            await iosPage.close()
          }
        },
      },
      {
        // The mobile command drawer: one full-bleed surface holding the
        // composer row above the primary dock. This scenario pins the geometry
        // that reads as a single object — shared left edge and width between
        // the two rows, controls on one centerline, transparent rows inside the
        // drawer — plus the 16px composer type that keeps iOS from zooming on
        // focus.
        id: "v2-composer-controls-share-centerline",
        run: async () => {
          if (viewport.id !== "mobile") {
            return { skipped: "mobile command-drawer geometry" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only composer geometry" }
          }

          const textarea = page.getByTestId("chat-composer-textarea")
          await textarea.waitFor({ state: "visible", timeout: 45_000 })

          // Resting geometry only: a restored draft or a focused field opens
          // the context deck and legitimately makes the drawer taller.
          await page.evaluate(() => {
            const field = document.querySelector(
              '[data-testid="chat-composer-textarea"]'
            ) as HTMLTextAreaElement | null
            if (!field) throw new Error("composer field is missing")
            const setValue = Object.getOwnPropertyDescriptor(
              HTMLTextAreaElement.prototype,
              "value"
            )?.set
            if (!setValue) throw new Error("textarea value setter is missing")
            setValue.call(field, "")
            field.dispatchEvent(new Event("input", { bubbles: true }))
            field.blur()
          })
          await page
            .locator('.composer-form-body[data-v2-composer-layout="idle"]')
            .waitFor({ state: "attached", timeout: 15_000 })
          await page.waitForTimeout(400)

          const metrics = await page.evaluate(() => {
            const readBox = (element: Element | null) => {
              if (!element) throw new Error("composer control is missing")
              const box = element.getBoundingClientRect()
              return {
                left: box.left,
                top: box.top,
                width: box.width,
                height: box.height,
                center: box.top + box.height / 2,
              }
            }

            const message = document.querySelector(
              '[data-testid="chat-composer-textarea"]'
            )
            if (!message) throw new Error("composer field is missing")
            const messageStyle = getComputedStyle(message)
            const form = document.querySelector(".composer-form-body")
            if (!form) throw new Error("composer surface is missing")
            const formStyle = getComputedStyle(form)
            const commandRegion = document.querySelector(
              ".v2-mobile-command-region"
            )
            if (!commandRegion) {
              throw new Error("command drawer is missing")
            }
            const commandRegionStyle = getComputedStyle(commandRegion)
            return {
              viewportWidth: window.innerWidth,
              commandRegion: readBox(commandRegion),
              commandRegionRadius: commandRegionStyle.borderRadius,
              form: readBox(form),
              formBackground: formStyle.backgroundColor,
              message: readBox(message),
              messagePadding: messageStyle.padding,
              messageFontSize: messageStyle.fontSize,
              messageLineHeight: messageStyle.lineHeight,
              add: readBox(
                document.querySelector(
                  'button[aria-label="Add context or action"]'
                )
              ),
              send: readBox(
                document.querySelector('button[aria-label="Send message"]')
              ),
              dock: readBox(document.querySelector(".v2-tab-bar")),
              dockBackground: getComputedStyle(
                document.querySelector(".v2-tab-bar")!
              ).backgroundColor,
              search: readBox(
                document.querySelector(".v2-tab-button.is-detached-search")
              ),
            }
          })

          const centers = [
            metrics.message.center,
            metrics.add.center,
            metrics.send.center,
          ]
          const maxCenterDelta = Math.max(...centers) - Math.min(...centers)
          if (maxCenterDelta > 1) {
            throw new Error(
              `composer controls differ by ${maxCenterDelta.toFixed(1)}px instead of sharing a centerline`
            )
          }

          const assertNear = (
            actual: number,
            expected: number,
            label: string
          ) => {
            if (Math.abs(actual - expected) > 1) {
              throw new Error(
                `${label} is ${actual.toFixed(1)}px; the command drawer requires ${expected}px`
              )
            }
          }

          // The drawer is full-bleed and anchored to the bottom edge: rounded
          // where it meets the feed, square where it meets the screen.
          assertNear(metrics.commandRegion.left, 0, "command region left edge")
          assertNear(
            metrics.commandRegion.width,
            metrics.viewportWidth,
            "command region width"
          )
          if (metrics.commandRegionRadius !== "20px 20px 0px 0px") {
            throw new Error(
              `command region radius is ${metrics.commandRegionRadius}; the command drawer requires 20px 20px 0px 0px`
            )
          }

          // Composer row and dock are the drawer's two rows, so they line up
          // with each other rather than with any fixed inset.
          assertNear(metrics.form.left, metrics.dock.left, "command row left")
          assertNear(
            metrics.form.width,
            metrics.dock.width,
            "command row width"
          )

          // Add uses the 44px touch minimum to preserve message-field width;
          // the text and Send controls retain their 48px resting geometry.
          assertNear(metrics.form.height, 48, "composer height")
          assertNear(metrics.message.height, 48, "message field height")
          assertNear(metrics.add.height, 44, "Add height")
          assertNear(metrics.send.height, 48, "Send height")
          assertNear(metrics.dock.height, 52, "dock height")
          if (metrics.search.width < 48 || metrics.search.width > 54) {
            throw new Error(
              `search width is ${metrics.search.width.toFixed(1)}px; command dock requires 48-54px`
            )
          }
          if (
            metrics.formBackground !== "rgba(0, 0, 0, 0)" ||
            metrics.dockBackground !== "rgba(0, 0, 0, 0)"
          ) {
            throw new Error(
              "composer and dock must stay transparent inside the shared command region"
            )
          }
          if (metrics.messagePadding !== "12px 16px 10px") {
            throw new Error(
              `message padding is ${metrics.messagePadding}; the command drawer requires 12px 16px 10px`
            )
          }
          // 16px is the floor that stops iOS zooming the page on focus.
          if (
            metrics.messageFontSize !== "16px" ||
            metrics.messageLineHeight !== "22px"
          ) {
            throw new Error(
              `message type is ${metrics.messageFontSize}/${metrics.messageLineHeight}; the command drawer requires 16px/22px`
            )
          }

          // The composer grows with newlines (#2191). While it is tall the
          // round Add/Send controls hug its bottom edge instead of drifting to
          // the middle, and the dock stays clear underneath.
          const grown = await page.evaluate(() => {
            const field = document.querySelector(
              '[data-testid="chat-composer-textarea"]'
            ) as HTMLTextAreaElement | null
            if (!field) throw new Error("composer field is missing")
            const setValue = Object.getOwnPropertyDescriptor(
              HTMLTextAreaElement.prototype,
              "value"
            )?.set
            if (!setValue) throw new Error("textarea value setter is missing")
            setValue.call(field, "one\ntwo\nthree\nfour")
            field.dispatchEvent(new Event("input", { bubbles: true }))
            return new Promise<{
              messageHeight: number
              messageBottom: number
              addBottom: number
              sendBottom: number
              dockTop: number
            }>((resolve) => {
              setTimeout(() => {
                const bottomOf = (selector: string) => {
                  const element = document.querySelector(selector)
                  if (!element) throw new Error(`${selector} is missing`)
                  return element.getBoundingClientRect().bottom
                }
                resolve({
                  messageHeight: field.getBoundingClientRect().height,
                  messageBottom: field.getBoundingClientRect().bottom,
                  addBottom: bottomOf(
                    'button[aria-label="Add context or action"]'
                  ),
                  sendBottom: bottomOf('button[aria-label="Send message"]'),
                  dockTop: document
                    .querySelector(".v2-tab-bar")!
                    .getBoundingClientRect().top,
                })
              }, 400)
            })
          })

          if (grown.messageHeight <= metrics.message.height + 1) {
            throw new Error(
              `composer stayed ${grown.messageHeight.toFixed(1)}px tall across four lines instead of growing`
            )
          }
          // Add remains centered in a 48px alignment slot, leaving its compact
          // 44px circle inset by 2px while the grown field stays bottom-pinned.
          assertNear(
            grown.addBottom,
            grown.messageBottom - 2,
            "grown Add bottom"
          )
          assertNear(grown.sendBottom, grown.messageBottom, "grown Send bottom")
          if (grown.dockTop < grown.messageBottom - 1) {
            throw new Error(
              `dock top ${grown.dockTop.toFixed(1)}px overlaps the grown composer bottom ${grown.messageBottom.toFixed(1)}px`
            )
          }

          // Hand the shared page back with an empty composer.
          await page.evaluate(() => {
            const field = document.querySelector(
              '[data-testid="chat-composer-textarea"]'
            ) as HTMLTextAreaElement | null
            if (!field) return
            const setValue = Object.getOwnPropertyDescriptor(
              HTMLTextAreaElement.prototype,
              "value"
            )?.set
            setValue?.call(field, "")
            field.dispatchEvent(new Event("input", { bubbles: true }))
            field.blur()
          })

          return {
            grownMessageHeight: grown.messageHeight,
            formCenter: metrics.form.center,
            messageCenter: metrics.message.center,
            addCenter: metrics.add.center,
            sendCenter: metrics.send.center,
            maxCenterDelta,
            commandRegion: `${metrics.commandRegion.width}×${metrics.commandRegion.height}`,
            composer: `${metrics.form.width}×${metrics.form.height}`,
            messageType: `${metrics.messageFontSize}/${metrics.messageLineHeight}`,
            dockHeight: metrics.dock.height,
          }
        },
      },
      {
        id: "v2-primary-dock-respects-surface-composer-contract",
        run: async () => {
          if (viewport.id === "desktop") {
            return {
              skipped: "desktop keeps primary navigation in the sidebar",
            }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only command ordering" }
          }

          const destinations = [
            { label: "Folders", expectsComposer: false },
            { label: "Social", expectsComposer: false },
            { label: "Search", expectsComposer: true },
            { label: "Chats", expectsComposer: true },
          ]
          const surfaceMetrics: Record<
            string,
            { composerCount: number; dockTop: number; gap: number | null }
          > = {}

          for (const destination of destinations) {
            await page
              .getByRole("button", { name: destination.label, exact: true })
              .last()
              .click()
            await page
              .locator(".v2-tab-bar")
              .waitFor({ state: "visible", timeout: 45_000 })
            await page.waitForTimeout(250)

            const metrics = await page.evaluate(() => {
              const commandRegion = document.querySelector(
                ".v2-mobile-command-region"
              )
              const form = document.querySelector(".composer-form-body")
              const dock = document.querySelector(".v2-tab-bar")
              const textarea = document.querySelector(
                '[data-testid="chat-composer-textarea"]'
              )
              if (!commandRegion || !dock) {
                throw new Error("primary dock owner is incomplete")
              }
              const dockBox = dock.getBoundingClientRect()
              const formBox = form?.getBoundingClientRect()
              return {
                dockTop: dockBox.top,
                gap: formBox ? dockBox.top - formBox.bottom : null,
                composerCount: document.querySelectorAll(
                  '[data-testid="chat-composer-textarea"]'
                ).length,
                formPresent: !!form,
                textareaPresent: !!textarea,
                sameOwner:
                  commandRegion.contains(dock) &&
                  (!form || commandRegion.contains(form)),
              }
            })

            const expectedCount = destination.expectsComposer ? 1 : 0
            if (metrics.composerCount !== expectedCount) {
              throw new Error(
                `${destination.label} rendered ${metrics.composerCount} composers; expected ${expectedCount}`
              )
            }
            if (
              metrics.formPresent !== destination.expectsComposer ||
              metrics.textareaPresent !== destination.expectsComposer
            ) {
              throw new Error(
                `${destination.label} composer shell does not match its surface contract`
              )
            }
            if (!metrics.sameOwner) {
              throw new Error(
                `${destination.label} split its command controls across separate owners`
              )
            }
            if (
              destination.expectsComposer &&
              metrics.gap !== null &&
              (metrics.gap < -1 || metrics.gap > 14)
            ) {
              throw new Error(
                `${destination.label} dock is ${metrics.gap.toFixed(1)}px from the composer instead of directly below it`
              )
            }

            surfaceMetrics[destination.label] = {
              composerCount: metrics.composerCount,
              dockTop: metrics.dockTop,
              gap: metrics.gap,
            }
          }

          return surfaceMetrics
        },
      },
      {
        id: "v2-desktop-breakpoint-contract",
        run: async () => {
          if (viewport.id !== "tablet") {
            return { skipped: "tablet-only responsive shell boundary" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only responsive shell boundary" }
          }

          const readShellMode = async () =>
            page.evaluate(() => {
              const desktopSidebar = document.querySelector(
                ".v2-desktop-sidebar"
              )
              const mobileDock = document.querySelector(".v2-tab-bar")
              return {
                width: window.innerWidth,
                desktopSidebarVisible:
                  desktopSidebar !== null &&
                  getComputedStyle(desktopSidebar).display !== "none",
                mobileDockVisible:
                  mobileDock !== null &&
                  getComputedStyle(mobileDock).display !== "none",
              }
            })

          await page.setViewportSize({ width: 1023, height: 900 })
          await page.waitForTimeout(250)
          const tablet = await readShellMode()
          if (tablet.desktopSidebarVisible || !tablet.mobileDockVisible) {
            throw new Error(
              `1023px should keep the mobile shell: ${JSON.stringify(tablet)}`
            )
          }

          await page.setViewportSize({ width: 1024, height: 900 })
          await page
            .locator(".v2-desktop-sidebar")
            .waitFor({ state: "visible", timeout: 45_000 })
          await page.waitForTimeout(250)
          const desktop = await readShellMode()
          if (!desktop.desktopSidebarVisible || desktop.mobileDockVisible) {
            throw new Error(
              `1024px should enter the desktop shell: ${JSON.stringify(desktop)}`
            )
          }

          return { tablet, desktop }
        },
      },
      {
        id: "v2-files-knowledge-graph-fills-tray",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only Files graph geometry" }
          }

          await page.evaluate(() => window.__dittoSimulator!.openFilesSurface())
          await page
            .getByRole("button", { name: "Open Memories folder" })
            .click()
          await page.getByRole("button", { name: "Open Your Graph" }).click()
          await page
            .getByRole("application", {
              name: /Interactive memory graph grouped into topic regions/,
            })
            .waitFor({ state: "visible", timeout: 45_000 })
          await page.waitForTimeout(250)

          const geometry = await page.evaluate(() => {
            const graph = document.querySelector<HTMLElement>(
              ".v2-memory-files-graph"
            )
            const stage = document.querySelector<HTMLElement>(
              ".v2-memory-canvas-stage"
            )
            const heading = document.querySelector<HTMLElement>(
              ".v2-storage-file-heading"
            )
            if (!graph || !stage || !heading) {
              throw new Error("Files knowledge graph layout is incomplete")
            }
            const graphRect = graph.getBoundingClientRect()
            const stageRect = stage.getBoundingClientRect()
            const headingRect = heading.getBoundingClientRect()
            return {
              graphTop: graphRect.top,
              graphBottom: graphRect.bottom,
              graphHeight: graphRect.height,
              stageTop: stageRect.top,
              stageBottom: stageRect.bottom,
              stageHeight: stageRect.height,
              headingBottom: headingRect.bottom,
            }
          })

          if (geometry.stageHeight < 320) {
            throw new Error(
              `knowledge graph stage collapsed to ${geometry.stageHeight.toFixed(1)}px`
            )
          }
          if (geometry.graphTop < geometry.headingBottom - 1) {
            throw new Error("knowledge graph renders above its Files heading")
          }
          if (
            geometry.stageTop < geometry.graphTop - 1 ||
            geometry.stageBottom > geometry.graphBottom + 1
          ) {
            throw new Error(
              `knowledge graph stage escaped its tray: ${JSON.stringify(geometry)}`
            )
          }

          return geometry
        },
      },
      {
        id: "v2-files-chat-stream-keeps-shell-mounted",
        run: async () => {
          if (viewport.id === "desktop") {
            return { skipped: "mobile shell remount regression" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only shell invariant" }
          }

          await page.evaluate(() => window.__dittoSimulator!.openFilesSurface())
          await page.waitForFunction(
            () => !document.querySelector(".messages-scroll-view")
          )
          await page.evaluate(() =>
            window.__dittoSimulator!.openThread("sim-history-long")
          )
          await page
            .locator('[data-message-id="sim-long-40"]')
            .waitFor({ state: "attached", timeout: 45_000 })

          const mainContent = await page
            .locator("#main-content")
            .elementHandle()
          const textarea = await page
            .getByTestId("chat-composer-textarea")
            .elementHandle()
          if (!mainContent || !textarea) {
            throw new Error("shell identity nodes are missing")
          }

          await sendMessage(page, `surface-finalize ${viewport.id}`)
          await page.getByTestId("chat-composer-textarea").focus()
          await page
            .getByText(/Simulator streamed response paragraph 1/)
            .waitFor({ state: "visible", timeout: 45_000 })
          await page.waitForTimeout(1200)

          const identity = await page.evaluate(
            ({ main, composer }) => ({
              sameMain: document.querySelector("#main-content") === main,
              sameComposer:
                document.querySelector(
                  '[data-testid="chat-composer-textarea"]'
                ) === composer,
              focused: document.activeElement === composer,
            }),
            { main: mainContent, composer: textarea }
          )
          if (!identity.sameMain || !identity.sameComposer) {
            throw new Error(
              `shell identity changed: ${JSON.stringify(identity)}`
            )
          }
          if (!identity.focused) {
            throw new Error("composer lost focus during stream finalization")
          }
          return identity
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
          if ((await page.locator('[data-app-shell="v2"]').count()) > 0) {
            return {
              skipped:
                "V2 intentionally removes the legacy Agent Tasks right-pane modal",
            }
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
          if ((await page.locator('[data-app-shell="v2"]').count()) > 0) {
            return {
              skipped:
                "V2 intentionally removes the legacy Files-to-Agent-Tasks path",
            }
          }
          const before = await setScrollFraction(page, 0.45)
          await page.evaluate(() => {
            window.__dittoSimulator!.openFilesPreview()
          })
          await page
            .locator(".widescreen-sidebar-view-header")
            .getByRole("button", { name: /^Agent Tasks/ })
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
        id: "v2-mobile-sidebar-stage-reveal-preserves-shell",
        run: async () => {
          if (viewport.id === "desktop") {
            return { skipped: "mobile and tablet sidebar interaction" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only sidebar interaction" }
          }

          await page.evaluate(() => window.__dittoSimulator!.openNewChat())
          await page
            .getByRole("button", { name: "Open profile menu" })
            .waitFor({ state: "visible", timeout: 45_000 })

          const mainContent = await page
            .locator("#main-content")
            .elementHandle()
          const composer = await page
            .getByTestId("chat-composer-textarea")
            .elementHandle()
          if (!mainContent || !composer) {
            throw new Error("V2 shell identity nodes are missing")
          }
          await page.getByTestId("chat-composer-textarea").fill("Sidebar draft")

          const trigger = page.getByRole("button", {
            name: "Open profile menu",
          })
          await trigger.click()
          await page
            .getByRole("dialog", {
              name: "Account and workspace sidebar",
            })
            .waitFor({ state: "visible", timeout: 45_000 })
          await page.waitForTimeout(300)

          const openState = await page.evaluate((main) => {
            const shell =
              document.querySelector<HTMLElement>(".v2-product-shell")
            const stage = document.querySelector<HTMLElement>(".v2-shell-stage")
            const sidebar =
              document.querySelector<HTMLElement>("#v2-mobile-sidebar")
            if (!shell || !stage || !sidebar) {
              throw new Error("mobile sidebar reveal nodes are missing")
            }

            const stageRect = stage.getBoundingClientRect()
            const sidebarRect = sidebar.getBoundingClientRect()
            return {
              mainIdentity: document.querySelector("#main-content") === main,
              shellOpen: shell.classList.contains("is-mobile-sidebar-open"),
              stageHidden: stage.getAttribute("aria-hidden") === "true",
              stageInert: stage.inert,
              stageLeft: stageRect.left,
              stageHeight: stageRect.height,
              stageTop: stageRect.top,
              stageWidth: stageRect.width,
              sidebarLeft: sidebarRect.left,
              sidebarWidth: sidebarRect.width,
              viewportWidth: window.innerWidth,
            }
          }, mainContent)

          if (!openState.mainIdentity || !openState.shellOpen) {
            throw new Error(
              `sidebar reveal replaced the shell: ${JSON.stringify(openState)}`
            )
          }
          if (!openState.stageHidden || !openState.stageInert) {
            throw new Error(
              `foreground stage stayed interactive: ${JSON.stringify(openState)}`
            )
          }
          if (Math.abs(openState.stageLeft - openState.sidebarWidth) > 2) {
            throw new Error(
              `stage and sidebar do not meet: ${JSON.stringify(openState)}`
            )
          }
          if (
            Math.abs(openState.stageWidth - openState.viewportWidth * 0.72) > 2
          ) {
            throw new Error(
              `foreground stage did not use the reference scale: ${JSON.stringify(openState)}`
            )
          }
          const viewportHeight = viewport.height
          if (
            Math.abs(openState.stageHeight - viewportHeight * 0.72) > 2 ||
            Math.abs(openState.stageTop - viewportHeight * 0.14) > 2
          ) {
            throw new Error(
              `foreground stage was not centered vertically: ${JSON.stringify(openState)}`
            )
          }
          if (
            openState.sidebarLeft !== 0 ||
            Math.abs(
              openState.sidebarWidth -
                Math.min(openState.viewportWidth * 0.84, 720)
            ) > 2
          ) {
            throw new Error(
              `sidebar reveal geometry is outside its contract: ${JSON.stringify(openState)}`
            )
          }

          await page.getByRole("button", { name: "Close sidebar" }).click()
          await page
            .getByRole("dialog", {
              name: "Account and workspace sidebar",
            })
            .waitFor({ state: "detached", timeout: 45_000 })
          // The menu unmount timer and foreground-sheet transition intentionally
          // share a duration. Headless Chrome can defer the final transform
          // frame until after the timer callback, so wait for the rendered
          // stage to settle instead of sampling at an arbitrary 80 ms offset.
          await page.waitForFunction(
            () => {
              const stage =
                document.querySelector<HTMLElement>(".v2-shell-stage")
              return stage && Math.abs(stage.getBoundingClientRect().left) <= 2
            },
            undefined,
            { timeout: 2_000 }
          )

          const closedState = await page.evaluate(
            ({ main, textarea }) => {
              const stage =
                document.querySelector<HTMLElement>(".v2-shell-stage")
              const shell =
                document.querySelector<HTMLElement>(".v2-product-shell")
              return {
                composerIdentity:
                  document.querySelector(
                    '[data-testid="chat-composer-textarea"]'
                  ) === textarea,
                draft: (textarea as HTMLTextAreaElement).value,
                focusedLabel:
                  document.activeElement?.getAttribute("aria-label"),
                mainIdentity: document.querySelector("#main-content") === main,
                shellOpen:
                  shell?.classList.contains("is-mobile-sidebar-open") ?? true,
                stageHidden: stage?.hasAttribute("aria-hidden") ?? true,
                stageInert: stage?.inert ?? true,
                stageLeft: stage?.getBoundingClientRect().left ?? -1,
              }
            },
            { main: mainContent, textarea: composer }
          )

          if (
            !closedState.mainIdentity ||
            !closedState.composerIdentity ||
            closedState.draft !== "Sidebar draft" ||
            closedState.shellOpen ||
            closedState.stageHidden ||
            closedState.stageInert ||
            Math.abs(closedState.stageLeft) > 2
          ) {
            throw new Error(
              `sidebar close did not restore the same stage: ${JSON.stringify(closedState)}`
            )
          }
          if (closedState.focusedLabel !== "Open profile menu") {
            throw new Error(
              `sidebar close did not restore trigger focus: ${JSON.stringify(closedState)}`
            )
          }

          return { openState, closedState }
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
          if ((await page.locator('[data-app-shell="v2"]').count()) > 0) {
            return {
              skipped:
                "V2 uses one shared sidebar instead of the legacy Agents virtual list",
            }
          }

          const sidebar = page.getByTestId("agent-sidebar-scroll")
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
        id: "mobile-chat-directory-surface-thread-scrolls-to-bottom",
        run: async () => {
          if (viewport.id === "desktop") {
            return {
              skipped: "mobile chat directory is not present on desktop",
            }
          }
          await setScrollFraction(page, 0.35)
          const isV2Shell =
            (await page.locator('[data-app-shell="v2"]').count()) > 0
          if (isV2Shell) {
            await page.locator(".v2-header-back").click()
            await page
              .getByRole("button", { name: "Folders", exact: true })
              .last()
              .click()
          } else {
            await page.locator('button[aria-label="Open menu"]').last().click()
            await page.getByRole("button", { name: "Memories" }).click()
          }
          await page.waitForFunction(
            () => !document.querySelector(".messages-scroll-view"),
            undefined,
            { timeout: 45_000 }
          )
          if (isV2Shell) {
            await page
              .getByRole("button", { name: "Chats", exact: true })
              .last()
              .click()
            await page
              .locator(".messages-scroll-view")
              .waitFor({ state: "attached", timeout: 45_000 })
            await page
              .getByRole("region", { name: "Chats", exact: true })
              .waitFor({ state: "visible", timeout: 45_000 })
          } else {
            await page.locator('button[aria-label="Open menu"]').last().click()
          }
          await page
            .getByRole("button", { name: /^Launch/ })
            .last()
            .click()
          await page.locator('[data-message-id="sim-long-40"]').waitFor({
            state: "attached",
            timeout: 45_000,
          })
          await page.waitForTimeout(800)
          const after = await readScroll(page)
          if (!after.wasAtBottom && after.fractionFromTop < 0.85) {
            throw new Error(
              `expected bottom after selecting thread from mobile chat directory, got fraction ${after.fractionFromTop.toFixed(3)}`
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
          const approvalInsideActivity = await applyButton.evaluate(
            (button) => !!button.closest('[data-chat-card="activity"]')
          )
          if (approvalInsideActivity) {
            throw new Error(
              "automation proposal did not remain actionable outside the collapsed activity group"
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
            activityExpanded:
              (await activityToggle.getAttribute("aria-expanded")) === "true",
            approvalOutsideActivity: true,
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
            const buttons = actionRow?.querySelectorAll("button") ?? []
            return {
              actionRow: rect(actionRow),
              approvalCard: rect(button.closest(".my-2")),
              createButton: rect(buttons.item(0)),
              editButton: rect(buttons.item(1)),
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
        closingPages.add(page)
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
