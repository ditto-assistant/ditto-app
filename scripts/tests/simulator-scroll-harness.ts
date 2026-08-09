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

const MOBILE_VIEWPORT_WIDTH = Number(
  process.env.SCROLL_HARNESS_MOBILE_WIDTH ?? "390"
)

const ALL_VIEWPORTS = [
  { id: "mobile", width: MOBILE_VIEWPORT_WIDTH, height: 844 },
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
        id: "v2-composer-controls-share-centerline",
        run: async () => {
          if (viewport.id !== "mobile") {
            return { skipped: "mobile onboarding-simulator geometry" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only composer geometry" }
          }

          const textarea = page.getByTestId("chat-composer-textarea")
          await textarea.waitFor({ state: "visible", timeout: 45_000 })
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
              throw new Error("monolithic command region is missing")
            }
            const commandRegionStyle = getComputedStyle(commandRegion)
            return {
              viewportWidth: window.innerWidth,
              commandRegion: readBox(commandRegion),
              commandRegionRadius: commandRegionStyle.borderRadius,
              form: readBox(form),
              formPadding: formStyle.padding,
              formBackground: formStyle.backgroundColor,
              formGap: formStyle.gap,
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
                `${label} is ${actual.toFixed(1)}px; onboarding simulator requires ${expected}px`
              )
            }
          }

          assertNear(metrics.commandRegion.left, 4, "command region left edge")
          assertNear(
            metrics.commandRegion.width,
            metrics.viewportWidth - 8,
            "command region width"
          )
          assertNear(metrics.form.left, metrics.dock.left, "command row left")
          assertNear(
            metrics.form.width,
            metrics.dock.width,
            "command row width"
          )
          assertNear(metrics.form.height, 44, "composer height")
          assertNear(metrics.message.height, 44, "message field height")
          assertNear(metrics.add.height, 44, "Add height")
          assertNear(metrics.send.height, 44, "Send height")
          assertNear(metrics.dock.height, 48, "dock height")
          assertNear(metrics.search.width, 48, "search width")
          if (metrics.commandRegionRadius !== "0px") {
            throw new Error(
              `command region radius is ${metrics.commandRegionRadius}; edge-to-edge command bar requires 0px`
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
          if (metrics.formPadding !== "0px") {
            throw new Error(
              `composer padding is ${metrics.formPadding}; compact command bar requires 0px`
            )
          }
          if (metrics.formGap !== "6px") {
            throw new Error(
              `composer gap is ${metrics.formGap}; compact command bar requires 6px`
            )
          }
          if (metrics.messagePadding !== "11px 14px 9px") {
            throw new Error(
              `message padding is ${metrics.messagePadding}; compact command bar requires 11px 14px 9px`
            )
          }
          if (
            metrics.messageFontSize !== "16px" ||
            metrics.messageLineHeight !== "20px"
          ) {
            throw new Error(
              `message type is ${metrics.messageFontSize}/${metrics.messageLineHeight}; compact command bar requires 16px/20px`
            )
          }

          return {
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
        id: "v2-primary-dock-follows-persistent-composer",
        run: async () => {
          if (viewport.id === "desktop") {
            return {
              skipped: "desktop keeps primary navigation in the sidebar",
            }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only command ordering" }
          }

          await page.evaluate(() => {
            ;(
              window as Window & { __v2PersistentComposer?: Element | null }
            ).__v2PersistentComposer = document.querySelector(
              '[data-testid="chat-composer-textarea"]'
            )
          })

          const destinations = ["Files", "Friends", "Search", "Chats"]
          const surfaceMetrics: Record<
            string,
            { composerBottom: number; dockTop: number; gap: number }
          > = {}

          for (const destination of destinations) {
            await page
              .getByRole("button", { name: destination, exact: true })
              .last()
              .click()
            const textarea = page.getByTestId("chat-composer-textarea")
            await textarea.waitFor({ state: "visible", timeout: 45_000 })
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
              if (!commandRegion || !form || !dock || !textarea) {
                throw new Error("primary command stack is incomplete")
              }
              const formBox = form.getBoundingClientRect()
              const dockBox = dock.getBoundingClientRect()
              const original = (
                window as Window & {
                  __v2PersistentComposer?: Element | null
                }
              ).__v2PersistentComposer
              return {
                composerBottom: formBox.bottom,
                dockTop: dockBox.top,
                gap: dockBox.top - formBox.bottom,
                sameComposer: textarea === original,
                composerCount: document.querySelectorAll(
                  '[data-testid="chat-composer-textarea"]'
                ).length,
                sameOwner:
                  commandRegion.contains(form) && commandRegion.contains(dock),
              }
            })

            if (!metrics.sameComposer) {
              throw new Error(
                `composer remounted while navigating to ${destination}`
              )
            }
            if (metrics.composerCount !== 1) {
              throw new Error(
                `${destination} rendered ${metrics.composerCount} composers`
              )
            }
            if (!metrics.sameOwner) {
              throw new Error(
                `${destination} split the composer and dock across separate owners`
              )
            }
            if (metrics.gap < -1 || metrics.gap > 14) {
              throw new Error(
                `${destination} dock is ${metrics.gap.toFixed(1)}px from the composer instead of directly below it`
              )
            }

            surfaceMetrics[destination] = {
              composerBottom: metrics.composerBottom,
              dockTop: metrics.dockTop,
              gap: metrics.gap,
            }
          }

          return surfaceMetrics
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
        id: "v2-mobile-settings-drawer-fits-all-panels",
        run: async () => {
          if (viewport.id !== "mobile") {
            return { skipped: "mobile settings drawer containment" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only settings drawer containment" }
          }

          await page.evaluate(() => window.__dittoSimulator!.openFilesSurface())
          await page
            .locator('[data-main-surface="files"]')
            .waitFor({ state: "visible", timeout: 45_000 })

          const filesSurface = await page
            .locator('[data-main-surface="files"]')
            .elementHandle()
          if (!filesSurface) throw new Error("Files surface is missing")
          const initialUrl = page.url()
          const initialScreenUrl = new URL(initialUrl)
          const initialScreenPath = `${initialScreenUrl.pathname}${initialScreenUrl.hash}`

          await page
            .getByRole("button", { name: "Open sidebar" })
            .last()
            .click()
          const drawer = page.getByRole("dialog", {
            name: "Account and workspace sidebar",
          })
          await drawer.waitFor({ state: "visible", timeout: 45_000 })

          const labels = await drawer
            .locator(".v2-sidebar-settings-link")
            .allInnerTexts()
          if (labels.length === 0) {
            throw new Error("settings drawer has no destinations")
          }

          const widths: Record<string, number> = {}
          for (let index = 0; index < labels.length; index += 1) {
            const label = labels[index]?.trim() || `item-${index}`
            await drawer.locator(".v2-sidebar-settings-link").nth(index).click()
            const settingsScroll = drawer.locator(".settings-surface-scroll")
            await settingsScroll.waitFor({ state: "visible", timeout: 45_000 })
            await page.waitForTimeout(350)

            const metrics = await page.evaluate(
              ({ surface, expectedScreenPath }) => {
                const detail = document.querySelector(
                  ".v2-mobile-utility-detail.is-settings"
                )
                const inline = document.querySelector(
                  ".v2-mobile-settings-inline"
                )
                const content = inline?.querySelector(
                  ":scope > .settings-surface-content"
                )
                const panel = inline?.querySelector(".settings-surface-panel")
                const scroll = inline?.querySelector(".settings-surface-scroll")
                const elements = { detail, inline, content, panel, scroll }
                const missing = Object.entries(elements)
                  .filter(([, element]) => !element)
                  .map(([name]) => name)
                if (missing.length > 0) {
                  throw new Error(
                    `settings drawer is missing ${missing.join(", ")}`
                  )
                }

                const widths = Object.fromEntries(
                  Object.entries(elements).map(([name, element]) => {
                    const node = element as HTMLElement
                    return [
                      name,
                      {
                        client: node.clientWidth,
                        offset: node.offsetWidth,
                        scroll: node.scrollWidth,
                        overflow: node.scrollWidth - node.offsetWidth,
                      },
                    ]
                  })
                )
                const overflowing = Object.entries(widths).filter(
                  ([, width]) => width.overflow > 1
                )
                const scrollElement = scroll as HTMLElement
                const scrollRect = scrollElement.getBoundingClientRect()
                const offenders = Array.from(
                  scrollElement.querySelectorAll<HTMLElement>("*")
                )
                  .map((element) => {
                    const rect = element.getBoundingClientRect()
                    return {
                      tag: element.tagName,
                      className: element.className,
                      width: rect.width,
                      right: rect.right,
                      spill: rect.right - scrollRect.right,
                      scrollWidth: element.scrollWidth,
                      overflowX: getComputedStyle(element).overflowX,
                    }
                  })
                  .filter(
                    (entry) =>
                      entry.spill > 1 ||
                      (entry.scrollWidth > scrollElement.clientWidth + 1 &&
                        entry.overflowX !== "auto" &&
                        entry.overflowX !== "scroll")
                  )
                  .sort((a, b) => b.spill - a.spill)
                  .slice(0, 8)
                const settingsTab = scrollElement.dataset.settingsTab ?? ""
                const maxScrollTop = Math.max(
                  0,
                  scrollElement.scrollHeight - scrollElement.clientHeight
                )
                scrollElement.scrollTop = scrollElement.scrollHeight
                const reachedScrollTop = scrollElement.scrollTop
                scrollElement.scrollTop = 0
                const usesLegacyPanelAdapter = settingsTab !== "models"
                const styleOffenders = usesLegacyPanelAdapter
                  ? Array.from(
                      scrollElement.querySelectorAll<HTMLElement>(
                        '[data-slot="card"], .shadow-xs, .shadow-sm, .shadow-md, .shadow-lg, .shadow-surface, button, [data-slot="input"], [data-slot="textarea"]'
                      )
                    )
                      .map((element) => {
                        const style = getComputedStyle(element)
                        const isCard = element.dataset.slot === "card"
                        const isGroupedSettingsCard =
                          element.classList.contains(
                            "v2-interface-settings-group-body"
                          )
                        const isControl =
                          element.matches("button") ||
                          element.matches('[data-slot="input"]') ||
                          element.matches('[data-slot="textarea"]')
                        const hasLegacyShadowClass = element.matches(
                          ".shadow-xs, .shadow-sm, .shadow-md, .shadow-lg, .shadow-surface"
                        )
                        return {
                          tag: element.tagName,
                          slot: element.dataset.slot ?? "",
                          className: element.className,
                          shadow: style.boxShadow,
                          backgroundImage: style.backgroundImage,
                          borderRadius: style.borderRadius,
                          invalid:
                            (isCard && style.boxShadow !== "none") ||
                            (hasLegacyShadowClass &&
                              style.boxShadow !== "none") ||
                            (isControl && style.backgroundImage !== "none") ||
                            (isCard &&
                              !isGroupedSettingsCard &&
                              style.borderRadius !== "0px"),
                        }
                      })
                      .filter((entry) => entry.invalid)
                      .slice(0, 8)
                  : []
                return {
                  widths,
                  overflowing,
                  offenders,
                  settingsTab,
                  maxScrollTop,
                  reachedScrollTop,
                  usesLegacyPanelAdapter,
                  styleOffenders,
                  sameSurface:
                    document.querySelector('[data-main-surface="files"]') ===
                    surface,
                  sameUrl:
                    `${window.location.pathname}${window.location.hash}` ===
                    expectedScreenPath,
                  currentUrl: window.location.href,
                  expectedScreenPath,
                }
              },
              { surface: filesSurface, expectedScreenPath: initialScreenPath }
            )

            if (!metrics.sameSurface || !metrics.sameUrl) {
              throw new Error(
                `${label} changed the underlying Files screen: ${JSON.stringify(metrics)}`
              )
            }
            if (metrics.overflowing.length > 0) {
              throw new Error(
                `${label} overflows the settings drawer: ${JSON.stringify({ overflowing: metrics.overflowing, widths: metrics.widths, offenders: metrics.offenders })}`
              )
            }
            if (!metrics.settingsTab) {
              throw new Error(`${label} does not expose its settings tab id`)
            }
            if (
              metrics.maxScrollTop > 1 &&
              metrics.reachedScrollTop < metrics.maxScrollTop - 1
            ) {
              throw new Error(
                `${label} cannot reach the bottom of its settings panel: ${JSON.stringify(metrics)}`
              )
            }
            if (metrics.styleOffenders.length > 0) {
              throw new Error(
                `${label} still uses legacy card or control effects: ${JSON.stringify(metrics.styleOffenders)}`
              )
            }

            widths[label] = metrics.widths.scroll.client
            await drawer.getByRole("button", { name: "Back to menu" }).click()
            await drawer
              .locator(".v2-sidebar-settings-link")
              .first()
              .waitFor({ state: "visible", timeout: 45_000 })
          }

          await drawer.getByRole("button", { name: "Close sidebar" }).click()
          return { destinations: labels.length, widths }
        },
      },
      {
        id: "v2-desktop-settings-panels-share-v2-language",
        run: async () => {
          if (viewport.id !== "desktop") {
            return { skipped: "desktop settings visual language" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only desktop settings visual language" }
          }

          await page.getByRole("button", { name: "Open Settings" }).click()
          const sidebar = page.locator(".v2-desktop-sidebar")
          const links = sidebar.locator(".v2-sidebar-settings-link")
          await links.first().waitFor({ state: "visible", timeout: 45_000 })
          const labels = await links.allInnerTexts()
          if (labels.length === 0) {
            throw new Error("desktop settings sidebar has no destinations")
          }

          const adaptedTabs: string[] = []
          for (let index = 0; index < labels.length; index += 1) {
            const label = labels[index]?.trim() || `item-${index}`
            await links.nth(index).click()
            await page.waitForTimeout(300)

            if (label === "Account") {
              await page
                .locator(
                  '[data-main-surface="account"], [data-main-surface="settings"]'
                )
                .waitFor({ state: "visible", timeout: 45_000 })
              continue
            }

            const settingsScroll = page.locator(
              ".v2-settings-detail .settings-surface-scroll"
            )
            await settingsScroll.waitFor({ state: "visible", timeout: 45_000 })

            const metrics = await settingsScroll.evaluate((scrollElement) => {
              const settingsTab = scrollElement.dataset.settingsTab ?? ""
              const usesLegacyPanelAdapter = settingsTab !== "models"
              const detail = scrollElement.closest(
                ".v2-settings-detail"
              ) as HTMLElement | null
              const usagePage = scrollElement.closest(
                ".v2-usage-page"
              ) as HTMLElement | null
              const scrollCandidates = [detail, usagePage, scrollElement]
                .filter(
                  (element, index, elements): element is HTMLElement =>
                    Boolean(element) && elements.indexOf(element) === index
                )
                .map((element) => {
                  const style = getComputedStyle(element)
                  const maxScrollTop = Math.max(
                    0,
                    element.scrollHeight - element.clientHeight
                  )
                  const canOwnScroll =
                    (style.overflowY === "auto" ||
                      style.overflowY === "scroll") &&
                    maxScrollTop > 1
                  let reachedScrollTop = element.scrollTop
                  if (canOwnScroll) {
                    element.scrollTop = element.scrollHeight
                    reachedScrollTop = element.scrollTop
                    element.scrollTop = 0
                  }
                  return {
                    className: element.className,
                    clientHeight: element.clientHeight,
                    scrollHeight: element.scrollHeight,
                    overflowY: style.overflowY,
                    maxScrollTop,
                    canOwnScroll,
                    reachedScrollTop,
                  }
                })
              const detailIsClippingContent = Boolean(
                detail && detail.scrollHeight > detail.clientHeight + 1
              )
              const workingScrollOwners = scrollCandidates.filter(
                (candidate) =>
                  candidate.canOwnScroll &&
                  candidate.reachedScrollTop >= candidate.maxScrollTop - 1
              )
              const scrollRect = scrollElement.getBoundingClientRect()
              const overflow =
                scrollElement.scrollWidth - scrollElement.clientWidth
              const layoutOffenders = Array.from(
                scrollElement.querySelectorAll<HTMLElement>("*")
              )
                .map((element) => {
                  const rect = element.getBoundingClientRect()
                  return {
                    tag: element.tagName,
                    className: element.className,
                    spill: rect.right - scrollRect.right,
                    scrollWidth: element.scrollWidth,
                    overflowX: getComputedStyle(element).overflowX,
                  }
                })
                .filter(
                  (entry) =>
                    entry.spill > 1 ||
                    (entry.scrollWidth > scrollElement.clientWidth + 1 &&
                      entry.overflowX !== "auto" &&
                      entry.overflowX !== "scroll")
                )
                .sort((a, b) => b.spill - a.spill)
                .slice(0, 8)
              const styleOffenders = usesLegacyPanelAdapter
                ? Array.from(
                    scrollElement.querySelectorAll<HTMLElement>(
                      '[data-slot="card"], .shadow-xs, .shadow-sm, .shadow-md, .shadow-lg, .shadow-surface, button, [data-slot="input"], [data-slot="textarea"]'
                    )
                  )
                    .map((element) => {
                      const style = getComputedStyle(element)
                      const isCard = element.dataset.slot === "card"
                      const isGroupedSettingsCard = element.classList.contains(
                        "v2-interface-settings-group-body"
                      )
                      const isControl =
                        element.matches("button") ||
                        element.matches('[data-slot="input"]') ||
                        element.matches('[data-slot="textarea"]')
                      const hasLegacyShadowClass = element.matches(
                        ".shadow-xs, .shadow-sm, .shadow-md, .shadow-lg, .shadow-surface"
                      )
                      return {
                        tag: element.tagName,
                        slot: element.dataset.slot ?? "",
                        className: element.className,
                        shadow: style.boxShadow,
                        backgroundImage: style.backgroundImage,
                        borderRadius: style.borderRadius,
                        invalid:
                          (isCard && style.boxShadow !== "none") ||
                          (hasLegacyShadowClass &&
                            style.boxShadow !== "none") ||
                          (isControl && style.backgroundImage !== "none") ||
                          (isCard &&
                            !isGroupedSettingsCard &&
                            style.borderRadius !== "0px"),
                      }
                    })
                    .filter((entry) => entry.invalid)
                    .slice(0, 8)
                : []
              return {
                settingsTab,
                usesLegacyPanelAdapter,
                detailIsClippingContent,
                scrollCandidates,
                workingScrollOwners,
                overflow,
                layoutOffenders,
                styleOffenders,
              }
            })

            if (!metrics.settingsTab) {
              throw new Error(`${label} does not expose its settings tab id`)
            }
            if (
              metrics.detailIsClippingContent &&
              metrics.workingScrollOwners.length === 0
            ) {
              throw new Error(
                `${label} clips content without a working vertical scroll owner: ${JSON.stringify(metrics.scrollCandidates)}`
              )
            }
            if (metrics.workingScrollOwners.length > 1) {
              throw new Error(
                `${label} has nested page-level scroll owners instead of one Luma-style native scroll region: ${JSON.stringify(metrics.workingScrollOwners)}`
              )
            }
            if (metrics.overflow > 1) {
              throw new Error(
                `${label} overflows desktop settings: ${JSON.stringify(metrics)}`
              )
            }
            if (metrics.styleOffenders.length > 0) {
              throw new Error(
                `${label} still uses legacy desktop effects: ${JSON.stringify(metrics.styleOffenders)}`
              )
            }
            if (metrics.usesLegacyPanelAdapter) {
              adaptedTabs.push(metrics.settingsTab)
            }
          }

          return {
            destinations: labels.length,
            adaptedTabs: adaptedTabs.length,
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
                "V2 uses one contextual Chats sidebar instead of the legacy Agents virtual list",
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
              .getByRole("button", { name: "Files", exact: true })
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
            window.__dittoSimulator!.openThread("sim-automation-proposal")
          })
          const message = page.locator(
            '[data-message-id="sim-automation-proposal-memory"]'
          )
          await message.waitFor({ state: "attached", timeout: 45_000 })
          await message
            .getByRole("button", { name: /^Apply$/i })
            .waitFor({ state: "visible", timeout: 45_000 })
          const activityToggle = message.getByRole("button", {
            name: /Worked/i,
          })
          if ((await activityToggle.getAttribute("aria-expanded")) !== "true") {
            throw new Error(
              "automation proposal rendered inside a collapsed activity group"
            )
          }
          return { cardVisible: true, activityExpanded: true }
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
