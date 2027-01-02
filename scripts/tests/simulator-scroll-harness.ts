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
import { chromium, type Locator, type Page } from "playwright"
import { readComposerValue } from "./composerLocator"
import { runPersonalSettingsLayout } from "./simulator-personal-settings-layout"
import { runDesktopSettingsSidebar } from "./simulator-settings-sidebar"
import { runSidebarCreateActions } from "./simulator-sidebar-create-actions"
import { runComposerOverlayFeedHeight } from "./simulator-composer-overlay-feed-height"
import {
  prepareComposerSendMachines,
  runComposerSendMachines,
} from "./simulator-composer-send-machines"
import {
  prepareQueuePanelFlash,
  runQueuePanelFlash,
} from "./simulator-queue-panel-flash"
import { runMobileKeyboardDock } from "./simulator-mobile-keyboard-dock"
import {
  prepareMobileKeyboardBottomPin,
  prepareQueuedTurnOrdering,
  runMobileKeyboardBottomPinAndPixelClearance,
  runQueuedTurnOrderingDuringStreaming,
} from "./simulator-mobile-chatfeed-fixes"
import {
  prepareFeedRenderCoverage,
  runFeedRenderCoverage,
} from "./simulator-feed-render-coverage"
import {
  prepareTurnRowIdentity,
  runTurnRowIdentity,
} from "./simulator-turn-row-identity"
import { runSidebarFoldLayout } from "./simulator-sidebar-fold-layout"
import {
  closeMobileAppMenu,
  navigateMobilePrimary,
  openAgentChatDirectory,
  openMobileAppMenu,
  returnToOpenChat,
  runAgentChatHierarchy,
  selectChatFilter,
  selectMobileSettingsSection,
} from "./simulator-agent-chats"
import { tmpdir } from "node:os"

/** The agent row ··· button's name: "Actions for <name>" on the main agent, "Agent actions for <name>" otherwise. */
const agentActionsName = (name: string) =>
  new RegExp(
    `^(?:Agent actions|Actions) for ${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`
  )

declare global {
  interface Window {
    /**
     * Installed by the cold-load-error-retry-recovers scenario from an init
     * script, so removals are counted from before the app boots.
     */
    __dittoColdLoadProbe?: {
      /** Captured by the scenario once the error state is visible. */
      mainContentAtError?: Element | null
      mainContentRemovals: number
    }
    /**
     * Installed by folded-thread-pills-keep-composer-and-rows: every pill and
     * composer node it has seen, and painted frames without a composer.
     */
    __dittoFoldedProbe?: {
      pills: Element[]
      composer: Element | null
      pillRemovals: number
      composerRemovals: number
      hiddenComposerFrames: number
      frames: number
      sampling: boolean
    }
  }
}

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
    skipped: number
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

// SCROLL_HARNESS_MOBILE_SIZE=412x915 runs the phone viewport at another size
// (412x915 is the Pixel 8 Pro the DITTO-2108 capture came from).
const MOBILE_SIZE = /^(\d+)x(\d+)$/.exec(
  process.env.SCROLL_HARNESS_MOBILE_SIZE ?? ""
)
const ALL_VIEWPORTS = [
  {
    id: "mobile",
    width: MOBILE_SIZE ? Number(MOBILE_SIZE[1]) : 390,
    height: MOBILE_SIZE ? Number(MOBILE_SIZE[2]) : 844,
  },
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
      // Foundation B removed the stream reader snapshot; read defensively.
      () =>
        (window as { __dittoChatStreamReaderSnapshot?: unknown })
          .__dittoChatStreamReaderSnapshot ?? null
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

async function verifyHeaderSearchPreservesReading(
  page: Page,
  options: {
    checkLeftEdge?: boolean
    query?: string
    triggerViaAppMenu?: boolean
  } = {}
) {
  const header = page.locator(".shell-header")
  const isStudio = (await page.locator(".studio-shell").count()) > 0
  const isDesktop = (await header.getAttribute("data-device")) === "desktop"
  const viaAppMenu = options.triggerViaAppMenu || (isStudio && !isDesktop)
  const searchTrigger = viaAppMenu
    ? header.getByRole("button", { name: "Open app menu", exact: true })
    : isStudio
      ? page.locator(".studio-panel-search")
      : header.getByRole("button", { name: "Search everything", exact: true })
  await searchTrigger.waitFor({ state: "visible", timeout: 15_000 })
  const openSearch = async () => {
    if (viaAppMenu) {
      await openMobileAppMenu(page)
      const appMenu = page.getByRole("dialog", {
        name: "App menu",
        exact: true,
      })
      await (
        isStudio
          ? appMenu.locator(".mobile-home__search")
          : appMenu.getByRole("button", {
              name: "Search everything",
              exact: true,
            })
      ).click()
      await appMenu.waitFor({ state: "detached", timeout: 15_000 })
      await page.waitForFunction(
        () => {
          const shell = document.querySelector(".product-shell")
          const stage = document.querySelector<HTMLElement>(".shell-stage")
          return (
            !shell?.classList.contains("is-mobile-sidebar-open") &&
            Math.abs(stage?.getBoundingClientRect().left ?? 0) <= 1
          )
        },
        undefined,
        { timeout: 15_000 }
      )
    } else {
      await searchTrigger.click()
    }
  }
  const returnFocusSelector = viaAppMenu
    ? '.shell-header button[aria-label="Open app menu"]'
    : isStudio
      ? ".studio-panel-search"
      : '.shell-header button[aria-label="Search everything"]'
  if (
    !isStudio &&
    (await page
      .locator(".desktop-global-rail")
      .getByRole("button", { name: "Search everything", exact: true })
      .count())
  ) {
    throw new Error("desktop Search still appears in the rail")
  }

  await setScrollFraction(page, 0.45)
  const before = await readScroll(page)
  if (!before.anchor || before.wasAtBottom || before.wasAtTop) {
    throw new Error("header search needs a visible mid-history anchor")
  }
  const identity = await page.evaluateHandle(() => {
    const header = document.querySelector<HTMLElement>(".shell-header")
    const main = document.querySelector<HTMLElement>("#main-content")
    const scroller = document.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    if (!header || !main || !scroller) {
      throw new Error("header search identity nodes are missing")
    }
    const box = (element: HTMLElement) => {
      const { x, y, width, height } = element.getBoundingClientRect()
      return { x, y, width, height }
    }
    const removed: string[] = []
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.removedNodes) {
          if (!(node instanceof Element)) continue
          for (const [name, element] of [
            ["header", header],
            ["main", main],
            ["scroller", scroller],
          ] as const) {
            if (node === element || node.contains(element)) {
              removed.push(name)
            }
          }
        }
      }
    })
    observer.observe(document.getElementById("root")!, {
      childList: true,
      subtree: true,
    })
    return {
      header,
      main,
      scroller,
      headerBox: box(header),
      mainBox: box(main),
      removed,
      observer,
    }
  })

  const readings: Record<string, number> = {}
  const assertStable = async (stage: string, searchOpen: boolean) => {
    const geometry = await page.evaluate(
      ({ snapshot, stage, searchOpen }) => {
        const { header, main, scroller } = snapshot
        if (
          document.querySelector(".shell-header") !== header ||
          document.querySelector("#main-content") !== main ||
          document.querySelector(".messages-scroll-view") !== scroller ||
          snapshot.removed.length
        ) {
          throw new Error(
            `${stage}: search replaced stable shell nodes (${snapshot.removed.join(", ")})`
          )
        }
        const delta = (
          element: HTMLElement,
          baseline: {
            x: number
            y: number
            width: number
            height: number
          }
        ) => {
          const rect = element.getBoundingClientRect()
          return Math.max(
            Math.abs(rect.x - baseline.x),
            Math.abs(rect.y - baseline.y),
            Math.abs(rect.width - baseline.width),
            Math.abs(rect.height - baseline.height)
          )
        }
        if (header.classList.contains("is-search-open") !== searchOpen) {
          throw new Error(`${stage}: header search state did not update`)
        }
        return {
          headerDelta: delta(header, snapshot.headerBox),
          mainDelta: delta(main, snapshot.mainBox),
        }
      },
      { snapshot: identity, stage, searchOpen }
    )
    if (geometry.headerDelta > 1 || geometry.mainDelta > 1) {
      throw new Error(
        `${stage}: search moved the shell ${JSON.stringify(geometry)}`
      )
    }
    const current = await readScroll(page)
    if (current.anchor?.messageId !== before.anchor!.messageId) {
      throw new Error(`${stage}: search changed the visible message anchor`)
    }
    assertScrollTopStable(before, current, 2)
    assertAnchorPreserved(before, current, 2)
    readings[stage] = current.scrollTop - before.scrollTop
  }

  try {
    // Legacy uses a left-aligned header Search control; Studio intentionally
    // keeps the breadcrumb there and opens Search from primary navigation.
    const leftControl = isStudio
      ? null
      : await searchTrigger.evaluate((element) => {
          const header = element.closest(".shell-header")!
          const headerBox = header.getBoundingClientRect()
          const buttonBox = element.getBoundingClientRect()
          const visibleTitle = Array.from(
            header.querySelectorAll(".header-title.is-desktop")
          ).some((title) => {
            const box = title.getBoundingClientRect()
            return box.width > 1 && box.height > 1
          })
          return {
            leftGap: buttonBox.left - headerBox.left,
            verticalDelta: Math.abs(
              buttonBox.top +
                buttonBox.height / 2 -
                (headerBox.top + headerBox.height / 2)
            ),
            visibleTitle,
          }
        })
    if (
      options.checkLeftEdge &&
      leftControl &&
      (leftControl.leftGap < 0 ||
        leftControl.leftGap > 24 ||
        leftControl.verticalDelta > 1 ||
        leftControl.visibleTitle)
    ) {
      throw new Error(
        `desktop header Search placement is wrong: ${JSON.stringify(leftControl)}`
      )
    }

    for (const closeWith of ["Escape", "Close search"] as const) {
      await openSearch()
      const search = header.locator(".quick-search.is-header")
      const input = search.getByRole("combobox", {
        name: "Search Ditto",
        exact: true,
      })
      await input.waitFor({ state: "visible", timeout: 15_000 })
      await page.waitForFunction(
        () =>
          document.activeElement?.getAttribute("aria-label") === "Search Ditto",
        undefined,
        { timeout: 15_000 }
      )
      await assertStable(`${closeWith}-open`, true)
      await input.fill(options.query ?? "Research")
      await search.locator("[data-quick-search-result]").first().waitFor({
        state: "visible",
        timeout: 15_000,
      })
      const panel = await search.evaluate((element) => {
        const header = element.closest(".shell-header")!
        const input = element.querySelector("input")!
        const results = element.querySelector(".quick-search-results")!
        const headerBox = header.getBoundingClientRect()
        const inputBox = input.getBoundingClientRect()
        const resultsBox = results.getBoundingClientRect()
        const closeBox = element
          .querySelector('button[aria-label="Close search"]')!
          .getBoundingClientRect()
        const viewportBottom = window.visualViewport
          ? window.visualViewport.offsetTop + window.visualViewport.height
          : window.innerHeight
        return {
          role: element.getAttribute("role"),
          modal: element.getAttribute("aria-modal"),
          backdropCount: element.querySelectorAll(".quick-search-backdrop")
            .length,
          inputInsideHeader:
            inputBox.top >= headerBox.top &&
            inputBox.bottom <= headerBox.bottom,
          resultsBelowHeader: resultsBox.top >= headerBox.bottom - 1,
          resultsVisible: resultsBox.height > 0,
          resultsInsideViewport:
            resultsBox.left >= -1 &&
            resultsBox.right <= window.innerWidth + 1 &&
            resultsBox.bottom <= viewportBottom + 1,
          closeInsideHeader:
            closeBox.left >= headerBox.left &&
            closeBox.right <= headerBox.right &&
            closeBox.top >= headerBox.top &&
            closeBox.bottom <= headerBox.bottom,
          closeTouchTarget: closeBox.width >= 43.5 && closeBox.height >= 43.5,
          closeSize: { width: closeBox.width, height: closeBox.height },
          focused: document.activeElement === input,
        }
      })
      if (
        panel.role === "dialog" ||
        panel.modal === "true" ||
        panel.backdropCount ||
        !panel.inputInsideHeader ||
        !panel.resultsBelowHeader ||
        !panel.resultsVisible ||
        !panel.resultsInsideViewport ||
        !panel.closeInsideHeader ||
        !panel.closeTouchTarget ||
        !panel.focused
      ) {
        throw new Error(
          `search is not attached to the header: ${JSON.stringify(panel)}`
        )
      }
      await assertStable(`${closeWith}-typed`, true)
      if (closeWith === "Escape") await page.keyboard.press("Escape")
      else
        await search
          .getByRole("button", { name: closeWith, exact: true })
          .click()
      await search.waitFor({ state: "hidden", timeout: 15_000 })
      await page.waitForFunction(
        (selector) => document.activeElement?.matches(selector),
        returnFocusSelector,
        { timeout: 15_000 }
      )
      await header
        .locator(".card-indicator-toggle")
        .waitFor({ state: "visible" })
      await assertStable(`${closeWith}-closed`, false)
    }
    return {
      ...leftControl,
      scrollDeltas: readings,
      sameAnchor: before.anchor.messageId,
    }
  } finally {
    await page.evaluate((snapshot) => snapshot.observer.disconnect(), identity)
    await identity.dispose()
  }
}

const { version: APP_VERSION } = await import("../../package.json")

async function prepareSimulatorContext(page: Page) {
  await page.addInitScript((dismissedVersion: string) => {
    localStorage.setItem(
      "whats-new-dismissed-versions",
      JSON.stringify([dismissedVersion])
    )
    localStorage.removeItem("show-whats-new-version")
    // The studio rail remembers its organization; every scenario starts from
    // the default rather than whatever the previous scenario selected.
    localStorage.removeItem("ditto.v2.studioRail")
  }, APP_VERSION)
}

/**
 * Phones and tablets open on the agents home (DITTO-3169) when launched at
 * the app root, which covers the chat these scenarios measure. Leave it the
 * way a keyboard user would (Escape), so the scenario starts in Main's chat
 * exactly as it did before the home screen existed. A no-op on desktop.
 */
async function leaveMobileHome(page: Page) {
  const home = page.locator('#mobile-sidebar[data-sidebar-state="app-menu"]')
  const opened = await home
    .waitFor({ state: "visible", timeout: 2_000 })
    .then(() => true)
    .catch(() => false)
  if (!opened) return
  trace("leaveMobileHome: closing the agents home")
  await page.keyboard.press("Escape")
  await home.waitFor({ state: "detached", timeout: 5_000 })
}

async function dismissBlockingOverlays(page: Page) {
  await leaveMobileHome(page)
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

/**
 * Leave and return through the shell's own navigation without explicitly
 * selecting a thread (which intentionally resets its reader position). There
 * is no rail (DITTO-1753): Library is a launcher item, and the pane's "Back
 * to agents" returns to chats on the desktop panel; phones have no such row.
 */
async function navigateChatSurfaceRoundTrip(
  page: Page,
  direction: "away" | "return"
) {
  if ((page.viewportSize()?.width ?? 1440) < 1024) {
    if (direction === "away") {
      await navigateMobilePrimary(page, "Library")
      return
    }
    await returnToOpenChat(page)
    return
  }
  const exitSettings = page.locator(
    '[data-testid="configuration-exit"]:visible'
  )
  if (direction === "return" && (await exitSettings.isVisible())) {
    await exitSettings.click()
    return
  }
  if (direction === "away") {
    await openDesktopLauncherItem(page, "Library")
    return
  }
  const back = page
    .locator(".studio-panel")
    .getByRole("button", { name: "Back to agents", exact: true })
    .filter({ visible: true })
  await back.waitFor({ state: "visible", timeout: 15_000 })
  await back.click()
}

/** Desktop destinations are launcher items in the panel header (DITTO-1753). */
async function openDesktopLauncherItem(page: Page, item: string) {
  const trigger = page
    .locator(".studio-panel-head, .shell-sidebar-controls")
    .getByRole("button", { name: /^Tools/ })
    .filter({ visible: true })
    .first()
  await trigger.waitFor({ state: "visible", timeout: 15_000 })
  await trigger.click()
  await page.getByRole("menuitem", { name: item, exact: true }).click()
}

/**
 * Open one agent's chat history in the pane (DITTO-1753 replaced the
 * organize menu's flat Recents list with per-agent histories).
 */
async function openStudioAgentHistory(scope: Locator, agent: string) {
  const back = scope.getByRole("button", {
    name: "Back to agents",
    exact: true,
  })
  if (await back.isVisible()) await back.click()
  // An agent's history is "All chats" in its ··· menu.
  await scope
    .getByRole("list", { name: "Agents", exact: true })
    .getByRole("button", { name: agentActionsName(agent) })
    .click()
  await scope
    .page()
    .getByRole("menuitem", { name: "All chats", exact: true })
    .click()
  const history = scope.getByRole("list", { name: "Chats", exact: true })
  await history.waitFor({ state: "visible", timeout: 15_000 })
  return history
}

/**
 * There is no rail (DITTO-1753). Library, Friends and Temporary chat are
 * launcher items; Settings is in the account menu, and holds what used to be
 * Customize (DITTO-2472); Chats is the pane's "Back to agents". `scope` is
 * the desktop sidebar or the narrow app menu.
 */
async function clickStudioDestination(
  page: Page,
  scope: Locator,
  label: string
) {
  if (label === "Settings") {
    await scope.getByRole("button", { name: /^Account menu for/ }).click()
    await page.getByRole("menuitem", { name: "Settings", exact: true }).click()
    return
  }
  if (label === "Chats") {
    // Settings leaves through the top bar's one exit, "Back to Chats"
    // (ditto-app#2962); every other page leaves through the pane.
    const configurationExit = page
      .locator('.shell-header [data-testid="configuration-exit"]')
      .filter({ visible: true })
    if (await configurationExit.count()) {
      await configurationExit.first().click()
      return
    }
    await scope
      .getByRole("button", { name: "Back to agents", exact: true })
      .filter({ visible: true })
      .first()
      .click()
    return
  }
  const launch = async (item: string) => {
    // On phones the launcher is one sheet, shared with the chat apps.
    const launcher = scope
      .getByRole("button", { name: /^(Apps and tools$|Tools)/ })
      .filter({ visible: true })
      .first()
    const sheet = (await launcher.getAttribute("aria-haspopup")) === "dialog"
    await launcher.click()
    await page
      .getByRole(sheet ? "button" : "menuitem", { name: item, exact: true })
      .click()
  }
  await launch(label === "Temporary" ? "Temporary chat" : label)
}

type LatestTurnLayout = {
  promptTop: number
  turnTop: number
  turnHeight: number
  turnMinHeight: number
  viewportHeight: number
  listPaddingBottom: number
}

/** Geometry of the newest turn relative to the scroll view. */
async function readLatestTurnLayout(page: Page): Promise<LatestTurnLayout> {
  const layout = await page.evaluate(() => {
    const scrollView = document.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    const list = scrollView?.querySelector<HTMLElement>(".messages-list")
    const pair = scrollView?.querySelector<HTMLElement>(
      ".message-pair[data-latest-turn]"
    )
    const rows = scrollView?.querySelectorAll(".chat-message-row.is-user")
    const row = rows?.[rows.length - 1]
    if (!scrollView || !list || !pair || !row) return null
    const viewRect = scrollView.getBoundingClientRect()
    const pairRect = pair.getBoundingClientRect()
    const rowRect = row.getBoundingClientRect()
    return {
      // From the top of the readable area: a clear header covers the strip
      // the feed declares as its scroll padding.
      promptTop:
        rowRect.top -
        viewRect.top -
        (parseFloat(getComputedStyle(scrollView).scrollPaddingTop) || 0),
      turnTop: pairRect.top - viewRect.top,
      turnHeight: pairRect.height,
      turnMinHeight: parseFloat(getComputedStyle(pair).minHeight) || 0,
      viewportHeight: scrollView.clientHeight,
      listPaddingBottom: parseFloat(getComputedStyle(list).paddingBottom) || 0,
    }
  })
  if (layout === null) throw new Error("latest turn layout not found")
  return layout
}

const PROMPT_TOP_INSET_PX = 12
const MAX_SEND_BUFFER_PX = 220

function assertCompactSendBuffer(
  label: string,
  layout: LatestTurnLayout,
  options: {
    expectHistoryVisible?: boolean
    expectTopOfEmptyFeed?: boolean
  } = {}
) {
  if (layout.promptTop < PROMPT_TOP_INSET_PX - 2) {
    throw new Error(
      `${label}: prompt row clipped above top edge (${layout.promptTop.toFixed(1)}px < ${PROMPT_TOP_INSET_PX}px; ${JSON.stringify(layout)})`
    )
  }
  if (layout.promptTop > layout.viewportHeight - 60) {
    throw new Error(
      `${label}: prompt row sits off the bottom (${layout.promptTop.toFixed(1)}px in ${layout.viewportHeight}px viewport)`
    )
  }
  if (layout.turnMinHeight > MAX_SEND_BUFFER_PX + 1) {
    throw new Error(
      `${label}: send buffer min-height ${layout.turnMinHeight.toFixed(1)}px exceeds ${MAX_SEND_BUFFER_PX}px cap`
    )
  }
  if (layout.turnMinHeight > layout.viewportHeight * 0.35 + 1) {
    throw new Error(
      `${label}: send buffer min-height ${layout.turnMinHeight.toFixed(1)}px exceeds 35% of ${layout.viewportHeight}px viewport`
    )
  }
  if (options.expectTopOfEmptyFeed && layout.promptTop > 120) {
    throw new Error(
      `${label}: first prompt in empty feed sits ${layout.promptTop.toFixed(1)}px from top, expected <= 120px`
    )
  }
  if (options.expectHistoryVisible && layout.promptTop <= 100) {
    throw new Error(
      `${label}: prior history was pushed off-screen (promptTop ${layout.promptTop.toFixed(1)}px in ${layout.viewportHeight}px viewport)`
    )
  }
}

async function autoPageAndCheckAnchor(page: Page, divider: boolean) {
  const view = page.locator(".messages-scroll-view")
  const textarea = page.getByTestId("chat-composer-textarea")
  const draft = await readComposerValue(textarea)
  await page.evaluate(() => {
    const rows = Array.from({ length: 5 }, (_, i) => ({
      id: `auto-anchor-${i}`,
      timestamp: "2026-04-01T12:00:00.000Z",
      input: [{ type: "text", content: `Old question ${i}` }],
      output: [{ type: "text", content: `Old answer ${i}` }],
    }))
    window.__dittoSimulator!.setEndpointOverride(/\/conversations\?.*cursor=/, {
      method: "GET",
      status: 200,
      delayMs: 900,
      times: 1,
      body: { items: rows, nextCursor: "" },
    })
    const el = document.querySelector<HTMLElement>(".messages-scroll-view")!
    el.scrollTop = -Math.max(0, el.scrollHeight - el.clientHeight - 200)
  })
  await page.waitForTimeout(100)
  await view.hover()
  await page.mouse.wheel(0, -100)
  await page.waitForTimeout(100)
  const before = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".messages-scroll-view")!
    const top = el.getBoundingClientRect().top
    const row = [
      ...el.querySelectorAll<HTMLElement>(".message-pair[data-message-id]"),
    ].find((candidate) => candidate.getBoundingClientRect().bottom > top + 10)
    return {
      id: row?.dataset.messageId,
      top: row?.getBoundingClientRect().top,
      rows: el.querySelectorAll(".message-pair[data-message-id]").length,
      // The oldest entry; each timeline entry sits in one wrapper
      // (data-timeline-entry), so read the marker inside it.
      divider: (() => {
        const first = el.querySelector(".messages-list")?.firstElementChild
        const entry = first?.hasAttribute("data-timeline-entry")
          ? first.firstElementChild
          : first
        return entry?.getAttribute("data-testid")
      })(),
    }
  })
  if (!before.id || before.top === undefined)
    throw new Error("No visible reading anchor")
  if (divider && before.divider !== "chat-day-divider")
    throw new Error("Missing day-divider control")
  await page
    .locator('[data-message-id="auto-anchor-0"]')
    .waitFor({ state: "attached", timeout: 15000 })
  await page.waitForTimeout(300)
  const top = await page
    .locator(`[data-message-id="${before.id}"]`)
    .evaluate((row) => row.getBoundingClientRect().top)
  if (Math.abs(top - before.top) > 2)
    throw new Error(`Pagination moved the reader by ${top - before.top}px`)
  if ((await readComposerValue(textarea)) !== draft)
    throw new Error("Pagination changed the draft")
  if (await page.getByRole("button", { name: "Load older messages" }).count())
    throw new Error("Obsolete history button remains")
  return {
    anchor: before.id,
    drift: top - before.top,
    divider,
    draftPreserved: true,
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

// ---------------------------------------------------------------------------
// Connected-chat (V2 connector surface) helpers
//
// These sample AFTER each paint — rAF, then a MessageChannel task — so a frame
// that reads "top" here was painted at the top. The rAF-only sampler used
// elsewhere reads before the app's own rAF callbacks in the same frame and
// reports pre-paint state, which is the wrong oracle for "did the user SEE a
// jump". They also never read message contents: ids, geometry and element
// descriptors only.
// ---------------------------------------------------------------------------

const CONNECTOR_SCROLLER = ".connector-chat-scroll"
const CONNECTOR_FIELD = "textarea.connector-composer-field"
const CONNECTOR_TELEGRAM_A = "external:telegram-sim-1"
const CONNECTOR_TELEGRAM_B = "external:telegram-sim-2"

interface ConnectorPaintSample {
  f: number
  t: number
  top: number
  max: number
  rows: number
  first: string | null
  surface: boolean
  skeleton: boolean
  legacy: boolean
  active: string
  fieldLength: number
}

interface ConnectorReading {
  top: number
  max: number
  rows: number
  first: string | null
  fraction: number | null
  atBottom: boolean
  active: string
  fieldLength: number
}

function describeActiveElement(): string {
  const el = document.activeElement as HTMLElement | null
  if (!el) return "null"
  return `${el.tagName.toLowerCase()}.${(el.className || "").toString().split(" ")[0]}`
}

async function readConnector(page: Page): Promise<ConnectorReading | null> {
  return page.evaluate(
    ({ scroller, field, describe }) => {
      const describeActive = new Function(
        `return (${describe})()`
      ) as () => string
      const el = document.querySelector(scroller) as HTMLElement | null
      if (!el) return null
      const max = Math.max(0, el.scrollHeight - el.clientHeight)
      const rows = el.querySelectorAll("[data-message-id]")
      const viewportTop = el.getBoundingClientRect().top
      let first: string | null = null
      for (const row of rows) {
        if (row.getBoundingClientRect().bottom > viewportTop + 1) {
          first = row.getAttribute("data-message-id")
          break
        }
      }
      const textarea = document.querySelector(
        field
      ) as HTMLTextAreaElement | null
      return {
        top: Math.round(el.scrollTop),
        max: Math.round(max),
        rows: rows.length,
        first,
        fraction: max > 0 ? Number((el.scrollTop / max).toFixed(3)) : null,
        atBottom: max - el.scrollTop <= 48,
        active: describeActive(),
        fieldLength: textarea ? textarea.value.length : -1,
      }
    },
    {
      scroller: CONNECTOR_SCROLLER,
      field: CONNECTOR_FIELD,
      describe: describeActiveElement.toString(),
    }
  )
}

/** Fires an optional simulator control, then samples the next `frames` paints. */
async function sampleConnectorPaints(
  page: Page,
  frames: number,
  trigger?: { control: string; args?: unknown[] }
): Promise<ConnectorPaintSample[]> {
  return page.evaluate(
    ({ scroller, field, frames, trigger, describe }) =>
      new Promise<ConnectorPaintSample[]>((resolve) => {
        const describeActive = new Function(
          `return (${describe})()`
        ) as () => string
        const out: ConnectorPaintSample[] = []
        const t0 = performance.now()
        const read = (f: number) => {
          const el = document.querySelector(scroller) as HTMLElement | null
          const rows = el ? el.querySelectorAll("[data-message-id]") : []
          const max = el ? Math.max(0, el.scrollHeight - el.clientHeight) : 0
          let first: string | null = null
          if (el) {
            const viewportTop = el.getBoundingClientRect().top
            for (const row of rows) {
              if (row.getBoundingClientRect().bottom > viewportTop + 1) {
                first = row.getAttribute("data-message-id")
                break
              }
            }
          }
          const textarea = document.querySelector(
            field
          ) as HTMLTextAreaElement | null
          out.push({
            f,
            t: Math.round(performance.now() - t0),
            top: el ? Math.round(el.scrollTop) : -1,
            max: Math.round(max),
            rows: rows.length,
            first,
            surface: !!document.querySelector('[data-testid="connector-chat"]'),
            skeleton: !!document.querySelector(
              ".connector-chat-skeleton-surface"
            ),
            legacy: !!document.querySelector(".messages-scroll-view"),
            active: describeActive(),
            fieldLength: textarea ? textarea.value.length : -1,
          })
        }
        const channel = new MessageChannel()
        let f = 0
        channel.port1.onmessage = () => {
          f += 1
          read(f)
          if (f < frames)
            requestAnimationFrame(() => channel.port2.postMessage(0))
          else resolve(out)
        }
        if (trigger) {
          const sim = window.__dittoSimulator as unknown as Record<
            string,
            (...args: unknown[]) => unknown
          >
          void sim[trigger.control](...(trigger.args ?? []))
        }
        read(0)
        requestAnimationFrame(() => channel.port2.postMessage(0))
      }),
    {
      scroller: CONNECTOR_SCROLLER,
      field: CONNECTOR_FIELD,
      frames,
      trigger,
      describe: describeActiveElement.toString(),
    }
  )
}

/** Scrolls the way a reader does: a wheel gesture first, so the surface's
 *  unconsented-reset guard sees a deliberate move rather than a reset. */
async function parkConnectorReader(page: Page, fraction: number) {
  await page.evaluate(
    ({ scroller, fraction }) => {
      const el = document.querySelector(scroller) as HTMLElement
      el.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }))
      el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * fraction)
      el.dispatchEvent(new Event("scroll"))
    },
    { scroller: CONNECTOR_SCROLLER, fraction }
  )
  // Past the surface's user-scroll grace window, so the next programmatic
  // move is judged on its own.
  await page.waitForTimeout(900)
}

/** One painted frame of the connector scroller and the header drawer. */
interface ConnectorScrollFrame {
  f: number
  t: number
  top: number
  height: number
  client: number
  /** Scroller's width: a details pane beside the chat narrows it. */
  width: number
  /** Scroller's top edge in the viewport: a header drawer pushes it down. */
  edge: number
  /** Viewport top of the row being read since the last mark, if any. */
  reading: number | null
  rows: number
  /** Height of the active header drawer, or -1 when none is open. */
  drawer: number
  /** The header's reserved clearance (margin-bottom) for an open drawer. */
  clearance: number
}

interface ConnectorScrollRecord {
  frames: ConnectorScrollFrame[]
  scrolls: Array<{
    t: number
    top: number
    height: number
    client: number
    trusted: boolean
  }>
  gestures: Array<{ t: number; type: string }>
  resizes: Array<{ t: number; target: string; width: number; height: number }>
  marks: Array<{ t: number; label: string; top: number }>
  truncated: boolean
  /** performance.now() at start; every `t` is relative to it. */
  origin: number
  /** The row at the scroller's top edge at the last mark. */
  readingRow?: HTMLElement
}

/**
 * Records every post-paint frame of the connector scroller, every scroll
 * event (trusted or dispatched), every reader gesture the surface listens for
 * and every resize of the scroller or its stream, until stopped.
 *
 * A final-position assertion cannot say WHY the reader moved. Opening a header
 * drawer reserves its height as header clearance, which shrinks the scroller;
 * whether that resize is followed to the bottom depends on whether the surface
 * still considers the reader a cold open. These records answer that from the
 * frames themselves. Bounded: at most 600 frames and 200 entries per list.
 */
async function startConnectorScrollRecorder(page: Page) {
  await page.evaluate(
    ({ scroller }) => {
      const w = window as unknown as {
        __connectorScrollRecord?: ConnectorScrollRecord
        __connectorScrollRecorderStop?: () => void
      }
      w.__connectorScrollRecorderStop?.()
      const el = document.querySelector<HTMLElement>(scroller)
      if (!el) throw new Error("connector scroller is missing")
      const header = document.querySelector<HTMLElement>(".shell-header")
      const t0 = performance.now()
      const now = () => Math.round(performance.now() - t0)
      const LIMIT = 200
      const record: ConnectorScrollRecord = {
        frames: [],
        scrolls: [],
        gestures: [],
        resizes: [],
        marks: [],
        truncated: false,
        origin: t0,
      }
      const push = <T>(list: T[], entry: T) => {
        if (list.length < LIMIT) list.push(entry)
        else record.truncated = true
      }
      w.__connectorScrollRecord = record
      let stopped = false
      const onScroll = (event: Event) =>
        push(record.scrolls, {
          t: now(),
          top: Math.round(el.scrollTop),
          height: el.scrollHeight,
          client: el.clientHeight,
          trusted: event.isTrusted,
        })
      const onGesture = (event: Event) =>
        push(record.gestures, { t: now(), type: event.type })
      const gestures = [
        "wheel",
        "touchstart",
        "touchmove",
        "pointerdown",
        "keydown",
      ]
      el.addEventListener("scroll", onScroll, { passive: true })
      for (const type of gestures)
        el.addEventListener(type, onGesture, { passive: true })
      const resize = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const target = entry.target as HTMLElement
          push(record.resizes, {
            t: now(),
            target: target === el ? "scroller" : "stream",
            width: Math.round(entry.contentRect.width),
            height: Math.round(entry.contentRect.height),
          })
        }
      })
      resize.observe(el)
      const stream = el.querySelector(".connector-chat-stream")
      if (stream) resize.observe(stream)
      const read = (f: number) => {
        if (record.frames.length >= 600) {
          record.truncated = true
          return
        }
        const drawer = header?.querySelector<HTMLElement>(
          ".header-context-drawer[data-active='true']"
        )
        record.frames.push({
          f,
          t: now(),
          top: Math.round(el.scrollTop),
          height: el.scrollHeight,
          client: el.clientHeight,
          width: el.clientWidth,
          edge: Math.round(el.getBoundingClientRect().top),
          reading: record.readingRow
            ? Math.round(record.readingRow.getBoundingClientRect().top)
            : null,
          rows: el.querySelectorAll("[data-message-id]").length,
          drawer: drawer
            ? Math.round(drawer.getBoundingClientRect().height)
            : -1,
          clearance: header
            ? Math.round(parseFloat(getComputedStyle(header).marginBottom) || 0)
            : 0,
        })
      }
      // Sample after paint (rAF -> message task), not inside the rAF, so a
      // frame is what the reader actually saw.
      const channel = new MessageChannel()
      let f = 0
      channel.port1.onmessage = () => {
        if (stopped) return
        f += 1
        read(f)
        requestAnimationFrame(() => channel.port2.postMessage(0))
      }
      read(0)
      requestAnimationFrame(() => channel.port2.postMessage(0))
      w.__connectorScrollRecorderStop = () => {
        stopped = true
        el.removeEventListener("scroll", onScroll)
        for (const type of gestures) el.removeEventListener(type, onGesture)
        resize.disconnect()
        channel.port1.close()
      }
    },
    { scroller: CONNECTOR_SCROLLER }
  )
}

async function markConnectorScrollRecorder(page: Page, label: string) {
  await page.evaluate(
    ({ scroller, label }) => {
      const w = window as unknown as {
        __connectorScrollRecord?: ConnectorScrollRecord
      }
      const record = w.__connectorScrollRecord
      if (!record) return
      const el = document.querySelector<HTMLElement>(scroller)
      const edge = el?.getBoundingClientRect().top ?? 0
      record.readingRow = [
        ...(el?.querySelectorAll<HTMLElement>("[data-message-id]") ?? []),
      ].find((row) => row.getBoundingClientRect().bottom > edge)
      record.marks.push({
        t: Math.round(performance.now() - record.origin),
        label,
        top: el ? Math.round(el.scrollTop) : -1,
      })
    },
    { scroller: CONNECTOR_SCROLLER, label }
  )
}

/**
 * Stops the recorder and returns a bounded summary: every frame whose geometry
 * changed from the one before (plus the first and last), and the full event
 * lists. Frames where nothing changed carry no evidence and are counted only.
 */
async function stopConnectorScrollRecorder(page: Page) {
  const record = await page.evaluate(() => {
    const w = window as unknown as {
      __connectorScrollRecord?: ConnectorScrollRecord
      __connectorScrollRecorderStop?: () => void
    }
    w.__connectorScrollRecorderStop?.()
    w.__connectorScrollRecorderStop = undefined
    const record = w.__connectorScrollRecord
    w.__connectorScrollRecord = undefined
    // A live row can't leave the page.
    if (record) record.readingRow = undefined
    return record ?? null
  })
  if (!record) return null
  const key = (frame: ConnectorScrollFrame) =>
    [
      frame.top,
      frame.height,
      frame.client,
      frame.width,
      frame.edge,
      frame.reading,
      frame.rows,
      frame.drawer,
      frame.clearance,
    ].join(",")
  const changed = record.frames.filter(
    (frame, index, frames) =>
      index === 0 ||
      index === frames.length - 1 ||
      key(frame) !== key(frames[index - 1])
  )
  const tops = record.frames.map((frame) => frame.top)
  return {
    frameCount: record.frames.length,
    topRange: tops.length ? [Math.min(...tops), Math.max(...tops)] : null,
    changedFrames: changed,
    scrolls: record.scrolls,
    gestures: record.gestures,
    resizes: record.resizes,
    marks: record.marks,
    truncated: record.truncated,
  }
}

/**
 * Waits (bounded) until a recorded frame shows the open drawer making room:
 * its clearance applied below the header or, for a pane beside the chat, a
 * narrower scroller. Then a few more painted frames. The drawer can be
 * visible for a frame before its clearance shrinks the scroller, so a single
 * read taken as soon as it is visible may predate the resize under test.
 * Returns whether the clearance frame was seen.
 */
async function waitForConnectorDrawerClearance(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const w = window as unknown as {
          __connectorScrollRecord?: ConnectorScrollRecord
        }
        let budget = 90
        let after = -1
        const step = () => {
          const record = w.__connectorScrollRecord
          if (!record) return resolve(false)
          const click = record.marks.find((mark) => mark.label === "click")
          if (after < 0) {
            const settled = record.frames.some(
              (frame) =>
                (!click || frame.t >= click.t) &&
                frame.drawer > 0 &&
                // Full-screen details cover the chat without resizing it.
                (frame.clearance > 0 ||
                  frame.width < record.frames[0].width ||
                  !!document.querySelector(
                    ".header-context-drawer[data-active='true'][data-fill-screen]"
                  ))
            )
            if (settled) after = 5
          } else if (--after <= 0) {
            return resolve(true)
          }
          if (--budget <= 0) return resolve(after >= 0)
          requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      })
  )
}

async function openConnectorThread(page: Page, threadId: string) {
  await page.evaluate((id) => window.__dittoSimulator!.openThread(id), threadId)
  await page
    .locator(CONNECTOR_SCROLLER)
    .waitFor({ state: "attached", timeout: 45_000 })
  await page.waitForTimeout(1000)
}

/**
 * Records every swap of the live connector surface for its skeleton (or the
 * legacy feed) under #main-content. A Suspense boundary that flips for a
 * microtask detaches and re-inserts the same nodes: nothing paints, nothing is
 * disposed, but scrollTop is 0 and the focused field is blurred. Only a
 * MutationObserver can see it.
 */
async function watchConnectorSurfaceSwaps(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as {
      __connectorSwaps?: Array<{
        t: number
        removed: string[]
        added: string[]
      }>
      __connectorSwapObserver?: MutationObserver
    }
    w.__connectorSwapObserver?.disconnect()
    w.__connectorSwaps = []
    const describe = (node: Node) =>
      node instanceof HTMLElement
        ? `${node.tagName.toLowerCase()}.${(node.className || "").toString().split(" ")[0]}`
        : node.nodeName
    const bearsSurface = (node: Node) =>
      node instanceof Element &&
      (node.matches(".connector-chat") ||
        !!node.querySelector(".connector-chat"))
    const main = document.querySelector("#main-content")
    if (!main) return
    w.__connectorSwapObserver = new MutationObserver((records) => {
      for (const record of records) {
        const removed = [...record.removedNodes]
        const added = [...record.addedNodes]
        if (!removed.some(bearsSurface) && !added.some(bearsSurface)) continue
        w.__connectorSwaps!.push({
          t: Math.round(performance.now()),
          removed: removed.map(describe),
          added: added.map(describe),
        })
      }
    })
    w.__connectorSwapObserver.observe(main, { childList: true, subtree: true })
  })
}

async function connectorSurfaceSwaps(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as {
      __connectorSwaps?: Array<{
        t: number
        removed: string[]
        added: string[]
      }>
    }
    return w.__connectorSwaps ?? []
  })
}

/** Frames where rows were painted but the reader sat within 50px of the top. */
function connectorTopFrames(samples: ConnectorPaintSample[]) {
  return samples.filter(
    (s) => s.f > 0 && s.rows > 0 && s.max > 200 && s.top < 50
  )
}

/** Frames where rows were painted at (or within 48px of) the newest message. */
function connectorBottomFrames(samples: ConnectorPaintSample[]) {
  return samples.filter(
    (s) => s.f > 0 && s.rows > 0 && s.max > 200 && s.max - s.top <= 48
  )
}

function connectorResetBetweenScenarios(page: Page) {
  return page.evaluate(() => {
    window.__dittoSimulator!.clearEndpointOverrides()
    window.__dittoSimulator!.clearComposerDrafts()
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

async function readSettingsSidebarHeader(page: Page) {
  const header = await page
    .locator(".mobile-utility-header, .mobile-settings-header")
    .evaluate((element) => {
      const back = element.querySelector<HTMLElement>(
        'button[aria-label="Back to Chats"]'
      )
      const close = element.querySelector<HTMLElement>(".sidebar-close")
      const title = element.querySelector<HTMLElement>(":scope > span")
      if (!back || !close || !title) {
        throw new Error("Settings header is missing its title, Back, or Close")
      }
      const bounds = element.getBoundingClientRect()
      const backBox = back.getBoundingClientRect()
      const closeBox = close.getBoundingClientRect()
      return {
        width: window.innerWidth,
        headerLeft: bounds.left,
        headerRight: bounds.right,
        titleRight: title.getBoundingClientRect().right,
        backLeft: backBox.left,
        backRight: backBox.right,
        backTop: backBox.top,
        backWidth: backBox.width,
        backHeight: backBox.height,
        closeLeft: closeBox.left,
        closeRight: closeBox.right,
        closeTop: closeBox.top,
        closeWidth: closeBox.width,
        closeHeight: closeBox.height,
        rightPadding: Number.parseFloat(getComputedStyle(element).paddingRight),
        controlsAdjacent: back.nextElementSibling === close,
      }
    })
  if (
    !header.controlsAdjacent ||
    header.titleRight > header.backLeft + 1 ||
    header.backRight > header.closeLeft + 1 ||
    Math.abs(header.backTop - header.closeTop) > 1 ||
    Math.abs(header.headerLeft) > 1 ||
    Math.abs(header.headerRight - header.width) > 1 ||
    Math.abs(header.closeRight - (header.width - header.rightPadding)) > 1 ||
    Math.min(
      header.backWidth,
      header.backHeight,
      header.closeWidth,
      header.closeHeight
    ) < 43.5
  ) {
    throw new Error(
      `Settings Back/Close layout regressed: ${JSON.stringify(header)}`
    )
  }
  return header
}

async function runScenario(
  page: Page,
  viewport: (typeof VIEWPORTS)[number]["id"],
  id: string,
  fn: () => Promise<Record<string, unknown> | void>,
  options: { skipLongThread?: boolean } = {}
): Promise<ScenarioResult> {
  const started = Date.now()
  try {
    trace(`${viewport}/${id}: waitForSimulator`)
    await waitForSimulator(page)
    if (!options.skipLongThread) {
      trace(`${viewport}/${id}: openLongThread`)
      await openLongThread(page)
    }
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

/**
 * A Ditto Router turn (a Ditto Code harness run) streamed over the chat socket
 * the way the gateway publishes it (backend pkg/services/inference/live.go):
 * one stream whose id is also its turn id, the recording's provenance in
 * `data.sourceContext`, tool rounds, then `stream.done` naming the recorded
 * pair. Every frame is sampled after paint.
 *
 * - While the run grows, a reader at the bottom follows it: every painted
 *   frame stays at the bottom (it used to stay put while the run grew below).
 * - Scrolling up by hand leaves the reader where they put it; returning to
 *   the bottom follows again.
 * - Finishing keeps the turn rendered as its trace with every tool row (the
 *   finalized row used to lose the turn's provenance and fall back to a plain
 *   chat pair, dropping every tool row until a refetch).
 */
async function runRouterStreamFollow(page: Page, viewportId: string) {
  const threadID = "sim-history-long"
  const streamID = `router-follow-${viewportId}`
  const pairID = `router-follow-pair-${viewportId}`
  const liveID = `remote-${streamID}`
  const sourceContext = JSON.stringify({
    v: 1,
    kind: "chat",
    model: "Simulator Code Model",
    api: "openai",
    sessionId: "code-router-follow",
  })
  const base = {
    topic: `thread:sim-user-001${String.fromCharCode(0)}${threadID}`,
    graphID: "",
    threadID,
    agentID: threadID,
    streamID,
    turnID: streamID,
    messageID: streamID,
  }
  const emit = async (frame: Record<string, unknown>) => {
    const accepted = await page.evaluate(
      ({ base, frame }) =>
        window.__dittoSimulator?.emitChatFrame({ ...base, ...frame }) ?? false,
      { base, frame }
    )
    if (!accepted) throw new Error(`chat socket refused ${String(frame.type)}`)
  }
  let step = 0
  const toolRound = async () => {
    step += 1
    const id = `${streamID}-call-${step}`
    await emit({
      type: "chat.content",
      content: `Step ${step}: reading the next module of the repository.\n\n`,
    })
    await emit({
      type: "tool.call.progress",
      data: {
        id,
        name: "bash",
        arguments: `{"command":"cat src/m${step}.ts"}`,
      },
    })
    await emit({ type: "tool.call.completed", data: { id, name: "bash" } })
    await emit({
      type: "tool.result",
      data: {
        id,
        output: Array.from({ length: 8 }, (_, i) => `line ${i}`).join("\n"),
      },
    })
    await page.waitForTimeout(90)
  }
  type Frame = {
    t: number
    id: string | null
    trace: boolean
    tools: number
    dist: number
    /** Viewport top of the row being read, once one is chosen. */
    row: number | null
  }
  const framesSince = (since: number) =>
    page.evaluate(
      (since) =>
        (
          window as unknown as { __routerFollowFrames: Frame[] }
        ).__routerFollowFrames.filter((frame) => frame.t >= since),
      since
    )
  const now = () => page.evaluate(() => performance.now())

  await page.locator('[data-message-id="sim-long-40"]').waitFor()
  // The feed is column-reverse: native scrollTop 0 is the latest message,
  // negative is scrolled up. `dist` below is therefore the distance from the
  // latest message. `row` is where the row being read is on screen: older
  // history loading above a reader changes every offset but not that.
  await page.evaluate(() => {
    const view = document.querySelector<HTMLElement>(".messages-scroll-view")!
    view.scrollTop = 0
  })
  await page.waitForTimeout(400)
  await page.evaluate(() => {
    const view = document.querySelector<HTMLElement>(".messages-scroll-view")!
    const frames: Frame[] = []
    ;(
      window as unknown as { __routerFollowFrames: Frame[] }
    ).__routerFollowFrames = frames
    const TOOL_ROWS =
      "[data-testid=trace-activity-row], .rounded-md.border > [aria-expanded]"
    // Sample after the frame's paint (rAF, then a task), skipping a sample
    // when the DOM changed after the frame began: a socket frame handled in
    // between would be measured before the rendering step that lays it out.
    let changedSinceFrame = false
    new MutationObserver(() => {
      changedSinceFrame = true
    }).observe(view, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    })
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      if (changedSinceFrame) return
      const rows = view.querySelectorAll<HTMLElement>(".message-pair")
      const last = rows[rows.length - 1]
      frames.push({
        t: performance.now(),
        id: last?.getAttribute("data-message-id") ?? null,
        trace: !!last?.querySelector("[data-testid=inference-trace-turn]"),
        tools: last?.querySelectorAll(TOOL_ROWS).length ?? 0,
        dist: Math.min(
          Math.max(0, view.scrollHeight - view.clientHeight),
          Math.max(0, -view.scrollTop)
        ),
        row:
          view
            .querySelector("[data-router-follow-row]")
            ?.getBoundingClientRect().top ?? null,
      })
    }
    const loop = () => {
      if (frames.length > 20_000) return
      changedSinceFrame = false
      channel.port2.postMessage(0)
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  })

  // 1. A reader at the bottom follows the run.
  const started = await now()
  await emit({
    type: "stream.start",
    content: "You are working in the task's repository.\n\nTASK\nRun it\n",
    data: { turnKey: `turn_${streamID}`, requestKind: "chat", sourceContext },
  })
  for (let i = 0; i < 6; i++) await toolRound()
  await page.waitForTimeout(200)
  const following = (await framesSince(started)).filter(
    (frame) => frame.id === liveID
  )
  if (following.length === 0)
    throw new Error("the live Router turn never painted")
  if (!following.every((frame) => frame.trace))
    throw new Error("the live Router turn did not render as its trace")
  const maxFollowDist = Math.max(...following.map((frame) => frame.dist))
  if (maxFollowDist > 40) {
    throw new Error(
      `a reader at the bottom was left ${Math.round(maxFollowDist)}px above the growing run`
    )
  }

  // 2. Scrolling up by hand stays put while the run keeps growing.
  const box = await page.locator(".messages-scroll-view").boundingBox()
  if (!box) throw new Error("missing .messages-scroll-view")
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, -500)
  await page.waitForTimeout(400)
  const readerSince = await now()
  const readerTop = await page.evaluate(() => {
    const view = document.querySelector<HTMLElement>(".messages-scroll-view")!
    const edge = view.getBoundingClientRect().top
    const row = [
      ...view.querySelectorAll<HTMLElement>(".message-pair[data-message-id]"),
    ].find((pair) => pair.getBoundingClientRect().bottom > edge)
    if (!row) throw new Error("no row is on screen to read")
    row.setAttribute("data-router-follow-row", "")
    return row.getBoundingClientRect().top
  })
  for (let i = 0; i < 4; i++) await toolRound()
  await page.waitForTimeout(200)
  // Frames painted before the row was chosen have nothing to compare.
  const reading = (await framesSince(readerSince)).filter(
    (frame) => frame.row !== null
  )
  const moved = reading.filter((frame) => Math.abs(frame.row! - readerTop) > 2)
  if (moved.length > 0) {
    throw new Error(
      `a reader who scrolled up by hand was moved: ${Math.round(readerTop)} -> ${Math.round(moved[0].row!)}`
    )
  }
  if (reading.length === 0)
    throw new Error(
      "no painted frame was sampled while the reader was scrolled up"
    )
  if (Math.min(...reading.map((frame) => frame.dist)) < 100)
    throw new Error("the hand scroll-up never left the bottom")

  // 3. Back at the bottom by hand, the run is followed again.
  await page.mouse.wheel(0, 100_000)
  await page.waitForTimeout(400)
  const resumedSince = await now()
  for (let i = 0; i < 3; i++) await toolRound()
  await page.waitForTimeout(200)
  const resumed = await framesSince(resumedSince)
  if (resumed.length === 0)
    throw new Error(
      "no painted frame was sampled after returning to the bottom"
    )
  const maxResumedDist = Math.max(...resumed.map((frame) => frame.dist))
  if (maxResumedDist > 40)
    throw new Error(
      `returning to the bottom did not resume following (${Math.round(maxResumedDist)}px)`
    )

  // 3b. Back at the bottom by hand, then the run goes quiet (a long tool
  // call, as on a preview: `sleep 60`). One more change arrives, and nothing
  // after it re-pins the reader: the anchor kept from scrolling up must not
  // pull them back to where they had been (observed 1.8 s after reaching the
  // bottom, at the exact earlier position).
  await page.mouse.wheel(0, -600)
  await page.waitForTimeout(400)
  await toolRound()
  await page.waitForTimeout(300)
  const secondReaderDist = (await readScroll(page)).distanceFromBottom
  await page.mouse.wheel(0, 100_000)
  await page.waitForTimeout(400)
  const returnedSince = await now()
  await emit({
    type: "chat.content",
    content: "Waiting for the long command to finish.\n\n",
  })
  await page.waitForTimeout(1_500)
  const returned = await framesSince(returnedSince)
  const pulledBack = returned.filter((frame) => frame.dist > 40)
  if (pulledBack.length > 0)
    throw new Error(
      `a reader back at the bottom was pulled back up in ${pulledBack.length} painted frame(s): ${Math.round(pulledBack[0].dist)}px above the run (they had been ${Math.round(secondReaderDist)}px above it)`
    )

  // 4. The finished turn keeps its trace and every tool row.
  const beforeDone = await page.evaluate(() => {
    const view = document.querySelector<HTMLElement>(".messages-scroll-view")!
    const rows = view.querySelectorAll<HTMLElement>(".message-pair")
    const last = rows[rows.length - 1]
    return {
      trace: !!last?.querySelector("[data-testid=inference-trace-turn]"),
      tools:
        last?.querySelectorAll(
          "[data-testid=trace-activity-row], .rounded-md.border > [aria-expanded]"
        ).length ?? 0,
    }
  })
  if (!beforeDone.trace || beforeDone.tools === 0)
    throw new Error(
      "the live Router turn has no trace or tool rows before completion"
    )
  const doneSince = await now()
  await emit({ type: "stream.done", data: { pairID } })
  await page.waitForTimeout(2_500)
  const finished = await framesSince(doneSince)
  const lostTrace = finished.filter(
    (frame) =>
      (frame.id === liveID || frame.id === pairID) &&
      (!frame.trace || frame.tools < beforeDone.tools)
  )
  if (lostTrace.length > 0) {
    throw new Error(
      `the finished Router turn lost its trace in ${lostTrace.length} painted frame(s): tools ${beforeDone.tools} -> ${lostTrace[0].tools}, trace=${lostTrace[0].trace}`
    )
  }
  if (finished[finished.length - 1]?.id !== pairID)
    throw new Error(
      `the finished turn is not the recorded pair (${finished[finished.length - 1]?.id})`
    )

  return {
    followFrames: following.length,
    maxFollowDist: Math.round(maxFollowDist),
    readerFrames: reading.length,
    readerTop: Math.round(readerTop),
    maxResumedDist: Math.round(maxResumedDist),
    returnedFrames: returned.length,
    toolRows: beforeDone.tools,
    finishedFrames: finished.length,
  }
}

/** Real navigation buttons; route canonicalization is tested by ViewUrlSync.test. */
async function runNavigationSpaceHierarchy(page: Page, viewportId: string) {
  await page.evaluate(async () => {
    const pulse = window.__SOLID_PULSE__
    if (!pulse) return
    await pulse.run("features.set", { name: "flash", on: false })
    await pulse.run("features.set", { name: "queryOverlay", on: false })
  })
  const desktop = viewportId === "desktop"
  if (!desktop && (await page.locator(".tab-bar").count()) > 0)
    throw new Error("Persistent bottom navigation returned")
  const main = await page.locator("#main-content").elementHandle()
  if (!main) throw new Error("Missing main-content")
  const removals = await page.evaluateHandle(() => {
    const element = document.getElementById("main-content")!
    const removed: string[] = []
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.removedNodes) {
          if (
            node === element ||
            (node instanceof Element && node.contains(element))
          )
            removed.push("main-content")
        }
    })
    observer.observe(document.getElementById("root")!, {
      subtree: true,
      childList: true,
    })
    return { removed, observer }
  })
  const openMobileMenu = async () => {
    await openMobileAppMenu(page)
    return page.getByRole("dialog", { name: "App menu", exact: true })
  }
  const openPrimary = async (label: string) => {
    // Every configuration page lives in Settings (DITTO-2472).
    if (
      label === "Settings" &&
      (await page
        .locator(
          '[data-main-surface="settings"], [data-main-surface="account"]'
        )
        .filter({ visible: true })
        .count()) > 0
    )
      return
    const studioShell = (await page.locator(".studio-shell").count()) > 0
    if (desktop) {
      const exitSettings = page.locator(
        '[data-testid="configuration-exit"]:visible'
      )
      if (label !== "Settings" && (await exitSettings.isVisible()))
        await exitSettings.click()
      await clickStudioDestination(
        page,
        page.locator(".desktop-sidebar"),
        label
      )
    } else {
      const drawer = await openMobileMenu()
      await clickStudioDestination(
        page,
        studioShell ? drawer : drawer.locator(".mobile-app-menu__footer"),
        label
      )
      await drawer.waitFor({ state: "detached" })
    }
  }
  const visits: string[] = []
  // Every former Customize page is a Settings page (DITTO-2472); `space` is
  // the layout it keeps (data-navigation-space), not a destination. The
  // navigation lists pages (DITTO-2597): each tab is reached through its
  // page's entry, then the page's tab strip when the page groups several.
  for (const group of [
    {
      space: "ai",
      label: "Settings",
      sectionLabel: "Settings section",
      tabs: [
        // Agents sits on Connectors but keeps the ai directory layout. It is
        // a quiet tab, opened from Use Ditto in other apps (below).
        ["agents", "Connectors"],
        ["workflows", "Workflows"],
        ["groups", "Spaces & sharing"],
        ["models", "Models"],
        ["ditto-code", "Models"],
      ],
    },
    {
      space: "connections",
      label: "Settings",
      sectionLabel: "Settings section",
      tabs: [
        ["apps", "Connectors"],
        ["mcp", "Connectors"],
        ["ditto-mcp", "Connectors"],
      ],
    },
    {
      // Where your data lives moved to Settings (DITTO-2126).
      space: "settings",
      label: "Settings",
      sectionLabel: "Settings section",
      tabs: [
        ["storage", "Privacy & security"],
        ["teleport", "Data controls"],
      ],
    },
  ] as const) {
    await openPrimary(group.label)
    for (const [tab, pageLabel] of group.tabs) {
      if (desktop) {
        await page
          .locator(".studio-settings-nav")
          .getByRole("tab", { name: pageLabel, exact: true })
          .click()
      } else {
        await selectMobileSettingsSection(page, pageLabel, group.sectionLabel)
      }
      // A page with several tabs opens on its first; the strip reaches the
      // rest. A single-tab page renders no strip.
      const pageTab = page.locator(`#settings-page-tab-${tab}`)
      // The page may still be mounting: wait for its strip tab, or for the
      // panel itself on a single-tab page, before deciding to click.
      await page.waitForFunction(
        ({ tab, space }) =>
          document.querySelector(`#settings-page-tab-${tab}`) ||
          document.querySelector(
            `.settings-surface-scroll[data-settings-tab="${tab}"][data-navigation-space="${space}"]`
          ) ||
          (tab === "agents" &&
            document.querySelector("#settings-page-tab-ditto-mcp")),
        { tab, space: group.space },
        { timeout: 30_000 }
      )
      if (await pageTab.count()) await pageTab.click()
      else if (tab === "agents") {
        // Agents has no strip tab: it opens from Use Ditto in other apps.
        await page.locator("#settings-page-tab-ditto-mcp").click()
        await page
          .getByRole("button", { name: "Manage agents", exact: true })
          .click()
      }
      const panel = page.locator(
        `.settings-surface-scroll[data-settings-tab="${tab}"][data-navigation-space="${group.space}"]`
      )
      await panel.waitFor({ state: "visible", timeout: 30_000 })
      // Models' narrow section picker owns the visible title; its duplicate
      // navigation heading is deliberately clipped for screen readers.
      const compactTitle = page.locator(
        ".settings-mobile-section.is-page-title .settings-section-trigger > span"
      )
      // Page headings come from the page's own title (DITTO-2597).
      const pageTitle = page
        .locator(".settings-page-title")
        .filter({ visible: true })
        .first()
      const title = (await compactTitle.isVisible())
        ? compactTitle
        : (await pageTitle.count())
          ? pageTitle
          : page.locator(".navigation-space-header h1")
      if (await title.count()) {
        const titleLayout = await title.evaluate((node) => {
          const range = document.createRange()
          range.selectNodeContents(node)
          return {
            text: node.textContent,
            scrollWidth: node.scrollWidth,
            clientWidth: node.clientWidth,
            width: node.getBoundingClientRect().width,
            textWidth: range.getBoundingClientRect().width,
            font: getComputedStyle(node).font,
            letterSpacing: getComputedStyle(node).letterSpacing,
            parentWidth: node.parentElement?.getBoundingClientRect().width,
          }
        })
        if (titleLayout.scrollWidth > titleLayout.clientWidth + 1)
          throw new Error(
            `${group.space}/${tab} title clipped: ${JSON.stringify(titleLayout)}`
          )
      }
      if (await page.getByTestId("chat-composer-textarea").isVisible())
        throw new Error(`${group.space}/${tab} retained chat composer`)
      if (
        !(await page.evaluate(
          (original) => original === document.getElementById("main-content"),
          main
        ))
      )
        throw new Error(`${group.space}/${tab} replaced main-content`)
      if (tab === "agents" || tab === "apps") {
        await page.evaluate(async () => {
          const pulse = window.__SOLID_PULSE__
          if (!pulse) return
          await pulse.run("features.set", { name: "flash", on: false })
          await pulse.run("features.set", { name: "queryOverlay", on: false })
        })
        await page.waitForTimeout(700)
        await page.screenshot({
          // os.tmpdir(): /private/tmp exists only on macOS, so the Linux
          // builders failed here after every assertion had passed.
          path: `${tmpdir()}/ditto-navigation-${tab === "agents" ? "agents" : "connections"}-${viewportId}.png`,
        })
      }
      visits.push(`${group.space}/${tab}`)
    }
  }
  // Settings holds every configuration page, the former Customize ones too,
  // and nothing offers Customize as a place of its own (DITTO-2472).
  await openPrimary("Settings")
  if (!desktop) await selectMobileSettingsSection(page, "Account")
  await page
    .locator(
      '.settings-surface-scroll[data-navigation-space="settings"], .account-surface'
    )
    .first()
    .waitFor({ state: "visible", timeout: 30_000 })
  if (desktop) {
    const nav = page.locator(".studio-settings-nav")
    for (const name of ["Automation", "Models", "Connectors"])
      if (!(await nav.getByRole("tab", { name, exact: true }).count()))
        throw new Error(`Settings is missing the former Customize page ${name}`)
    // Leave Settings by its one exit and land back on the chats, not on
    // another configuration page (DITTO-2472).
    await page
      .locator('.shell-header [data-testid="configuration-exit"]')
      .filter({ visible: true })
      .first()
      .click()
    await page.waitForFunction(
      () =>
        ![...document.querySelectorAll("[data-main-surface]")].some(
          (node) =>
            (node as HTMLElement).checkVisibility() &&
            ["settings", "account"].includes(
              node.getAttribute("data-main-surface") ?? ""
            )
        ),
      undefined,
      { timeout: 15_000 }
    )
  }
  // Archive is a launcher item on every width (DITTO-1753).
  await openPrimary("Archive")
  await page
    .locator('[data-main-surface="archived"]')
    .waitFor({ state: "visible" })
  visits.push("chats/archive")
  await openPrimary("Library")
  await page
    .locator('[data-main-surface="files"]')
    .waitFor({ state: "visible" })
  const taskFolder = page
    .getByRole("button", { name: "Open Tasks folder", exact: true })
    .first()
  if (!desktop) {
    // A phone reaches Tasks from the Library's Folders tab.
    await page
      .locator("#main-content")
      .getByRole("tab", { name: "Folders" })
      .click()
  }
  await taskFolder.click()
  await page
    .locator('[data-main-surface="agent-tasks"]')
    .waitFor({ state: "visible" })
  // No rail marks the current destination any more: on desktop the panel
  // still titles the Library and offers its way back to the agents. On phones
  // the menu is the agents screen itself (DITTO-5135).
  const taskScope = desktop
    ? page.locator(".desktop-sidebar")
    : await openMobileMenu()
  if (desktop) {
    const selected = (
      await page.locator(".studio-panel-head").innerText()
    ).trim()
    if (!selected.startsWith("Library"))
      throw new Error(`Tasks left Folders navigation: ${selected}`)
  }
  const backToAgents = taskScope
    .getByRole("button", { name: "Back to agents", exact: true })
    .filter({ visible: true })
  if (desktop) await backToAgents.first().waitFor()
  else if (await backToAgents.count())
    throw new Error("The phone's agents screen offers a way back to itself")
  if (!desktop) await closeMobileAppMenu(page)
  visits.push("folders/tasks")
  await openPrimary("Friends")
  await page
    .locator('[data-main-surface="friends"]')
    // Desktop renders the list and the friend-details pane, both tagged.
    .first()
    .waitFor({ state: "visible" })
  visits.push("social")
  const removed = await removals.evaluate((probe) => {
    probe.observer.disconnect()
    return probe.removed
  })
  if (removed.length)
    throw new Error(`Navigation detached main-content ${removed.length} times`)
  return { visits, mainContentRemovals: removed.length }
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
    const createScenarioPage = async (
      android = false,
      ios = false,
      pwa = false
    ) => {
      const nextPage = await browser.newPage({
        viewport: { width: viewport.width, height: viewport.height },
        ...(android
          ? {
              userAgent:
                "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
              isMobile: true,
              hasTouch: true,
            }
          : ios
            ? {
                userAgent:
                  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
                isMobile: true,
                hasTouch: true,
              }
            : {}),
      })
      if (pwa) {
        await nextPage.addInitScript(() => {
          Object.defineProperty(navigator, "standalone", {
            configurable: true,
            value: true,
          })
        })
      }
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
      android?: boolean
      ios?: boolean
      pwa?: boolean
      prepare?: () => Promise<void>
      /**
       * Skip the default sim-history-long setup for scenarios that must own the
       * first conversation fetch (cold-load scenarios).
       */
      skipLongThread?: boolean
      run: () => Promise<Record<string, unknown> | void>
    }> = [
      {
        id: "v2-six-destination-hierarchy-keeps-shell",
        run: () => runNavigationSpaceHierarchy(page, viewport.id),
      },
      {
        id: "visible-chat-completion-stays-quiet",
        run: async () => {
          const peek = page.locator(".top-drawer-peek")
          // Startup connector notices occupy the same FIFO lane. Clear them
          // before checking which of this scenario's frames earns a peek.
          for (let i = 0; i < 15 && (await peek.isVisible()); i++) {
            const dismiss = peek.locator(".top-drawer-dismiss")
            if (await dismiss.isVisible()) await dismiss.click()
            else await peek.waitFor({ state: "hidden", timeout: 10_000 })
          }
          if (await peek.isVisible())
            throw new Error("Seeded notification peeks did not clear")
          const before = await setScrollFraction(page, 0.45)
          const emit = async (
            id: string,
            sessionId: string,
            kind = "turn_completed",
            envelopeGraph?: string
          ) => {
            const emitted = await page.evaluate(
              ({ id, sessionId, kind, envelopeGraph }) =>
                window.__dittoSimulator!.emitChatFrame({
                  type: "notification",
                  topic: "user:simulator-user",
                  eventID: id,
                  graphID: envelopeGraph,
                  data: {
                    notificationId: id,
                    type: kind,
                    kind,
                    ...(envelopeGraph === undefined ? { kgId: "" } : {}),
                    agentId: sessionId,
                    title: id,
                    body: "QA completion",
                    createdAt: new Date().toISOString(),
                  },
                }),
              { id, sessionId, kind, envelopeGraph }
            )
            if (!emitted) throw new Error("Notification socket was not ready")
          }
          await emit("qa-visible-completion", "sim-history-long")
          // A positive control on the same transport establishes delivery before
          // checking the absent alert; do not pass on an unconnected socket.
          await emit("qa-other-completion", "unattended-thread")
          await peek.filter({ hasText: "qa-other-completion" }).waitFor()
          if (await peek.filter({ hasText: "qa-visible-completion" }).count()) {
            throw new Error("Visible chat completion raised a drawer peek")
          }
          await peek.locator(".top-drawer-dismiss").click()
          if (await peek.filter({ hasText: "qa-visible-completion" }).count()) {
            throw new Error("Visible chat completion queued a drawer peek")
          }
          await emit(
            "qa-other-graph-completion",
            "sim-history-long",
            "turn_completed",
            "company-graph"
          )
          await peek.filter({ hasText: "qa-other-graph-completion" }).waitFor()
          await peek.locator(".top-drawer-dismiss").click()
          await emit(
            "qa-background-task",
            "sim-history-long",
            "agent_job_completed"
          )
          await peek.filter({ hasText: "qa-background-task" }).waitFor()
          assertAnchorPreserved(before, await readScroll(page))
          return {
            visibleChatQuiet: true,
            otherChatNotifies: true,
            otherGraphNotifies: true,
            backgroundTaskNotifies: true,
            anchorPreserved: true,
          }
        },
      },
      {
        id: "v2-mobile-composer-overlays-keep-feed-height",
        android: true,
        pwa: true,
        run: () => runComposerOverlayFeedHeight(page, viewport.id),
      },
      {
        id: "composer-send-has-no-idle-frame-and-ime-clear-sticks",
        prepare: () => prepareComposerSendMachines(page),
        run: () => runComposerSendMachines(page, viewport.id),
      },
      {
        id: "ordinary-send-never-draws-the-queue-panel",
        // Main, where the device capture was taken; the long history thread
        // never mounts the queue panel in the simulator.
        skipLongThread: true,
        prepare: () => prepareQueuePanelFlash(page),
        run: () => runQueuePanelFlash(page, viewport.id),
      },
      {
        id: "send-keeps-one-row-per-turn-and-finished-blocks",
        prepare: () => prepareTurnRowIdentity(page),
        run: () => runTurnRowIdentity(page, viewport.id),
      },
      {
        // DITTO-2108 stage 4: every renderer and error case the feed can
        // reach (scripts/tests/feedRenderFixtures.ts).
        id: "feed-renders-every-fixture-without-jumps",
        prepare: () => prepareFeedRenderCoverage(page),
        run: () => runFeedRenderCoverage(page, viewport.id),
      },
      {
        id: "v2-android-composer-send-has-no-idle-frame-and-ime-clear-sticks",
        android: true,
        pwa: true,
        prepare: () => prepareComposerSendMachines(page),
        run: async () =>
          viewport.id === "mobile"
            ? runComposerSendMachines(page, viewport.id)
            : { skipped: "the Android PWA case is a phone case" },
      },
      {
        id: "v2-android-keyboard-scroll-keeps-composer-docked",
        android: true,
        pwa: true,
        run: () => runMobileKeyboardDock(page, viewport.id),
      },
      {
        id: "v2-mobile-keyboard-keeps-bottom-pin-and-clears-pixel",
        android: true,
        pwa: true,
        prepare: () => prepareMobileKeyboardBottomPin(page),
        run: () =>
          runMobileKeyboardBottomPinAndPixelClearance(page, viewport.id),
      },
      {
        id: "v2-queued-turns-keep-chronological-order-during-streaming",
        skipLongThread: true,
        prepare: () => prepareQueuedTurnOrdering(page),
        run: () => runQueuedTurnOrderingDuringStreaming(page, viewport.id),
      },
      {
        id: "v2-ios-keyboard-scroll-keeps-composer-docked",
        ios: true,
        run: () => runMobileKeyboardDock(page, viewport.id),
      },
      {
        id: "v2-android-keyboard-keeps-composer-visible",
        android: true,
        run: async () => {
          const composer = page.getByTestId("chat-composer-textarea")
          const draft = "Keep this Android keyboard draft"
          await composer.fill(draft)
          await page.waitForTimeout(200)
          const initialSize = page.viewportSize()!
          const initialHeight = initialSize.height
          const metrics: Record<string, unknown> = {}
          // index.html sets interactive-widget=resizes-content, so Android
          // Chrome shrinks the LAYOUT viewport (innerHeight, and the visual
          // viewport with it) when its keyboard opens. Resizing the page's
          // viewport is that resize; faking only visualViewport.height (the
          // old resizes-visual model) would leave innerHeight at full height,
          // which the app no longer chases. This deterministic geometry test
          // does not emulate a physical IME.
          for (const [index, height] of [
            initialHeight - 350,
            initialHeight,
            initialHeight - 400,
            initialHeight,
          ].entries()) {
            await page.setViewportSize({ width: initialSize.width, height })
            await page.waitForTimeout(250)
            const measured = await composer.evaluate((node) => {
              const input = node as HTMLTextAreaElement
              const rect = input.getBoundingClientRect()
              const shell = document
                .querySelector(".product-shell")!
                .getBoundingClientRect()
              return {
                android: document.body.classList.contains("platform-android"),
                keyboardOpen: document.body.classList.contains("kb-open"),
                viewportHeight: window.visualViewport!.height,
                layoutHeight: window.innerHeight,
                shellTop: shell.top,
                shellHeight: shell.height,
                top: rect.top,
                bottom: rect.bottom,
                width: rect.width,
                height: rect.height,
                focused: document.activeElement === input,
                draft: input.value,
              }
            })
            metrics[String(index)] = measured
            if (
              !measured.android ||
              measured.keyboardOpen !== height < initialHeight ||
              measured.layoutHeight !== height ||
              Math.abs(measured.shellTop) > 1 ||
              Math.abs(measured.shellHeight - height) > 1 ||
              measured.width <= 0 ||
              measured.height <= 0 ||
              measured.top < 0 ||
              measured.bottom > height + 1 ||
              !measured.focused ||
              measured.draft !== draft
            ) {
              throw new Error(
                `Android keyboard covers or resets composer: ${JSON.stringify(measured)}`
              )
            }
          }
          return metrics
        },
      },
      {
        id: "v2-contact-detail-linked-agents-layout",
        run: async () => {
          // Exercise measurement during a slow sidebar close: the detail is
          // visible before its ancestor stage has finished scaling back to 1.
          await page.addStyleTag({
            content: ".shell-stage { transition-duration: 1500ms !important; }",
          })
          await page.evaluate(() => {
            const agents = ["sim-chat-agent", "sim-chat-agent-ops"].map(
              (id, index) => ({
                id,
                name: `Layout agent ${index + 1}`,
                kind: "chat",
                mainThreadId: index
                  ? "sim-agent-ops-main"
                  : "sim-agent-research-main",
                connections: [
                  {
                    id: `layout-link-${index}`,
                    agentId: id,
                    kind: "mcp_key",
                    refId: "layout-shared-key",
                    name: "Layout shared tools",
                    isWriteOwner: index === 0,
                    createdAt: "2026-09-15T00:00:00Z",
                  },
                ],
              })
            )
            window.__dittoSimulator!.setEndpointOverride(
              /\/chat-sidebar\?.*view=agents/,
              {
                method: "GET",
                status: 200,
                body: { agents },
              }
            )
            window.__dittoSimulator!.openNewChat()
          })
          await openAgentChatDirectory(page)
          await selectChatFilter(
            page,
            page.getByRole("region", { name: "Dittos and chats", exact: true }),
            "Dittos"
          )
          await page.evaluate(() =>
            window.__dittoSimulator!.refetchChatSidebar()
          )
          const measurements = []
          for (const [name, expectedLinks] of [
            ["Layout agent 1", 0],
            ["Layout shared tools", 2],
          ] as const) {
            await page
              .getByRole("button", {
                name: `Open ${name} details`,
                exact: true,
              })
              .click()
            const detail =
              viewport.id === "desktop"
                ? page.locator(".chat-contact-detail")
                : page
                    .locator('[data-main-surface="chat-contact"]')
                    .locator(".chat-contact-detail")
            await detail
              .getByRole("tablist", { name: `${name} resources`, exact: true })
              .waitFor()
            // Visibility alone permits a 44px control to measure below 44px
            // while the mobile shell's closing transform is still running.
            // Keep the actual size assertion strict and wait for settled layout.
            await page.waitForFunction(
              () =>
                !document
                  .querySelector(".shell-stage")
                  ?.getAnimations()
                  .some(
                    (animation) =>
                      animation.playState === "running" || animation.pending
                  ),
              undefined,
              { timeout: 15_000 }
            )
            const geometry = await detail.evaluate((element) => {
              const tabs =
                element.querySelector<HTMLElement>(".chat-contact-tabs")!
              const panel = element.querySelector<HTMLElement>(
                ".chat-contact-panel"
              )!
              const r = element.getBoundingClientRect()
              const t = tabs.getBoundingClientRect()
              const p = panel.getBoundingClientRect()
              return {
                links: element.querySelectorAll(
                  ".chat-contact-linked-agents > button"
                ).length,
                tabsHeight: t.height,
                panelHeight: p.height,
                overlap: t.bottom - p.top,
                bottomGap: r.bottom - p.bottom,
                tabLabels: [...tabs.querySelectorAll("button")].map((button) =>
                  button.textContent?.trim()
                ),
                buttonHeights: [...tabs.querySelectorAll("button")].map(
                  (button) => button.getBoundingClientRect().height
                ),
              }
            })
            if (
              geometry.links !== expectedLinks ||
              geometry.tabsHeight > 70 ||
              geometry.panelHeight < 80 ||
              Math.abs(geometry.overlap) > 1 ||
              Math.abs(geometry.bottomGap) > 1 ||
              geometry.tabLabels.join(",") !== "Chats,Files,Images" ||
              geometry.buttonHeights.length !== 3 ||
              // DOMRect can report 43.99994 for a 44px control at fractional
              // layout coordinates. Keep subpixel noise below the threshold.
              geometry.buttonHeights.some(
                (height) => height < 44 - 0.01 || height > 60 + 0.01
              )
            ) {
              throw new Error(
                `Contact detail layout failed for ${name}: ${JSON.stringify(geometry)}`
              )
            }
            measurements.push({ name, ...geometry })
            if (viewport.id === "desktop") {
              await page
                .getByRole("button", {
                  name: "Back to chat contacts",
                  exact: true,
                })
                .click()
            } else {
              const thread = detail
                .locator("button[data-chat-thread-id]")
                .first()
              await thread.waitFor({ state: "visible", timeout: 15_000 })
              await thread.click()
              await detail.waitFor({ state: "detached", timeout: 15_000 })
              await openAgentChatDirectory(page)
              await selectChatFilter(
                page,
                page.getByRole("region", {
                  name: "Dittos and chats",
                  exact: true,
                }),
                "Dittos"
              )
            }
          }
          if (viewport.id !== "desktop") {
            await page
              .getByRole("button", { name: "Close app menu", exact: true })
              .click()
            await page
              .getByRole("dialog", { name: "App menu", exact: true })
              .waitFor({ state: "detached", timeout: 15_000 })
          }
          return { measurements }
        },
      },
      {
        id: "v2-contact-scoped-query-keeps-search-focus",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only contact detail contract" }
          }
          await page.evaluate(() => {
            window.__dittoSimulator!.openNewChat()
            window.__dittoSimulator!.setEndpointOverride(
              /\/chat-sidebar\?.*agentId=sim-chat-agent(?:&|$)/,
              {
                method: "GET",
                status: 200,
                delayMs: 600,
                body: {
                  items: [
                    {
                      id: "sim-scoped-focus-old-thread",
                      title: "Historical scope focus result",
                      type: "chat",
                      status: "active",
                      pinned: false,
                      agentId: "sim-chat-agent",
                      threadKind: "normal",
                      unread: true,
                      unreadMessages: 1,
                      metadata: null,
                      createdAt: "2000-01-01T12:00:00.000Z",
                      updatedAt: "2000-01-01T12:00:00.000Z",
                    },
                    {
                      id: "sim-scoped-focus-read-thread",
                      title: "Historical scope focus result read",
                      type: "chat",
                      status: "active",
                      pinned: false,
                      agentId: "sim-chat-agent",
                      threadKind: "normal",
                      unread: false,
                      unreadMessages: 0,
                      metadata: null,
                      createdAt: "2000-01-01T12:00:00.000Z",
                      updatedAt: "2000-01-01T12:00:00.000Z",
                    },
                  ],
                },
              }
            )
          })
          await openAgentChatDirectory(page)
          await selectChatFilter(
            page,
            page.getByRole("region", { name: "Dittos and chats", exact: true }),
            "Dittos"
          )
          await page
            .getByRole("searchbox", { name: "Search Dittos", exact: true })
            .fill("Research agent")
          await page
            .getByRole("button", {
              name: "Open Research agent details",
              exact: true,
            })
            .click()
          const input = page.getByRole("searchbox", {
            name: "Search Research agent",
            exact: true,
          })
          const identity = await input.evaluateHandle((input) => {
            const main = document.querySelector("#main-content")
            const ancestorsRemoved: string[] = []
            let mainRemoved = 0
            const observer = new MutationObserver((records) => {
              for (const record of records) {
                for (const node of record.removedNodes) {
                  if (!(node instanceof Element)) continue
                  if (node === input || node.contains(input)) {
                    ancestorsRemoved.push(node.className || node.tagName)
                  }
                  if (main && (node === main || node.contains(main)))
                    mainRemoved++
                }
              }
            })
            observer.observe(document.querySelector("#root")!, {
              childList: true,
              subtree: true,
            })
            return {
              input,
              main,
              ancestorsRemoved,
              observer,
              get mainRemoved() {
                return mainRemoved
              },
            }
          })
          try {
            await input.fill("Historical scope focus result")
            await page
              .locator('[data-chat-thread-id="sim-scoped-focus-old-thread"]')
              .waitFor({ state: "visible" })
            const metrics = await page.evaluate(
              (identity) => ({
                inputSame:
                  identity.input ===
                  document.querySelector(
                    'input[aria-label="Search Research agent"]'
                  ),
                inputFocused: identity.input === document.activeElement,
                value: (identity.input as HTMLInputElement).value,
                ancestorsRemoved: identity.ancestorsRemoved,
                mainSame:
                  identity.main === document.querySelector("#main-content"),
                mainRemoved: identity.mainRemoved,
                fetchedUnread: !!document.querySelector(
                  ".chat-contact-conversations .chat-conversation-button .chat-contact-row__unread"
                ),
                unreadGeometry: (() => {
                  const dot = document.querySelector<HTMLElement>(
                    ".chat-contact-conversations .chat-conversation-button .chat-contact-row__unread"
                  )
                  const row = dot?.closest("button")
                  const copy = row?.querySelector("strong")?.parentElement
                  if (!dot || !row || !copy)
                    throw new Error("Missing scoped unread row")
                  const d = dot.getBoundingClientRect()
                  const c = copy.getBoundingClientRect()
                  const r = row.getBoundingClientRect()
                  const readRow = document.querySelector<HTMLElement>(
                    '.chat-contact-conversations [data-chat-thread-id="sim-scoped-focus-read-thread"]'
                  )
                  if (
                    !readRow ||
                    readRow.querySelector(".chat-contact-row__unread")
                  )
                    throw new Error("Missing unmarked read-row control")
                  return {
                    rowsMeasured: 2,
                    readHeight: readRow.getBoundingClientRect().height,
                    unreadHeight: r.height,
                    width: d.width,
                    height: d.height,
                    centerOffset: d.top + d.height / 2 - (c.top + c.height / 2),
                    textGap: d.left - c.right,
                    rightInset: r.right - d.right,
                  }
                })(),
              }),
              identity
            )
            if (
              !metrics.inputSame ||
              !metrics.inputFocused ||
              metrics.ancestorsRemoved.length ||
              !metrics.mainSame ||
              metrics.mainRemoved ||
              !metrics.fetchedUnread
            ) {
              throw new Error(
                `scoped query detached sidebar focus: ${JSON.stringify(metrics)}`
              )
            }
            if (
              metrics.unreadGeometry.readHeight <= 0 ||
              Math.abs(
                metrics.unreadGeometry.readHeight -
                  metrics.unreadGeometry.unreadHeight
              ) > 1 ||
              metrics.unreadGeometry.width !== 8 ||
              metrics.unreadGeometry.height !== 8 ||
              Math.abs(metrics.unreadGeometry.centerOffset) > 1 ||
              metrics.unreadGeometry.textGap < 0 ||
              metrics.unreadGeometry.rightInset < 0
            )
              throw new Error(
                `Scoped unread marker wraps or overlaps: ${JSON.stringify(metrics.unreadGeometry)}`
              )
            return metrics
          } finally {
            await identity.evaluate((probe) => probe.observer.disconnect())
            await identity.dispose()
          }
        },
      },
      {
        id: "v2-desktop-sidebar-resize-preserves-reader",
        run: async () => {
          if (viewport.id !== "desktop") return { skipped: "desktop resize" }
          const sidebar = page.locator(".desktop-sidebar")
          const handle = page.getByRole("separator", { name: "Resize sidebar" })
          await handle.waitFor({ state: "visible" })
          const dragTo = async (width: number) => {
            const panel = await sidebar.boundingBox()
            const edge = await handle.boundingBox()
            if (!panel || !edge)
              throw new Error("sidebar resize bounds missing")
            const x = edge.x + edge.width / 2
            const y = edge.y + edge.height / 2
            await page.mouse.move(x, y)
            await page.mouse.down()
            await page.mouse.move(x + width - panel.width, y, { steps: 12 })
            await page.mouse.up()
            await page.waitForTimeout(250)
            const actual = (await sidebar.boundingBox())?.width
            if (actual === undefined || Math.abs(actual - width) > 2)
              throw new Error(
                `sidebar drag requested ${width}px, got ${actual}`
              )
          }
          const identity = await page.evaluateHandle(() => {
            const main = document.querySelector("#main-content")
            const composer = document.querySelector(
              '[data-testid="chat-composer-textarea"]'
            )
            if (!main || !composer)
              throw new Error("shell identity nodes missing")
            const ancestors = new Set<Node>()
            for (const element of [main, composer])
              for (
                let node: Node | null = element;
                node;
                node = node.parentNode
              )
                ancestors.add(node)
            let removals = 0
            const observer = new MutationObserver((records) => {
              for (const record of records)
                for (const node of record.removedNodes)
                  if (
                    ancestors.has(node) ||
                    node.contains(main) ||
                    node.contains(composer)
                  )
                    removals += 1
            })
            observer.observe(document.body, { childList: true, subtree: true })
            return { main, composer, removals: () => removals, observer }
          })
          let midBefore: GoodScrollReading
          let midAfter: GoodScrollReading
          let bottomAfter: GoodScrollReading
          try {
            await dragTo(360)
            await setScrollFraction(page, 0.45)
            await page.waitForTimeout(150)
            midBefore = await readScroll(page)
            if (
              !midBefore.anchor ||
              midBefore.wasAtBottom ||
              midBefore.wasAtTop
            )
              throw new Error(
                "resize fixture did not establish a mid-history reader"
              )
            await dragTo(800)
            midAfter = await readScroll(page)
            if (midAfter.anchor?.messageId !== midBefore.anchor.messageId)
              throw new Error(
                `resize changed reading anchor: ${JSON.stringify({ midBefore, midAfter })}`
              )
            assertAnchorPreserved(midBefore, midAfter, 3)

            await dragTo(360)
            await setScrollFraction(page, 1)
            await page.waitForTimeout(150)
            const bottomBefore = await readScroll(page)
            if (bottomBefore.distanceFromBottom > 3)
              throw new Error(
                "resize fixture did not establish a bottom-pinned reader"
              )
            await dragTo(800)
            bottomAfter = await readScroll(page)
            if (bottomAfter.distanceFromBottom > 3)
              throw new Error(
                `resize stranded bottom reader ${bottomAfter.distanceFromBottom}px above bottom`
              )
            const stable = await identity.evaluate((probe) => ({
              main: document.querySelector("#main-content") === probe.main,
              composer:
                document.querySelector(
                  '[data-testid="chat-composer-textarea"]'
                ) === probe.composer,
              removals: probe.removals(),
            }))
            if (!stable.main || !stable.composer || stable.removals !== 0)
              throw new Error(
                `resize detached shell: ${JSON.stringify(stable)}`
              )
          } finally {
            await identity.evaluate((probe) => probe.observer.disconnect())
            await identity.dispose()
          }

          try {
            const storedWidth = await page.evaluate(() =>
              localStorage.getItem("ditto.v2.desktopSidebarWidth")
            )
            if (storedWidth !== "800")
              throw new Error(`resize saved ${storedWidth}`)
            // Reload is deliberate and outside the drag identity invariant.
            await page.reload()
            await waitForSimulator(page)
            await openLongThread(page)
            await handle.waitFor({ state: "visible" })
            const reloadedWidth = (await sidebar.boundingBox())?.width
            if (
              reloadedWidth === undefined ||
              Math.abs(reloadedWidth - 800) > 2
            )
              throw new Error(
                `saved sidebar width not restored: ${reloadedWidth}`
              )
            return {
              anchor: midBefore.anchor,
              anchorOffsetDelta:
                midAfter.anchor!.offsetTop - midBefore.anchor!.offsetTop,
              bottomDistance: bottomAfter.distanceFromBottom,
              storedWidth,
              reloadedWidth,
            }
          } finally {
            await page.evaluate(() =>
              localStorage.removeItem("ditto.v2.desktopSidebarWidth")
            )
          }
        },
      },
      {
        id: "v2-desktop-sidebar-width-follows-chat-history",
        run: async () => {
          if (viewport.id !== "desktop")
            return { skipped: "desktop sidebar surface widths" }
          const sidebar = page.locator(".desktop-sidebar")
          const handle = page.getByRole("separator", { name: "Resize sidebar" })
          await handle.waitFor({ state: "visible" })
          const panelBox = await sidebar.boundingBox()
          const handleBox = await handle.boundingBox()
          if (!panelBox || !handleBox)
            throw new Error("sidebar resize bounds missing")
          const dragX = handleBox.x + handleBox.width / 2
          const dragY = handleBox.y + handleBox.height / 2
          await page.mouse.move(dragX, dragY)
          await page.mouse.down()
          await page.mouse.move(dragX + 373 - panelBox.width, dragY, {
            steps: 8,
          })
          await page.mouse.up()

          const measure = () =>
            sidebar.evaluate((element) => {
              const logo = element
                .querySelector(".studio-brand")!
                .getBoundingClientRect()
              const toggle = element
                .querySelector(".studio-sidebar-toggle")!
                .getBoundingClientRect()
              return {
                width: element.getBoundingClientRect().width,
                storedWidth: localStorage.getItem(
                  "ditto.v2.desktopSidebarWidth"
                ),
                logo: { x: logo.x, y: logo.y },
                toggle: { x: toggle.x, y: toggle.y },
              }
            })
          const waitForWidth = async (width: number) => {
            await page.waitForFunction((width) => {
              const sidebar = document.querySelector(".desktop-sidebar")
              return (
                !!sidebar &&
                Math.abs(sidebar.getBoundingClientRect().width - width) <= 1
              )
            }, width)
            const state = await measure()
            if (state.storedWidth !== "373")
              throw new Error(
                `navigation replaced the chat width: ${JSON.stringify(state)}`
              )
            return state
          }
          const chat = await waitForWidth(373)
          const appGroups = sidebar.locator(".studio-app-group-toggle")
          await appGroups.first().waitFor({ state: "visible" })
          if (
            (await appGroups.count()) < 2 ||
            !(await appGroups.evaluateAll((groups) =>
              groups.every(
                (group) => group.getAttribute("aria-expanded") === "false"
              )
            ))
          )
            throw new Error(
              "Apps must start with at least two collapsed fixture groups"
            )
          const waitForArrow = (expanded: boolean) =>
            page.waitForFunction(
              (expanded) => {
                const toggle = document.querySelector(
                  ".desktop-sidebar .studio-app-group-toggle"
                )
                const arrow = toggle?.querySelector('[data-v2-icon="down"]')
                if (
                  !arrow ||
                  toggle?.getAttribute("aria-expanded") !== String(expanded)
                )
                  return false
                const transform = getComputedStyle(arrow).transform
                const matrix = new DOMMatrixReadOnly(
                  transform === "none" ? undefined : transform
                )
                const expected = expanded ? [1, 0, 0, 1] : [0, -1, 1, 0]
                return [matrix.a, matrix.b, matrix.c, matrix.d].every(
                  (value, index) => Math.abs(value - expected[index]) < 0.01
                )
              },
              expanded,
              { timeout: 5_000 }
            )
          await waitForArrow(false)
          await appGroups.nth(0).click()
          await waitForArrow(true)
          await appGroups.nth(0).click()
          await waitForArrow(false)
          await appGroups.nth(0).click()
          await waitForArrow(true)
          await appGroups.nth(1).click()
          const appGroupState = await sidebar.evaluateHandle((element) =>
            [
              ...element.querySelectorAll<HTMLElement>(
                ".studio-app-group-toggle"
              ),
            ]
              .slice(0, 2)
              .map((toggle) => {
                const content = document.getElementById(
                  toggle.getAttribute("aria-controls")!
                )!
                const row = content.querySelector<HTMLButtonElement>(
                  "button[data-chat-thread-id]"
                )!
                if (!row)
                  throw new Error("Expanded app group has no fixture chat")
                return { toggle, content, row }
              })
          )
          const textarea = page.getByTestId("chat-composer-textarea")
          const draft = "Keep this draft while the navigation becomes compact"
          await textarea.fill(draft)
          await setScrollFraction(page, 0.45)
          await page.waitForTimeout(150)
          const before = await readScroll(page)
          if (!before.anchor || before.wasAtBottom || before.wasAtTop)
            throw new Error("surface width fixture needs a mid-history reader")
          const identity = await page.evaluateHandle(() => {
            const main = document.querySelector("#main-content")!
            let removals = 0
            const observer = new MutationObserver((records) => {
              for (const record of records)
                for (const node of record.removedNodes)
                  if (node === main || node.contains(main)) removals += 1
            })
            observer.observe(document.getElementById("root")!, {
              childList: true,
              subtree: true,
            })
            return { main, removals: () => removals, observer }
          })
          const visits: Array<Record<string, unknown>> = []
          try {
            for (const destination of ["Settings", "Library"] as const) {
              if (destination === "Settings") {
                await clickStudioDestination(page, sidebar, "Settings")
                await page
                  .locator(
                    '.settings-surface-scroll[data-navigation-space="settings"], .account-surface'
                  )
                  .first()
                  .waitFor({ state: "visible" })
                await sidebar
                  .getByRole("tab", { name: "Appearance", exact: true })
                  .click()
                await page
                  .locator(
                    '.settings-surface-scroll[data-settings-tab="preferences"]'
                  )
                  .waitFor({ state: "visible" })
                if (await appGroups.filter({ visible: true }).count())
                  throw new Error("Settings left the Apps chat groups visible")
              } else {
                await navigateChatSurfaceRoundTrip(page, "away")
                await page
                  .locator('[data-main-surface="files"]')
                  .waitFor({ state: "visible" })
              }
              const compact = await waitForWidth(224)
              if (await handle.count())
                throw new Error(
                  `${destination} retained a nonfunctional resize handle`
                )
              await sidebar
                .getByRole("button", { name: "Collapse sidebar", exact: true })
                .click()
              const rail = await waitForWidth(56)
              await sidebar
                .getByRole("button", { name: "Expand sidebar", exact: true })
                .click()
              const reopened = await waitForWidth(224)
              for (const state of [compact, rail, reopened]) {
                if (
                  Math.abs(state.logo.x - chat.logo.x) > 1 ||
                  Math.abs(state.logo.y - chat.logo.y) > 1 ||
                  Math.abs(state.toggle.x - chat.toggle.x) > 1 ||
                  Math.abs(state.toggle.y - chat.toggle.y) > 1
                )
                  throw new Error(
                    `surface width moved the logo or toggle: ${JSON.stringify({ chat, state })}`
                  )
              }
              await navigateChatSurfaceRoundTrip(page, "return")
              await page
                .locator('[data-message-id="sim-long-40"]')
                .waitFor({ state: "attached" })
              const restored = await waitForWidth(373)
              await handle.waitFor({ state: "visible" })
              await page.waitForTimeout(400)
              const after = await readScroll(page)
              if (after.anchor?.messageId !== before.anchor.messageId)
                throw new Error(
                  `${destination} return changed the reading anchor`
                )
              assertAnchorPreserved(before, after, 3)
              if ((await readComposerValue(textarea)) !== draft)
                throw new Error(`${destination} return lost the draft`)
              const restoredGroups = await appGroupState.evaluate((groups) =>
                groups.map(({ toggle, content, row }) => ({
                  name: toggle.getAttribute("aria-label"),
                  sameNodes:
                    toggle.isConnected &&
                    document.getElementById(content.id) === content &&
                    content.contains(row),
                  expanded: toggle.getAttribute("aria-expanded") === "true",
                  rowVisible:
                    row.getClientRects().length > 0 && !content.hidden,
                }))
              )
              if (
                restoredGroups.some(
                  (group) =>
                    !group.sameNodes || !group.expanded || !group.rowVisible
                )
              )
                throw new Error(
                  `${destination} return reset Apps groups: ${JSON.stringify(restoredGroups)}`
                )
              visits.push({
                restoredAppGroups: restoredGroups,
                destination,
                compactWidth: compact.width,
                railWidth: rail.width,
                restoredWidth: restored.width,
                anchorOffsetDelta:
                  after.anchor!.offsetTop - before.anchor.offsetTop,
              })
            }
            const stable = await identity.evaluate((probe) => ({
              sameMain: document.querySelector("#main-content") === probe.main,
              removals: probe.removals(),
            }))
            if (!stable.sameMain || stable.removals)
              throw new Error(
                `surface width navigation detached main-content: ${JSON.stringify(stable)}`
              )
            return {
              chatWidth: chat.width,
              visits,
              ...stable,
              draftPreserved: true,
            }
          } finally {
            await identity.evaluate((probe) => probe.observer.disconnect())
            await identity.dispose()
            await appGroupState.dispose()
            await page.evaluate(() =>
              localStorage.removeItem("ditto.v2.desktopSidebarWidth")
            )
          }
        },
      },
      {
        id: "v2-desktop-compact-shell-continuous-edge",
        run: async () => {
          if (viewport.id !== "desktop")
            return { skipped: "desktop compact shell geometry" }
          if ((await page.locator(".studio-shell").count()) === 0)
            return { skipped: "Studio desktop shell geometry" }
          await page.evaluate(async () => {
            const pulse = window.__SOLID_PULSE__
            if (!pulse) return
            await pulse.run("features.set", { name: "flash", on: false })
            await pulse.run("features.set", { name: "queryOverlay", on: false })
          })

          const sidebar = page.locator(".desktop-sidebar")
          const header = page.locator(".shell-header")
          const resizer = page.getByRole("separator", {
            name: "Resize sidebar",
          })
          // Notifications is the drawer that still hangs from the bar.
          const memory = header.locator(".card-indicator-toggle")
          const textarea = page.getByTestId("chat-composer-textarea")
          const draft = "Keep this draft through compact desktop shell changes"
          await textarea.fill(draft)
          await textarea.focus()
          const expand = sidebar.getByRole("button", {
            name: "Expand sidebar",
            exact: true,
          })
          if (await expand.isVisible()) await expand.click()
          await resizer.waitFor({ state: "visible" })
          await setScrollFraction(page, 0.45)
          await page.waitForTimeout(400)
          const before = await readScroll(page)
          if (!before.anchor || before.wasAtBottom || before.wasAtTop)
            throw new Error("compact shell requires a mid-history reader")

          const probe = await page.evaluateHandle(() => {
            const sidebar = document.querySelector(".desktop-sidebar")!
            const header = document.querySelector(".shell-header")!
            const main = document.querySelector<HTMLElement>("#main-content")!
            const feed = document.querySelector(".messages-scroll-view")!
            const field = document.querySelector<HTMLTextAreaElement>(
              '[data-testid="chat-composer-textarea"]'
            )!
            if (!sidebar || !header || !main || !feed || !field)
              throw new Error("compact shell probe nodes missing")
            let removals = 0
            const observer = new MutationObserver((records) => {
              for (const record of records)
                for (const removed of record.removedNodes)
                  if (
                    [main, feed, field].some((node) => removed.contains(node))
                  )
                    removals += 1
            })
            observer.observe(document.body, { childList: true, subtree: true })
            const measure = () => {
              const sidebarBox = sidebar.getBoundingClientRect()
              const toggle = sidebar.querySelector<HTMLButtonElement>(
                ".studio-sidebar-toggle"
              )
              if (!toggle) throw new Error("sidebar toggle is missing")
              const toggleBox = toggle.getBoundingClientRect()
              const logo = sidebar.querySelector<HTMLElement>(".studio-brand")
              if (!logo) throw new Error("sidebar logo is missing")
              const logoBox = logo.getBoundingClientRect()
              const headerBox = header.getBoundingClientRect()
              const backing = header.querySelector(".studio-header-card")
              const backingBox = backing?.getBoundingClientRect()
              const headerStyle = getComputedStyle(header)
              const backingStyle = backing ? getComputedStyle(backing) : null
              const stage = header.closest(".shell-stage")!
              const stageBox = stage.getBoundingClientRect()
              const edge = getComputedStyle(stage, "::before")
              const composerLayer = field.closest(
                ".primary-compose-shell, .chat-compose-boundary"
              )
              return {
                sidebarState: sidebar.getAttribute("data-sidebar-state"),
                sidebarWidth: sidebarBox.width,
                toggle: {
                  x: toggleBox.x,
                  y: toggleBox.y,
                  width: toggleBox.width,
                  height: toggleBox.height,
                },
                logo: {
                  x: logoBox.x,
                  y: logoBox.y,
                  width: logoBox.width,
                  height: logoBox.height,
                  visible:
                    logoBox.width > 0 &&
                    logoBox.height > 0 &&
                    logoBox.left >= sidebarBox.left &&
                    logoBox.right <= sidebarBox.right &&
                    logoBox.top >= sidebarBox.top &&
                    logoBox.bottom <= sidebarBox.bottom &&
                    logo.contains(
                      document.elementFromPoint(
                        logoBox.x + logoBox.width / 2,
                        logoBox.y + logoBox.height / 2
                      )
                    ),
                },
                headerHeight: headerBox.height,
                joinDelta: headerBox.left - sidebarBox.right,
                headerTop: headerBox.top,
                headerRight: headerBox.right,
                viewportWidth: document.documentElement.clientWidth,
                drawerLayout: header.getAttribute("data-header-drawer-layout"),
                cardVisible: header.getAttribute("data-studio-card-visible"),
                cardHeight: backingBox?.height ?? 0,
                cardJoinDelta: backingBox
                  ? backingBox.left - headerBox.left
                  : null,
                cardTopDelta: backingBox
                  ? backingBox.top - headerBox.bottom
                  : null,
                cardBottomDelta: backingBox
                  ? backingBox.bottom - headerBox.bottom
                  : null,
                headerLeftBorder: Number.parseFloat(
                  headerStyle.borderLeftWidth
                ),
                cardLeftBorder: backingStyle
                  ? Number.parseFloat(backingStyle.borderLeftWidth)
                  : null,
                headerLeftRadius: Number.parseFloat(
                  headerStyle.borderBottomLeftRadius
                ),
                cardLeftRadius: backingStyle
                  ? Number.parseFloat(backingStyle.borderBottomLeftRadius)
                  : null,
                opaqueCover:
                  headerStyle.backgroundColor !== "rgba(0, 0, 0, 0)" &&
                  backingStyle?.backgroundColor === headerStyle.backgroundColor,
                sidebarCornerRadius: Number.parseFloat(
                  getComputedStyle(sidebar).borderBottomRightRadius
                ),
                edge: {
                  position: edge.position,
                  left: Number.parseFloat(edge.left),
                  top: Number.parseFloat(edge.top),
                  bottom: Number.parseFloat(edge.bottom),
                  width: Number.parseFloat(edge.width),
                  height: Number.parseFloat(edge.height),
                  stageHeight: stageBox.height,
                  color: edge.backgroundColor,
                  // Idle, the bar draws no stroke of its own to match.
                  matchesHeaderStroke:
                    headerStyle.borderRightColor === "rgba(0, 0, 0, 0)" ||
                    edge.backgroundColor === headerStyle.borderRightColor,
                  zIndex: Number.parseFloat(edge.zIndex),
                  headerZIndex: Number.parseFloat(headerStyle.zIndex),
                  composerZIndex: composerLayer
                    ? Number.parseFloat(getComputedStyle(composerLayer).zIndex)
                    : null,
                  pointerEvents: edge.pointerEvents,
                },
              }
            }
            const samples: ReturnType<typeof measure>[] = []
            let running = true
            let frame = 0
            const channel = new MessageChannel()
            // Capture painted geometry, including the frame where a drawer
            // reverses direction, rather than only its settled endpoints.
            channel.port1.onmessage = () => {
              if (!running) return
              samples.push(measure())
              frame = requestAnimationFrame(() => channel.port2.postMessage(0))
            }
            frame = requestAnimationFrame(() => channel.port2.postMessage(0))
            return {
              measure,
              samples,
              continuity: () => ({
                sameMain: document.querySelector("#main-content") === main,
                sameFeed:
                  document.querySelector(".messages-scroll-view") === feed,
                sameField:
                  document.querySelector(
                    '[data-testid="chat-composer-textarea"]'
                  ) === field,
                draft: field.value,
                hidden: !!main.closest('[inert], [aria-hidden="true"]'),
                removals,
              }),
              stop: () => {
                running = false
                cancelAnimationFrame(frame)
                channel.port1.close()
                channel.port2.close()
                observer.disconnect()
              },
            }
          })
          const assertStable = async (stage: string) => {
            const state = await probe.evaluate((probe) => probe.continuity())
            if (
              !state.sameMain ||
              !state.sameFeed ||
              !state.sameField ||
              state.draft !== draft ||
              state.hidden ||
              state.removals
            )
              throw new Error(
                `${stage}: compact shell replaced chat ${JSON.stringify(state)}`
              )
            const after = await readScroll(page)
            if (after.anchor?.messageId !== before.anchor!.messageId)
              throw new Error(
                `${stage}: compact shell changed the reading anchor`
              )
            assertAnchorPreserved(before, after, 3)
          }
          const settle = async () => {
            await header.evaluate(async (element) => {
              const animations = element
                .getAnimations({ subtree: true })
                .filter((animation) =>
                  Number.isFinite(animation.effect?.getComputedTiming().endTime)
                )
              await Promise.allSettled(
                animations.map((animation) => animation.finished)
              )
            })
            await page.waitForTimeout(80)
          }
          const collapse = () =>
            sidebar
              .getByRole("button", {
                name: "Collapse sidebar",
                exact: true,
              })
              .click()
          const metrics: Record<string, unknown> = {}
          try {
            const original = await probe.evaluate((probe) => probe.measure())
            const logoDelta = (logo: typeof original.logo) =>
              Math.max(
                Math.abs(logo.x - original.logo.x),
                Math.abs(logo.y - original.logo.y),
                Math.abs(logo.height - original.logo.height)
              )
            const toggleDelta = (toggle: typeof original.toggle) =>
              Math.max(
                Math.abs(toggle.x - original.toggle.x),
                Math.abs(toggle.y - original.toggle.y),
                Math.abs(toggle.width - original.toggle.width),
                Math.abs(toggle.height - original.toggle.height)
              )
            if (
              original.toggle.x < 0 ||
              original.toggle.y < 0 ||
              original.toggle.width < 44 ||
              original.toggle.height < 44
            )
              throw new Error(
                `sidebar toggle is clipped or too small: ${JSON.stringify(original.toggle)}`
              )
            // Keep the pointer fixed across both actions: opening or closing the
            // sidebar must leave its reverse action under the same pointer.
            const toggleAtSamePosition = () =>
              page.mouse.click(
                original.toggle.x + original.toggle.width / 2,
                original.toggle.y + original.toggle.height / 2
              )
            const edge = original.edge
            if (
              original.sidebarCornerRadius !== 0 ||
              edge.position !== "absolute" ||
              edge.left !== 0 ||
              edge.top !== 0 ||
              edge.bottom !== 0 ||
              edge.width !== 1 ||
              Math.abs(edge.height - edge.stageHeight) > 1 ||
              edge.color === "rgba(0, 0, 0, 0)" ||
              !edge.matchesHeaderStroke ||
              edge.composerZIndex === null ||
              !Number.isFinite(edge.composerZIndex) ||
              edge.zIndex <= edge.composerZIndex ||
              edge.headerZIndex <= edge.zIndex ||
              edge.pointerEvents !== "none"
            )
              throw new Error(
                `desktop stage edge does not run straight to the bottom: ${JSON.stringify({ edge, corner: original.sidebarCornerRadius })}`
              )
            await toggleAtSamePosition()
            await expand.waitFor({ state: "visible" })
            const collapsed = await probe.evaluate((probe) => probe.measure())
            if (toggleDelta(collapsed.toggle) > 1)
              throw new Error(
                `collapsing moved or resized the sidebar toggle: ${JSON.stringify({ original: original.toggle, collapsed: collapsed.toggle })}`
              )
            if (Math.abs(collapsed.sidebarWidth - 56) > 1)
              throw new Error(
                `collapsed desktop rail is ${collapsed.sidebarWidth}px, expected 56px`
              )
            await assertStable("collapsed")
            await toggleAtSamePosition()
            await resizer.waitFor({ state: "visible" })
            const expanded = await probe.evaluate((probe) => probe.measure())
            if (toggleDelta(expanded.toggle) > 1)
              throw new Error(
                `expanding moved or resized the sidebar toggle: ${JSON.stringify({ original: original.toggle, expanded: expanded.toggle })}`
              )
            if (Math.abs(expanded.sidebarWidth - original.sidebarWidth) > 1)
              throw new Error("expanding discarded the original sidebar width")
            await assertStable("expanded")

            const resizeBox = await resizer.boundingBox()
            if (!resizeBox) throw new Error("sidebar resize edge missing")
            const x = resizeBox.x + resizeBox.width / 2
            const y = resizeBox.y + resizeBox.height / 2
            await page.mouse.move(x, y)
            await page.mouse.down()
            await page.mouse.move(x + 420 - expanded.sidebarWidth, y, {
              steps: 12,
            })
            await page.mouse.up()
            await page.waitForTimeout(100)
            const resized = await probe.evaluate((probe) => probe.measure())
            if (Math.abs(resized.sidebarWidth - 420) > 1)
              throw new Error(
                `desktop sidebar did not resize to 420px: ${JSON.stringify(resized)}`
              )
            await assertStable("resized")
            await collapse()
            await expand.click()
            const restored = await probe.evaluate((probe) => probe.measure())
            if (Math.abs(restored.sidebarWidth - 420) > 1)
              throw new Error(
                "collapse/expand discarded the chosen sidebar width"
              )
            await assertStable("resized-expanded")

            await memory.click()
            // Notifications render in the top-drawer layer, not the bar.
            await page
              .locator('.header-notifications-drawer[data-active="true"]')
              .waitFor({ state: "visible" })
            await settle()
            await assertStable("memory-open")
            const open = await probe.evaluate((probe) => probe.measure())
            if (open.cardVisible !== "true" || open.cardHeight < 80)
              throw new Error(
                `Notifications did not expand its header card: ${JSON.stringify(open)}`
              )
            await page.keyboard.press("Escape")
            await settle()
            if (
              !(await memory.evaluate(
                (element) => document.activeElement === element
              ))
            )
              throw new Error(
                "Escape did not restore the notifications trigger"
              )
            await assertStable("memory-closed")

            // Trigger through the pointer to retain normal motion, then reverse
            // before it settles. Locator actionability must not wait out motion.
            const memoryBox = await memory.boundingBox()
            if (!memoryBox)
              throw new Error("Notifications trigger bounds missing")
            const toggleMemory = () =>
              page.mouse.click(
                memoryBox.x + memoryBox.width / 2,
                memoryBox.y + memoryBox.height / 2
              )
            await toggleMemory()
            await page.waitForTimeout(70)
            await toggleMemory()
            await page.waitForTimeout(70)
            await toggleMemory()
            await settle()
            if ((await memory.getAttribute("aria-expanded")) !== "true")
              throw new Error("Notifications reversal did not finish open")
            await assertStable("memory-reversed")
            const screenshot =
              "/private/tmp/ditto-desktop-compact-shell-memory.png"
            await page.screenshot({ path: screenshot })
            await toggleMemory()
            await settle()
            await assertStable("memory-final-closed")

            const samples = await probe.evaluate((probe) => probe.samples)
            const brokenLogos = [
              original,
              collapsed,
              expanded,
              ...samples,
            ].filter(
              (sample) =>
                !sample.logo.visible ||
                logoDelta(sample.logo) > 1 ||
                sample.logo.y + sample.logo.height > sample.toggle.y + 1
            )
            if (brokenLogos.length)
              throw new Error(
                `sidebar logo moved, clipped, or lost its position above the toggle: ${JSON.stringify({ original: original.logo, samples: brokenLogos.slice(0, 3).map((sample) => sample.logo) })}`
              )
            const movedToggles = samples.filter(
              (sample) => toggleDelta(sample.toggle) > 1
            )
            if (movedToggles.length)
              throw new Error(
                `sidebar toggle moved on ${movedToggles.length} painted frames: ${JSON.stringify({ original: original.toggle, samples: movedToggles.slice(0, 3).map((sample) => sample.toggle) })}`
              )
            const broken = samples.filter(
              (sample) =>
                Math.abs(sample.joinDelta) > 1 ||
                Math.abs(sample.headerHeight - 44) > 1 ||
                Math.abs(sample.headerTop) > 1 ||
                Math.abs(sample.headerRight - sample.viewportWidth) > 1 ||
                sample.headerLeftBorder !== 0 ||
                sample.headerLeftRadius !== 0 ||
                (sample.cardVisible === "true" &&
                  (sample.cardJoinDelta === null ||
                    Math.abs(sample.cardJoinDelta) > 1 ||
                    sample.cardTopDelta === null ||
                    sample.cardTopDelta > 1 ||
                    sample.cardBottomDelta === null ||
                    sample.cardBottomDelta < -2 ||
                    sample.cardLeftBorder !== 0 ||
                    sample.cardLeftRadius !== 0 ||
                    !sample.opaqueCover))
            )
            if (broken.length)
              throw new Error(
                `desktop shell edges separated on ${broken.length} painted frames: ${JSON.stringify(broken.slice(0, 3))}`
              )
            if (
              !samples.some((sample) => sample.sidebarState === "collapsed") ||
              !samples.some((sample) => sample.cardVisible === "true")
            )
              throw new Error(
                "compact shell sampler missed the rail or open Notifications drawer"
              )
            const movingFrames = samples.filter(
              (sample) =>
                sample.cardVisible === "true" &&
                sample.cardBottomDelta !== null &&
                sample.cardBottomDelta > 2 &&
                sample.cardBottomDelta < open.cardHeight - 3
            ).length
            if (movingFrames < 1)
              throw new Error(
                `compact shell sampler missed Memory drawer motion: ${JSON.stringify({ movingFrames, paintedFrames: samples.length, cardBottomDeltas: samples.filter((sample) => sample.cardVisible === "true").map((sample) => sample.cardBottomDelta) })}`
              )
            Object.assign(metrics, {
              original,
              collapsed,
              resized,
              restored,
              open,
              paintedFrames: samples.length,
              movingFrames,
              maximumToggleDelta: Math.max(
                ...samples.map((sample) => toggleDelta(sample.toggle))
              ),
              maximumLogoDelta: Math.max(
                ...samples.map((sample) => logoDelta(sample.logo))
              ),
              maximumJoinDelta: Math.max(
                ...samples.map((sample) => Math.abs(sample.joinDelta))
              ),
              screenshot,
            })
          } finally {
            await probe.evaluate((probe) => probe.stop())
            await probe.dispose()
          }
          const fullViewport = page.viewportSize()!
          try {
            await page.setViewportSize({
              width: fullViewport.width,
              height: 450,
            })
            // No rail (DITTO-1753): wheel over the agents list instead.
            await sidebar
              .getByRole("list", { name: "Agents", exact: true })
              .hover()
            await page.mouse.wheel(0, 300)
            await page.waitForFunction(() => {
              const panel = document.querySelector(
                ".desktop-sidebar .studio-sidebar"
              )
              return !!panel && panel.scrollTop > 0
            })
            const account = sidebar.locator(".studio-account")
            await account.focus()
            await page.keyboard.press("Shift+Tab")
            await page.keyboard.press("Tab")
            const shortViewport = await account.evaluate((element) => {
              const panel = element.closest(".studio-sidebar")!
              const bounds = panel.getBoundingClientRect()
              const footer = element.closest("footer")!.getBoundingClientRect()
              const account = element.getBoundingClientRect()
              return {
                expanded: !panel.classList.contains("is-collapsed"),
                scrollTop: panel.scrollTop,
                footerVisible:
                  footer.top >= bounds.top &&
                  footer.bottom <= Math.min(bounds.bottom, window.innerHeight),
                accountFocused: document.activeElement === element,
                accountReachable: element.contains(
                  document.elementFromPoint(
                    account.x + account.width / 2,
                    account.y + account.height / 2
                  )
                ),
              }
            })
            if (
              !shortViewport.expanded ||
              !shortViewport.footerVisible ||
              !shortViewport.accountFocused ||
              !shortViewport.accountReachable
            )
              throw new Error(
                `short desktop sidebar footer is unreachable: ${JSON.stringify(shortViewport)}`
              )
            metrics.shortViewport = shortViewport
          } finally {
            await page.setViewportSize(fullViewport)
          }
          return metrics
        },
      },
      {
        // Grouped mode is the Stage 2 default. Select it explicitly so the
        // hierarchy is covered independently of saved preferences: a row opens its main and detail, and
        // the chevron beside it expands that agent's threads in place. A busy
        // agent stays collapsed so it cannot bury the rest of the rail.
        id: "v2-sidebar-create-actions",
        run: () => runSidebarCreateActions(page),
      },
      {
        // Folding the pane changes only the pane: the top-bar controls and the page's
        // vertical layout stay put on every desktop destination.
        id: "v2-desktop-sidebar-fold-keeps-layout",
        run: () => runSidebarFoldLayout(page, viewport.id),
      },
      {
        id: "v2-desktop-chats-agent-hierarchy",
        run: async () => {
          if (viewport.id !== "desktop") return { skipped: "desktop sidebar" }
          return runAgentChatHierarchy(page)
        },
      },
      {
        id: "v2-desktop-sidebar-minimum-header-layout",
        run: async () => {
          if (viewport.id !== "desktop") {
            return { skipped: "desktop sidebar minimum-width contract" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only desktop sidebar contract" }
          }
          const sidebar = page.locator(".desktop-sidebar")
          const resizer = page.getByRole("separator", {
            name: "Resize sidebar",
          })
          await resizer.waitFor({ state: "visible" })
          await page.evaluate(() => document.fonts.ready)
          const originalWidth = await sidebar.evaluate(
            (element) => element.getBoundingClientRect().width
          )
          const minimumWidth = Number(
            await resizer.getAttribute("aria-valuemin")
          )
          const header = sidebar.locator(".studio-brand-row")
          let metrics: Record<string, unknown> = {}
          try {
            // Exercise the real separator's supported Home action rather than
            // writing its CSS variable or a stored preference from the test.
            await resizer.focus()
            await page.keyboard.press("Home")
            await page.waitForFunction(() => {
              const separator = document.querySelector(
                '[data-testid="desktop-sidebar-resizer"]'
              )
              return (
                separator?.getAttribute("aria-valuenow") ===
                separator?.getAttribute("aria-valuemin")
              )
            })
            const layout = await header.evaluate((element) => {
              const title = element.querySelector(".wordmark")
              if (!title) throw new Error("Ditto wordmark is missing")
              const bounds = element.getBoundingClientRect()
              const titleBox = title.getBoundingClientRect()
              const sidebar = element.closest(".desktop-sidebar")!
              return {
                sidebarWidth: sidebar.getBoundingClientRect().width,
                headerLeft: bounds.left,
                headerRight: bounds.right,
                headerTop: bounds.top,
                headerBottom: bounds.bottom,
                titleWidth: titleBox.width,
                titleLeft: titleBox.left,
                titleRight: titleBox.right,
                buttons: [...element.querySelectorAll("button")].map(
                  (button) => {
                    const box = button.getBoundingClientRect()
                    return {
                      label: button.getAttribute("aria-label"),
                      left: box.left,
                      right: box.right,
                      top: box.top,
                      bottom: box.bottom,
                      width: box.width,
                      height: box.height,
                    }
                  }
                ),
                // No rail (DITTO-1753): the agents are the pane's rows.
                destinations: [
                  ...sidebar.querySelectorAll(
                    'ul[aria-label="Agents"] .bot-row__open'
                  ),
                ].map((link) => {
                  // Long names ellipsize by design, so the name's own box
                  // (not its text run) must stay inside the row.
                  const label =
                    link.querySelector<HTMLElement>(".bot-row__name")!
                  const box = link.getBoundingClientRect()
                  const textBox = label.getBoundingClientRect()
                  return {
                    label: label.textContent?.trim(),
                    left: box.left,
                    right: box.right,
                    labelLeft: textBox.left,
                    labelRight: textBox.right,
                    labelWidth: textBox.width,
                  }
                }),
              }
            })
            if (Math.abs(layout.sidebarWidth - minimumWidth) > 1) {
              throw new Error(
                `Sidebar did not reach its minimum: ${JSON.stringify(layout)}`
              )
            }
            if (
              layout.titleWidth <= 0 ||
              layout.titleLeft < layout.headerLeft - 1 ||
              layout.titleRight > layout.headerRight + 1
            ) {
              throw new Error(
                `Ditto wordmark is clipped at minimum sidebar width: ${JSON.stringify(layout)}`
              )
            }
            const labels = ["Ditto home", "Collapse sidebar"]
            if (
              layout.buttons.length !== labels.length ||
              layout.buttons.some(
                (button, index) => button.label !== labels[index]
              )
            ) {
              throw new Error(
                `Sidebar header actions changed: ${JSON.stringify(layout)}`
              )
            }
            for (const [index, button] of layout.buttons.entries()) {
              const previousRight =
                index === 0
                  ? layout.headerLeft
                  : layout.buttons[index - 1].right
              if (
                button.left < Math.max(previousRight, layout.headerLeft) - 1 ||
                button.right > layout.headerRight + 1 ||
                button.width <= 0 ||
                button.height <= 0 ||
                (index === 1 &&
                  (button.width < 27.5 || button.height < 31.5)) ||
                button.top < layout.headerTop - 1 ||
                button.bottom > layout.headerBottom + 1 ||
                Math.abs(
                  button.top +
                    button.height / 2 -
                    (layout.buttons[0].top + layout.buttons[0].height / 2)
                ) > 1
              ) {
                throw new Error(
                  `Sidebar actions overlap or escape the minimum header: ${JSON.stringify(layout)}`
                )
              }
            }
            if (
              !layout.destinations.length ||
              layout.destinations.some(
                (link) =>
                  !link.label ||
                  link.labelWidth <= 0 ||
                  link.labelLeft < link.left - 1 ||
                  link.labelRight > link.right + 1 ||
                  link.left < 0 ||
                  link.right > layout.sidebarWidth + 1
              )
            )
              throw new Error(
                `Agent rows are clipped at minimum sidebar width: ${JSON.stringify(layout.destinations)}`
              )
            // The panel-header launcher replaced the organize menu.
            await sidebar
              .locator(".studio-panel-head")
              .getByRole("button", { name: /^Tools/ })
              .click()
            await page
              .getByRole("menuitem", { name: "Library", exact: true })
              .waitFor({ state: "visible" })
            metrics = { ...layout, menuOpened: true }
          } finally {
            await page.keyboard.press("Escape")
            // Scenarios start in an isolated browser context. Enter restores
            // the default responsive width and removes the test's preference.
            await resizer.focus()
            await page.keyboard.press("Enter")
            await page.waitForFunction(
              (width) =>
                Math.abs(
                  (document
                    .querySelector(".desktop-sidebar")
                    ?.getBoundingClientRect().width ?? 0) - width
                ) <= 1,
              originalWidth
            )
          }
          return { ...metrics, widthRestored: true }
        },
      },
      {
        // The organize menu is gone (DITTO-1753). The panel header's
        // launcher opens its tools inside the pane, beside an open chat
        // without replacing it, Escape returns focus to it, and an item
        // navigates (Archive here) while the chat shell stays mounted.
        id: "v2-desktop-chats-sidebar-menu",
        run: async () => {
          if (viewport.id !== "desktop") return { skipped: "desktop header" }
          await page.evaluate(() =>
            window.__dittoSimulator!.openThread("sim-agent-ops-main")
          )
          const sidebar = page.locator(".desktop-sidebar .studio-sidebar")
          await sidebar
            .getByRole("list", { name: "Agents", exact: true })
            .waitFor({ state: "visible", timeout: 15_000 })
          const main = await page.locator("#main-content").elementHandle()
          if (!main) throw new Error("#main-content is missing")
          const trigger = sidebar
            .locator(".studio-panel-head")
            .getByRole("button", { name: /^Tools/ })
          await trigger.waitFor({ state: "visible", timeout: 15_000 })
          await trigger.click()
          const tools = sidebar.getByRole("group", { name: "Tools" })
          const items = ["Library", "Archive"]
          for (const name of items)
            await tools
              .getByRole("button", { name, exact: true })
              .waitFor({ state: "visible" })
          // Customize is a part of Settings, not a launcher place (DITTO-2472).
          if (
            await tools
              .getByRole("button", { name: "Customize", exact: true })
              .count()
          )
            throw new Error("The launcher still offers Customize")
          await page.keyboard.press("Escape")
          await tools
            .getByRole("button", { name: "Library", exact: true })
            .waitFor({ state: "detached" })
          if (
            !(await trigger.evaluate((node) => node === document.activeElement))
          )
            throw new Error("Closing the launcher lost its trigger focus")
          if (
            (await page.evaluate(
              () => window.__dittoSimulator!.activeChat().threadId
            )) !== "sim-agent-ops-main"
          )
            throw new Error("Opening the launcher changed the open chat")
          await trigger.click()
          await tools
            .getByRole("button", { name: "Archive", exact: true })
            .click()
          await page
            .locator('[data-main-surface="archived"]')
            .waitFor({ state: "visible" })
          if (
            !(await main.evaluate(
              (node) => node === document.getElementById("main-content")
            ))
          )
            throw new Error("Launcher navigation replaced #main-content")
          return { launcherItems: items, focusReturned: true, sameMain: true }
        },
      },
      {
        id: "v2-desktop-dm-sidebar-scroll",
        run: async () => {
          if (viewport.id !== "desktop") return { skipped: "desktop sidebar" }
          await page.evaluate(() =>
            window.__dittoSimulator!.openThread("sim-agent-ops-main")
          )
          const trigger = page.getByRole("button", {
            name: /chat details$/i,
          })
          await trigger.waitFor({ state: "visible", timeout: 15_000 })
          await trigger.click()
          const drawer = page.getByRole("region", {
            name: "Chat details",
            exact: true,
          })
          await drawer.waitFor({ state: "visible", timeout: 15_000 })
          const overview = drawer.getByRole("region", {
            name: "Chat details overview",
            exact: true,
          })
          await overview.waitFor({ state: "visible", timeout: 15_000 })
          const metrics = await drawer.evaluate((element) => {
            const bounds = element.getBoundingClientRect()
            const header = document.querySelector(".shell-header")!
            const headerBounds = header.getBoundingClientRect()
            return {
              top: bounds.top,
              headerBottom: headerBounds.bottom,
              right: bounds.right,
              viewportWidth: document.documentElement.clientWidth,
              // Desktop details is a pane just under the bar (6px seam).
              attached: Math.abs(bounds.top - headerBounds.bottom - 6) <= 1,
              hasChatDirectory: !!element.querySelector(
                ".chat-contacts__directory, .chat-contact-panel"
              ),
            }
          })
          if (
            !metrics.attached ||
            metrics.right > metrics.viewportWidth + 1 ||
            metrics.hasChatDirectory
          ) {
            throw new Error(
              `chat details drawer is detached, overflowing, or repeats other chats: ${JSON.stringify(metrics)}`
            )
          }
          await drawer
            .getByRole("button", { name: "Close chat details", exact: true })
            .click()
          await drawer.waitFor({ state: "hidden", timeout: 15_000 })
          if ((await trigger.getAttribute("aria-expanded")) !== "false")
            throw new Error("closing chat details did not restore its trigger")
          return metrics
        },
      },
      {
        id: "v2-mobile-composer-controls-survive-imperfect-taps",
        run: async () => {
          if (viewport.id !== "mobile") {
            return { skipped: "native phone composer interaction" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only composer interaction" }
          }

          const textarea = page.getByTestId("chat-composer-textarea")
          await textarea.waitFor({ state: "visible", timeout: 45_000 })
          await textarea.click()

          const recall = page.locator(
            '.composer-context-panel > button[aria-label^="Memory recall"]'
          )
          await recall.waitFor({ state: "visible", timeout: 15_000 })
          // Recall is a menu trigger, not a toggle: aria-pressed reports the
          // current recall state and never flips on tap, so "did the imperfect
          // touch activate the control" is aria-expanded — the same signal this
          // scenario already uses for the model-context button below.
          const expandedBefore = await recall.getAttribute("aria-expanded")
          const box = await recall.boundingBox()
          if (!box) throw new Error("Memory recall has no touch target")

          const dispatchImperfectTouch = async (x: number, y: number) => {
            const cdp = await page.context().newCDPSession(page)
            try {
              await cdp.send("Input.dispatchTouchEvent", {
                type: "touchStart",
                touchPoints: [{ x, y }],
              })
              await cdp.send("Input.dispatchTouchEvent", {
                type: "touchMove",
                touchPoints: [{ x: x + 3, y: y + 3 }],
              })
              await cdp.send("Input.dispatchTouchEvent", {
                type: "touchEnd",
                touchPoints: [],
              })
            } finally {
              await cdp.detach()
            }
          }

          await page.evaluate(() => {
            const main = document.querySelector<HTMLElement>("#main-content")
            const composer = document.querySelector<HTMLElement>(
              '[data-testid="chat-composer-textarea"]'
            )
            if (!main || !composer) {
              throw new Error("composer stability probe is incomplete")
            }
            main.dataset.imperfectTapProbe = "main"
            composer.dataset.imperfectTapProbe = "composer"
            document.documentElement.dataset.imperfectTapFocusEvents = "0"
            composer.addEventListener("focus", () => {
              const count = Number(
                document.documentElement.dataset.imperfectTapFocusEvents ?? "0"
              )
              document.documentElement.dataset.imperfectTapFocusEvents = String(
                count + 1
              )
            })
          })

          const x = box.x + box.width / 2
          const y = box.y + box.height / 2
          await dispatchImperfectTouch(x, y)
          await page.waitForTimeout(250)

          const expandedAfter = await recall.getAttribute("aria-expanded")
          const metrics = await page.evaluate(() => {
            const main = document.querySelector<HTMLElement>("#main-content")
            const composer = document.querySelector<HTMLElement>(
              '[data-testid="chat-composer-textarea"]'
            )
            return {
              mainStable: main?.dataset.imperfectTapProbe === "main",
              composerStable:
                composer?.dataset.imperfectTapProbe === "composer",
              composerFocused: document.activeElement === composer,
              composerFocusEvents: Number(
                document.documentElement.dataset.imperfectTapFocusEvents ?? "0"
              ),
            }
          })

          if (expandedAfter === expandedBefore) {
            throw new Error(
              "imperfect Recall tap was swallowed before the control activated"
            )
          }
          if (!metrics.mainStable || !metrics.composerStable) {
            throw new Error(
              `composer tap replaced stable UI: ${JSON.stringify(metrics)}`
            )
          }
          // Opening a menu legitimately takes focus off the textarea, so this
          // no longer asserts the composer KEEPS focus — only that the tap did
          // not re-focus it, which is what a remount or a focus-stealing
          // re-render would show up as.
          if (metrics.composerFocusEvents !== 0) {
            throw new Error(
              `Recall tap re-focused the composer instead of leaving it alone: ${JSON.stringify(metrics)}`
            )
          }

          // Recall is also a menu trigger now, so scope this to the model chip
          // rather than "the context panel's menu button".
          const modelContext = page.locator(
            ".composer-context-panel > button.composer-model-chip"
          )
          const modelExpandedBefore =
            await modelContext.getAttribute("aria-expanded")
          const modelLabelBefore = await modelContext.getAttribute("aria-label")
          const draftBefore = await readComposerValue(textarea)
          const deck = page.locator(".composer-context-deck")
          const contextBox = await deck.boundingBox()
          // DITTO-2108: the drawer is an overlay, so the feed keeps its height.
          const feedHeightBefore = await page.evaluate(
            () =>
              document.querySelector(".messages-scroll-view")?.clientHeight ??
              -1
          )
          const modelBox = await modelContext.boundingBox()
          if (!modelBox) throw new Error("Model context has no touch target")

          const modelX = modelBox.x + modelBox.width / 2
          const modelY = modelBox.y + modelBox.height / 2
          await dispatchImperfectTouch(modelX, modelY)
          await page.waitForTimeout(250)

          const modelExpandedAfter =
            await modelContext.getAttribute("aria-expanded")
          if (modelExpandedBefore === "true" || modelExpandedAfter !== "true") {
            throw new Error(
              `imperfect model tap did not open its menu: ${JSON.stringify({ modelExpandedBefore, modelExpandedAfter })}`
            )
          }

          // On a phone the chip opens the full picker in one tap; the
          // reasoning drawer is a desktop shortcut.
          const drawer = deck.locator(
            '.composer-model-picker-panel[data-active="true"]'
          )
          await drawer.waitFor({ state: "visible", timeout: 15_000 })
          await page
            .waitForFunction(
              () => {
                const form = document.querySelector(".composer-form-body")
                return (
                  !!form &&
                  !form
                    .getAnimations({ subtree: true })
                    .some(
                      (animation) =>
                        animation.playState === "running" &&
                        Number.isFinite(
                          Number(animation.effect?.getComputedTiming().endTime)
                        )
                    )
                )
              },
              undefined,
              { timeout: 5000 }
            )
            .catch(async (error) => {
              const animations = await page.evaluate(() =>
                document
                  .querySelector(".composer-form-body")
                  ?.getAnimations({ subtree: true })
                  .map((animation) => ({
                    state: animation.playState,
                    timing: animation.effect?.getComputedTiming(),
                    name: (animation as CSSAnimation).animationName,
                    property: (animation as CSSTransition).transitionProperty,
                    target: (animation.effect as KeyframeEffect)?.target
                      ?.className,
                  }))
              )
              throw new Error(
                `model picker did not settle: ${String(error)}; animations=${JSON.stringify(animations)}`
              )
            })
          const drawerMetrics = await page.evaluate(() => {
            const command = document.querySelector(".mobile-command-region")
            const form = command?.querySelector(".composer-form-body")
            const deck = form?.querySelector(".composer-context-deck")
            const drawer = deck?.querySelector(".composer-model-picker-panel")
            const context = deck?.querySelector(".composer-context-panel")
            if (!command || !form || !deck || !drawer || !context) {
              throw new Error("mobile model picker is incomplete")
            }
            const bounds = (element: Element) => {
              const box = element.getBoundingClientRect()
              return {
                top: box.top,
                right: box.right,
                bottom: box.bottom,
                left: box.left,
                width: box.width,
                height: box.height,
              }
            }
            const deckStyle = getComputedStyle(deck)
            return {
              command: bounds(command),
              form: bounds(form),
              deck: bounds(deck),
              drawer: bounds(drawer),
              context: bounds(context),
              position: deckStyle.position,
              borderWidth: deckStyle.borderWidth,
              layout: deck.getAttribute("data-layout"),
              owned: form.contains(drawer) && command.contains(deck),
              horizontalOverflow: drawer.scrollWidth - drawer.clientWidth,
              optionTargets: Array.from(
                drawer.querySelectorAll(".model-picker-header button")
              ).map(bounds),
              reasoningDrawerActive:
                deck
                  .querySelector(".composer-model-drawer-panel")
                  ?.getAttribute("data-active") === "true",
              portalCount: document.querySelectorAll(
                ".composer-context-menu, .composer-context-submenu"
              ).length,
              drawerPosition: getComputedStyle(drawer).position,
              feedHeight:
                document.querySelector(".messages-scroll-view")?.clientHeight ??
                -1,
              viewportWidth: innerWidth,
              viewportHeight: innerHeight,
            }
          })
          if (
            feedHeightBefore < 0 ||
            drawerMetrics.feedHeight !== feedHeightBefore
          ) {
            throw new Error(
              `opening the model picker resized the feed: ${feedHeightBefore} -> ${drawerMetrics.feedHeight}`
            )
          }
          if (
            !drawerMetrics.owned ||
            drawerMetrics.layout !== "picker" ||
            drawerMetrics.reasoningDrawerActive ||
            drawerMetrics.portalCount !== 0 ||
            // The deck sits in the card's action line and stays static, so
            // the drawer anchors to the card, not the chips (DITTO-2180).
            drawerMetrics.position !== "static" ||
            drawerMetrics.drawerPosition !== "absolute" ||
            drawerMetrics.borderWidth !== "0px" ||
            !contextBox ||
            Math.abs(drawerMetrics.deck.width - contextBox.width) > 1
          ) {
            throw new Error(
              `the model picker escaped the attached mobile overlay: ${JSON.stringify(drawerMetrics)}`
            )
          }
          if (
            [
              drawerMetrics.command,
              drawerMetrics.form,
              drawerMetrics.deck,
              drawerMetrics.drawer,
              drawerMetrics.context,
            ].some(
              (box) =>
                box.top < -1 ||
                box.left < -1 ||
                box.right > drawerMetrics.viewportWidth + 1 ||
                box.bottom > drawerMetrics.viewportHeight + 1
            ) ||
            // The picker opens above the card, never over the field.
            drawerMetrics.drawer.bottom > drawerMetrics.form.top + 1 ||
            drawerMetrics.drawer.bottom > drawerMetrics.deck.top + 1 ||
            drawerMetrics.drawer.bottom > drawerMetrics.context.top + 1 ||
            Math.abs(drawerMetrics.context.bottom - drawerMetrics.deck.bottom) >
              1 ||
            drawerMetrics.deck.bottom > drawerMetrics.form.bottom + 1 ||
            drawerMetrics.horizontalOverflow > 1
          ) {
            throw new Error(
              `mobile model picker clips or leaves the bottom card: ${JSON.stringify(drawerMetrics)}`
            )
          }
          if (
            drawerMetrics.optionTargets.length < 1 ||
            drawerMetrics.optionTargets.some(
              (box) => box.width < 44 || box.height < 44
            )
          ) {
            throw new Error(
              `the picker's close control lost its 44px touch target: ${JSON.stringify(drawerMetrics.optionTargets)}`
            )
          }
          const closeButton = drawer.getByRole("button", {
            name: "Close model picker",
          })

          // Exercise dismissal without changing the account's model preferences.
          await closeButton.focus()
          await page.keyboard.press("Escape")
          await drawer.waitFor({ state: "hidden", timeout: 15_000 })
          await page
            .waitForFunction(
              // Closing hands focus back to the draft: the chip is
              // disabled once the composer collapses.
              () =>
                document.activeElement?.matches(
                  '[data-testid="chat-composer-textarea"]'
                ),
              undefined,
              { timeout: 5000 }
            )
            .catch(async (error) => {
              const focus = await page.evaluate(() => ({
                active: document.activeElement?.tagName,
                modelExpanded: document
                  .querySelector(".composer-model-chip")
                  ?.getAttribute("aria-expanded"),
                layout: document
                  .querySelector(".composer-context-deck")
                  ?.getAttribute("data-layout"),
              }))
              throw new Error(
                `model picker did not restore focus: ${String(error)}; state=${JSON.stringify(focus)}`
              )
            })
          const afterClose = await page.evaluate(() => ({
            mainStable:
              document.querySelector<HTMLElement>("#main-content")?.dataset
                .imperfectTapProbe === "main",
            composerStable:
              document.querySelector<HTMLElement>(
                '[data-testid="chat-composer-textarea"]'
              )?.dataset.imperfectTapProbe === "composer",
            composerFocusEvents: Number(
              document.documentElement.dataset.imperfectTapFocusEvents ?? "0"
            ),
          }))
          if (
            !afterClose.mainStable ||
            !afterClose.composerStable ||
            afterClose.composerFocusEvents !== 0 ||
            (await modelContext.getAttribute("aria-expanded")) !== "false" ||
            (await modelContext.getAttribute("aria-label")) !==
              modelLabelBefore ||
            (await readComposerValue(textarea)) !== draftBefore
          ) {
            throw new Error(
              `model picker dismissal changed the composer or its preferences: ${JSON.stringify(afterClose)}`
            )
          }

          return {
            expandedBefore,
            expandedAfter,
            modelExpandedBefore,
            modelExpandedAfter,
            ...metrics,
            picker: `${drawerMetrics.drawer.width}×${drawerMetrics.drawer.height}`,
            focusReturned: true,
            ...afterClose,
          }
        },
      },
      {
        id: "v2-mobile-full-model-picker-in-composer",
        run: async () => {
          if (viewport.id === "desktop")
            return { skipped: "desktop retains the Models dialog" }
          const originalViewport = page.viewportSize()!
          await page.setViewportSize({
            width: originalViewport.width,
            height: Math.min(originalViewport.height, 620),
          })
          await page.evaluate(async () => {
            const pulse = window.__SOLID_PULSE__
            if (!pulse) return
            await pulse.run("features.set", { name: "flash", on: false })
            await pulse.run("features.set", { name: "queryOverlay", on: false })
          })
          const composer = page.getByTestId("chat-composer-textarea")
          const trigger = page.locator(".composer-model-chip")
          const panel = page.locator(".composer-model-picker-panel")
          const draft = "Keep this draft while browsing the full model catalog"
          await composer.fill(draft)
          await composer.focus()
          // The model chip belongs to the focused composer at the latest
          // message; mid-history correctly shows the Jump to latest shelf.
          await setScrollFraction(page, 1)
          await page.waitForTimeout(350)
          const before = await readScroll(page)
          if (!before.wasAtBottom || before.distanceFromBottom > 2)
            throw new Error(
              "Full model picker needs the composer pinned to the latest message"
            )
          const modelLabel = await trigger.getAttribute("aria-label")
          const identity = await page.evaluateHandle(() => {
            const main = document.getElementById("main-content")!
            const feed = document.querySelector(".messages-scroll-view")!
            const textarea = document.querySelector<HTMLTextAreaElement>(
              '[data-testid="chat-composer-textarea"]'
            )!
            const removed: string[] = []
            const observer = new MutationObserver((records) => {
              for (const record of records)
                for (const node of record.removedNodes) {
                  if (!(node instanceof Element)) continue
                  for (const [name, element] of [
                    ["main", main],
                    ["feed", feed],
                    ["textarea", textarea],
                  ] as const)
                    if (node === element || node.contains(element))
                      removed.push(name)
                }
            })
            observer.observe(document.getElementById("root")!, {
              childList: true,
              subtree: true,
            })
            return { main, feed, textarea, removed, observer }
          })
          const bottomGaps: Record<string, number> = {}
          const assertStable = async (stage: string) => {
            const state = await page.evaluate(
              ({ snapshot, draft }) => ({
                sameMain:
                  document.getElementById("main-content") === snapshot.main,
                sameFeed:
                  document.querySelector(".messages-scroll-view") ===
                  snapshot.feed,
                sameTextarea:
                  document.querySelector(
                    '[data-testid="chat-composer-textarea"]'
                  ) === snapshot.textarea,
                removed: snapshot.removed,
                draftPreserved: snapshot.textarea.value === draft,
                mainHidden: !!snapshot.main.closest(
                  '[inert], [aria-hidden="true"]'
                ),
              }),
              { snapshot: identity, draft }
            )
            if (
              !state.sameMain ||
              !state.sameFeed ||
              !state.sameTextarea ||
              state.removed.length ||
              !state.draftPreserved ||
              state.mainHidden
            )
              throw new Error(
                `${stage}: model picker replaced the conversation ${JSON.stringify(state)}`
              )
            const after = await readScroll(page)
            if (!after.wasAtBottom || after.distanceFromBottom > 2)
              throw new Error(
                `${stage}: model picker left the latest message ${after.distanceFromBottom.toFixed(1)}px away`
              )
            bottomGaps[stage] = after.distanceFromBottom
          }
          try {
            // One tap: the chip opens the picker itself on a phone.
            await trigger.click()
            await panel.waitFor({ state: "visible" })
            const search = panel.getByPlaceholder("Search models", {
              exact: true,
            })
            await search.waitFor({ state: "visible" })
            await page.waitForFunction(
              () => {
                const form = document.querySelector(".composer-form-body")
                return (
                  !!form &&
                  !form
                    .getAnimations({ subtree: true })
                    .some(
                      (animation) =>
                        animation.playState === "running" &&
                        Number.isFinite(
                          Number(animation.effect?.getComputedTiming().endTime)
                        )
                    )
                )
              },
              undefined,
              { timeout: 5000 }
            )
            const geometry = await panel.evaluate((element) => {
              const form = element.closest(".composer-form-body")
              const command = element.closest(".mobile-command-region")
              const box = element.getBoundingClientRect()
              const viewport = window.visualViewport
              return {
                ownedByForm: !!form,
                ownedByCommand: !!command,
                layout: form?.getAttribute("data-v2-composer-layout"),
                insideViewport:
                  box.top >= (viewport?.offsetTop ?? 0) - 1 &&
                  box.bottom <=
                    (viewport?.offsetTop ?? 0) +
                      (viewport?.height ?? innerHeight) +
                      1 &&
                  box.left >= -1 &&
                  box.right <= innerWidth + 1,
                horizontalOverflow: element.scrollWidth - element.clientWidth,
                backdropCount: document.querySelectorAll(
                  '[data-slot="dialog-overlay"]'
                ).length,
                modalCount: document.querySelectorAll(
                  '[role="dialog"][aria-modal="true"]'
                ).length,
                height: box.height,
                viewportHeight: innerHeight,
              }
            })
            if (
              !geometry.ownedByForm ||
              !geometry.ownedByCommand ||
              geometry.layout !== "picker" ||
              !geometry.insideViewport ||
              geometry.horizontalOverflow > 1 ||
              geometry.backdropCount ||
              geometry.modalCount ||
              (await page
                .getByRole("dialog", { name: "Models", exact: true })
                .count())
            )
              throw new Error(
                `Full model catalog escaped the composer drawer ${JSON.stringify(geometry)}`
              )
            await panel.locator(".model-family-row").first().waitFor()
            await assertStable("opened")
            await search.fill("zzzz-no-simulator-model-matches")
            await panel
              .getByText("No matching models.", { exact: true })
              .waitFor()
            if (await panel.locator(".model-family-row").count())
              throw new Error("Model search retained unrelated results")
            await search.fill("Gemini")
            await panel.locator(".model-family-row").first().waitFor()
            const searchedNames = await panel
              .locator(".model-family-name")
              .allTextContents()
            if (
              !searchedNames.length ||
              searchedNames.some((name) => !/gemini/i.test(name))
            )
              throw new Error(
                `Model search did not filter Gemini results ${JSON.stringify(searchedNames)}`
              )
            await assertStable("searched")
            await search.fill("")
            const providers = panel.locator(
              '[aria-label="Filter models by provider"]'
            )
            const openAI = providers.getByRole("button", { name: /^OpenAI\b/ })
            await openAI.click()
            if ((await openAI.getAttribute("aria-pressed")) !== "true")
              throw new Error("OpenAI provider filter did not activate")
            const providerNames = await panel
              .locator(".model-family-name")
              .allTextContents()
            if (
              !providerNames.length ||
              providerNames.some((name) => !/gpt/i.test(name))
            )
              throw new Error(
                `OpenAI filter showed other provider models ${JSON.stringify(providerNames)}`
              )
            await providers
              .getByRole("button", { name: /^OpenRouter\b/ })
              .click()
            const results = panel.locator(".model-picker")
            await page.waitForFunction(() => {
              const list = document.querySelector(
                ".composer-model-picker-panel .model-picker"
              )
              return (
                !!list &&
                list.clientHeight > 0 &&
                list.scrollHeight > list.clientHeight + 20
              )
            })
            const listBox = await results.boundingBox()
            if (!listBox)
              throw new Error("Inline model results have no scroll viewport")
            await page.mouse.move(
              listBox.x + listBox.width / 2,
              listBox.y + listBox.height / 2
            )
            await page.mouse.wheel(0, 600)
            await page.waitForFunction(
              () =>
                (document.querySelector(
                  ".composer-model-picker-panel .model-picker"
                )?.scrollTop ?? 0) > 20
            )
            await assertStable("provider-and-inner-scroll")
            const innerScrollTop = await results.evaluate(
              (element) => element.scrollTop
            )
            const screenshot = `/private/tmp/ditto-composer-model-picker-${viewport.id}.png`
            await page.screenshot({ path: screenshot })
            await search.focus()
            await page.keyboard.press("Escape")
            await panel.waitFor({ state: "hidden" })
            await page.waitForFunction(() =>
              document.activeElement?.matches(".composer-model-chip")
            )
            await assertStable("escaped")
            if ((await trigger.getAttribute("aria-label")) !== modelLabel)
              throw new Error(
                "Browsing the model catalog changed model preferences"
              )
            return {
              geometry,
              searchedNames,
              providerNames,
              innerScrollTop,
              bottomGaps,
              screenshot,
            }
          } catch (error) {
            throw new Error(
              error instanceof Error ? error.stack : String(error)
            )
          } finally {
            await page.evaluate(
              (snapshot) => snapshot.observer.disconnect(),
              identity
            )
            await identity.dispose()
            await page.setViewportSize(originalViewport)
          }
        },
      },
      {
        id: "v2-mobile-chat-directory-fills-available-height",
        run: async () => {
          if (viewport.id === "desktop") {
            return { skipped: "mobile chat directory geometry" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only directory geometry" }
          }

          await openAgentChatDirectory(page)
          const directory = page.locator(
            '.chat-contacts[aria-label="Dittos and chats"] .chat-contacts__directory'
          )
          await directory.waitFor({ state: "visible", timeout: 45_000 })

          const measureDirectoryBottom = () =>
            page.evaluate(async () => {
              const main = document.querySelector<HTMLElement>("#main-content")
              const contacts = document.querySelector<HTMLElement>(
                '.chat-contacts[aria-label="Dittos and chats"]'
              )
              const directory = contacts?.querySelector<HTMLElement>(
                ".chat-contacts__directory"
              )
              if (!main || !contacts || !directory) {
                throw new Error("mobile Chats surface is incomplete")
              }

              // The directory pages as it is scrolled, so "the bottom" moves
              // while older chats land. Settle it — scroll, let a page arrive,
              // repeat until the list stops growing — before measuring, or the
              // final row is measured mid-append and reads as clipped.
              let settledHeight = -1
              for (
                let attempt = 0;
                attempt < 12 && settledHeight !== directory.scrollHeight;
                attempt += 1
              ) {
                settledHeight = directory.scrollHeight
                directory.scrollTop = directory.scrollHeight
                await new Promise<void>((resolve) => setTimeout(resolve, 250))
              }
              directory.scrollTop = directory.scrollHeight
              await new Promise<void>((resolve) =>
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => resolve())
                )
              )

              const rows = directory.querySelectorAll(".chat-contact-row")
              const finalRow = rows.item(rows.length - 1)
              if (!finalRow) throw new Error("Chats directory has no rows")
              const pager = directory.querySelector<HTMLElement>(
                '.chat-contacts__sentinel button[aria-label="Load older Dittos"]'
              )
              // Messaging apps now precede Agents. The explicit agent pager is
              // the terminal flow block until exhausted, not the final row.
              const terminal =
                pager?.closest<HTMLElement>(".chat-contacts__sentinel") ??
                finalRow
              const terminalBox = terminal.getBoundingClientRect()
              const pagerBox = pager?.getBoundingClientRect()

              const mainBox = main.getBoundingClientRect()
              const contactsBox = contacts.getBoundingClientRect()
              const directoryBox = directory.getBoundingClientRect()
              const finalRowBox = finalRow.getBoundingClientRect()
              return {
                mainBottom: mainBox.bottom,
                contactsBottom: contactsBox.bottom,
                directoryBottom: directoryBox.bottom,
                directoryBottomPadding: parseFloat(
                  getComputedStyle(directory).paddingBottom
                ),
                pageDirectoryCount: document.querySelectorAll(
                  ".mobile-chat-directory"
                ).length,
                outerScrollRange:
                  document.documentElement.scrollHeight -
                  document.documentElement.clientHeight,
                finalRowBottom: finalRowBox.bottom,
                terminalBottom: terminalBox.bottom,
                pagerBottom: pagerBox?.bottom ?? null,
                pagerInset: pagerBox ? terminalBox.bottom - pagerBox.bottom : 0,
                directoryScrollTop: directory.scrollTop,
                directoryMaxScroll:
                  directory.scrollHeight - directory.clientHeight,
              }
            })

          const measurements = []
          for (const phase of ["with-pager", "exhausted"] as const) {
            if (phase === "exhausted") {
              const pager = directory.getByRole("button", {
                name: "Load older Dittos",
                exact: true,
              })
              await pager.click()
              await directory
                .getByRole("button", {
                  name: "Open Archive assistant 01 details",
                  exact: true,
                })
                .waitFor()
              await pager.waitFor({ state: "detached" })
              const names = await directory
                .getByRole("button", {
                  name: /^Open Archive assistant \d+ details$/,
                })
                .allTextContents()
              if (names.length !== 55 || new Set(names).size !== 55)
                throw new Error(
                  "Explicit directory pagination lost/duplicated an archive agent"
                )
            }
            const metrics = await measureDirectoryBottom()
            if (phase === "with-pager" && metrics.pagerBottom === null)
              throw new Error(
                "Expected a reachable explicit agent pager before exhaustion"
              )
            if (
              metrics.pagerInset > 2.5 ||
              (metrics.pagerBottom !== null &&
                metrics.pagerBottom > metrics.directoryBottom + 1)
            )
              throw new Error(
                `Agent pager is clipped or adds unauthored trailing space: ${JSON.stringify(metrics)}`
              )
            const shellGap = metrics.mainBottom - metrics.contactsBottom
            if (
              metrics.pageDirectoryCount !== 0 ||
              metrics.outerScrollRange > 1
            )
              throw new Error(
                "Chats surface duplicated the directory or scrolled the page"
              )
            if (Math.abs(shellGap) > 1) {
              throw new Error(
                `Chats directory stops ${shellGap.toFixed(1)}px above its footer`
              )
            }
            if (metrics.finalRowBottom > metrics.directoryBottom + 1) {
              throw new Error(
                "final Chats row is clipped below its scroll viewport"
              )
            }
            // scrollHeight/clientHeight are integers; row geometry is fractional.
            // Allow only authored padding plus one pixel, with the original 16px
            // budget still capped so growing padding cannot hide a real gap.
            if (
              metrics.directoryBottom - metrics.terminalBottom >
              Math.min(16, metrics.directoryBottomPadding) + 1
            ) {
              throw new Error(
                `terminal Chats content leaves ${(metrics.directoryBottom - metrics.terminalBottom).toFixed(1)}px of unused space at the available bottom edge`
              )
            }

            if (
              Math.abs(
                metrics.directoryScrollTop - metrics.directoryMaxScroll
              ) > 1
            )
              throw new Error("Directory did not reach its real scroll bottom")
            measurements.push({ phase, ...metrics, shellGap })
          }
          return { measurements }
        },
      },
      {
        // Search used to live in the composer beside Send; #2472 repurposed it
        // into Temporary Chats, so the composer no longer owns a search
        // control and there is no "search" surface to land on. What still
        // matters on desktop is shared card styling with the global header.
        // On every viewport, the composer follows the visible message edges.
        id: "v2-composer-aligns-with-conversation",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only composer ownership" }
          }

          const textarea = page.getByTestId("chat-composer-textarea")
          await textarea.waitFor({ state: "visible", timeout: 45_000 })

          const metrics = await page.evaluate(() => {
            const form = document.querySelector(".composer-form-body")
            const header = document.querySelector(".shell-header")
            const sendSlot = document.querySelector(".composer-send-slot")
            const sidebar = document.querySelector(".desktop-sidebar")
            const studioSidebar = document.querySelector(
              ".studio-sidebar:not(.is-mobile)"
            )
            if (!form || !header || !sendSlot) {
              throw new Error("composer card is incomplete")
            }

            const formBox = form.getBoundingClientRect()
            const headerBox = header.getBoundingClientRect()
            // The list includes gutters; compare the visible message rail.
            const messageBox = document
              .querySelector(".chat-message-row")
              ?.getBoundingClientRect()
            if (!messageBox) throw new Error("conversation has no message row")
            const sendBox = sendSlot.getBoundingClientRect()
            const formStyle = getComputedStyle(form)
            const headerStyle = getComputedStyle(header)
            return {
              studio: Boolean(header.closest(".studio-shell")),
              formWidth: formBox.width,
              formCenter: formBox.left + formBox.width / 2,
              conversationWidth: messageBox.width,
              conversationCenter: messageBox.left + messageBox.width / 2,
              headerWidth: headerBox.width,
              formRadius: formStyle.borderRadius,
              headerRadius: headerStyle.borderRadius,
              formBottomLeftRadius: formStyle.borderBottomLeftRadius,
              formBottomRightRadius: formStyle.borderBottomRightRadius,
              headerBottomLeftRadius: headerStyle.borderBottomLeftRadius,
              headerBottomRightRadius: headerStyle.borderBottomRightRadius,
              formBackground: formStyle.backgroundColor,
              headerBackground: headerStyle.backgroundColor,
              studioSidebarBackground: studioSidebar
                ? getComputedStyle(studioSidebar).backgroundColor
                : null,
              sendHeight: sendBox.height,
              // Search belongs to the main header, not the composer or rail.
              composerSearchCount: form.querySelectorAll(
                'button[aria-label="Search Ditto"]'
              ).length,
              headerSearchCount: header.querySelectorAll(
                'button[aria-label="Search Ditto"]'
              ).length,
              sidebarSearchCount:
                sidebar?.querySelectorAll('button[aria-label="Search Ditto"]')
                  .length ?? 0,
            }
          })

          if (
            metrics.conversationWidth !== null &&
            metrics.conversationCenter !== null &&
            (Math.abs(metrics.formWidth - metrics.conversationWidth) > 1 ||
              Math.abs(metrics.formCenter - metrics.conversationCenter) > 1)
          ) {
            throw new Error(
              `composer does not align with the conversation: ${JSON.stringify(metrics)}`
            )
          }
          if (metrics.sendHeight < 44) {
            throw new Error(`Send target is too small: ${metrics.sendHeight}`)
          }
          if (viewport.id !== "desktop") return metrics
          if (
            (metrics.studio
              ? metrics.headerBackground !== metrics.formBackground ||
                metrics.headerBackground === metrics.studioSidebarBackground
              : metrics.formBackground !== metrics.headerBackground) ||
            (metrics.studio
              ? metrics.headerBottomLeftRadius !== "0px" ||
                metrics.headerBottomRightRadius !== "16px" ||
                metrics.formBottomLeftRadius !== "28px" ||
                metrics.formBottomRightRadius !== "28px"
              : metrics.formBottomLeftRadius !==
                  metrics.headerBottomLeftRadius ||
                metrics.formBottomRightRadius !==
                  metrics.headerBottomRightRadius)
          ) {
            throw new Error(
              `desktop composer does not match the header card: ${JSON.stringify(metrics)}`
            )
          }
          if (
            metrics.sendHeight < 44 ||
            metrics.composerSearchCount !== 0 ||
            metrics.headerSearchCount !== 1 ||
            metrics.sidebarSearchCount !== 0
          ) {
            throw new Error(
              `desktop Search ownership or Send geometry is wrong: ${JSON.stringify(metrics)}`
            )
          }

          return metrics
        },
      },
      {
        // Jump to latest used to be a composer deck panel that replaced the
        // model/context shelf while the reader was away from the latest
        // message (the scenario that stood here measured that shelf). It is an
        // overlay on the feed now (DITTO-2108): showing or using it must never
        // change the composer's or the feed's geometry, it must be reachable,
        // and it must land on the latest message.
        id: "v2-jump-to-latest-is-an-overlay",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only feed overlay" }
          }
          const geometry = () =>
            page.evaluate(() => {
              const feed = document.querySelector<HTMLElement>(
                ".messages-scroll-view"
              )
              const form = document.querySelector(".composer-form-body")
              if (!feed || !form) throw new Error("feed or composer missing")
              const box = form.getBoundingClientRect()
              return {
                feedHeight: feed.clientHeight,
                composerTop: Math.round(box.top),
                composerHeight: Math.round(box.height),
                deckLayout:
                  document
                    .querySelector(".composer-context-deck")
                    ?.getAttribute("data-layout") ?? null,
              }
            })
          const before = await geometry()
          await page
            .locator(".messages-scroll-view")
            .dispatchEvent("wheel", { deltaY: -120 })
          await setScrollFraction(page, 0.35)
          const jump = page.locator(
            '.messages-container [data-testid="chat-jump-to-latest"]'
          )
          await jump.waitFor({ state: "visible", timeout: 15_000 })
          const shown = await geometry()
          const reachable = await jump.evaluate((button) => {
            const box = button.getBoundingClientRect()
            const hit = document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2
            )
            return !!hit && button.contains(hit)
          })
          if (!reachable) throw new Error("Jump to latest is covered")
          for (const key of [
            "feedHeight",
            "composerTop",
            "composerHeight",
            "deckLayout",
          ] as const) {
            if (shown[key] !== before[key])
              throw new Error(
                `showing Jump to latest changed ${key}: ${JSON.stringify({ before, shown })}`
              )
          }
          await jump.click()
          await page.waitForFunction(
            () => {
              const reading = window.__dittoReadChatScroll?.()
              return !!reading && !("error" in reading) && reading.wasAtBottom
            },
            undefined,
            { timeout: 15_000 }
          )
          await jump.waitFor({ state: "hidden", timeout: 15_000 })
          const after = await geometry()
          if (
            after.feedHeight !== before.feedHeight ||
            after.composerTop !== before.composerTop
          )
            throw new Error(
              `using Jump to latest changed the layout: ${JSON.stringify({ before, after })}`
            )
          return { before, shown, after, reachable }
        },
      },
      {
        id: "v2-drawer-primary-navigation-respects-surface-composer-contract",
        run: async () => {
          if (viewport.id === "desktop")
            return {
              skipped: "desktop keeps primary navigation in the sidebar",
            }
          const main = await page.locator("#main-content").elementHandle()
          if (!main) throw new Error("Main surface is missing")
          const destinations = [
            { label: "Library", expectsComposer: false },
            { label: "Friends", expectsComposer: false },
            { label: "Temporary", expectsComposer: true },
          ] as const
          const surfaceMetrics: Record<string, unknown> = {}
          for (const destination of destinations) {
            await navigateMobilePrimary(page, destination.label)
            await page.waitForTimeout(250)
            const metrics = await page.evaluate((originalMain) => {
              const command = document.querySelector(".mobile-command-region")
              const form = document.querySelector(".composer-form-body")
              const textarea = document.querySelector(
                '[data-testid="chat-composer-textarea"]'
              )
              const safeArea = document.createElement("div")
              safeArea.style.cssText =
                "position:fixed;visibility:hidden;padding-bottom:env(safe-area-inset-bottom)"
              document.body.append(safeArea)
              const safeBottom =
                innerHeight -
                parseFloat(getComputedStyle(safeArea).paddingBottom)
              safeArea.remove()
              // The active footer must end at the actual composer plus its
              // authored padding, not an orphaned former navigation grid row.
              let composerBottomPadding = 0
              for (
                let ancestor = form?.parentElement;
                ancestor && command?.contains(ancestor);
                ancestor = ancestor.parentElement
              ) {
                const style = getComputedStyle(ancestor)
                composerBottomPadding +=
                  parseFloat(style.paddingBottom) +
                  parseFloat(style.borderBottomWidth)
                if (ancestor === command) break
              }
              return {
                sameMain:
                  originalMain.isConnected &&
                  originalMain === document.querySelector("#main-content"),
                primaryTabs: document.querySelectorAll(
                  '.tab-bar, [aria-label="Primary tabs"]'
                ).length,
                composerCount: document.querySelectorAll(
                  '[data-testid="chat-composer-textarea"]'
                ).length,
                formPresent: !!form,
                textareaPresent: !!textarea,
                sameOwner: !form || !!command?.contains(form),
                commandHeight: command?.getBoundingClientRect().height ?? 0,
                commandBottom: command?.getBoundingClientRect().bottom ?? null,
                commandRows: command
                  ? getComputedStyle(command).gridTemplateRows
                  : null,
                composerBottomPadding,
                viewportBottom: innerHeight,
                mainBottom: originalMain.getBoundingClientRect().bottom,
                safeBottom,
                formBottom: form?.getBoundingClientRect().bottom ?? null,
                hamburgerVisible:
                  (document
                    .querySelector('[aria-label="Open app menu"]')
                    ?.getBoundingClientRect().width ?? 0) >= 44,
              }
            }, main)
            const expectedCount = destination.expectsComposer ? 1 : 0
            if (
              metrics.composerCount !== expectedCount ||
              metrics.formPresent !== destination.expectsComposer ||
              metrics.textareaPresent !== destination.expectsComposer
            )
              throw new Error(
                destination.label +
                  " violates its composer ownership: " +
                  JSON.stringify(metrics)
              )
            if (
              !metrics.sameMain ||
              !metrics.sameOwner ||
              !metrics.hamburgerVisible ||
              metrics.primaryTabs !== 0
            )
              throw new Error(
                destination.label +
                  " lost unified drawer/main ownership: " +
                  JSON.stringify(metrics)
              )
            if (
              !destination.expectsComposer &&
              (metrics.commandHeight > 1 ||
                Math.abs(metrics.mainBottom - metrics.safeBottom) > 1)
            )
              throw new Error(
                destination.label +
                  " reserves an empty bottom dock: " +
                  JSON.stringify(metrics)
              )
            if (
              destination.expectsComposer &&
              (metrics.formBottom === null ||
                metrics.formBottom > metrics.safeBottom + 1)
            )
              throw new Error(
                destination.label + " clips its retained composer"
              )
            if (
              destination.expectsComposer &&
              (metrics.commandBottom === null ||
                metrics.formBottom === null ||
                metrics.commandRows?.trim().split(/\s+/).length !== 1 ||
                Math.abs(metrics.commandBottom - metrics.viewportBottom) > 1 ||
                Math.abs(
                  metrics.commandBottom -
                    metrics.formBottom -
                    metrics.composerBottomPadding
                ) > 1)
            )
              throw new Error(
                destination.label +
                  " reserves a dock track or unauthored gap below the active composer: " +
                  JSON.stringify(metrics)
              )
            surfaceMetrics[destination.label] = metrics
          }
          await main.dispose()
          return surfaceMetrics
        },
      },
      {
        id: "v2-narrow-chat-directory-keeps-last-row-reachable",
        run: async () => {
          if (viewport.id !== "tablet") {
            return { skipped: "one responsive pass covers narrow and mobile" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only narrow Chats ownership" }
          }

          const sizes = [
            { label: "narrow", width: 900, height: 800 },
            { label: "mobile", width: 390, height: 844 },
          ] as const
          const metricsBySize: Record<string, Record<string, unknown>> = {}

          try {
            for (const size of sizes) {
              await page.setViewportSize({
                width: size.width,
                height: size.height,
              })
              await openAgentChatDirectory(page)

              const directory = page.locator(
                '.chat-contacts[aria-label="Dittos and chats"] .chat-contacts__directory'
              )
              const lastRow = directory.locator(".chat-contact-row").last()
              await directory.waitFor({ state: "visible", timeout: 45_000 })
              await lastRow.scrollIntoViewIfNeeded()
              await lastRow.focus()

              const metrics = await page.evaluate(() => {
                const contacts = document.querySelector<HTMLElement>(
                  '.chat-contacts[aria-label="Dittos and chats"]'
                )
                const directoryElement = contacts?.querySelector<HTMLElement>(
                  ".chat-contacts__directory"
                )
                const rows =
                  directoryElement?.querySelectorAll<HTMLElement>(
                    ".chat-contact-row"
                  )
                const lastRowElement = rows?.item(rows.length - 1) ?? null
                if (!directoryElement || !lastRowElement) {
                  throw new Error("narrow Chats directory is incomplete")
                }

                const main =
                  document.querySelector<HTMLElement>("#main-content")
                if (!contacts || !main) {
                  throw new Error("narrow Chats surface is incomplete")
                }
                const availableBottom = main.getBoundingClientRect().bottom
                const directoryBox = directoryElement.getBoundingClientRect()
                const rowBox = lastRowElement.getBoundingClientRect()
                const composers = Array.from(
                  document.querySelectorAll<HTMLElement>(
                    '[data-testid="chat-composer-textarea"]'
                  )
                )
                return {
                  mountedComposerCount: composers.length,
                  visibleComposerCount: composers.filter((composer) => {
                    const box = composer.getBoundingClientRect()
                    const style = getComputedStyle(composer)
                    return (
                      style.display !== "none" &&
                      style.visibility !== "hidden" &&
                      box.width > 0 &&
                      box.height > 0
                    )
                  }).length,
                  availableBottom,
                  underlyingInert: !!document.querySelector(
                    '.shell-stage[inert][aria-hidden="true"]'
                  ),
                  pageDirectoryCount: document.querySelectorAll(
                    ".mobile-chat-directory"
                  ).length,
                  directoryBottom: directoryBox.bottom,
                  directoryScrollable:
                    directoryElement.scrollHeight >
                    directoryElement.clientHeight,
                  focused: document.activeElement === lastRowElement,
                  rowTop: rowBox.top,
                  rowBottom: rowBox.bottom,
                  rowWithinDirectory:
                    rowBox.top >= directoryBox.top - 1 &&
                    rowBox.bottom <= directoryBox.bottom + 1,
                }
              })

              if (
                metrics.mountedComposerCount !== 0 ||
                metrics.visibleComposerCount !== 0 ||
                metrics.underlyingInert
              ) {
                throw new Error(
                  `${size.label} Chats surface unexpectedly retained a chat composer or inerted the main surface`
                )
              }
              if (
                metrics.directoryBottom > metrics.availableBottom + 1 ||
                metrics.rowBottom > metrics.availableBottom + 1 ||
                metrics.pageDirectoryCount !== 0
              ) {
                throw new Error(
                  `${size.label} Chats is clipped or reserves an empty bottom command region`
                )
              }
              if (
                !metrics.directoryScrollable ||
                !metrics.focused ||
                !metrics.rowWithinDirectory
              ) {
                throw new Error(
                  `${size.label} could not reach and focus the final Chats row`
                )
              }

              metricsBySize[size.label] = metrics
            }
          } finally {
            await page.setViewportSize({
              width: viewport.width,
              height: viewport.height,
            })
          }

          return metricsBySize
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
              const desktopSidebar = document.querySelector(".desktop-sidebar")
              const mobileDock = document.querySelector(".tab-bar")
              const navigation = document.querySelectorAll(
                '.studio-header-leading button[aria-label="Open app menu"]'
              )
              return {
                width: window.innerWidth,
                desktopSidebarVisible:
                  desktopSidebar !== null &&
                  getComputedStyle(desktopSidebar).display !== "none",
                mobileDockVisible:
                  mobileDock !== null &&
                  getComputedStyle(mobileDock).display !== "none",
                navigationCount: navigation.length,
                navigationVisible:
                  navigation.length === 1 &&
                  navigation[0]!.getBoundingClientRect().width >= 44,
              }
            })

          await page.setViewportSize({ width: 1023, height: 900 })
          await page.waitForTimeout(250)
          const tablet = await readShellMode()
          if (
            tablet.desktopSidebarVisible ||
            tablet.mobileDockVisible ||
            !tablet.navigationVisible ||
            tablet.navigationCount !== 1
          ) {
            throw new Error(
              `1023px should keep the mobile shell: ${JSON.stringify(tablet)}`
            )
          }

          await page.setViewportSize({ width: 1024, height: 900 })
          await page
            .locator(".desktop-sidebar")
            .waitFor({ state: "visible", timeout: 45_000 })
          await page.waitForTimeout(250)
          const desktop = await readShellMode()
          if (
            !desktop.desktopSidebarVisible ||
            desktop.mobileDockVisible ||
            desktop.navigationCount !== 0
          ) {
            throw new Error(
              `1024px should enter the desktop shell: ${JSON.stringify(desktop)}`
            )
          }

          return { tablet, desktop }
        },
      },
      {
        id: "v2-files-agent-filter-keeps-shell-mounted",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only Files agent filter" }
          }

          await page.evaluate(() => window.__dittoSimulator!.openFilesSurface())
          await page
            .locator(".files-surface")
            .waitFor({ state: "visible", timeout: 45_000 })

          const mainContent = await page
            .locator("#main-content")
            .elementHandle()
          if (!mainContent) throw new Error("#main-content is missing")

          await page
            .getByRole("button", { name: /Filter and sort files\./ })
            .click()
          // Agent choices arrive from the sessions query after the menu opens.
          // Do not exercise arrow navigation against the initial partial list.
          // "Launch" is a safe anchor here because the shell-mount assertion
          // below selects it directly, so the fixture always provides it.
          await page
            .getByRole("radio", { name: "Launch" })
            .waitFor({ state: "visible" })
          // Arrow navigation moves the selection one step. Asserted against
          // the SECOND option rather than a hard-coded agent name: the agent
          // list is derived from the artifacts actually loaded, and the
          // cross-agent Files feed surfaces files for agents that are not in
          // the sidebar session list, so its length is fixture-dependent.
          await page.getByRole("radio", { name: "All agents" }).focus()
          await page.keyboard.press("ArrowRight")
          await page.waitForTimeout(150)
          const secondAgent = await page.evaluate(() => {
            const group = document.querySelector(".file-filter-agent-list")
            const labels = group ? [...group.querySelectorAll("label")] : []
            const checked = labels.find(
              (l) => l.querySelector<HTMLInputElement>("input")?.checked
            )
            return {
              checked: checked?.textContent?.trim() ?? null,
              second: labels[1]?.textContent?.trim() ?? null,
            }
          })
          if (
            !secondAgent.checked ||
            secondAgent.checked !== secondAgent.second
          ) {
            throw new Error(
              `ArrowRight did not move the agent selection: ${JSON.stringify(secondAgent)}`
            )
          }
          // Then select Launch directly for the shell-mount assertion below,
          // which is what this scenario actually guards. Click the label: the
          // input itself is visually covered by its own <span>.
          await page
            .locator(".file-filter-agent-list label", { hasText: "Launch" })
            .first()
            .click()
          await page.waitForTimeout(150)
          if (
            !(await page.getByRole("radio", { name: "Launch" }).isChecked())
          ) {
            throw new Error("Could not select the Launch agent filter")
          }
          const menuLayout = await page.evaluate(() => {
            const menu = document.querySelector<HTMLElement>(
              ".file-filter-popover"
            )
            const sortHeader = menu?.querySelector<HTMLElement>(
              ".file-filter-section.is-sort > header"
            )
            const agents = menu?.querySelectorAll<HTMLElement>(
              ".file-filter-agent-list label"
            )
            const lastAgent = agents?.[agents.length - 1]
            if (!menu || !sortHeader || !lastAgent) return null

            const menuRect = menu.getBoundingClientRect()
            // Scroll only the menu: a nested scroller would keep the last
            // agent out of sight, with no sign that there are more.
            menu.scrollTop = menu.scrollHeight
            const lastAgentRect = lastAgent.getBoundingClientRect()
            const listRect = lastAgent
              .closest(".file-filter-agent-list")!
              .getBoundingClientRect()
            sortHeader.scrollIntoView({ block: "nearest" })
            const sortRect = sortHeader.getBoundingClientRect()
            return {
              lastAgentReachable:
                lastAgentRect.bottom <=
                Math.min(menuRect.bottom, listRect.bottom) + 1,
              fitsViewport:
                menuRect.top >= 0 && menuRect.bottom <= window.innerHeight,
              sortReachable:
                sortRect.top >= menuRect.top &&
                sortRect.bottom <= menuRect.bottom,
              scrollable: menu.scrollHeight > menu.clientHeight,
            }
          })
          if (!menuLayout?.fitsViewport) {
            throw new Error("The Files filter menu overflows the viewport")
          }
          if (!menuLayout.lastAgentReachable) {
            throw new Error(
              "The last agent in the Files filter is not reachable"
            )
          }
          if (!menuLayout.sortReachable) {
            throw new Error("The Files Sort controls are not reachable")
          }
          await page.keyboard.press("Escape")
          // The studio library lists files directly after filtering. Folder
          // paths remain available as filters, without an extra expansion step.
          await page
            .getByRole("button", { name: "Open Launch Partner Checklist" })
            .waitFor({ state: "visible", timeout: 45_000 })

          const filtered = await page.evaluate((main) => {
            const trigger = document.querySelector<HTMLElement>(
              ".file-filter-trigger"
            )
            return {
              filterLabel: trigger?.getAttribute("aria-label") ?? "",
              sameMain: document.querySelector("#main-content") === main,
            }
          }, mainContent)
          if (!filtered.sameMain) {
            throw new Error("agent filtering remounted #main-content")
          }
          if (!filtered.filterLabel.includes("Agent: Launch")) {
            throw new Error(
              `agent filter label did not update: ${filtered.filterLabel}`
            )
          }

          return { ...filtered, menuLayout }
        },
      },
      {
        // The space is chosen in the sidebar, above its agents; the bar keeps
        // only the page's title and one capsule of actions at its right edge.
        id: "v2-folders-header-actions",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only Folders header contract" }
          }

          await page.evaluate(() => window.__dittoSimulator!.openFilesSurface())
          const header = await page.locator(".shell-header").elementHandle()
          const main = await page.locator("#main-content").elementHandle()
          if (!header || !main) {
            throw new Error("Folders shell identity nodes are missing")
          }
          await page
            .locator(".shell-header .card-indicator-toggle")
            .waitFor({ state: "visible", timeout: 45_000 })

          const state = await page.evaluate(
            ({ header, main, desktop }) => {
              const currentHeader =
                document.querySelector<HTMLElement>(".shell-header")
              const currentMain = document.querySelector("#main-content")
              const result: {
                sameHeader: boolean
                sameMain: boolean
                headerSpaceSwitchers: number
                actionsEdgeGap?: number
                verticalDelta?: number
              } = {
                sameHeader: currentHeader === header,
                sameMain: currentMain === main,
                headerSpaceSwitchers:
                  currentHeader?.querySelectorAll(".workspace-context")
                    .length ?? -1,
              }

              if (!desktop || !currentHeader) return result
              const actions =
                currentHeader.querySelector<HTMLElement>(".header-actions")
              if (!actions) {
                throw new Error("desktop Folders header actions are missing")
              }
              const actionsBox = actions.getBoundingClientRect()
              const headerBox = currentHeader.getBoundingClientRect()
              result.actionsEdgeGap = headerBox.right - actionsBox.right
              result.verticalDelta = Math.abs(
                actionsBox.top +
                  actionsBox.height / 2 -
                  (headerBox.top + headerBox.height / 2)
              )
              return result
            },
            { header, main, desktop: viewport.id === "desktop" }
          )

          if (!state.sameHeader || !state.sameMain) {
            throw new Error(
              `Folders header remounted the shell: ${JSON.stringify(state)}`
            )
          }
          if (state.headerSpaceSwitchers !== 0) {
            throw new Error(
              `the space switcher returned to the bar: ${JSON.stringify(state)}`
            )
          }
          if (
            viewport.id === "desktop" &&
            (state.actionsEdgeGap === undefined ||
              state.verticalDelta === undefined ||
              state.actionsEdgeGap < 8 ||
              state.actionsEdgeGap > 20 ||
              state.verticalDelta > 1)
          ) {
            throw new Error(
              `desktop header actions are misaligned: ${JSON.stringify(state)}`
            )
          }

          return state
        },
      },
      {
        id: "v2-files-knowledge-graph-fills-tray",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only Files graph geometry" }
          }

          await page.evaluate(() => window.__dittoSimulator!.openFilesSurface())
          const memoriesFolder = page.getByRole("button", {
            name: "Open Memories folder",
          })
          // Desktop lists Memories in the Library's sidebar panel; a phone
          // reaches it from the Library's Folders tab.
          if (!(await memoriesFolder.first().isVisible())) {
            await page
              .locator("#main-content")
              .getByRole("tab", { name: "Folders" })
              .click()
          }
          await memoriesFolder.first().click()
          await page
            .getByRole("button", { name: "Open Personal Space" })
            .click()
          await page
            .getByRole("button", { name: /^Explore .+, \d+ subjects$/ })
            .first()
            .click()
          await page
            .getByRole("application", {
              name: /Interactive memory graph grouped into topic regions/,
            })
            .waitFor({ state: "visible", timeout: 45_000 })
          await page.waitForTimeout(250)

          if (
            (await page.locator(".storage-folders").count()) > 0 ||
            (await page.locator("#main-content .library").count()) > 0 ||
            (await page.getByRole("button", { name: "Add files" }).count()) > 0
          ) {
            throw new Error(
              "Library browsing controls remain in the graph workspace"
            )
          }
          if (viewport.id === "desktop") {
            await page
              .locator(".desktop-sidebar")
              .getByRole("navigation", { name: "File folders" })
              .waitFor({ state: "visible" })
          }
          for (const name of ["Zoom in", "Zoom out", "Reset view"]) {
            if (
              !(await page
                .getByRole("button", { name, exact: true })
                .isVisible())
            ) {
              throw new Error(`${name} is not visible in the graph workspace`)
            }
          }

          const geometry = await page.evaluate(() => {
            const graph = document.querySelector<HTMLElement>(
              ".memory-files-graph"
            )
            const stage = document.querySelector<HTMLElement>(
              ".memory-canvas-stage"
            )
            const heading = document.querySelector<HTMLElement>(
              ".storage-file-heading"
            )
            const main = document.querySelector<HTMLElement>("#main-content")
            const workspace =
              document.querySelector<HTMLElement>(".files-workspace")
            const zoom = document.querySelector<HTMLElement>(".memory-map-zoom")
            if (!graph || !stage || !heading || !main || !workspace || !zoom) {
              throw new Error("Files knowledge graph layout is incomplete")
            }
            const rect = (element: HTMLElement) => {
              const bounds = element.getBoundingClientRect()
              return {
                left: bounds.left,
                right: bounds.right,
                top: bounds.top,
                bottom: bounds.bottom,
                width: bounds.width,
                height: bounds.height,
              }
            }
            const graphRect = graph.getBoundingClientRect()
            const stageRect = stage.getBoundingClientRect()
            const headingRect = heading.getBoundingClientRect()
            return {
              bounds: {
                main: rect(main),
                workspace: rect(workspace),
                graph: rect(graph),
                stage: rect(stage),
                zoom: rect(zoom),
              },
              viewport: { width: innerWidth, height: innerHeight },
              zoomButtons: Array.from(
                zoom.querySelectorAll<HTMLButtonElement>("button")
              ).map((button) => {
                const bounds = rect(button)
                const hit = document.elementFromPoint(
                  bounds.left + bounds.width / 2,
                  bounds.top + bounds.height / 2
                )
                return {
                  name: button.getAttribute("aria-label"),
                  ...bounds,
                  clickable: !!hit && button.contains(hit),
                }
              }),
              overflow: Array.from(
                document.querySelectorAll<HTMLElement>(
                  "#main-content, .files-surface, .files-workspace, .files-library-pane, .files-surface .depth-scroll, .storage-overview, .storage-files-tray, .memory-files-graph, .memory-canvas-stage"
                )
              ).map((element) => ({
                selector: element.id || element.className,
                horizontal: element.scrollWidth - element.clientWidth,
                vertical: element.scrollHeight - element.clientHeight,
              })),
              pageOverflow: {
                horizontal: document.documentElement.scrollWidth - innerWidth,
                vertical: document.documentElement.scrollHeight - innerHeight,
              },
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

          const { bounds } = geometry
          for (const [name, rect] of Object.entries(bounds)) {
            if (name === "main" || name === "workspace") continue
            if (
              rect.left < Math.max(0, bounds.main.left) - 1 ||
              rect.right >
                Math.min(geometry.viewport.width, bounds.main.right) + 1 ||
              rect.top < Math.max(0, bounds.main.top) - 1 ||
              rect.bottom >
                Math.min(geometry.viewport.height, bounds.main.bottom) + 1
            ) {
              throw new Error(
                `${name} escaped the visible Files workspace: ${JSON.stringify(geometry)}`
              )
            }
          }
          if (
            Math.abs(bounds.graph.left - bounds.workspace.left) > 1 ||
            Math.abs(bounds.graph.right - bounds.workspace.right) > 1 ||
            Math.abs(bounds.stage.left - bounds.graph.left) > 1 ||
            Math.abs(bounds.stage.right - bounds.graph.right) > 1
          ) {
            throw new Error(
              `knowledge graph does not fill the workspace width: ${JSON.stringify(geometry)}`
            )
          }
          if (
            geometry.zoomButtons.length !== 3 ||
            geometry.zoomButtons.some((button) => !button.clickable)
          ) {
            throw new Error(
              `knowledge graph zoom controls are clipped or covered: ${JSON.stringify(geometry.zoomButtons)}`
            )
          }
          if (
            geometry.overflow.some(
              (element) => element.horizontal > 1 || element.vertical > 1
            ) ||
            geometry.pageOverflow.horizontal > 1 ||
            geometry.pageOverflow.vertical > 1
          ) {
            throw new Error(
              `knowledge graph introduces scroll overflow: ${JSON.stringify(geometry)}`
            )
          }

          await page
            .getByRole("button", { name: "Back to memories list" })
            .click()
          await page
            .getByRole("region", { name: "Memories and subjects" })
            .waitFor({ state: "visible" })
          await page
            .getByRole("button", { name: "Open Personal Space" })
            .waitFor({ state: "visible" })
          await page
            .getByRole("button", { name: "Back to Library" })
            .waitFor({ state: "visible" })
          if (viewport.id === "desktop") {
            await page
              .locator(".desktop-sidebar")
              .getByRole("navigation", { name: "File folders" })
              .waitFor({ state: "visible" })
          }
          if ((await page.locator(".memory-files-graph").count()) > 0) {
            throw new Error(
              "Back to memories list left the knowledge graph open"
            )
          }

          return { ...geometry, libraryRestored: true }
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

          // Record who moved focus without changing the input sequence or
          // waiting out a possible close-autofocus race before the assertion.
          const focusProbe = await page.evaluateHandle(() => {
            const started = performance.now()
            const events: Array<Record<string, unknown>> = []
            let composer = document.querySelector<HTMLElement>(
              '[data-testid="chat-composer-textarea"]'
            )
            let guardedComposer: HTMLElement | null = null
            let guardedMain: Element | null = null
            let frame = 0
            const continuity = {
              focusouts: 0,
              composerRemovals: 0,
              mainRemovals: 0,
              unfocusedFrames: 0,
              disconnectedFrames: 0,
            }
            let firstRemoval: Record<string, unknown> | undefined
            let firstFocusOut: Record<string, unknown> | undefined
            let pendingAtFocusLoss: unknown[] | undefined
            const nodeIDs = new WeakMap<Element, number>()
            let nextNodeID = 1
            const describe = (target: EventTarget | null) => {
              if (!(target instanceof Element)) return String(target)
              if (!nodeIDs.has(target)) nodeIDs.set(target, nextNodeID++)
              return {
                nodeID: nodeIDs.get(target),
                tag: target.tagName,
                id: target.id,
                class: target.getAttribute("class"),
                label: target.getAttribute("aria-label"),
                testid: target.getAttribute("data-testid"),
                connected: target.isConnected,
              }
            }
            const record = (
              type: string,
              target: EventTarget | null,
              stack?: string,
              detail?: Record<string, unknown>
            ) => {
              events.push({
                type,
                elapsed: Math.round(performance.now() - started),
                target: describe(target),
                active: describe(document.activeElement),
                modal: document
                  .querySelector('[data-modal-root="true"], [role="dialog"]')
                  ?.getAttribute("aria-label"),
                stack,
                ...detail,
              })
              if (events.length > 200) events.shift()
              return events[events.length - 1]!
            }
            const originalFocus = HTMLElement.prototype.focus
            const originalBlur = HTMLElement.prototype.blur
            function tracedFocus(this: HTMLElement, options?: FocusOptions) {
              record("focus-call", this, new Error().stack)
              originalFocus.call(this, options)
            }
            function tracedBlur(this: HTMLElement) {
              record("blur-call", this, new Error().stack)
              originalBlur.call(this)
            }
            const onFocus = (event: FocusEvent) => {
              if (
                event.target instanceof HTMLElement &&
                event.target.matches('[data-testid="chat-composer-textarea"]')
              )
                composer = event.target
              const ancestors = []
              if (event.type === "focusout") {
                for (let node = composer; node; node = node.parentElement) {
                  const style = getComputedStyle(node)
                  ancestors.push({
                    ...(describe(node) as Record<string, unknown>),
                    display: style.display,
                    visibility: style.visibility,
                    inert: node.inert,
                    hidden: node.hidden,
                    ariaHidden: node.getAttribute("aria-hidden"),
                    disabled: node.hasAttribute("disabled"),
                  })
                }
              }
              const entry = record(
                event.type,
                event.target,
                new Error().stack,
                {
                  relatedTarget: describe(event.relatedTarget),
                  ancestors,
                }
              )
              if (
                guardedComposer &&
                event.type === "focusout" &&
                event.target === guardedComposer
              ) {
                continuity.focusouts++
                firstFocusOut ??= entry
                pendingAtFocusLoss ??= (
                  window.__dittoSimulator?.queryStates() ?? []
                )
                  .filter(
                    (query) =>
                      query.status === "pending" ||
                      query.fetchStatus === "fetching"
                  )
                  .map(({ queryKey, status, fetchStatus, hasData }) => ({
                    queryKey,
                    status,
                    fetchStatus,
                    hasData,
                  }))
              }
            }
            const observer = new MutationObserver((records) => {
              for (const mutation of records) {
                if (mutation.type === "attributes") {
                  if (composer && mutation.target.contains(composer))
                    record("ancestor-attribute", mutation.target, undefined, {
                      attribute: mutation.attributeName,
                      old: mutation.oldValue,
                      value: (mutation.target as Element).getAttribute(
                        mutation.attributeName!
                      ),
                    })
                } else {
                  for (const [type, nodes] of [
                    ["removed", mutation.removedNodes],
                    ["added", mutation.addedNodes],
                  ] as const) {
                    for (const node of nodes)
                      if (
                        (guardedComposer ?? composer) &&
                        node.contains(guardedComposer ?? composer)
                      ) {
                        const entry = record(
                          "composer-ancestor-" + type,
                          node,
                          undefined,
                          {
                            parent: describe(mutation.target),
                            composer: describe(composer),
                            addedNodes: [...mutation.addedNodes].map(describe),
                            removedNodes: [...mutation.removedNodes].map(
                              describe
                            ),
                          }
                        )
                        if (
                          type === "removed" &&
                          guardedComposer &&
                          node.contains(guardedComposer)
                        ) {
                          continuity.composerRemovals++
                          firstRemoval ??= entry
                        }
                      }
                    if (type === "removed" && guardedMain)
                      for (const node of nodes)
                        if (node.contains(guardedMain))
                          continuity.mainRemovals++
                  }
                }
              }
            })
            observer.observe(document.body, {
              childList: true,
              subtree: true,
              attributes: true,
              attributeOldValue: true,
              attributeFilter: [
                "class",
                "style",
                "hidden",
                "inert",
                "aria-hidden",
                "disabled",
                "readonly",
              ],
            })
            HTMLElement.prototype.focus = tracedFocus
            HTMLElement.prototype.blur = tracedBlur
            document.addEventListener("focusin", onFocus, true)
            document.addEventListener("focusout", onFocus, true)
            record("start", document.activeElement)
            return {
              arm: () => {
                const target = document.querySelector<HTMLElement>(
                  '[data-testid="chat-composer-textarea"]'
                )
                if (!target || document.activeElement !== target)
                  throw new Error(
                    "Composer must own focus before continuity observation"
                  )
                guardedComposer = target
                guardedMain = document.querySelector("#main-content")
                record("continuity-start", target)
                const sample = () => {
                  if (document.activeElement !== target)
                    continuity.unfocusedFrames++
                  if (!target.isConnected) continuity.disconnectedFrames++
                  frame = requestAnimationFrame(sample)
                }
                frame = requestAnimationFrame(sample)
              },
              snapshot: () => ({
                continuity,
                firstRemoval,
                pendingAtFocusLoss,
                firstFocusOut,
                events,
              }),
              dispose: () => {
                cancelAnimationFrame(frame)
                if (HTMLElement.prototype.focus === tracedFocus)
                  HTMLElement.prototype.focus = originalFocus
                if (HTMLElement.prototype.blur === tracedBlur)
                  HTMLElement.prototype.blur = originalBlur
                observer.disconnect()
                document.removeEventListener("focusin", onFocus, true)
                document.removeEventListener("focusout", onFocus, true)
              },
            }
          })
          try {
            await page.evaluate(() =>
              window.__dittoSimulator!.openFilesSurface()
            )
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
            await focusProbe.evaluate((probe) => probe.arm())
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
            const { continuity } = await focusProbe.evaluate((probe) =>
              probe.snapshot()
            )
            if (Object.values(continuity).some((count) => count !== 0)) {
              throw new Error(
                `composer lost continuous focus/connectivity during stream finalization: ${JSON.stringify(continuity)}`
              )
            }
            return { ...identity, continuity }
          } catch (error) {
            const focusTrace = await focusProbe.evaluate((probe) =>
              probe.snapshot()
            )
            throw new Error(
              `${String(error)}; focusTrace=${JSON.stringify(focusTrace)}`
            )
          } finally {
            await focusProbe.evaluate((probe) => probe.dispose())
            await focusProbe.dispose()
          }
        },
      },
      {
        id: "v2-personal-settings-layout",
        run: () => runPersonalSettingsLayout(page, viewport.id),
      },
      {
        id: "v2-desktop-settings-sidebar-owns-navigation",
        run: () => runDesktopSettingsSidebar(page, viewport.id),
      },
      {
        id: "v2-settings-back-preserves-active-chat",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only Settings return contract" }
          }
          const main = await page.locator("#main-content").elementHandle()
          if (!main) throw new Error("#main-content is missing")
          const before = await setScrollFraction(page, 0.45)
          let header: Awaited<
            ReturnType<typeof readSettingsSidebarHeader>
          > | null = null
          let sameDrawer: boolean | null = null
          let settingsFocused: boolean | null = null

          if (viewport.id === "desktop") {
            const sidebar = page.locator(".studio-sidebar")
            await clickStudioDestination(page, sidebar, "Settings")
            await page
              .locator('[data-testid="configuration-exit"]:visible')
              .click()
          } else {
            await openMobileAppMenu(page)
            const menu = page.getByRole("dialog", {
              name: "App menu",
              exact: true,
            })
            await clickStudioDestination(page, menu, "Settings")
            await menu.waitFor({ state: "detached" })
            await selectMobileSettingsSection(page, "Appearance")
            await returnToOpenChat(page)
          }

          // The same thread must return, not a new chat or the Main Agent.
          await page
            .locator('[data-message-id="sim-long-40"]')
            .waitFor({ state: "attached" })
          await page.waitForTimeout(300)
          const after = await readScroll(page)
          assertAnchorPreserved(before, after)
          const sameMain = await page.evaluate(
            (node) => document.getElementById("main-content") === node,
            main
          )
          if (!sameMain)
            throw new Error("Settings return replaced #main-content")
          return {
            sameMain,
            sameDrawer,
            settingsFocused,
            anchor: after.anchor?.messageId,
            header,
          }
        },
      },
      {
        id: "v2-mobile-settings-section-controls",
        run: async () => {
          if (viewport.id === "desktop")
            return { skipped: "mobile section picker" }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0)
            return { skipped: "V2 settings" }
          const main = await page.locator("#main-content").elementHandle()
          await openMobileAppMenu(page)
          const menu = page.getByRole("dialog", {
            name: "App menu",
            exact: true,
          })
          await clickStudioDestination(page, menu, "Settings")
          await menu.waitFor({ state: "detached" })
          await selectMobileSettingsSection(page, "Appearance")
          const appearance = page.locator(
            '.settings-surface-scroll[data-settings-tab="preferences"]'
          )
          await appearance.waitFor({ state: "visible" })
          const bounds = await appearance.boundingBox()
          if (!bounds) throw new Error("Appearance scroll panel is missing")
          await page.mouse.move(
            bounds.x + bounds.width / 2,
            bounds.y + bounds.height / 2
          )
          await page.mouse.wheel(0, 450)
          await page.waitForFunction(
            () =>
              (document.querySelector<HTMLElement>(
                '.settings-surface-scroll[data-settings-tab="preferences"]'
              )?.scrollTop ?? 0) > 100
          )
          await page.waitForTimeout(250)
          const appearanceOffset = await appearance.evaluate(
            (element) => element.scrollTop
          )
          await selectMobileSettingsSection(page, "Keyboard")
          const keyboardOffset = await page
            .locator('.settings-surface-scroll[data-settings-tab="keyboard"]')
            .evaluate((element) => element.scrollTop)
          if (keyboardOffset > 1)
            throw new Error(
              `First Keyboard visit inherited scroll offset ${keyboardOffset}`
            )
          await selectMobileSettingsSection(page, "Appearance")
          await page.waitForFunction((expected) => {
            const panel = document.querySelector<HTMLElement>(
              '.settings-surface-scroll[data-settings-tab="preferences"]'
            )
            return !!panel && Math.abs(panel.scrollTop - expected) <= 2
          }, appearanceOffset)
          const restoredOffset = await appearance.evaluate(
            (element) => element.scrollTop
          )
          const sameMain = await page.evaluate(
            (node) => document.getElementById("main-content") === node,
            main
          )
          if (!sameMain)
            throw new Error("Settings section navigation replaced the shell")
          return {
            sameMain,
            sectionSelectionAndFocus: true,
            appearanceOffset,
            keyboardOffset,
            restoredOffset,
          }
        },
      },
      {
        id: "v2-settings-navigation-keeps-shell-mounted",
        run: async () => {
          if (viewport.id !== "desktop") {
            return { skipped: "desktop-only Settings section navigation" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only Settings section navigation" }
          }

          await page.evaluate(() =>
            window.__dittoSimulator!.openSettingsTab("general")
          )
          const sidebar = await page.locator(".desktop-sidebar").elementHandle()
          const main = await page.locator("#main-content").elementHandle()
          if (!sidebar || !main) {
            throw new Error("desktop shell identity nodes are missing")
          }

          const navigation = page.getByRole("tablist", {
            name: "Settings sections",
            exact: true,
          })
          const appearance = navigation.getByRole("tab", {
            name: "Appearance",
            exact: true,
          })
          const account = navigation.getByRole("tab", {
            name: "Profile",
            exact: true,
          })
          await appearance.waitFor({ state: "visible", timeout: 45_000 })
          await appearance.click()
          await page
            .locator(
              '.settings-surface-scroll[data-settings-tab="preferences"]'
            )
            .waitFor({ state: "visible", timeout: 15_000 })
          await account.click()
          await page
            .locator(".account-scroll input[name=handle]")
            .waitFor({ state: "visible", timeout: 15_000 })

          const state = await page.evaluate(
            ({ sidebar, main }) => ({
              sameSidebar:
                document.querySelector(".desktop-sidebar") === sidebar,
              sameMain: document.querySelector("#main-content") === main,
            }),
            { sidebar, main }
          )
          if (!state.sameSidebar || !state.sameMain) {
            throw new Error(
              `Settings drawer toggles remounted the shell: ${JSON.stringify(state)}`
            )
          }

          return { ...state, sectionNavigation: true }
        },
      },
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
        id: "desktop-tasks-folder-navigation",
        run: async () => {
          await page.evaluate(() => window.__dittoSimulator!.openFilesSurface())
          await page
            .locator('[data-main-surface="files"]')
            .waitFor({ state: "visible" })
          const main = await page.locator("#main-content").elementHandle()
          // Desktop: the Library's sidebar panel. Phone: the Library's Folders
          // tab, and on Tasks the folder carousel above the task list.
          const folders = page.locator(
            viewport.id === "desktop"
              ? ".desktop-sidebar .files-sidebar-directory"
              : "#main-content :is(.library-folders, .storage-folders)"
          )
          if (viewport.id !== "desktop") {
            await page
              .locator("#main-content")
              .getByRole("tab", { name: "Folders" })
              .click()
          }
          if (viewport.id === "desktop") {
            if (
              (await page
                .getByRole("navigation", { name: "File folders" })
                .count()) !== 1 ||
              (await page.locator("#main-content .storage-folders").count()) !==
                0
            ) {
              throw new Error(
                "Desktop Files must have one folder directory in the sidebar"
              )
            }
            await page
              .locator("#main-content")
              .getByRole("button", { name: "New", exact: true })
              .waitFor({ state: "visible" })
          }
          const openFolder = async (name: string) => {
            const folder = folders.getByRole("button", {
              name: `Open ${name} folder`,
              exact: true,
            })
            const carousel = folders.getByRole("region", {
              name: "Folders carousel",
            })
            if (await carousel.count()) {
              for (let step = 0; step < 7; step += 1) {
                if ((await folder.getAttribute("data-v2-folder-slot")) === "0")
                  break
                await folders
                  .getByRole("button", { name: "Previous folder" })
                  .click()
                await carousel
                  .and(page.locator('[data-v2-carousel-moving="false"]'))
                  .waitFor({ state: "visible" })
              }
              if ((await folder.getAttribute("data-v2-folder-slot")) !== "0") {
                throw new Error(`${name} could not be centered in the carousel`)
              }
            }
            await folder.click()
          }
          // A phone makes one round trip: its Library folder cards carry no
          // selection state, and the Tasks carousel is covered by unit tests.
          const destinations =
            viewport.id === "desktop"
              ? ["Docs", "Memories", "Projects"]
              : ["Docs"]
          for (const destination of destinations) {
            await openFolder("Tasks")
            await page
              .locator('[data-main-surface="agent-tasks"]')
              .waitFor({ state: "visible" })
            await folders.waitFor({ state: "visible" })
            const tasks = folders.getByRole("button", {
              name: "Open Tasks folder",
            })
            if ((await tasks.getAttribute("aria-current")) !== "page") {
              throw new Error("Tasks was not selected in the folder browser")
            }
            if (
              viewport.id === "mobile" &&
              (await tasks.getAttribute("data-v2-folder-slot")) !== "0"
            ) {
              throw new Error("Tasks was not centered in the mobile carousel")
            }
            await openFolder(destination)
            await page
              .locator('[data-main-surface="files"]')
              .waitFor({ state: "visible" })
            if (
              await page
                .getByRole("button", { name: "Back to tasks", exact: true })
                .count()
            ) {
              throw new Error(
                `Tasks became the parent of ordinary ${destination} navigation`
              )
            }
            if (
              viewport.id === "desktop" &&
              (await folders
                .getByRole("button", { name: `Open ${destination} folder` })
                .getAttribute("aria-current")) !== "page"
            ) {
              throw new Error(
                `${destination} was not selected after leaving Tasks`
              )
            }
          }
          if (viewport.id !== "desktop") {
            // Back out of the Docs folder to the Library's folder cards.
            await page
              .locator("#main-content")
              .getByRole("tab", { name: "Folders" })
              .click()
          }
          await openFolder("Tasks")
          await page
            .locator('[data-main-surface="agent-tasks"]')
            .waitFor({ state: "visible" })
          // Library is a launcher item now (DITTO-1753), not a rail link.
          if (viewport.id !== "desktop")
            await navigateMobilePrimary(page, "Library")
          else await openDesktopLauncherItem(page, "Library")
          await page
            .locator('[data-main-surface="files"]')
            .waitFor({ state: "visible" })
          if (
            await page
              .getByRole("button", { name: "Back to tasks", exact: true })
              .count()
          ) {
            throw new Error(
              "Primary Folders navigation retained the task return link"
            )
          }
          const sameMain = await page.evaluate(
            (original) => original === document.getElementById("main-content"),
            main
          )
          if (!sameMain)
            throw new Error("Tasks/folder navigation replaced #main-content")
          return { destinations, primaryFolders: true, sameMain }
        },
      },
      {
        id: "scroll-preservation-yields-to-tab-focus",
        run: async () => {
          if (viewport.id !== "desktop")
            return { skipped: "desktop native keyboard focus reveal" }
          const movements: Record<string, unknown>[] = []
          for (const backwards of [false, true]) {
            await openLongThread(page)
            const before = await page.evaluate(async (backwards) => {
              const simulator = window.__dittoSimulator
              if (!simulator)
                throw new Error("Simulator scroll controls are unavailable")
              const scroll = document.querySelector<HTMLElement>(
                ".messages-scroll-view"
              )
              if (!scroll) throw new Error("Missing transcript for Tab test")
              const controls = Array.from(
                scroll.querySelectorAll<HTMLElement>(
                  "button, a[href], input, textarea, select, [tabindex]"
                )
              ).filter((element) => {
                const box = element.getBoundingClientRect()
                return (
                  element.tabIndex >= 0 &&
                  !element.hasAttribute("disabled") &&
                  !element.closest("[inert]") &&
                  getComputedStyle(element).visibility === "visible" &&
                  box.width > 0 &&
                  box.height > 0
                )
              })
              const bounds = scroll.getBoundingClientRect()
              const candidates = controls.flatMap((target, index) => {
                const origin = controls[index + (backwards ? 1 : -1)]
                if (!origin) return []
                const a = origin.getBoundingClientRect()
                const b = target.getBoundingClientRect()
                const gap = backwards ? a.top - b.bottom : b.top - a.bottom
                const desired =
                  scroll.scrollTop +
                  (backwards
                    ? b.bottom - (bounds.top - 24)
                    : b.top - (bounds.bottom + 24))
                return gap > 40 &&
                  gap < scroll.clientHeight - 100 &&
                  desired > 50 &&
                  desired < scroll.scrollHeight - scroll.clientHeight - 50
                  ? [{ origin, target, desired }]
                  : []
              })
              const selected = candidates[Math.floor(candidates.length / 2)]
              if (!selected)
                throw new Error(
                  "No real transcript Tab pair spans the viewport"
                )
              scroll.scrollTop = selected.desired
              scroll.dispatchEvent(new Event("scroll"))
              selected.origin.focus({ preventScroll: true })
              selected.target.setAttribute("data-tab-reveal-target", "true")
              await new Promise<void>((resolve) =>
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => resolve())
                )
              )
              const origin = selected.origin.getBoundingClientRect()
              if (origin.top < bounds.top || origin.bottom > bounds.bottom)
                throw new Error(
                  "Tab origin was not visible before preservation"
                )
              const top = scroll.scrollTop
              // No preservation window to hold any more: the browser's own
              // focus reveal is what moves the transcript here.
              return { top, backwards }
            }, backwards)
            await page.keyboard.press(backwards ? "Shift+Tab" : "Tab")
            const readFocusReveal = () =>
              page.evaluate(() => {
                const scroll = document.querySelector<HTMLElement>(
                  ".messages-scroll-view"
                )!
                const target = document.querySelector<HTMLElement>(
                  '[data-tab-reveal-target="true"]'
                )!
                const box = target.getBoundingClientRect()
                const bounds = scroll.getBoundingClientRect()
                return {
                  focused: document.activeElement === target,
                  revealed:
                    box.top >= bounds.top - 1 &&
                    box.bottom <= bounds.bottom + 1,
                  top: scroll.scrollTop,
                }
              })
            const afterTab = await readFocusReveal()
            if (
              !afterTab.focused ||
              !afterTab.revealed ||
              Math.abs(afterTab.top - before.top) < 10
            )
              throw new Error(
                `Tab did not reveal the real target: ${JSON.stringify({ before, afterTab })}`
              )
            await page.waitForTimeout(900)
            const afterSettle = await readFocusReveal()
            if (
              !afterSettle.focused ||
              !afterSettle.revealed ||
              Math.abs(afterSettle.top - afterTab.top) > 3
            )
              throw new Error(
                `Preservation undid Tab focus reveal: ${JSON.stringify({ before, afterTab, afterSettle })}`
              )
            await page
              .locator('[data-tab-reveal-target="true"]')
              .evaluateAll((nodes) =>
                nodes.forEach((node) =>
                  node.removeAttribute("data-tab-reveal-target")
                )
              )
            movements.push({ before, afterTab, afterSettle })
          }
          return { movements }
        },
      },
      {
        id: "chat-details-header-drawer",
        run: async () => {
          await page.evaluate(async () => {
            const pulse = window.__SOLID_PULSE__
            if (!pulse) return
            await pulse.run("features.set", { name: "flash", on: false })
            await pulse.run("features.set", { name: "queryOverlay", on: false })
          })
          const header = page.locator(".shell-header")
          // The chat's name in the bar is the details button.
          const trigger = header.locator(".header-title-pill")
          const drawer = header.locator(".header-context-drawer")
          const activeDrawers = header.locator(
            ".header-context-drawer[data-active='true'], .header-notifications-drawer[data-active='true']"
          )
          const composer = page.getByTestId("chat-composer-textarea")
          const draft = `Keep this ${viewport.id} draft through header details`
          await composer.fill(draft)
          await setScrollFraction(page, 0.45)
          await page.waitForTimeout(350)
          const before = await readScroll(page)
          if (!before.anchor || before.wasAtTop || before.wasAtBottom)
            throw new Error("Chat details needs a visible mid-history anchor")
          const identity = await page.evaluateHandle(() => {
            const main = document.querySelector<HTMLElement>("#main-content")!
            const feed = document.querySelector<HTMLElement>(
              ".messages-scroll-view"
            )!
            const field = document.querySelector<HTMLTextAreaElement>(
              '[data-testid="chat-composer-textarea"]'
            )!
            const bounds = (element: HTMLElement) => {
              const { x, y, width, height } = element.getBoundingClientRect()
              return { x, y, width, height }
            }
            const removed: string[] = []
            const observer = new MutationObserver((records) => {
              for (const record of records)
                for (const node of record.removedNodes) {
                  if (!(node instanceof Element)) continue
                  for (const [name, element] of [
                    ["main", main],
                    ["feed", feed],
                    ["composer", field],
                  ] as const)
                    if (node === element || node.contains(element))
                      removed.push(name)
                }
            })
            observer.observe(document.getElementById("root")!, {
              childList: true,
              subtree: true,
            })
            return {
              main,
              feed,
              field,
              mainBounds: bounds(main),
              feedBounds: bounds(feed),
              removed,
              observer,
            }
          })
          const scrollDeltas: Record<string, number> = {}
          const assertStable = async (stage: string) => {
            const state = await page.evaluate(
              ({ snapshot, draft }) => {
                const delta = (
                  element: HTMLElement,
                  baseline: typeof snapshot.mainBounds
                ) => {
                  const rect = element.getBoundingClientRect()
                  return Math.max(
                    Math.abs(rect.x - baseline.x),
                    Math.abs(rect.y - baseline.y),
                    Math.abs(rect.width - baseline.width),
                    Math.abs(rect.height - baseline.height)
                  )
                }
                return {
                  sameMain:
                    document.getElementById("main-content") === snapshot.main,
                  sameFeed:
                    document.querySelector(".messages-scroll-view") ===
                    snapshot.feed,
                  sameComposer:
                    document.querySelector(
                      '[data-testid="chat-composer-textarea"]'
                    ) === snapshot.field,
                  removed: snapshot.removed,
                  mainHidden:
                    !!snapshot.main.closest('[inert], [aria-hidden="true"]') ||
                    getComputedStyle(snapshot.main).visibility === "hidden" ||
                    getComputedStyle(snapshot.main).display === "none",
                  mainDelta: delta(snapshot.main, snapshot.mainBounds),
                  feedDelta: delta(snapshot.feed, snapshot.feedBounds),
                  draftPreserved: snapshot.field.value === draft,
                }
              },
              { snapshot: identity, draft }
            )
            if (
              !state.sameMain ||
              !state.sameFeed ||
              !state.sameComposer ||
              state.removed.length ||
              state.mainHidden ||
              state.mainDelta > 2 ||
              state.feedDelta > 2 ||
              !state.draftPreserved
            )
              throw new Error(
                `${stage}: chat details changed the conversation ${JSON.stringify(state)}`
              )
            const after = await readScroll(page)
            if (after.anchor?.messageId !== before.anchor!.messageId)
              throw new Error(
                `${stage}: chat details changed the reading anchor`
              )
            assertAnchorPreserved(before, after, 2)
            assertScrollTopStable(before, after, 2)
            scrollDeltas[stage] = after.scrollTop - before.scrollTop
          }
          const openDetails = async () => {
            await trigger.click()
            await header
              .locator('.header-context-drawer[data-active="true"]')
              .waitFor({ state: "visible" })
            await drawer.locator(".context-overview").waitFor({
              state: "visible",
            })
            await page.waitForTimeout(350)
            if ((await activeDrawers.count()) !== 1)
              throw new Error(
                "Chat details overlaps another active header drawer"
              )
          }
          try {
            await openDetails()
            const geometry = await drawer.evaluate((element) => {
              const header = element.closest(".shell-header")!
              const a = header.getBoundingClientRect()
              const b = element.getBoundingClientRect()
              return {
                presentation: element.getAttribute("data-presentation"),
                fillsScreen: element.hasAttribute("data-fill-screen"),
                uncovered: Math.max(
                  Math.abs(b.left),
                  Math.abs(b.top),
                  Math.abs(innerWidth - b.right),
                  Math.abs(innerHeight - b.bottom)
                ),
                leftDelta: Math.abs(a.left - b.left),
                rightDelta: Math.abs(a.right - b.right),
                width: b.width,
                seam: b.top - a.bottom,
                bottomGap: innerHeight - b.bottom,
                layout: header.getAttribute("data-header-drawer-layout"),
                role: element.getAttribute("role"),
                paneCount: document.querySelectorAll("#v2-context-right-pane")
                  .length,
              }
            })
            // Desktop: a pane down the right edge under the bar. Phones:
            // the whole screen.
            const side = geometry.presentation === "side"
            if (side !== viewport.width >= 1024)
              throw new Error(
                `Chat details chose the wrong presentation: ${JSON.stringify(geometry)}`
              )
            if (
              (side
                ? Math.abs(geometry.rightDelta - 12) > 2 ||
                  geometry.width > 401 ||
                  Math.abs(geometry.seam - 6) > 1 ||
                  geometry.bottomGap < 0 ||
                  geometry.bottomGap > 24
                : geometry.fillsScreen
                  ? geometry.uncovered > 1
                  : geometry.leftDelta > 2 ||
                    geometry.rightDelta > 2 ||
                    Math.abs(geometry.seam + 6) > 1) ||
              geometry.layout !== "context" ||
              geometry.role !== "region" ||
              geometry.paneCount !== 1
            )
              throw new Error(
                `Chat details is not placed under the header: ${JSON.stringify(geometry)}`
              )
            await assertStable("opened")
            const screenshot = `/private/tmp/ditto-chat-details-header-${viewport.id}.png`
            await page.screenshot({ path: screenshot })
            await page.keyboard.press("Escape")
            await drawer.waitFor({ state: "detached" })
            if (
              !(await trigger.evaluate(
                (element) => document.activeElement === element
              ))
            )
              throw new Error("Escape did not restore the chat details trigger")
            await assertStable("escape")

            await openDetails()
            // The bar is covered on a phone, so its own button closes it.
            if (geometry.fillsScreen)
              await drawer
                .getByRole("button", {
                  name: "Close chat details",
                  exact: true,
                })
                .click()
            else await trigger.click()
            await drawer.waitFor({ state: "detached" })
            await assertStable("toggle-closed")
            await openDetails()
            await assertStable("toggle-reopened")

            for (const [name, selector] of geometry.fillsScreen
              ? []
              : ([["notifications", ".card-indicator-toggle"]] as const)) {
              await header.locator(selector).click()
              await page.waitForFunction(
                (layout) =>
                  document
                    .querySelector(".shell-header")
                    ?.getAttribute("data-header-drawer-layout") === layout,
                name
              )
              if (
                (await activeDrawers.count()) !== 1 ||
                (await trigger.getAttribute("aria-expanded")) !== "false"
              )
                throw new Error(
                  `${name} did not exclusively replace chat details`
                )
              await assertStable(name)
              await openDetails()
              await assertStable(`${name}-to-details`)
            }
            await page.keyboard.press("Escape")
            await drawer.waitFor({ state: "detached" })
            await assertStable("closed")
            return {
              geometry,
              scrollDeltas,
              anchor: before.anchor.messageId,
              screenshot,
            }
          } finally {
            await page.evaluate(
              (snapshot) => snapshot.observer.disconnect(),
              identity
            )
            await identity.dispose()
          }
        },
      },
      {
        id: "v2-chat-details-preview-preserves-chat-continuity",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0)
            return { skipped: "V2-only chat details" }

          await openLongThread(page)
          const composer = page.getByTestId("chat-composer-textarea")
          const chatDraft = "Keep this chat draft through the inspector"
          await composer.fill(chatDraft)
          const before = await setScrollFraction(page, 0.45)
          const main = await page.locator("#main-content").elementHandle()
          const feed = await page
            .locator(".messages-scroll-view")
            .elementHandle()
          const field = await composer.elementHandle()
          if (!main || !feed || !field)
            throw new Error("Chat continuity nodes missing")

          const trigger = page.getByRole("button", {
            name: /chat details$/i,
          })
          if ((await trigger.count()) !== 1)
            throw new Error("Chat must expose one details trigger")
          if (
            (await trigger.getAttribute("aria-expanded")) !== "false" ||
            (await trigger.getAttribute("aria-controls")) !==
              "v2-context-right-pane"
          )
            throw new Error(
              "Chat details trigger has incorrect closed semantics"
            )
          await trigger.click()
          const pane = page.getByRole("region", {
            name: "Chat details",
            exact: true,
          })
          await pane.waitFor({ state: "visible" })
          // The lazy loading fallback has the same landmark label. Wait for
          // the real overview before measuring the settled inspector geometry.
          const overview = pane.locator(".context-overview")
          await overview.waitFor({ state: "visible" })
          await overview
            .locator("summary", { hasText: /^Assistant files$/ })
            .waitFor()
          const overviewNode = await overview.elementHandle()
          if (!overviewNode) throw new Error("Chat details overview is missing")
          if ((await pane.getByRole("tablist").count()) !== 0)
            throw new Error(
              "Top-level tabs returned to the chat details overview"
            )
          {
            await pane.evaluate(async (node) => {
              await Promise.allSettled(
                node.getAnimations().map((animation) => animation.finished)
              )
            })
            const geometry = await page.evaluate(() => {
              const stage = document.querySelector<HTMLElement>(".shell-stage")!
              const header =
                document.querySelector<HTMLElement>(".shell-header")!
              const pane = document.querySelector<HTMLElement>(
                "#v2-context-right-pane"
              )!
              return {
                side: pane.getAttribute("data-presentation") === "side",
                fillsScreen: pane.hasAttribute("data-fill-screen"),
                paneTop: pane.getBoundingClientRect().top,
                bottomGap:
                  window.innerHeight - pane.getBoundingClientRect().bottom,
                stageWidth: stage.getBoundingClientRect().width,
                headerWidth: header.getBoundingClientRect().width,
                paneWidth: pane.getBoundingClientRect().width,
                paneLeft: pane.getBoundingClientRect().left,
                paneRight: pane.getBoundingClientRect().right,
                headerLeft: header.getBoundingClientRect().left,
                headerRight: header.getBoundingClientRect().right,
                headerSeam:
                  pane.getBoundingClientRect().top -
                  header.getBoundingClientRect().bottom,
                attachedToHeader: pane.parentElement === header,
                stageScrollWidth: stage.scrollWidth,
                stageClientWidth: stage.clientWidth,
                pageScrollWidth: document.documentElement.scrollWidth,
                viewportWidth: window.innerWidth,
              }
            })
            // Desktop details is a pane at the right edge; phones give it the
            // whole screen.
            if (
              (geometry.side
                ? geometry.paneWidth > 401 ||
                  Math.abs(geometry.headerRight - geometry.paneRight - 12) >
                    2 ||
                  Math.abs(geometry.headerSeam - 6) > 1
                : geometry.fillsScreen
                  ? Math.abs(geometry.paneWidth - geometry.viewportWidth) > 1 ||
                    Math.abs(geometry.paneTop) > 1 ||
                    Math.abs(geometry.bottomGap) > 1
                  : Math.abs(geometry.paneWidth - geometry.headerWidth) > 2 ||
                    Math.abs(geometry.paneLeft - geometry.headerLeft) > 2 ||
                    Math.abs(geometry.headerSeam + 6) > 1) ||
              !geometry.attachedToHeader ||
              geometry.stageScrollWidth > geometry.stageClientWidth + 2 ||
              geometry.pageScrollWidth > geometry.viewportWidth + 2
            )
              throw new Error(
                `Inspector is not attached to its header: ${JSON.stringify(geometry)}`
              )
          }
          const openTrigger = page.getByRole("button", {
            name: /chat details$/i,
          })
          if ((await openTrigger.getAttribute("aria-expanded")) !== "true")
            throw new Error(
              "Chat details trigger did not report its open state"
            )
          if (
            (await pane.getByRole("button", { name: /^About / }).count()) !== 0
          )
            throw new Error("A separate About screen returned to chat details")
          if (
            (await pane
              .locator("summary", { hasText: /^Other chats$/ })
              .count()) !== 0 ||
            (await pane.locator("[data-chat-thread-id]").count()) !== 0
          )
            throw new Error("Chat navigation returned inside the inspector")
          const context = overview.locator(
            ".conversation-context:not(.context-memories)"
          )
          await context.waitFor({ state: "visible" })
          const contextNode = await context.elementHandle()
          const contextText = await context.innerText()
          const disclosure = overview
            .locator("details.contact-resource-disclosure")
            .filter({
              has: page.locator("summary", { hasText: /^Assistant files$/ }),
            })
          const summary = disclosure.locator(":scope > summary")
          await summary.click()
          const resources = disclosure.locator(".contact-resource-content")
          await resources.waitFor({ state: "visible" })
          const resourcesNode = await resources.elementHandle()
          if (
            !(await overview.isVisible()) ||
            !(await context.isVisible()) ||
            !(await overview.evaluate(
              (node, original) => node === original,
              overviewNode
            )) ||
            !(await context.evaluate(
              (node, original) => node === original,
              contextNode
            )) ||
            (await context.innerText()) !== contextText
          )
            throw new Error(
              "Expanding Assistant files replaced or hid the current conversation context"
            )
          if ((await pane.getByRole("tablist").count()) !== 0)
            throw new Error(
              "Expanding resources introduced embedded navigation tabs"
            )
          await summary.click()
          if (
            (await disclosure.getAttribute("open")) !== null ||
            !(await context.isVisible()) ||
            !resourcesNode ||
            !(await resourcesNode.evaluate((node) => node.isConnected))
          )
            throw new Error(
              "Collapsing Assistant files detached resources or hid conversation context"
            )

          // The existing by-id bridge publishes the same request as an artifact
          // action. An already-open inspector must retain the conversation and
          // host the real editable simulator file, including its leave guard.
          await page.evaluate(() => {
            window.__dittoSimulator!.openFilesPreview(
              "sim-artifact-short",
              "sim-history-long"
            )
          })
          await pane
            .getByRole("textbox", {
              name: "Document content",
              exact: true,
            })
            .waitFor({ state: "visible" })
          await pane
            .getByRole("button", {
              name: "More file actions for Launch Partner Checklist",
              exact: true,
            })
            .click()
          await page
            .getByRole("menuitem", { name: "Show file source", exact: true })
            .click()
          const editor = pane.getByRole("textbox", {
            name: "Edit Launch Partner Checklist",
            exact: true,
          })
          await editor.waitFor({ state: "visible" })
          const fileDraft = "# Inspector draft\n\nKeep this unsaved file edit."
          await editor.fill(fileDraft)
          await pane
            .getByRole("button", { name: "Close chat details", exact: true })
            .click()
          const leave = page.getByRole("dialog", {
            name: "Save changes before leaving?",
            exact: true,
          })
          await leave.waitFor({ state: "visible" })
          await leave.getByRole("button", { name: "Stay", exact: true }).click()
          await leave.waitFor({ state: "detached" })
          if (
            (await editor.inputValue()) !== fileDraft ||
            !(await pane.isVisible())
          )
            throw new Error(
              "Cancelling inspector close lost the file draft or preview"
            )

          await pane
            .getByRole("button", { name: "Close file preview", exact: true })
            .click()
          await leave.waitFor({ state: "visible" })
          await leave
            .getByRole("button", { name: "Discard", exact: true })
            .click()
          await leave.waitFor({ state: "detached" })
          await overview.waitFor({ state: "visible" })
          await summary.waitFor({ state: "visible" })
          if (
            !(await overview.evaluate(
              (node, original) => node === original,
              overviewNode
            ))
          )
            throw new Error("Closing a file replaced the details overview")
          if (
            (await pane
              .getByRole("textbox", {
                name: "Edit Launch Partner Checklist",
                exact: true,
              })
              .count()) !== 0
          )
            throw new Error(
              "Discard did not return to the chat details overview"
            )

          await pane
            .getByRole("button", { name: "Close chat details", exact: true })
            .click()
          await pane.waitFor({ state: "detached" })
          await page.waitForTimeout(600)
          const continuity = await page.evaluate(
            ({ main, feed, field }) => ({
              main:
                main.isConnected &&
                document.getElementById("main-content") === main,
              feed:
                feed.isConnected &&
                document.querySelector(".messages-scroll-view") === feed,
              composer:
                field.isConnected &&
                document.querySelector(
                  '[data-testid="chat-composer-textarea"]'
                ) === field,
              mainInert: (main as HTMLElement).inert,
              mainHidden: main.getAttribute("aria-hidden"),
            }),
            { main, feed, field }
          )
          if (
            !continuity.main ||
            !continuity.feed ||
            !continuity.composer ||
            continuity.mainInert ||
            continuity.mainHidden === "true"
          )
            throw new Error(
              `Inspector did not preserve the usable conversation: ${JSON.stringify(continuity)}`
            )
          if ((await readComposerValue(composer)) !== chatDraft)
            throw new Error("Inspector changed the chat draft")
          const after = await readScroll(page)
          assertNotTopReset(before, after)
          assertAnchorPreserved(before, after, 3)
          return {
            continuity,
            draft: chatDraft,
            anchor: before.anchor?.messageId,
            beforeTop: before.scrollTop,
            afterTop: after.scrollTop,
            inlineResources:
              "same overview and conversation context through expand/collapse",
            dirtyGuard: "Stay preserves; Discard returns to chat details",
          }
        },
      },
      {
        id: "v2-task-folder-return-preserves-chat-continuity",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0)
            return { skipped: "V2-only Tasks folder return" }

          await openLongThread(page)
          const composer = page.getByTestId("chat-composer-textarea")
          const draft = "Keep this draft while reviewing Tasks"
          await composer.fill(draft)
          const before = await setScrollFraction(page, 0.45)
          const main = await page.locator("#main-content").elementHandle()
          if (!main) throw new Error("#main-content is missing")

          // A task link retains its exact job, but global task management now
          // belongs to Folders on every width rather than the chat inspector.
          await page.evaluate(() => {
            window.__dittoSimulator!.openAgentTask("sim-job-001")
          })
          const tasks = page.locator('[data-main-surface="agent-tasks"]')
          await tasks.waitFor({ state: "visible", timeout: 45_000 })
          await tasks
            .getByRole("button", { name: "Back to tasks", exact: true })
            .waitFor()
          await tasks
            .getByRole("button", {
              name: /^Add retry \+ error states to the agent tasks list/,
            })
            .waitFor()
          if (
            (await page
              .getByRole("complementary", { name: "Chat details", exact: true })
              .count()) !== 0
          )
            throw new Error("Global Tasks opened inside chat details")
          if (
            !(await main.evaluate(
              (node) =>
                node.isConnected &&
                document.getElementById("main-content") === node
            ))
          )
            throw new Error("Opening Tasks replaced #main-content")

          await navigateChatSurfaceRoundTrip(page, "return")
          await page
            .locator('[data-message-id="sim-long-40"]')
            .waitFor({ state: "attached", timeout: 45_000 })
          await composer.waitFor({ state: "visible" })
          await page.waitForTimeout(1_000)
          if (
            !(await main.evaluate(
              (node) =>
                node.isConnected &&
                document.getElementById("main-content") === node
            ))
          )
            throw new Error("Returning from Tasks replaced #main-content")
          if ((await readComposerValue(composer)) !== draft)
            throw new Error("Returning from Tasks lost the conversation draft")
          const after = await readScroll(page)
          assertNotTopReset(before, after)
          assertAnchorPreserved(before, after, 3)
          return {
            beforeTop: before.scrollTop,
            afterTop: after.scrollTop,
            anchor: before.anchor?.messageId,
            selectedJob: "sim-job-001",
            draft,
            sameMain: true,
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
          await page.getByRole("button", { name: "New task" }).click()
          await page.getByRole("dialog", { name: "New task" }).waitFor({
            state: "visible",
            timeout: 45_000,
          })
          await page.getByRole("button", { name: "Cancel" }).click()
          await page.getByRole("dialog", { name: "New task" }).waitFor({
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
        // The New Chat -> first turn transition used to schedule a delayed
        // scroll-to-bottom that overrode the send-time prompt lift.
        id: "new-chat-send-lifts-prompt-to-top",
        run: async () => {
          // The phone home has no New chat button (DITTO-3169); the shortcut
          // reaches the same openNewChat on every viewport.
          await page.keyboard.press("Alt+n")
          await page
            .getByRole("region", { name: "Chats home" })
            .waitFor({ state: "visible", timeout: 15_000 })
          await sendMessage(page, `new-chat lift ${viewport.id}`)
          await page.waitForTimeout(1400)
          const layout = await readLatestTurnLayout(page)
          assertCompactSendBuffer("after first send", layout, {
            expectTopOfEmptyFeed: true,
          })
          await page
            .locator('[data-streaming="true"]')
            .waitFor({ state: "hidden", timeout: 15_000 })
          await page.evaluate(() =>
            window.__dittoSimulator!.openThread("sim-images-gallery")
          )
          await page
            .locator('[data-message-id="sim-image-gallery-8"]')
            .waitFor({ state: "attached", timeout: 45_000 })
          await page.waitForTimeout(800)
          const afterThreadSwitch = await readScroll(page)
          if (
            !afterThreadSwitch.wasAtBottom &&
            afterThreadSwitch.fractionFromTop < 0.85
          ) {
            throw new Error(
              `expected bottom after switching away from the completed New Chat turn, got fraction ${afterThreadSwitch.fractionFromTop.toFixed(3)}`
            )
          }
          return {
            promptTop: layout.promptTop,
            turnMinHeight: layout.turnMinHeight,
            switchedThreadAtBottom: afterThreadSwitch.wasAtBottom,
            switchedThreadFraction: afterThreadSwitch.fractionFromTop,
          }
        },
      },
      {
        // Sending a message keeps a compact send buffer on the latest turn
        // instead of reserving the full viewport; when a long reply outgrows
        // the viewport, liftLatest holds the prompt at the top inset without
        // clipping it above the feed.
        id: "send-lifts-prompt-to-top",
        run: async () => {
          await sendMessage(page, `lift ${viewport.id}`)
          await page.waitForTimeout(1400)
          const layout = await readLatestTurnLayout(page)
          const remainingAboveTurn =
            layout.viewportHeight - layout.listPaddingBottom - layout.turnHeight
          assertCompactSendBuffer("after send", layout, {
            expectHistoryVisible: remainingAboveTurn > 120,
          })
          if (
            remainingAboveTurn <= PROMPT_TOP_INSET_PX &&
            Math.abs(layout.promptTop - PROMPT_TOP_INSET_PX) > 12
          ) {
            throw new Error(
              `after long reply: prompt row sits ${layout.promptTop.toFixed(1)}px from top, expected ~${PROMPT_TOP_INSET_PX}px`
            )
          }
          return layout
        },
      },
      {
        // DITTO-5193: a prompt taller than the feed is held by its end, so
        // both a short and a long reply begin on screen.
        id: "long-prompt-keeps-reply-on-screen",
        run: async () => {
          const notes = Array.from(
            { length: 60 },
            (_, index) => `line ${index + 1} of my notes`
          ).join("\n")
          const replyStart = () =>
            page.evaluate(() => {
              const view = document.querySelector<HTMLElement>(
                ".messages-scroll-view"
              )
              const turn = view?.querySelector<HTMLElement>(
                ".message-pair[data-latest-turn]"
              )
              const prompt = turn?.querySelector(".chat-message-row.is-user")
              const reply = turn?.querySelector(
                ".chat-message-row:not(.is-user)"
              )
              if (!view || !prompt || !reply)
                throw new Error("latest turn has no prompt and reply")
              const box = view.getBoundingClientRect()
              return {
                promptHeight: prompt.getBoundingClientRect().height,
                replyTop: reply.getBoundingClientRect().top - box.top,
                viewportHeight: box.height,
              }
            })
          const assertOnScreen = (
            label: string,
            layout: Awaited<ReturnType<typeof replyStart>>
          ) => {
            if (layout.promptHeight <= layout.viewportHeight)
              throw new Error(`${label}: the prompt fits the feed`)
            if (
              layout.replyTop < 0 ||
              layout.replyTop > layout.viewportHeight * 0.75
            )
              throw new Error(
                `${label}: reply starts ${layout.replyTop.toFixed(1)}px down a ${layout.viewportHeight}px feed`
              )
          }
          await sendMessage(page, `${notes}\nusage footer race`)
          await page.waitForTimeout(1400)
          const short = await replyStart()
          assertOnScreen("short reply", short)
          await page
            .locator('[data-streaming="true"]')
            .waitFor({ state: "hidden", timeout: 15_000 })
          await sendMessage(page, notes)
          await page.waitForTimeout(5000)
          const long = await replyStart()
          assertOnScreen("long reply", long)
          return { short, long }
        },
      },
      {
        // DITTO-5330: after a long prompt the feed rests just above the
        // latest. Pressing Reply grows the message box, and the answer must
        // move up with it instead of ending behind it.
        id: "reply-box-keeps-answer-in-view",
        prepare: async () => {
          await page.addInitScript(() => {
            localStorage.setItem("ditto-simulator-real-ws", "1")
            window.__dittoSimReplyMarkdown = Array.from(
              { length: 5 },
              (_, index) => `Answer line ${index + 1}.`
            ).join("\n\n")
          })
        },
        run: async () => {
          const notes = Array.from(
            { length: 60 },
            (_, index) => `line ${index + 1} of my notes`
          ).join("\n")
          await sendMessage(page, notes)
          const answer = page.locator(
            ".message-pair[data-latest-turn] .chat-message-row:not(.is-user)"
          )
          await answer.getByText("Answer line 5.").waitFor({ timeout: 15_000 })
          await page
            .locator('[data-streaming="true"]')
            .waitFor({ state: "hidden", timeout: 15_000 })
          await page.waitForTimeout(600)
          const measure = () =>
            page.evaluate(() => {
              const view = document.querySelector<HTMLElement>(
                ".messages-scroll-view"
              )
              const lines = view?.querySelectorAll(
                ".message-pair[data-latest-turn] .chat-message-row:not(.is-user) p"
              )
              const last = lines?.[lines.length - 1]
              const box = document.querySelector(".composer-form-body")
              if (!view || !last || !box)
                throw new Error("no feed, answer or message box")
              return {
                fromLatest: -view.scrollTop,
                boxTop: box.getBoundingClientRect().top,
                answerEnd: last.getBoundingClientRect().bottom,
              }
            })
          const before = await measure()
          if (before.answerEnd > before.boxTop)
            throw new Error("the answer was covered before pressing Reply")
          if (before.fromLatest <= 24)
            throw new Error(
              "the feed rests at the latest, so nothing is tested"
            )
          // A DOM click: Playwright's own would scroll the feed first.
          await answer
            .getByRole("button", { name: /^Reply/ })
            .first()
            .evaluate((button) => (button as HTMLElement).click())
          await page.waitForTimeout(800)
          const after = await measure()
          if (before.boxTop - after.boxTop < 40)
            throw new Error("the message box did not grow")
          if (after.answerEnd > after.boxTop)
            throw new Error(
              `the box covers ${(after.answerEnd - after.boxTop).toFixed(1)}px of the answer`
            )
          return { before, after }
        },
      },
      {
        // DITTO-5196: the recalled-memories card shrinks or goes away in the
        // same frame as the composer's Stop button becomes Send. A reader who
        // scrolled up into their own message must not move with it.
        id: "reply-finish-holds-scrolled-up-reader",
        prepare: async () => {
          await page.addInitScript(() => {
            localStorage.setItem("ditto-simulator-real-ws", "1")
            window.__dittoSimReplyMarkdown = Array.from(
              { length: 6 },
              (_, index) =>
                `Paragraph ${index + 1}. ${"The lamp turned slowly over the black water. ".repeat(8)}`
            ).join("\n\n")
          })
        },
        run: async () => {
          const notes = Array.from(
            { length: 60 },
            (_, index) => `line ${index + 1} of my notes`
          ).join("\n")
          await sendMessage(page, notes)
          const turn = page.locator(".message-pair[data-latest-turn]")
          await turn.getByText("Paragraph 1.").waitFor({ timeout: 15_000 })
          const card = turn.locator('[data-testid="recalled-memories"]')
          const cardBefore = (await card.boundingBox())?.height ?? 0
          if (cardBefore === 0) throw new Error("no recalled-memories card")
          const feed = await page.locator(".messages-scroll-view").boundingBox()
          if (!feed) throw new Error("missing .messages-scroll-view")
          await page.mouse.move(
            feed.x + feed.width / 2,
            feed.y + feed.height / 2
          )
          await page.mouse.wheel(0, -300)
          await page.waitForTimeout(400)
          if ((await turn.getAttribute("data-streaming")) !== "true")
            throw new Error("the reply finished before the reader scrolled up")
          // Every frame from here to 600 ms after the finish.
          const held = await page.evaluate(
            () =>
              new Promise<{ start: number; drift: number; top: number }>(
                (resolve, reject) => {
                  const view = document.querySelector<HTMLElement>(
                    ".messages-scroll-view"
                  )
                  const row = view?.querySelector<HTMLElement>(
                    ".message-pair[data-latest-turn]"
                  )
                  const prompt = row?.querySelector(".chat-message-row.is-user")
                  if (!view || !row || !prompt)
                    return reject(new Error("latest turn has no prompt"))
                  const bottom = () =>
                    prompt.getBoundingClientRect().bottom -
                    view.getBoundingClientRect().top
                  const start = bottom()
                  const begun = performance.now()
                  let drift = 0
                  let finishedAt = 0
                  const sample = () => {
                    const now = performance.now()
                    const moved = bottom() - start
                    if (Math.abs(moved) > Math.abs(drift)) drift = moved
                    if (!finishedAt && row.dataset.streaming !== "true")
                      finishedAt = now
                    if (finishedAt && now - finishedAt > 600)
                      return resolve({ start, drift, top: view.scrollTop })
                    if (now - begun > 20_000)
                      return reject(new Error("the reply never finished"))
                    requestAnimationFrame(sample)
                  }
                  sample()
                }
              )
          )
          const cardAfter = (await card.count())
            ? ((await card.boundingBox())?.height ?? 0)
            : 0
          if (cardAfter >= cardBefore)
            throw new Error("the card did not shrink, so nothing was tested")
          if (Math.abs(held.drift) > 2)
            throw new Error(
              `the reader moved ${held.drift.toFixed(1)}px as the reply finished`
            )
          return { ...held, cardBefore, cardAfter }
        },
      },
      {
        // A fast short reply must settle cleanly with no collapse jump and
        // without leaving an overly large full-viewport empty buffer below it.
        id: "short-reply-stays-lifted",
        run: async () => {
          await sendMessage(page, "usage footer race")
          await page.waitForTimeout(1400)
          const lifted = await readLatestTurnLayout(page)
          assertCompactSendBuffer("after fast finalize", lifted, {
            expectHistoryVisible: true,
          })
          // Stream-end grace (1400ms) + settle.
          await page.waitForTimeout(2600)
          const settled = await readLatestTurnLayout(page)
          assertCompactSendBuffer("after settle", settled, {
            expectHistoryVisible: true,
          })
          if (Math.abs(settled.promptTop - lifted.promptTop) > 6) {
            throw new Error(
              `short reply shifted after settle (${lifted.promptTop.toFixed(1)}px -> ${settled.promptTop.toFixed(1)}px)`
            )
          }
          return { lifted, settled }
        },
      },
      {
        id: "remote-stream-preserves-existing-reader-position",
        run: async () => {
          await page.evaluate(() =>
            window.__dittoSimulator!.openThread("sim-history-long")
          )
          await page.locator('[data-message-id="sim-long-40"]').waitFor()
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
          await page
            .locator('.messages-container [data-testid="chat-jump-to-latest"]')
            .waitFor({
              state: "visible",
              timeout: 5_000,
            })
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
        id: "router-stream-follows-tail-keeps-trace",
        run: () => runRouterStreamFollow(page, viewport.id),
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
            "Hey Nick, good to hear from you again. Want another story tonight?"
          await sendMessage(page, "usage footer race")

          const latestPair = page.locator(".message-pair").last()
          // The reply is final once its ⋯ menu exists; its usage lives there,
          // not under the answer.
          const moreActions = latestPair
            .getByRole("button", { name: "More actions", exact: true })
            .last()
          await moreActions.waitFor({ state: "visible", timeout: 45_000 })
          await page.waitForTimeout(500)

          const rendered = await latestPair.evaluate((pair, expected) => {
            const messageParts = pair.querySelector<HTMLElement>(
              ".chat-text-agent .chat-message-parts"
            )
            const children = Array.from(messageParts?.children ?? [])
            return {
              inlinePricing: pair.querySelectorAll(
                ".chat-token-usage, .chat-response-billing-row"
              ).length,
              detailsCount: pair.querySelectorAll(".chat-response-details")
                .length,
              continuousTextBlock: children.some(
                (child) => child.textContent?.trim() === expected
              ),
              parts: children.map((child) => child.textContent?.trim() ?? ""),
            }
          }, expectedResponse)

          if (rendered.inlinePricing !== 0) {
            throw new Error(
              `pricing was drawn on the reply instead of its menu: ${JSON.stringify(rendered.parts)}`
            )
          }
          if (rendered.detailsCount !== 0) {
            throw new Error("a plain reply should not render empty Details")
          }
          await moreActions.focus()
          await page.keyboard.press("ArrowDown")
          const usageItem = page.getByTestId("message-usage-menu-item")
          await usageItem.waitFor({ state: "visible", timeout: 5_000 })
          const usageText = (await usageItem.textContent()) ?? ""
          await page.keyboard.press("Escape")
          if (!/\$|No Ditto charge|covered|provider/.test(usageText)) {
            throw new Error(
              `the reply's menu did not carry its usage: ${usageText}`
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
        id: "v2-attached-header-notifications-drawer",
        run: async () => {
          const header = page.locator(".shell-header")
          const bell = header.locator(".card-indicator-toggle")
          // Chat details (the chat's name) is the other drawer the bell
          // exchanges with.
          const details = header.locator(".header-title-pill")
          // Notifications render in the top-drawer layer, not inside the bar.
          const drawer = page.locator(".header-notifications-drawer")
          await page.evaluate(() => window.__dittoSetChatScrollTop?.(24))
          const before = await readScroll(page)
          const main = await page.locator("#main-content").elementHandle()
          await details.click()
          await bell.click()
          await drawer.waitFor({ state: "visible" })
          const metrics = await drawer.evaluate((element) => {
            const header = document.querySelector(".shell-header")!
            const a = header.getBoundingClientRect()
            const b = element.getBoundingClientRect()
            return {
              leftDelta: Math.abs(a.left - b.left),
              rightDelta: Math.abs(a.right - b.right),
              seam: a.bottom - b.top,
              sameBackground:
                getComputedStyle(header).backgroundColor ===
                getComputedStyle(element).backgroundColor,
              layout: header.getAttribute("data-header-drawer-layout"),
              detailsOpen: header
                .querySelector(".header-title-pill")
                ?.getAttribute("aria-expanded"),
            }
          })
          if (
            metrics.leftDelta > 1 ||
            metrics.rightDelta > 1 ||
            Math.abs(metrics.seam - 6) > 1 ||
            !metrics.sameBackground ||
            metrics.layout !== "notifications" ||
            metrics.detailsOpen !== "false"
          ) {
            throw new Error(
              `Notifications are not attached to the header: ${JSON.stringify(metrics)}`
            )
          }
          assertScrollTopStable(before, await readScroll(page), 2)
          await page.keyboard.press("Escape")
          await drawer.waitFor({ state: "attached" })
          await page.waitForFunction(
            () =>
              document
                .querySelector<HTMLElement>(".header-notifications-drawer")
                ?.getAttribute("data-active") === "false",
            undefined,
            { timeout: 5_000 }
          )
          if (
            !(await bell.evaluate(
              (element) => document.activeElement === element
            ))
          )
            throw new Error("Escape did not return focus to the bell")
          await bell.click()
          await details.click()
          await page.waitForFunction(
            () =>
              document
                .querySelector<HTMLElement>(".header-notifications-drawer")
                ?.getAttribute("data-active") === "false",
            undefined,
            { timeout: 5_000 }
          )
          if ((await details.getAttribute("aria-expanded")) !== "true")
            throw new Error("Chat details did not replace notifications")
          await bell.click()
          if (viewport.id === "desktop") {
            await header.locator(".header-search-trigger").click()
          } else {
            await header
              .getByRole("button", { name: "Open app menu", exact: true })
              .click()
            const appMenu = page.getByRole("dialog", {
              name: "App menu",
              exact: true,
            })
            await appMenu.waitFor({ state: "visible", timeout: 15_000 })
            const search =
              (await page.locator(".studio-shell").count()) > 0
                ? appMenu.locator(".mobile-home__search")
                : appMenu.getByRole("button", {
                    name: "Search everything",
                    exact: true,
                  })
            await search.click()
            await appMenu.waitFor({ state: "detached", timeout: 15_000 })
          }
          await page.waitForFunction(
            () =>
              document
                .querySelector<HTMLElement>(".header-notifications-drawer")
                ?.getAttribute("data-active") === "false",
            undefined,
            { timeout: 5_000 }
          )
          await page.keyboard.press("Escape")
          if (
            !(await page.evaluate(
              (node) => document.querySelector("#main-content") === node,
              main
            ))
          )
            throw new Error("Notifications remounted the main surface")
          assertScrollTopStable(before, await readScroll(page), 2)
          return metrics
        },
      },
      {
        id: "v2-connected-provider-layout",
        run: async () => {
          const providers = [
            {
              id: "external:telegram-sim-1",
              provider: "telegram",
              name: "Telegram",
            },
            {
              id: "external:slack-sim-frontend",
              provider: "slack",
              name: "Slack",
            },
            {
              id: "external:discord-sim-general",
              provider: "discord",
              name: "Discord",
            },
          ]
          const results: Record<string, unknown> = {}
          for (const fixture of providers) {
            await page.evaluate(
              (id) => window.__dittoSimulator!.openThread(id),
              fixture.id
            )
            const surface = page.getByTestId("connector-chat")
            const stream = surface.locator(
              `.connector-chat-stream[data-platform="${fixture.provider}"]`
            )
            await stream.locator(".connector-message").first().waitFor({
              state: "visible",
              timeout: 45_000,
            })
            if (fixture.provider === "telegram")
              await stream
                .locator(".is-own .connector-attachment-image")
                .waitFor({
                  state: "visible",
                  timeout: 15_000,
                })
            await page.waitForTimeout(250)
            const layout = await surface.evaluate((element, providerName) => {
              const rail = element.querySelector<HTMLElement>(
                ".connector-chat-stream"
              )!
              const scroll = element.querySelector<HTMLElement>(
                ".connector-chat-scroll"
              )!
              const railBox = rail.getBoundingClientRect()
              const scrollBox = scroll.getBoundingClientRect()
              const rows = [
                ...rail.querySelectorAll<HTMLElement>(".connector-message"),
              ]
              const columns = rows.map((row) => ({
                own: row.classList.contains("is-own"),
                left: row
                  .querySelector(".connector-bubble-column")!
                  .getBoundingClientRect().left,
              }))
              const bodies = [
                ...rail.querySelectorAll(".connector-bubble .markdown-content"),
              ]
              const bodySizes = bodies.map((body) =>
                parseFloat(getComputedStyle(body).fontSize)
              )
              const blockEdges = bodies.flatMap((body) => {
                const first = body.firstElementChild
                const last = body.lastElementChild
                if (!first || !last) return []
                return [
                  {
                    firstMargin: parseFloat(
                      getComputedStyle(first).marginBlockStart
                    ),
                    lastMargin: parseFloat(
                      getComputedStyle(last).marginBlockEnd
                    ),
                  },
                ]
              })
              if (
                !blockEdges.length ||
                blockEdges.some(
                  ({ firstMargin, lastMargin }) =>
                    firstMargin !== 0 || lastMargin !== 0
                )
              )
                throw new Error(
                  `Markdown adds leading/trailing space to channel rows: ${JSON.stringify(blockEdges)}`
                )
              const attachments = [
                ...rail.querySelectorAll<HTMLElement>(
                  ".connector-attachment, .connector-attachment-image, .connector-attachment-video, .connector-attachment-audio, .connector-attachment-chip"
                ),
              ].map((attachment) => {
                const column = attachment.closest(".connector-bubble-column")!
                const row = attachment.closest(".connector-message")!
                // Collage tiles occupy different positions within one message
                // attachment. Align the collage as a whole with the channel.
                const alignedElement =
                  attachment.closest<HTMLElement>(".image-collage") ??
                  attachment
                const box = alignedElement.getBoundingClientRect()
                const leftDelta = box.left - column.getBoundingClientRect().left
                if (box.width <= 0 || Math.abs(leftDelta) > 1)
                  throw new Error(
                    `${row.getAttribute("data-message-id")}: ${attachment.className} is not aligned with its channel column (${leftDelta}px)`
                  )
                return {
                  own: row.classList.contains("is-own"),
                  image: attachment.matches(".connector-attachment-image"),
                  leftDelta,
                }
              })
              if (
                !attachments.length ||
                (providerName === "Telegram" &&
                  !attachments.some(
                    (attachment) => attachment.own && attachment.image
                  ))
              )
                throw new Error(
                  `${providerName}: attachment alignment fixture is missing`
                )
              const labels = [
                ["composer-mode-thread", `Reply in ${providerName}`],
                ["composer-mode-ditto", "Ask Ditto privately"],
              ].map(([testId, expected]) => {
                const buttons = [
                  ...document.querySelectorAll<HTMLButtonElement>(
                    `[data-testid="${testId}"]`
                  ),
                ].filter((button) => button.getBoundingClientRect().width > 0)
                if (buttons.length !== 1)
                  throw new Error(
                    `${testId}: expected one visible destination, got ${buttons.length}`
                  )
                const button = buttons[0]
                const label = button.querySelector<HTMLElement>(
                  ".connector-mode-label"
                )!
                const box = button.getBoundingClientRect()
                const labelBox = label.getBoundingClientRect()
                const style = getComputedStyle(label)
                if (
                  label.textContent?.trim() !== expected ||
                  button.getAttribute("aria-label") !== expected ||
                  labelBox.width <= 0 ||
                  labelBox.height <= 0 ||
                  style.visibility !== "visible" ||
                  Number(style.opacity) === 0 ||
                  label.scrollWidth > label.clientWidth + 1 ||
                  box.width < 43.5 ||
                  box.height < 43.5 ||
                  box.left < -1 ||
                  box.right > innerWidth + 1 ||
                  box.top < -1 ||
                  box.bottom > innerHeight + 1 ||
                  labelBox.left < box.left - 1 ||
                  labelBox.right > box.right + 1
                )
                  throw new Error(
                    `${testId}: destination is clipped, hidden, or too small (${box.width}x${box.height}, ${label.textContent})`
                  )
                return {
                  label: expected,
                  width: box.width,
                  height: box.height,
                  disabled: button.disabled,
                }
              })
              const lefts = columns.map((column) => column.left)
              const own = columns.filter((column) => column.own).length
              const incoming = columns.length - own
              if (
                element.getAttribute("data-conversation-layout") !== "channel"
              )
                throw new Error(
                  "Declared group/channel did not use author-led layout"
                )
              if (
                !own ||
                !incoming ||
                Math.max(...lefts) - Math.min(...lefts) > 1
              )
                throw new Error(
                  `Own/incoming message columns do not align: ${JSON.stringify(columns)}`
                )
              if (
                !bodySizes.length ||
                bodySizes.some((size) => !Number.isFinite(size) || size < 16)
              )
                throw new Error(
                  `Default message type is below 16px: ${JSON.stringify(bodySizes)}`
                )
              if (
                railBox.width <= 0 ||
                railBox.left < scrollBox.left - 1 ||
                railBox.right > scrollBox.right + 1 ||
                railBox.left < -1 ||
                railBox.right > innerWidth + 1 ||
                document.documentElement.scrollWidth > innerWidth + 1
              )
                throw new Error(
                  `Transcript rail or page overflows the viewport: ${railBox.left}..${railBox.right}/${innerWidth}`
                )
              return {
                rows: rows.length,
                own,
                incoming,
                bodyMin: Math.min(...bodySizes),
                blockEdges,
                attachments,
                railWidth: railBox.width,
                labels,
              }
            }, fixture.name)

            const row = stream
              .locator(
                '.connector-message.is-own:has([data-testid="action-more"])'
              )
              .last()
            let keyboardMenu = false
            if (await row.count()) {
              await page.mouse.move(0, 0)
              await row.focus()
              const more = row.getByTestId("action-more")
              for (let step = 0; step < 16; step++) {
                if (
                  await more.evaluate(
                    (button) => button === document.activeElement
                  )
                )
                  break
                await page.keyboard.press("Tab")
              }
              if (
                !(await more.evaluate(
                  (button) => button === document.activeElement
                ))
              )
                throw new Error(
                  `${fixture.name}: keyboard cannot reach More actions`
                )
              await page.waitForTimeout(150)
              const visible = await more.evaluate((button) => {
                const box = button.getBoundingClientRect()
                const bar = button.closest(".connector-message-actions")!
                return (
                  Number(getComputedStyle(bar).opacity) === 1 &&
                  box.width > 1 &&
                  box.height > 1 &&
                  box.left >= 0 &&
                  box.right <= innerWidth &&
                  box.top >= 0 &&
                  box.bottom <= innerHeight
                )
              })
              if (!visible)
                throw new Error(
                  `${fixture.name}: focused toolbar is not visible`
                )
              await page.keyboard.press("Enter")
              const menu = page.getByTestId("message-menu")
              await menu.waitFor({ state: "visible" })
              await page.keyboard.press("Escape")
              await menu.waitFor({ state: "hidden" })
              if (
                !(await more.evaluate(
                  (button) => button === document.activeElement
                ))
              )
                throw new Error(
                  `${fixture.name}: closing More did not restore focus`
                )
              keyboardMenu = true
            } else if (fixture.provider !== "slack") {
              throw new Error(
                `${fixture.name}: own-message toolbar fixture is missing`
              )
            }
            results[fixture.provider] = { ...layout, keyboardMenu }
          }
          return results
        },
      },
      {
        id: "v2-mobile-connector-header-keeps-context-and-controls",
        run: async () => {
          if (viewport.id === "desktop") {
            return { skipped: "mobile connector header composition" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only connector header composition" }
          }

          const mainContent = await page
            .locator("#main-content")
            .elementHandle()
          if (!mainContent) throw new Error("#main-content is missing")

          const connectors = [
            {
              id: "external:telegram-sim-1",
              title: "Aurora Launch Crew",
              provider: "Telegram",
            },
            {
              id: "external:slack-sim-frontend",
              title: "#launch-week",
              provider: "Slack",
            },
            {
              id: "external:discord-sim-general",
              title: "#community",
              provider: "Discord",
            },
          ]
          const results: Record<string, unknown> = {}

          for (const connector of connectors) {
            await page.evaluate(async (threadID) => {
              await window.__dittoSimulator!.seedConnectorThread(threadID, 60)
              await window.__dittoSimulator!.resetConnectorMessages(threadID)
              await window.__dittoSimulator!.openThread(threadID)
            }, connector.id)
            await page
              .locator('[data-testid="connector-chat"]')
              .waitFor({ state: "visible", timeout: 45_000 })
            await page
              .locator('.shell-header[data-mobile-thread-layout="connector"]')
              .waitFor({ state: "visible", timeout: 45_000 })

            // Require the first 50 provider rows and stable history before
            // parking. Cold-open following can otherwise swallow the move.
            await page.evaluate(async () => {
              const deadline = performance.now() + 15_000
              let previous = ""
              let stableSince = performance.now()
              let last: unknown
              while (performance.now() < deadline) {
                const scroll = document.querySelector<HTMLElement>(
                  ".connector-chat-scroll"
                )
                if (scroll) {
                  const geometry = {
                    rows: scroll.querySelectorAll("[data-message-id]").length,
                    providerRows: scroll.querySelectorAll(
                      '[data-message-id^="plat-seed-"]'
                    ).length,
                    height: scroll.scrollHeight,
                    viewport: scroll.clientHeight,
                    max: scroll.scrollHeight - scroll.clientHeight,
                  }
                  last = geometry
                  const signature = JSON.stringify(geometry)
                  if (signature !== previous) {
                    previous = signature
                    stableSince = performance.now()
                  }
                  if (
                    geometry.providerRows >= 50 &&
                    geometry.max > geometry.viewport &&
                    performance.now() - stableSince >= 300
                  )
                    return
                }
                await new Promise<void>((resolve) =>
                  requestAnimationFrame(() => resolve())
                )
              }
              throw new Error(
                `Connector history did not settle: ${JSON.stringify(last)}`
              )
            })
            // Frame evidence from before the park through the open drawer, so
            // a movement failure says which frame moved and why.
            await startConnectorScrollRecorder(page)
            await page.locator(CONNECTOR_FIELD).evaluate((field) => {
              ;(field as HTMLTextAreaElement).focus({ preventScroll: true })
            })
            await parkConnectorReader(page, 0.5)
            await markConnectorScrollRecorder(page, "parked")

            const metrics = await page.evaluate(
              async ({ title, main }) => {
                const header = document.querySelector<HTMLElement>(
                  '.shell-header[data-mobile-thread-layout="connector"]'
                )
                const back = header?.querySelector<HTMLElement>(
                  '.studio-back[aria-label^="Back to "][aria-label$=" chats"]'
                )
                const appMenu = header?.querySelector<HTMLElement>(
                  '.studio-header-leading button[aria-label="Open app menu"]'
                )
                // The chat's name is its details button; the space is chosen
                // in the app menu, not the bar.
                const details =
                  header?.querySelector<HTMLElement>(".header-title-pill")
                const notifications = header?.querySelector<HTMLElement>(
                  ".card-indicator-toggle"
                )
                const identity = header?.querySelector<HTMLElement>(
                  ".header-connector-identity"
                )
                const heading = header?.querySelector<HTMLElement>(
                  "[data-header-page-title]"
                )
                const innerHeader = document.querySelector<HTMLElement>(
                  ".connector-chat-header"
                )
                const scroll = document.querySelector<HTMLElement>(
                  ".connector-chat-scroll"
                )
                const composer = document.querySelector<HTMLTextAreaElement>(
                  ".connector-composer-field"
                )
                if (
                  !header ||
                  !appMenu ||
                  back ||
                  !details ||
                  header.querySelector(".workspace-context") ||
                  !notifications ||
                  !heading ||
                  !scroll ||
                  !composer
                ) {
                  throw new Error("mobile connector header is incomplete")
                }

                const controls = [appMenu, details, notifications]
                const controlRects = controls.map((control) => {
                  const box = control.getBoundingClientRect()
                  return {
                    left: box.left,
                    right: box.right,
                    top: box.top,
                    bottom: box.bottom,
                    width: box.width,
                    height: box.height,
                  }
                })
                const visibleMatchingTitles = Array.from(
                  document.querySelectorAll<HTMLElement>(
                    'h1, h2, [role="heading"]'
                  )
                ).filter((element) => {
                  const style = getComputedStyle(element)
                  const box = element.getBoundingClientRect()
                  return (
                    element.textContent?.trim() === title &&
                    style.display !== "none" &&
                    style.visibility !== "hidden" &&
                    style.clip !== "rect(0px, 0px, 0px, 0px)" &&
                    box.width > 0 &&
                    box.height > 0
                  )
                }).length

                composer.focus({ preventScroll: true })
                // Read actual placement instead of trusting the assignment.
                await new Promise<void>((resolve) =>
                  requestAnimationFrame(() =>
                    requestAnimationFrame(() => resolve())
                  )
                )
                const maxScroll = scroll.scrollHeight - scroll.clientHeight
                return {
                  sameMain: document.querySelector("#main-content") === main,
                  title: heading.textContent?.trim(),
                  hasConnectorIdentity: !!identity,
                  detailsNamesChat:
                    details
                      .getAttribute("aria-label")
                      ?.startsWith(`${title},`) === true &&
                    heading.contains(details),
                  detailsCenterOffset: Math.abs(
                    details.getBoundingClientRect().left +
                      details.getBoundingClientRect().width / 2 -
                      (header.getBoundingClientRect().left +
                        header.getBoundingClientRect().width / 2)
                  ),
                  detailsShouldBeCentered: window.innerWidth >= 1024,
                  visibleMatchingTitles,
                  hasInnerHeader: !!innerHeader,
                  controlsInsideViewport: controlRects.every(
                    (box) =>
                      box.left >= 0 &&
                      box.top >= 0 &&
                      box.right <= window.innerWidth &&
                      box.bottom <= window.innerHeight
                  ),
                  controlsMeetTouchTarget: controlRects.every(
                    (box) => box.width >= 44 && box.height >= 44
                  ),
                  composerFocused: document.activeElement === composer,
                  scrollTop: scroll.scrollTop,
                  maxScroll,
                  historyRows:
                    scroll.querySelectorAll("[data-message-id]").length,
                  providerRows: scroll.querySelectorAll(
                    '[data-message-id^="plat-seed-"]'
                  ).length,
                  historyFraction: scroll.scrollTop / maxScroll,
                }
              },
              { ...connector, main: mainContent }
            )

            if (!metrics.sameMain) {
              throw new Error(`${connector.provider} remounted #main-content`)
            }
            if (
              metrics.title !== connector.title ||
              metrics.hasConnectorIdentity
            ) {
              throw new Error(
                `${connector.provider} accessible title or simplified header is incorrect: ${JSON.stringify(metrics)}`
              )
            }
            if (metrics.visibleMatchingTitles !== 1 || metrics.hasInnerHeader) {
              throw new Error(
                `${connector.provider} rendered duplicate mobile headers: ${JSON.stringify(metrics)}`
              )
            }
            if (
              !metrics.controlsInsideViewport ||
              !metrics.controlsMeetTouchTarget ||
              !metrics.detailsNamesChat ||
              (metrics.detailsShouldBeCentered &&
                metrics.detailsCenterOffset > 1) ||
              !metrics.composerFocused
            ) {
              throw new Error(
                `${connector.provider} clipped a control or composer: ${JSON.stringify(metrics)}`
              )
            }

            if (
              metrics.providerRows < 50 ||
              !Number.isFinite(metrics.historyFraction) ||
              metrics.historyFraction < 0.35 ||
              metrics.historyFraction > 0.65 ||
              metrics.scrollTop <= 2 ||
              metrics.maxScroll - metrics.scrollTop <= 48
            ) {
              const trace = await stopConnectorScrollRecorder(page)
              throw new Error(
                `${connector.provider} reader was not parked in history: ${JSON.stringify({ ...metrics, trace })}`
              )
            }

            // Chat details, opened from the chat's name, covers a phone's
            // screen and must leave the history behind it where it was.
            // Tablets have room for it beside the chat: the narrower history
            // rewraps, so scrollTop must change to keep the same row in place.
            const besideChat = viewport.id === "tablet"
            const scrollBeforeMemory = Number(metrics.scrollTop)
            await markConnectorScrollRecorder(page, "click")
            await page.locator(".shell-header .header-title-pill").click()
            await page
              .locator(
                '.shell-header .header-context-drawer[data-active="true"]'
              )
              .waitFor({ state: "visible", timeout: 15_000 })
            const scrollDuringMemory = await page
              .locator(".connector-chat-scroll")
              .evaluate((element) => element.scrollTop)
            await markConnectorScrollRecorder(page, "drawer-visible")
            if (
              !besideChat &&
              Math.abs(scrollDuringMemory - scrollBeforeMemory) > 2
            ) {
              // Evidence only: let the drawer finish opening so the record
              // shows whether the move continued. The verdict is already fixed.
              await page.waitForTimeout(400)
              const trace = await stopConnectorScrollRecorder(page)
              throw new Error(
                `${connector.provider} Chat details drawer moved connector history: ${JSON.stringify({ before: metrics, during: scrollDuringMemory, trace })}`
              )
            }
            // The same 2px limit, held over every painted frame from the click
            // until the drawer's clearance has actually resized the scroller.
            const clearanceSeen = await waitForConnectorDrawerClearance(page)
            const trace = await stopConnectorScrollRecorder(page)
            const clickMark = trace?.marks.find(
              (mark) => mark.label === "click"
            )
            const afterClick = (trace?.changedFrames ?? []).filter(
              (frame) => !clickMark || frame.t >= clickMark.t
            )
            const readingBefore = trace?.changedFrames.findLast(
              (frame) =>
                frame.reading !== null && (!clickMark || frame.t <= clickMark.t)
            )?.reading
            if (besideChat && typeof readingBefore !== "number") {
              throw new Error(
                `${connector.provider} had no row to follow: ${JSON.stringify(trace)}`
              )
            }
            const movedFrames = afterClick.filter((frame) =>
              besideChat
                ? frame.reading === null ||
                  Math.abs(frame.reading - readingBefore!) > 2
                : Math.abs(frame.top - scrollBeforeMemory) > 2
            )
            // No verdict without coverage: a drawer whose clearance never
            // painted, or a truncated record, did not observe the resize.
            if (!trace || !clearanceSeen || trace.truncated) {
              throw new Error(
                `${connector.provider} Chat details drawer frames did not cover its clearance: ${JSON.stringify({ before: metrics, during: scrollDuringMemory, clearanceSeen, trace })}`
              )
            }
            if (movedFrames.length > 0) {
              throw new Error(
                `${connector.provider} Chat details drawer moved connector history after opening: ${JSON.stringify({ before: metrics, during: scrollDuringMemory, clearanceSeen, trace })}`
              )
            }
            await page.keyboard.press("Escape")
            results[connector.provider] = {
              ...metrics,
              during: scrollDuringMemory,
              clearanceSeen,
              trace: trace && {
                frames: trace.frameCount,
                topRange: trace.topRange,
                scrolls: trace.scrolls.length,
                gestures: trace.gestures.map((gesture) => gesture.type),
                resizes: trace.resizes.length,
                marks: trace.marks,
              },
            }
          }

          if (viewport.id === "mobile") {
            try {
              await page.setViewportSize({ width: 320, height: 568 })
              await page.waitForTimeout(200)
              results.narrowHeader = await page
                .locator(".shell-header")
                .evaluate((header) => {
                  const selectors = [
                    '.studio-header-leading button[aria-label="Open app menu"]',
                    ".header-title-pill",
                    ".card-indicator-toggle",
                  ]
                  const bounds = selectors.map((selector) => {
                    const control = header.querySelector<HTMLElement>(selector)
                    if (!control)
                      throw new Error(
                        `Missing narrow header control: ${selector}`
                      )
                    return control.getBoundingClientRect()
                  })
                  const title = header.querySelector<HTMLElement>(
                    ".studio-header-title"
                  )
                  if (!title || title.getBoundingClientRect().width < 32)
                    throw new Error("320px header hides the chat title")
                  if (
                    (title.scrollWidth > title.clientWidth + 1 &&
                      getComputedStyle(title).textOverflow !== "ellipsis") ||
                    bounds.some(
                      (box, index) =>
                        box.width < 44 ||
                        box.height < 44 ||
                        box.left < 0 ||
                        box.right > innerWidth ||
                        (index > 0 && box.left < bounds[index - 1].right - 1)
                    )
                  ) {
                    throw new Error(
                      `320px header clips a control or the chat title: ${JSON.stringify(
                        {
                          bounds: bounds.map((box) => ({
                            left: box.left,
                            right: box.right,
                            width: box.width,
                            height: box.height,
                          })),
                          title: {
                            width: title.clientWidth,
                            scrollWidth: title.scrollWidth,
                          },
                        }
                      )}`
                    )
                  }
                  return {
                    controls: bounds.length,
                    titleWidth: title.clientWidth,
                    titleScrollWidth: title.scrollWidth,
                  }
                })
            } finally {
              await page.setViewportSize({
                width: viewport.width,
                height: viewport.height,
              })
            }
          }

          await page
            .getByRole("button", { name: "Open app menu", exact: true })
            .click()
          await page
            .getByRole("dialog", { name: "App menu", exact: true })
            .waitFor({ state: "visible", timeout: 45_000 })
          if (
            (await page.locator('[data-main-surface="chat-contact"]').count()) >
            0
          ) {
            throw new Error(
              "mobile connector menu opened the retired agent contact surface"
            )
          }

          return results
        },
      },
      {
        id: "v2-desktop-header-search-preserves-reading",
        run: async () => {
          if (viewport.id !== "desktop") {
            return { skipped: "desktop inline header search" }
          }
          return verifyHeaderSearchPreservesReading(page, {
            checkLeftEdge: true,
          })
        },
      },
      {
        id: "v2-mobile-header-search-preserves-reading",
        run: async () => {
          if (viewport.id === "desktop") {
            return { skipped: "mobile and tablet inline header search" }
          }
          const sizes =
            viewport.id === "mobile"
              ? [
                  { width: 390, height: 844 },
                  { width: 320, height: 844 },
                ]
              : [{ width: viewport.width, height: viewport.height }]
          const metrics: Record<string, unknown> = {}
          try {
            for (const size of sizes) {
              await page.setViewportSize(size)
              await page.waitForTimeout(200)
              metrics[`${size.width}px`] =
                await verifyHeaderSearchPreservesReading(page, {
                  triggerViaAppMenu: true,
                })
            }
            // Exercise the app's VisualViewport resize handling deterministically.
            // This does not claim a physical-device keyboard was tested.
            if (viewport.id === "mobile") {
              const viewportState = await page.evaluateHandle(() => {
                const viewport = window.visualViewport
                if (!viewport) throw new Error("VisualViewport is unavailable")
                const descriptor = Object.getOwnPropertyDescriptor(
                  viewport,
                  "height"
                )
                Object.defineProperty(viewport, "height", {
                  configurable: true,
                  get: () => 380,
                })
                viewport.dispatchEvent(new Event("resize"))
                return { viewport, descriptor }
              })
              try {
                await page.waitForTimeout(200)
                metrics["320px-short-visual-viewport"] =
                  await verifyHeaderSearchPreservesReading(page, {
                    query: "a",
                    triggerViaAppMenu: true,
                  })
              } finally {
                await page.evaluate(({ viewport, descriptor }) => {
                  if (descriptor)
                    Object.defineProperty(viewport, "height", descriptor)
                  else
                    delete (viewport as unknown as { height?: number }).height
                  viewport.dispatchEvent(new Event("resize"))
                }, viewportState)
                await viewportState.dispose()
              }
            }
          } finally {
            await page.setViewportSize({
              width: viewport.width,
              height: viewport.height,
            })
          }
          return metrics
        },
      },
      {
        id: "v2-mobile-sidebar-search-navigates-from-header",
        run: async () => {
          if (viewport.id === "desktop") {
            return { skipped: "mobile and tablet sidebar search entry" }
          }
          await page.evaluate(() => window.__dittoSimulator!.openNewChat())
          const header = page.locator(".shell-header")
          const isStudio = (await page.locator(".studio-shell").count()) > 0
          await page
            .getByRole("button", { name: "Open app menu", exact: true })
            .waitFor({ state: "visible", timeout: 15_000 })
          const main = await page.locator("#main-content").elementHandle()
          const headerNode = await header.elementHandle()
          if (!main || !headerNode)
            throw new Error("sidebar search shell is missing")
          try {
            await page
              .getByRole("button", { name: "Open app menu", exact: true })
              .click()
            const sidebar = page.getByRole("dialog", { name: "App menu" })
            await sidebar.waitFor({ state: "visible", timeout: 15_000 })
            await sidebar
              .getByRole("button", {
                name: isStudio ? "Search" : "Search Ditto",
                exact: true,
              })
              .click()
            await sidebar.waitFor({ state: "hidden", timeout: 15_000 })
            const search = header.locator(".quick-search.is-header")
            const input = search.getByRole("combobox", {
              name: "Search Ditto",
              exact: true,
            })
            await input.waitFor({ state: "visible", timeout: 15_000 })
            await page.waitForFunction(
              () =>
                document.activeElement?.getAttribute("aria-label") ===
                "Search Ditto",
              undefined,
              { timeout: 15_000 }
            )
            if (
              await page
                .getByRole("dialog", { name: "Quick search", exact: true })
                .count()
            )
              throw new Error("sidebar Search still opens a modal")
            await input.fill("Models")
            const result = search.locator("#quick-search-settings-models")
            await result.waitFor({ state: "visible", timeout: 15_000 })
            await result.click()
            // The simulator navigates Solid surfaces without mirroring their
            // state into the browser pathname. Assert the rendered destination.
            await page
              .locator('.settings-surface-scroll[data-settings-tab="models"]')
              .waitFor({ state: "visible", timeout: 15_000 })
            await search.waitFor({ state: "hidden", timeout: 15_000 })
            // Studio restores the menu entry point that owns mobile Search.
            await header
              .getByRole("button", {
                name: isStudio ? "Open app menu" : "Search Ditto",
                exact: true,
              })
              .waitFor({ state: "visible", timeout: 15_000 })
            const sameShell = await page.evaluate(
              ({ main, header }) =>
                document.querySelector("#main-content") === main &&
                document.querySelector(".shell-header") === header,
              { main, header: headerNode }
            )
            if (!sameShell)
              throw new Error(
                "sidebar search result navigation replaced shell nodes"
              )
            return { sameShell, destination: "settings/models" }
          } finally {
            await main.dispose()
            await headerNode.dispose()
          }
        },
      },
      {
        id: "v2-desktop-attached-header-and-composer-drawers",
        run: async () => {
          if (viewport.id !== "desktop") {
            return { skipped: "desktop attached-drawer geometry" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only attached drawers" }
          }

          await page.evaluate(() => window.__dittoSetChatScrollTop?.(24))
          const beforeHeaderDrawer = await readScroll(page)

          // Notifications open as the same full-height column as Chat details,
          // and the chat makes room beside it.
          await page.locator(".shell-header .card-indicator-toggle").click()
          await page
            .locator(
              '.shell-header[data-header-drawer-layout="notifications-docked"]'
            )
            .waitFor({ state: "attached", timeout: 15_000 })
          await page
            .locator('.header-notifications-drawer[data-active="true"]')
            .waitFor({ state: "visible", timeout: 15_000 })
          await page.waitForFunction(() => {
            const main = document.querySelector("#main-content")
            const panel = document.querySelector(".header-notifications-drawer")
            if (!main || !panel) return false
            const mainBox = main.getBoundingClientRect()
            const panelBox = panel.getBoundingClientRect()
            return (
              Math.abs(mainBox.right - panelBox.left) <= 1 &&
              Math.abs(panelBox.right - innerWidth) <= 1 &&
              panelBox.top === 0 &&
              Math.abs(panelBox.bottom - innerHeight) <= 1
            )
          })

          const duringHeaderDrawer = await readScroll(page)
          // Messages wrap again in the narrower chat, so the reader's place is
          // the message they were on, not the scroll offset.
          assertAnchorPreserved(beforeHeaderDrawer, duringHeaderDrawer, 2)
          await page.keyboard.press("Escape")
          await page
            .locator('.shell-header[data-header-drawer-layout="idle"]')
            .waitFor({ state: "attached", timeout: 15_000 })

          await page
            .locator(".messages-scroll-view")
            .dispatchEvent("wheel", { deltaY: 120 })
          // Jump to latest is an overlay on the feed (DITTO-2108), not a
          // composer deck panel.
          await page
            .locator('.messages-container [data-testid="chat-jump-to-latest"]')
            .click()
          const textarea = page.getByTestId("chat-composer-textarea")
          await textarea.fill("Drawer regression")
          await page
            .locator('.composer-context-deck[data-layout="context"]')
            .waitFor({ state: "attached", timeout: 15_000 })
          await page.waitForFunction(
            () => {
              const reading = window.__dittoReadChatScroll?.()
              return (
                !!reading &&
                !("error" in reading) &&
                reading.distanceFromBottom <= 2
              )
            },
            undefined,
            { timeout: 15_000 }
          )
          const beforeComposerDrawer = await readScroll(page)

          const modelTrigger = page.locator(
            ".composer-context-panel .composer-model-chip"
          )
          await modelTrigger.click()
          await page
            .locator(
              '.composer-context-deck[data-layout="model"] .composer-model-drawer-panel[data-active="true"]'
            )
            .waitFor({ state: "visible", timeout: 15_000 })
          await page.waitForFunction(() => {
            const form = document.querySelector(".composer-form-body")
            const deck = form?.querySelector(".composer-context-deck")
            if (!form || !deck) return false
            const formBox = form.getBoundingClientRect()
            const deckBox = deck.getBoundingClientRect()
            return Math.abs(deckBox.bottom - formBox.top - 6) <= 1
          })

          const composerMetrics = await page.evaluate(() => {
            const form = document.querySelector(".composer-form-body")
            const deck = form?.querySelector(".composer-context-deck")
            const drawer = deck?.querySelector(".composer-model-drawer-panel")
            const context = deck?.querySelector(".composer-context-panel")
            if (!form || !deck || !drawer || !context) {
              throw new Error("composer model drawer is incomplete")
            }
            const formBox = form.getBoundingClientRect()
            const deckBox = deck.getBoundingClientRect()
            const formStyle = getComputedStyle(form)
            const deckStyle = getComputedStyle(deck)
            return {
              formWidth: formBox.width,
              deckWidth: deckBox.width,
              deckHeight: deckBox.height,
              seamOverlap: deckBox.bottom - formBox.top,
              deckTopRadius: deckStyle.borderTopLeftRadius,
              deckBottomBorder: Number.parseFloat(deckStyle.borderBottomWidth),
              formTopRadius: formStyle.borderTopLeftRadius,
              sameBackground:
                formStyle.backgroundColor === deckStyle.backgroundColor,
              drawerOwnedByComposer: form.contains(drawer),
              contextStillActive:
                context.getAttribute("data-active") === "true",
              // The deck no longer holds a Jump to latest to exclude.
              deckJumps: deck.querySelectorAll(
                '[data-testid="chat-jump-to-latest"]'
              ).length,
              portaledModelMenus: document.querySelectorAll(
                ".composer-context-menu"
              ).length,
            }
          })

          if (
            Math.abs(composerMetrics.formWidth - composerMetrics.deckWidth) >
              1 ||
            Math.abs(composerMetrics.seamOverlap - 6) > 1 ||
            composerMetrics.deckHeight <= 60
          ) {
            throw new Error("model drawer did not grow from the composer pill")
          }
          if (
            composerMetrics.deckTopRadius !== "28px" ||
            composerMetrics.deckBottomBorder !== 0 ||
            composerMetrics.formTopRadius !== "0px" ||
            !composerMetrics.sameBackground
          ) {
            throw new Error("model drawer and composer do not read as one card")
          }
          if (
            !composerMetrics.drawerOwnedByComposer ||
            !composerMetrics.contextStillActive ||
            composerMetrics.portaledModelMenus !== 0 ||
            composerMetrics.deckJumps !== 0
          ) {
            throw new Error(
              "Model drawer ownership is wrong, or Jump to latest is in the deck"
            )
          }

          const duringComposerDrawer = await readScroll(page)
          assertScrollTopStable(beforeComposerDrawer, duringComposerDrawer, 2)
          await page.keyboard.press("Escape")
          await page
            .locator('.composer-context-deck[data-layout="context"]')
            .waitFor({ state: "attached", timeout: 15_000 })
          await textarea.fill("")

          return {
            composer: `${composerMetrics.formWidth}×drawer ${composerMetrics.deckHeight}`,
            composerSeam: composerMetrics.seamOverlap,
            headerScrollDelta: Math.abs(
              duringHeaderDrawer.scrollTop - beforeHeaderDrawer.scrollTop
            ),
            composerScrollDelta: Math.abs(
              duringComposerDrawer.scrollTop - beforeComposerDrawer.scrollTop
            ),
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
        run: async () => autoPageAndCheckAnchor(page, false),
      },
      {
        id: "pagination-load-older-under-day-divider",
        run: async () => {
          await sendMessage(page, "A message from today")
          await waitForStreamParagraph(page)
          await page.waitForTimeout(500)
          return autoPageAndCheckAnchor(page, true)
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
            .getByRole("button", { name: "Open app menu", exact: true })
            .waitFor({ state: "visible", timeout: 45_000 })

          const mainContent = await page
            .locator("#main-content")
            .elementHandle()
          // Ditto home keeps a draft beneath the revealed app menu. Probe the
          // retained composer rather than a duplicate row.
          const stageResearch = page
            .locator(".shell-stage")
            .getByTestId("chat-composer-textarea")
          await stageResearch.waitFor({ state: "visible" })
          await stageResearch.fill("Keep this draft through sidebar reveal")
          const directoryRow = await stageResearch.elementHandle()
          if (!mainContent || !directoryRow) {
            throw new Error("V2 shell identity nodes are missing")
          }

          // Keep the wordmark and close action aligned in the compact Studio
          // sidebar header at mobile widths.
          const assertHeaderGeometry = () =>
            page.evaluate(() => {
              const header = document.querySelector<HTMLElement>(
                "#mobile-sidebar .studio-brand-row"
              )
              const title = header?.querySelector<HTMLElement>(".studio-brand")
              if (!header || !title)
                throw new Error("Sidebar header is missing")
              const headerBox = header.getBoundingClientRect()
              const titleBox = title.getBoundingClientRect()
              const actions = ["Close app menu"].map((label) => {
                const button = header.querySelector<HTMLButtonElement>(
                  `button[aria-label="${label}"]`
                )
                if (!button) throw new Error(`Missing sidebar action: ${label}`)
                const box = button.getBoundingClientRect()
                const style = getComputedStyle(button)
                if (style.display === "none" || style.visibility === "hidden")
                  throw new Error(`Hidden sidebar action: ${label}`)
                return {
                  label,
                  left: box.left,
                  right: box.right,
                  top: box.top,
                  bottom: box.bottom,
                  width: box.width,
                  height: box.height,
                }
              })
              const metrics = {
                viewportWidth: innerWidth,
                headerLeft: headerBox.left,
                headerWidth: headerBox.width,
                headerHeight: headerBox.height,
                titleRight: titleBox.right,
                actions,
              }
              const sidebarBox = document
                .querySelector<HTMLElement>("#mobile-sidebar")!
                .getBoundingClientRect()
              if (
                headerBox.left < sidebarBox.left - 1 ||
                headerBox.right > sidebarBox.right + 1
              )
                throw new Error(
                  `Sidebar header escapes app menu: ${JSON.stringify(metrics)}`
                )
              if (
                titleBox.left < headerBox.left - 1 ||
                titleBox.right > actions[0].left + 1
              )
                throw new Error(
                  `Sidebar title overlaps its actions: ${JSON.stringify(metrics)}`
                )
              for (const [index, action] of actions.entries()) {
                if (
                  Math.abs(action.width - 44) > 1 ||
                  Math.abs(action.height - 44) > 1
                )
                  throw new Error(
                    `Sidebar action is not 44px: ${JSON.stringify(metrics)}`
                  )
                if (Math.abs(action.top - actions[0].top) > 1)
                  throw new Error(
                    `Sidebar controls wrapped into multiple rows: ${JSON.stringify(metrics)}`
                  )
                if (
                  action.left < headerBox.left - 1 ||
                  action.right > headerBox.right + 1 ||
                  action.top < headerBox.top - 1 ||
                  action.bottom > headerBox.bottom + 1
                )
                  throw new Error(
                    `Sidebar action escapes header bounds: ${JSON.stringify(metrics)}`
                  )
                if (index > 0 && action.left < actions[index - 1].right - 1)
                  throw new Error(
                    `Sidebar actions overlap or are out of order: ${JSON.stringify(metrics)}`
                  )
              }
              return metrics
            })

          const trigger = page.getByRole("button", {
            name: "Open app menu",
            exact: true,
          })
          if (
            (await page
              .locator(".studio-header-leading")
              .getByRole("button")
              .count()) !== 2
          ) {
            throw new Error(
              "Pending Main draft lost separate app-menu and Back controls"
            )
          }
          await trigger.click()
          await page
            .getByRole("dialog", {
              name: "App menu",
            })
            .waitFor({ state: "visible", timeout: 45_000 })
          await page.waitForTimeout(300)
          const header = await assertHeaderGeometry()

          const openState = await page.evaluate((main) => {
            const shell = document.querySelector<HTMLElement>(".product-shell")
            const stage = document.querySelector<HTMLElement>(".shell-stage")
            const sidebar =
              document.querySelector<HTMLElement>("#mobile-sidebar")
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
              viewportHeight: window.innerHeight,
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
          if (Math.abs(openState.stageLeft) > 2) {
            throw new Error(
              `mobile drawer moved the fixed app stage: ${JSON.stringify(openState)}`
            )
          }
          if (Math.abs(openState.stageWidth - openState.viewportWidth) > 2) {
            throw new Error(
              `mobile drawer changed the app stage width: ${JSON.stringify(openState)}`
            )
          }
          if (
            Math.abs(openState.stageHeight - openState.viewportHeight) > 2 ||
            Math.abs(openState.stageTop) > 2
          ) {
            throw new Error(
              `mobile drawer changed the app stage height: ${JSON.stringify(openState)}`
            )
          }
          if (
            openState.sidebarLeft !== 0 ||
            Math.abs(
              openState.sidebarWidth -
                Math.min(280, openState.viewportWidth - 48)
            ) > 2
          ) {
            throw new Error(
              `sidebar reveal geometry is outside its contract: ${JSON.stringify(openState)}`
            )
          }

          await page.getByRole("button", { name: "Close app menu" }).click()
          await page
            .getByRole("dialog", {
              name: "App menu",
            })
            .waitFor({ state: "detached", timeout: 45_000 })
          // The menu unmount timer and foreground-sheet transition intentionally
          // share a duration. Headless Chrome can defer the final transform
          // frame until after the timer callback, so wait for the rendered
          // stage to settle instead of sampling at an arbitrary 80 ms offset.
          await page.waitForFunction(
            () => {
              const stage = document.querySelector<HTMLElement>(".shell-stage")
              return stage && Math.abs(stage.getBoundingClientRect().left) <= 2
            },
            undefined,
            { timeout: 2_000 }
          )

          const closedState = await page.evaluate(
            ({ main, row }) => {
              const stage = document.querySelector<HTMLElement>(".shell-stage")
              const shell =
                document.querySelector<HTMLElement>(".product-shell")
              return {
                rowIdentity:
                  document.querySelector(
                    '.shell-stage [data-testid="chat-composer-textarea"]'
                  ) === row,
                originalRowConnected: row.isConnected,
                draft: (row as HTMLTextAreaElement).value,
                stageDirectories: stage?.querySelectorAll(
                  ".chat-contacts, .mobile-chat-directory"
                ).length,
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
            { main: mainContent, row: directoryRow }
          )

          if (
            !closedState.mainIdentity ||
            !closedState.rowIdentity ||
            !closedState.originalRowConnected ||
            closedState.draft !== "Keep this draft through sidebar reveal" ||
            closedState.stageDirectories !== 0 ||
            closedState.shellOpen ||
            closedState.stageHidden ||
            closedState.stageInert ||
            Math.abs(closedState.stageLeft) > 2
          ) {
            throw new Error(
              `sidebar close did not restore the same stage: ${JSON.stringify(closedState)}`
            )
          }
          if (closedState.focusedLabel !== "Open app menu") {
            throw new Error(
              `sidebar close did not restore trigger focus: ${JSON.stringify(closedState)}`
            )
          }

          const headerMatrix = []
          if (viewport.id === "mobile") {
            // Include the smallest phone, the regular phone and both sides of
            // the reveal-width cap, while staying below the desktop breakpoint.
            try {
              for (const width of [320, 390, 768, 867, 1023]) {
                await page.setViewportSize({ width, height: viewport.height })
                await trigger.click()
                await page
                  .getByRole("dialog", { name: "App menu" })
                  .waitFor({ state: "visible" })
                headerMatrix.push(await assertHeaderGeometry())
                await page
                  .getByRole("button", { name: "Close app menu" })
                  .click()
                await page
                  .getByRole("dialog", { name: "App menu" })
                  .waitFor({ state: "detached" })
              }
            } finally {
              await page.setViewportSize({
                width: viewport.width,
                height: viewport.height,
              })
            }
          }

          return { openState, closedState, header, headerMatrix }
        },
      },
      {
        id: "v2-mobile-sidebar-chat-list-scrolls",
        run: async () => {
          if (viewport.id === "desktop") {
            return { skipped: "mobile and tablet Studio chat list" }
          }
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only Studio chat list" }
          }

          await openMobileAppMenu(page)
          const menu = page.getByRole("dialog", {
            name: "App menu",
            exact: true,
          })
          const sidebar = menu.locator(".studio-sidebar-scroll")
          await sidebar.waitFor({ state: "visible", timeout: 15_000 })
          // The drawer lists agents now (DITTO-1753); the long agents list is
          // the content that must scroll inside the drawer's one owner.
          const recent = sidebar.getByRole("list", {
            name: "Agents",
            exact: true,
          })
          await recent.waitFor({ state: "visible", timeout: 15_000 })
          const lastChat = recent.locator(".bot-row__open").last()
          await lastChat.waitFor({ state: "visible", timeout: 15_000 })
          await lastChat.scrollIntoViewIfNeeded()
          await lastChat.focus()
          const mainContent = await page
            .locator("#main-content")
            .elementHandle()
          if (!mainContent) throw new Error("V2 main content is missing")
          const metrics = await page.evaluate((main) => {
            const sidebar = document.querySelector<HTMLElement>(
              "#mobile-sidebar .studio-sidebar-scroll"
            )
            const chats = sidebar?.querySelector<HTMLElement>(
              'ul[aria-label="Agents"]'
            )
            const rows = chats?.querySelectorAll<HTMLElement>(".bot-row__open")
            const last = rows?.item((rows.length ?? 0) - 1) ?? null
            const stage = document.querySelector<HTMLElement>(".shell-stage")
            if (!sidebar || !chats || !last || !stage) {
              throw new Error(
                "mobile Studio chat-list scroll nodes are missing"
              )
            }
            const sidebarRect = sidebar.getBoundingClientRect()
            const chatsRect = chats.getBoundingClientRect()
            const lastRect = last.getBoundingClientRect()
            const availableBottom = main.getBoundingClientRect().bottom
            return {
              mainIdentity: document.querySelector("#main-content") === main,
              stageInert: stage.inert,
              scrollTop: sidebar.scrollTop,
              clientHeight: sidebar.clientHeight,
              scrollHeight: sidebar.scrollHeight,
              sidebarBottom: sidebarRect.bottom,
              availableBottom,
              recentGroupBottom: chatsRect.bottom,
              lastRowTop: lastRect.top,
              lastRowBottom: lastRect.bottom,
              lastRowFocused: document.activeElement === last,
              lastRowVisible:
                lastRect.top >= sidebarRect.top - 1 &&
                lastRect.bottom <= sidebarRect.bottom + 1,
            }
          }, mainContent)

          if (
            !metrics.mainIdentity ||
            !metrics.stageInert ||
            metrics.scrollHeight <= metrics.clientHeight ||
            metrics.scrollTop <= 0 ||
            metrics.sidebarBottom > metrics.availableBottom + 1 ||
            metrics.recentGroupBottom > metrics.availableBottom + 1 ||
            !metrics.lastRowFocused ||
            !metrics.lastRowVisible
          ) {
            throw new Error(
              `mobile Studio chat list did not keep one usable scroll owner: ${JSON.stringify(metrics)}`
            )
          }

          if (
            !(await mainContent.evaluate(
              (node) =>
                node.isConnected &&
                node === document.querySelector("#main-content")
            ))
          )
            throw new Error("Returning to Chats contacts replaced main content")

          await page
            .getByRole("button", { name: "Close app menu", exact: true })
            .click()
          await page
            .getByRole("dialog", { name: "App menu", exact: true })
            .waitFor({ state: "detached", timeout: 15_000 })

          return metrics
        },
      },
      {
        // Replaces `sidebar-open-mid-scroll`. That scenario asserted the chat
        // anchor survived opening the right-hand pane over the thread — a pane
        // V2 does not have. The control it drove (`openFilesPreview()` with no
        // arguments) wrote to a signal with no readers left, so the action under
        // test never happened and the assertion passed vacuously.
        //
        // The V2 property is leave-and-return: Folders replaces the whole main
        // surface and unmounts the transcript, so what has to survive is the
        // reader's *position*, restored onto a freshly mounted feed. Driven
        // through primary navigation, how a reader leaves and
        // comes back — not through a thread re-open, which is an explicit "take
        // me to the newest message" (see the surface-return-*-scrolls-to-bottom
        // scenarios, which pin that separate contract).
        id: "surface-return-resumes-reading-position",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only primary dock" }
          }
          const before = await setScrollFraction(page, 0.45)
          await navigateChatSurfaceRoundTrip(page, "away")
          await page.waitForFunction(
            () => !document.querySelector(".messages-scroll-view"),
            undefined,
            { timeout: 45_000 }
          )
          await page.waitForTimeout(400)
          await navigateChatSurfaceRoundTrip(page, "return")
          await page.locator('[data-message-id="sim-long-40"]').waitFor({
            state: "attached",
            timeout: 45_000,
          })
          await page.waitForTimeout(1_000)
          const after = await readScroll(page)

          // The regression this replaces the vacuous scenario with: the fresh
          // mount's bottom latch used to win, dumping the reader at the newest
          // message every time they glanced at another surface.
          if (after.wasAtBottom) {
            throw new Error(
              `returned pinned to bottom instead of resuming (${before.fractionFromTop.toFixed(3)} -> ${after.fractionFromTop.toFixed(3)})`
            )
          }
          if (!before.anchor || !after.anchor) {
            throw new Error("no message anchor to compare across the return")
          }
          if (before.anchor.messageId !== after.anchor.messageId) {
            throw new Error(
              `returned on a different message (${before.anchor.messageId} -> ${after.anchor.messageId})`
            )
          }
          assertAnchorPreserved(before, after)
          return {
            beforeTop: before.scrollTop,
            afterTop: after.scrollTop,
            beforeFraction: before.fractionFromTop,
            afterFraction: after.fractionFromTop,
            anchor: after.anchor.messageId,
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
        // Replaces `sidebar-open-while-streaming`, vacuous for the same reason
        // as its sibling above. The streaming variant is still worth asserting
        // in V2: the tokens landing while the reader is away are exactly what
        // makes a fresh mount want to pin to the bottom, so returning mid-stream
        // is the harder half of leave-and-return.
        id: "surface-return-while-streaming-resumes-reading-position",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only primary dock" }
          }
          await sendMessage(page, `surface-return-stream ${viewport.id}`)
          await page.waitForTimeout(500)
          const before = await setScrollFraction(page, 0.35)
          await traceScrollState(
            page,
            `${viewport.id}/surface-return-while-streaming: before`,
            { before }
          )
          await navigateChatSurfaceRoundTrip(page, "away")
          await page.waitForFunction(
            () => !document.querySelector(".messages-scroll-view"),
            undefined,
            { timeout: 45_000 }
          )
          await page.waitForTimeout(400)
          await navigateChatSurfaceRoundTrip(page, "return")
          await page.locator('[data-message-id="sim-long-40"]').waitFor({
            state: "attached",
            timeout: 45_000,
          })
          await page.waitForTimeout(1_200)
          await traceScrollState(
            page,
            `${viewport.id}/surface-return-while-streaming: after return`
          )
          const after = await readScroll(page)

          if (after.wasAtBottom) {
            throw new Error(
              `returned pinned to bottom instead of resuming (${before.fractionFromTop.toFixed(3)} -> ${after.fractionFromTop.toFixed(3)})`
            )
          }
          if (!before.anchor || !after.anchor) {
            throw new Error("no message anchor to compare across the return")
          }
          if (before.anchor.messageId !== after.anchor.messageId) {
            throw new Error(
              `returned on a different message (${before.anchor.messageId} -> ${after.anchor.messageId})`
            )
          }
          assertAnchorPreserved(before, after)
          return {
            beforeTop: before.scrollTop,
            afterTop: after.scrollTop,
            beforeFraction: before.fractionFromTop,
            afterFraction: after.fractionFromTop,
            anchor: after.anchor.messageId,
          }
        },
      },
      {
        id: "composer-stop-and-queue-retains-draft",
        prepare: async () => {
          await page.addInitScript(() => {
            localStorage.setItem(
              "ditto-simulator-endpoint-overrides",
              JSON.stringify([
                {
                  matcher: "/prompt/stop",
                  override: { status: 204, method: "POST" },
                },
              ])
            )
          })
        },
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only composer control geometry" }
          }
          const leakedApiRequests: string[] = []
          page.on("request", (request) => {
            if (new URL(request.url()).pathname.startsWith("/api/")) {
              leakedApiRequests.push(`${request.method()} ${request.url()}`)
            }
          })
          // Keep the existing simulator reply in flight through the layout and
          // Stop assertions; use the real composer send/cancel handlers.
          await page.evaluate(() => {
            window.__dittoSimulatorStreamConfig = {
              paragraphs: 12,
              chunkMs: 90,
            }
          })
          await sendMessage(page, `stop-and-send ${viewport.id}`)
          const stop = page.getByRole("button", {
            name: "Stop generation",
            exact: true,
          })
          const send = page.getByRole("button", {
            name: "Send message",
            exact: true,
          })
          const composer = page.getByTestId("chat-composer-textarea")
          await stop.waitFor({ state: "visible", timeout: 15_000 })
          if ((await stop.count()) !== 1 || (await send.count()) !== 0) {
            throw new Error("empty streaming composer must expose one Stop")
          }
          if (
            (await page.getByTestId("composer-interrupt-cue").count()) !== 0
          ) {
            throw new Error("empty streaming composer must not show Interrupt")
          }
          const stopMetrics = await composer.evaluate((element) => {
            const form = element.closest(".composer-form-body")
            const stopButton = form?.querySelector(
              'button[aria-label="Stop generation"]'
            )
            if (!form || !stopButton) {
              throw new Error("empty streaming Stop control is missing")
            }
            const rect = (node: Element) => {
              const box = node.getBoundingClientRect()
              return {
                left: box.left,
                right: box.right,
                top: box.top,
                bottom: box.bottom,
                width: box.width,
                height: box.height,
              }
            }
            return {
              input: rect(element),
              stop: rect(stopButton),
              form: rect(form),
            }
          })

          const draft = `Keep this follow-up draft on ${viewport.id}`
          await composer.fill(draft)
          await send.waitFor({ state: "visible", timeout: 10_000 })
          await stop.waitFor({ state: "hidden", timeout: 10_000 })
          if ((await stop.count()) !== 0 || (await send.count()) !== 1) {
            throw new Error(
              "busy draft must expose a single Send button (no separate Stop)"
            )
          }
          const sendText = (await send.innerText()).trim()
          if (sendText.length > 0) {
            throw new Error(
              `busy send control must be icon-only (got "${sendText}")`
            )
          }

          const metrics = await composer.evaluate((element) => {
            const form = element.closest(".composer-form-body")
            const sendButton = form?.querySelector(
              'button[aria-label="Send message"]'
            )
            if (!form || !sendButton) {
              throw new Error("composer send control is missing")
            }
            const rect = (node: Element) => {
              const box = node.getBoundingClientRect()
              return {
                left: box.left,
                right: box.right,
                top: box.top,
                bottom: box.bottom,
                width: box.width,
                height: box.height,
              }
            }
            return {
              input: rect(element),
              queue: rect(sendButton),
              form: rect(form),
              viewportWidth: window.innerWidth,
              viewportHeight: window.innerHeight,
              documentWidth: document.documentElement.scrollWidth,
            }
          })
          const combinedMetrics = { ...metrics, stop: stopMetrics.stop }
          const details = JSON.stringify(combinedMetrics)
          for (const [name, box] of Object.entries({
            stop: stopMetrics.stop,
            queue: metrics.queue,
          })) {
            if (box.width < 43.5 || box.height < 43.5) {
              throw new Error(
                `${name} target is smaller than 44×44: ${details}`
              )
            }
          }
          const boxes = [metrics.input, metrics.queue]
          for (let i = 0; i < boxes.length; i += 1) {
            const box = boxes[i]
            if (
              box.left < -1 ||
              box.right > metrics.viewportWidth + 1 ||
              box.top < -1 ||
              box.bottom > metrics.viewportHeight + 1 ||
              box.left < metrics.form.left - 1 ||
              box.right > metrics.form.right + 1
            ) {
              throw new Error(`composer input/control is clipped: ${details}`)
            }
            for (const other of boxes.slice(i + 1)) {
              const overlapWidth =
                Math.min(box.right, other.right) -
                Math.max(box.left, other.left)
              const overlapHeight =
                Math.min(box.bottom, other.bottom) -
                Math.max(box.top, other.top)
              if (overlapWidth > 1 && overlapHeight > 1) {
                throw new Error(`composer input/controls overlap: ${details}`)
              }
            }
          }
          if (metrics.documentWidth > metrics.viewportWidth + 1) {
            throw new Error(`composer caused horizontal overflow: ${details}`)
          }

          await composer.fill("")
          await stop.waitFor({ state: "visible", timeout: 10_000 })
          if (await stop.isDisabled()) {
            throw new Error("Stop became disabled after clearing draft")
          }
          await stop.click()
          await stop.waitFor({ state: "hidden", timeout: 10_000 })
          // Let cancellation and one already-scheduled stream chunk settle.
          await page.waitForTimeout(150)
          if (leakedApiRequests.length > 0) {
            throw new Error(
              `simulator leaked backend requests: ${leakedApiRequests.join(", ")}`
            )
          }
          return {
            ...combinedMetrics,
            singleActionButton: true,
            visibleSendControlHasNoQueueLabel: true,
            leakedApiRequests,
          }
        },
      },
      {
        id: "send-while-focused-scrolls-prompt-into-view",
        // Regression: the slide-up-on-send scroll was suppressed whenever the
        // composer held focus — which is every keyboard send, since the
        // textarea keeps focus through Enter. A mid-history reader who sent a
        // prompt stayed parked in history while the response streamed out of
        // view below. Local sends must always bring the just-sent prompt into
        // view (remote-* streams keep the old keep-steady behavior).
        run: async () => {
          const before = await setScrollFraction(page, 0.25)
          const textarea = page.getByTestId("chat-composer-textarea")
          await textarea.waitFor({ state: "visible", timeout: 45_000 })
          await dismissBlockingOverlays(page)
          await textarea.click()
          await textarea.fill(`send-scroll ${viewport.id}`)
          // Keyboard send: composer keeps focus — the exact suppressed path.
          await textarea.press("Enter")
          await page.waitForTimeout(1_400)
          const after = await readScroll(page)
          if (after.scrollTop - before.scrollTop < 150) {
            throw new Error(
              `expected send to scroll the prompt into view, scrollTop ${before.scrollTop.toFixed(1)} -> ${after.scrollTop.toFixed(1)}`
            )
          }
          const promptVisible = await page.evaluate(() => {
            const view = document.querySelector(".messages-scroll-view")
            if (!view) return false
            const rows = view.querySelectorAll("[data-message-id]")
            let lastUser: Element | null = null
            rows.forEach((row) => {
              if (row.querySelector(".items-end")) lastUser = row
            })
            if (!lastUser) return false
            const rowRect = (lastUser as Element).getBoundingClientRect()
            const viewRect = view.getBoundingClientRect()
            return (
              rowRect.bottom > viewRect.top && rowRect.top < viewRect.bottom
            )
          })
          if (!promptVisible) {
            throw new Error("sent prompt is not visible after send")
          }
          return {
            beforeTop: before.scrollTop,
            afterTop: after.scrollTop,
            fractionFromTop: after.fractionFromTop,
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
        id: "mobile-studio-recent-chat-scrolls-to-bottom",
        run: async () => {
          if (viewport.id === "desktop") {
            return {
              skipped:
                "mobile Studio recent-chat list is not present on desktop",
            }
          }
          // Start in a different chat so selecting the recent row below
          // exercises a real thread switch, not a same-ID reselection.
          await page.evaluate(() =>
            window.__dittoSimulator!.openThread("sim-images-gallery")
          )
          await page
            .locator('[data-message-id="sim-image-gallery-8"]')
            .waitFor({ state: "attached" })
          await setScrollFraction(page, 0.35)
          const isShell =
            (await page.locator('[data-app-shell="v2"]').count()) > 0
          if (isShell) {
            await navigateMobilePrimary(page, "Library")
          } else {
            await page.locator('button[aria-label="Open menu"]').last().click()
            await page.getByRole("button", { name: "Memories" }).click()
          }
          await page.waitForFunction(
            () => !document.querySelector(".messages-scroll-view"),
            undefined,
            { timeout: 45_000 }
          )
          if (isShell) {
            await openMobileAppMenu(page)
            const menu = page.getByRole("dialog", {
              name: "App menu",
              exact: true,
            })
            // The Launch agent's history replaces the old flat Recents list.
            const recent = await openStudioAgentHistory(menu, "Launch")
            const launchChat = recent.locator(
              'button[data-chat-thread-id="sim-history-long"]'
            )
            await launchChat.waitFor({ state: "visible", timeout: 15_000 })
            await launchChat.click()
            await page
              .getByRole("dialog", { name: "App menu", exact: true })
              .waitFor({ state: "detached", timeout: 15_000 })
          } else {
            await page.locator('button[aria-label="Open menu"]').last().click()
            const launchChat = page
              .getByRole("button", { name: /^Launch/ })
              .last()
            await launchChat.waitFor({ state: "visible", timeout: 15_000 })
            await launchChat.click()
          }
          await page.locator('[data-message-id="sim-long-40"]').waitFor({
            state: "attached",
            timeout: 45_000,
          })
          await page.waitForTimeout(800)
          const after = await readScroll(page)
          if (!after.wasAtBottom && after.fractionFromTop < 0.85) {
            throw new Error(
              `expected bottom after selecting a mobile recent chat, got fraction ${after.fractionFromTop.toFixed(3)}`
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
        // The newest turn arrives before the older ones. It must open where
        // it will stay, not at the top of a feed that is about to fill.
        id: "long-chat-opens-in-place",
        run: async () => {
          // History has to take a round trip for the turns to arrive apart.
          const url = new URL(
            process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
          )
          url.search = "?simWire=1&simLatency=70"
          await page.goto(url.href)
          await page.waitForFunction(() => !!window.__dittoSimulator)
          await page.waitForTimeout(1500)
          const bottoms = await page.evaluate(
            () =>
              new Promise<number[]>((resolve) => {
                const seen: number[] = []
                const started = performance.now()
                const sample = () => {
                  const newest = [
                    ...document.querySelectorAll(".message-pair"),
                  ].findLast((turn) =>
                    turn.textContent?.includes("Follow-up 40")
                  )
                  if (newest) {
                    seen.push(Math.round(newest.getBoundingClientRect().bottom))
                  }
                  if (performance.now() - started < 3000) {
                    requestAnimationFrame(sample)
                  } else resolve(seen)
                }
                window.__dittoSimulator!.openThread("sim-history-long")
                sample()
              })
          )
          const settled = bottoms.at(-1)
          if (settled === undefined) throw new Error("newest turn never drawn")
          const furthest = Math.max(
            ...bottoms.map((bottom) => Math.abs(bottom - settled))
          )
          if (furthest > 8) {
            throw new Error(`newest turn moved ${furthest}px while opening`)
          }
          return { frames: bottoms.length, furthest }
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
            name: /^Details\b/i,
          })
          const approvalInsideActivity = await applyButton.evaluate(
            (button) => !!button.closest('[data-chat-card="activity"]')
          )
          if (approvalInsideActivity) {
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
            detailsPresent: (await activityToggle.count()) > 0,
            activityExpanded:
              (await activityToggle.count()) > 0
                ? (await activityToggle.getAttribute("aria-expanded")) ===
                  "true"
                : null,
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
            name: /^Don't save$/i,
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
          // The last action stays inside the card, on the same line when it
          // fits and wrapped when it doesn't.
          const overflowRight =
            layout.dismissButton.right - layout.approvalCard.right
          if (overflowRight > 1) {
            throw new Error(
              `workflow Don't save action overflowed its approval card by ${overflowRight.toFixed(1)}px`
            )
          }
          const overflowLeft =
            layout.approvalCard.left - layout.createButton.left
          if (overflowLeft > 1) {
            throw new Error(
              `workflow Create action overflowed its approval card by ${overflowLeft.toFixed(1)}px`
            )
          }
          return layout
        },
      },
      {
        id: "generated-image-lazy-load-preserves-reader-without-native-anchoring",
        run: async () => {
          const imageURL = /\/slow-portrait\.svg\?variant=generated-image-qa$/
          let releaseImage!: () => void
          const heldImage = new Promise<void>((resolve) => {
            releaseImage = resolve
          })
          let markRequested!: () => void
          const requestedImage = new Promise<void>((resolve) => {
            markRequested = resolve
          })
          await page.route(imageURL, async (route) => {
            markRequested()
            await heldImage
            // Cleanup can release an already-aborted route after a failed assertion.
            await route.continue().catch(() => undefined)
          })
          try {
            await page.evaluate(() => {
              window.__dittoSimulator!.openThread("sim-generated-image-qa")
            })
            const imageRow = page.locator(
              '[data-message-id="sim-generated-image-qa-1"]'
            )
            await imageRow
              .waitFor({ state: "attached", timeout: 10_000 })
              .catch(async (error) => {
                const state = await page.evaluate(() => ({
                  rows: Array.from(
                    document.querySelectorAll<HTMLElement>(
                      ".message-pair[data-message-id]"
                    )
                  ).map((row) => row.dataset.messageId),
                  images: Array.from(document.querySelectorAll("img")).map(
                    (image) => ({ alt: image.alt, src: image.src })
                  ),
                }))
                throw new Error(
                  `generated image row did not mount: ${JSON.stringify(state)}; ${String(error)}`
                )
              })
            const image = imageRow.getByAltText("Generated memory map sketch")
            await image.scrollIntoViewIfNeeded()
            let requestTimeout: ReturnType<typeof setTimeout> | undefined
            try {
              await Promise.race([
                requestedImage,
                new Promise<void>((_, reject) => {
                  requestTimeout = setTimeout(
                    () => reject(new Error("image request timed out")),
                    15_000
                  )
                }),
              ])
            } catch (error) {
              const state = await image.evaluate((element) => ({
                src: (element as HTMLImageElement).src,
                complete: (element as HTMLImageElement).complete,
                naturalWidth: (element as HTMLImageElement).naturalWidth,
              }))
              throw new Error(
                `generated image request was not intercepted: ${JSON.stringify(state)}; ${String(error)}`
              )
            } finally {
              clearTimeout(requestTimeout)
            }
            if (
              await image.evaluate(
                (element) => (element as HTMLImageElement).naturalWidth > 0
              )
            ) {
              throw new Error(
                "generated image loaded before the delayed response was released"
              )
            }

            const anchorId = "sim-generated-image-reader-4"
            await page.evaluate((id) => {
              const container = document.querySelector<HTMLElement>(
                ".messages-scroll-view"
              )
              const row = document.querySelector<HTMLElement>(
                `.message-pair[data-message-id="${id}"]`
              )
              if (!container || !row) throw new Error("missing reader anchor")
              container.style.overflowAnchor = "none"
              container.scrollTop +=
                row.getBoundingClientRect().top -
                container.getBoundingClientRect().top -
                80
            }, anchorId)
            await page.evaluate(
              () =>
                new Promise<void>((resolve) =>
                  requestAnimationFrame(() =>
                    requestAnimationFrame(() => resolve())
                  )
                )
            )
            const before = await readScroll(page)
            if (
              before.wasAtBottom ||
              before.wasAtTop ||
              before.maxScroll < 300
            ) {
              throw new Error(
                `reader was not mid-history: ${JSON.stringify(before)}`
              )
            }
            const offset = () =>
              page
                .locator(`[data-message-id="${anchorId}"]`)
                .evaluate((row) => {
                  const container = row.closest(".messages-scroll-view")!
                  return (
                    row.getBoundingClientRect().top -
                    container.getBoundingClientRect().top
                  )
                })
            const beforeOffset = await offset()

            releaseImage()
            await page.waitForFunction(() => {
              const image = document.querySelector<HTMLImageElement>(
                'img[alt="Generated memory map sketch"]'
              )
              return !!image?.complete && image.naturalWidth > 0
            })
            await page.evaluate(
              () =>
                new Promise<void>((resolve) =>
                  requestAnimationFrame(() =>
                    requestAnimationFrame(() => resolve())
                  )
                )
            )
            const afterOffset = await offset()
            if (Math.abs(afterOffset - beforeOffset) > 8) {
              throw new Error(
                `generated image moved reader anchor ${anchorId} by ${(afterOffset - beforeOffset).toFixed(1)}px without native anchoring; before=${JSON.stringify(before)}; after=${JSON.stringify(await readScroll(page))}`
              )
            }
            return {
              beforeOffset,
              afterOffset,
              scrollTop: (await readScroll(page)).scrollTop,
            }
          } finally {
            releaseImage()
            await page.unroute(imageURL)
          }
        },
      },
      {
        id: "cold-load-error-retry-recovers",
        // Fail the FIRST conversation fetch. Persisted endpoint overrides
        // (simulatorOverrides.ts) hydrate from localStorage inside the mock
        // fetch layer before the first request resolves, so the override is
        // already active during the app's cold load. Sticky (no `times`) so
        // Solid Query's automatic retry also fails and the query settles into
        // its error state instead of silently recovering.
        prepare: async () => {
          await page.addInitScript(() => {
            // The init script reruns on every navigation. Once the scenario
            // has healed the endpoint, a reload must not reinstall the 500.
            if (sessionStorage.getItem("ditto-cold-load-healed")) return
            localStorage.setItem(
              "ditto-simulator-endpoint-overrides",
              JSON.stringify([
                {
                  matcher: "/conversations?",
                  override: {
                    status: 500,
                    method: "GET",
                    body: { error: "injected simulator cold-load failure" },
                  },
                },
              ])
            )

            // Remount probe, active from before the app boots: once
            // #main-content mounts, any removal of it means the app shell
            // remounted (a descendant suspended the app-wide Suspense
            // boundary) — the regression this scenario guards against. It must
            // observe the initial pending -> error transition too, not just
            // retry -> success, so it cannot wait until the error state is
            // visible. Observing `document` works before <html> exists.
            const probe: NonNullable<Window["__dittoColdLoadProbe"]> = {
              mainContentRemovals: 0,
            }
            window.__dittoColdLoadProbe = probe
            new MutationObserver((mutations) => {
              for (const mutation of mutations) {
                for (const node of mutation.removedNodes) {
                  if (
                    node.nodeType === Node.ELEMENT_NODE &&
                    ((node as Element).id === "main-content" ||
                      !!(node as Element).querySelector?.("#main-content"))
                  ) {
                    probe.mainContentRemovals += 1
                  }
                }
              }
            }).observe(document, { childList: true, subtree: true })
          })
        },
        skipLongThread: true,
        run: async () => {
          await page.evaluate(() => window.__dittoSimulator!.openMainThread())

          const errorHeading = page.getByText("Couldn't load this conversation")
          await errorHeading.waitFor({ state: "visible", timeout: 45_000 })

          const atError = await page.evaluate(() => {
            const probe = window.__dittoColdLoadProbe
            if (probe) {
              probe.mainContentAtError = document.getElementById("main-content")
            }

            return {
              hasProbe: !!probe,
              hasMainContent: !!probe?.mainContentAtError,
              bootRemovals: probe?.mainContentRemovals ?? -1,
              renderedMessages:
                document.querySelectorAll("[data-message-id]").length,
            }
          })
          if (!atError.hasProbe) {
            throw new Error(
              "cold-load probe missing (prepare init script did not run)"
            )
          }
          if (!atError.hasMainContent) {
            throw new Error("#main-content missing while error state visible")
          }
          if (atError.bootRemovals !== 0) {
            throw new Error(
              `#main-content removed ${atError.bootRemovals} time(s) during boot -> error transition`
            )
          }
          if (atError.renderedMessages > 0) {
            throw new Error(
              `error state rendered alongside ${atError.renderedMessages} message(s)`
            )
          }

          const retry = page
            .locator("#main-content")
            .getByRole("button", { name: "Try again" })
          const originalRetry = await retry.elementHandle()
          await retry.press("Enter")
          await originalRetry.waitForElementState("hidden", { timeout: 45_000 })
          await retry.waitFor({ state: "visible", timeout: 45_000 })
          await page.waitForTimeout(600)
          if (
            !(await retry.evaluate(
              (button) => button === document.activeElement
            ))
          ) {
            throw new Error("Keyboard retry lost focus after another failure")
          }

          await page.evaluate(() => {
            // Heal the endpoint so the retry succeeds.
            window.__dittoSimulator!.clearEndpointOverrides()
            localStorage.removeItem("ditto-simulator-endpoint-overrides")
            sessionStorage.setItem("ditto-cold-load-healed", "1")
          })
          await retry.press("Enter")

          await page.locator('[data-message-id="sim-main-1"]').waitFor({
            state: "attached",
            timeout: 45_000,
          })
          await errorHeading.waitFor({ state: "detached", timeout: 45_000 })
          await page.waitForTimeout(600)

          const after = await page.evaluate(() => ({
            mainFocused:
              document.activeElement ===
              document.getElementById("main-content"),
            sameMainContentElement:
              window.__dittoColdLoadProbe!.mainContentAtError ===
              document.getElementById("main-content"),
            mainContentRemovals:
              window.__dittoColdLoadProbe!.mainContentRemovals,
            renderedMessages:
              document.querySelectorAll("[data-message-id]").length,
          }))
          if (!after.sameMainContentElement || after.mainContentRemovals > 0) {
            throw new Error(
              `#main-content remounted across error -> retry -> success (removals=${after.mainContentRemovals}, sameElement=${after.sameMainContentElement})`
            )
          }
          if (!after.mainFocused) {
            throw new Error("Keyboard retry lost focus after loading messages")
          }
          if (after.renderedMessages === 0) {
            throw new Error("no messages rendered after retry succeeded")
          }

          const scroll = await readScroll(page)
          if (
            !scroll.wasAtBottom &&
            scroll.maxScroll > 300 &&
            scroll.fractionFromTop < 0.85
          ) {
            throw new Error(
              `expected bottom after recovery, got fraction ${scroll.fractionFromTop.toFixed(3)}`
            )
          }
          return {
            renderedMessages: after.renderedMessages,
            mainContentRemovals: after.mainContentRemovals,
            fractionFromTop: scroll.fractionFromTop,
            wasAtBottom: scroll.wasAtBottom,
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
      {
        // Switching back to a thread whose feed is already cached must paint
        // at the bottom on its FIRST frame. Regression: the feed-ready latch
        // reset on the key change but never re-armed (message count and
        // loading state were unchanged between two cached threads), so the
        // ready scroll never fired and the thread sat at scrollTop 0 until
        // something else nudged it — the "top then jump to bottom" flash.
        //
        // The feed is column-reverse now: native scrollTop is 0 AT the latest
        // message and negative above it, so "scrollTop < 50" no longer means
        // "at the top". Each painted frame is measured as distance from the
        // latest message instead, and every frame must be at the bottom (the
        // old check only refused frames near the top).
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
                  fromLatest: number
                  maxScroll: number
                  rows: number
                }>
              >((resolve) => {
                const out: Array<{
                  frame: number
                  scrollTop: number
                  fromLatest: number
                  maxScroll: number
                  rows: number
                }> = []
                const read = (frame: number) => {
                  const el = document.querySelector(
                    ".messages-scroll-view"
                  ) as HTMLElement | null
                  const maxScroll = el
                    ? Math.max(0, el.scrollHeight - el.clientHeight)
                    : 0
                  out.push({
                    frame,
                    scrollTop: el?.scrollTop ?? -1,
                    fromLatest: el
                      ? Math.min(maxScroll, Math.max(0, -el.scrollTop))
                      : -1,
                    maxScroll,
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
          const awayFrames = samples.filter(
            (s) =>
              s.frame > 0 &&
              s.rows > 0 &&
              s.maxScroll > 100 &&
              s.fromLatest > 50
          )
          if (
            !samples.some((s) => s.frame > 0 && s.rows > 0 && s.maxScroll > 100)
          )
            throw new Error(
              `no painted frame showed the cached thread: ${JSON.stringify(samples.slice(0, 3))}`
            )
          if (awayFrames.length > 0) {
            throw new Error(
              `cached thread switch painted away from the latest message on frame(s) ${awayFrames
                .map((s) => s.frame)
                .join(",")}: ${JSON.stringify(awayFrames[0])}`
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
        /**
         * A reader part-way up a connected chat keeps their place.
         *
         * Three separate triggers, measured separately because they behaved
         * differently before the fix: a REMOUNT (leaving the surface and
         * coming back) and a CACHE RESET both dragged the reader to the newest
         * message, and a SCROLL RESET WITH NO USER INPUT — browser/OS scroll
         * restoration, or a content-height collapse — left them stranded at
         * the top of the transcript for every subsequent frame, because this
         * scroller had no reset guard and its pin flag came straight off the
         * raw scroll event.
         */
        id: "v2-connector-history-reader-keeps-position",
        run: async () => {
          const SCROLLER = ".connector-chat-scroll"
          const TELEGRAM = "external:telegram-sim-1"
          const openConnector = async () => {
            await page.evaluate(
              (id) => window.__dittoSimulator!.openThread(id),
              TELEGRAM
            )
            await page
              .locator(SCROLLER)
              .waitFor({ state: "attached", timeout: 45_000 })
            await page.waitForTimeout(1200)
          }
          const readConnector = () =>
            page.evaluate((sel) => {
              const el = document.querySelector(sel) as HTMLElement | null
              if (!el) return null
              const max = Math.max(0, el.scrollHeight - el.clientHeight)
              const rows = el.querySelectorAll("[data-message-id]")
              const viewportTop = el.getBoundingClientRect().top
              let firstVisible: string | null = null
              const tops: Record<string, number> = {}
              for (const row of rows) {
                // Older private exchanges are not loaded again on return, so
                // the place is judged by the conversation's own messages.
                if (row.closest('[data-testid="connector-private-pair"]'))
                  continue
                const id = row.getAttribute("data-message-id")
                if (!id) continue
                const rect = row.getBoundingClientRect()
                tops[id] = Math.round(rect.top - viewportTop)
                if (!firstVisible && rect.bottom > viewportTop + 1)
                  firstVisible = id
              }
              return {
                scrollTop: Math.round(el.scrollTop),
                maxScroll: Math.round(max),
                fraction:
                  max > 0 ? Number((el.scrollTop / max).toFixed(3)) : null,
                rows: rows.length,
                firstVisible,
                tops,
              }
            }, SCROLLER)
          const park = async () =>
            page.evaluate((sel) => {
              const el = document.querySelector(sel) as HTMLElement
              el.scrollTop = Math.round(
                (el.scrollHeight - el.clientHeight) * 0.35
              )
              el.dispatchEvent(new Event("scroll"))
            }, SCROLLER)

          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only connector surface" }
          }
          await openConnector()
          for (let i = 0; i < 3; i += 1) {
            const scroller = page.locator(SCROLLER)
            await scroller.hover()
            await page.mouse.wheel(0, -100_000)
            await page.waitForTimeout(700)
          }
          await park()
          await page.waitForTimeout(400)
          const reading = await readConnector()
          if (
            !reading ||
            !reading.firstVisible ||
            (reading.maxScroll ?? 0) < 200
          ) {
            return { skipped: "connector transcript too short to read history" }
          }
          const anchorRow = reading.firstVisible

          // The message being read must be where it was on screen. `before` is
          // read after each park: a reopened chat holds fewer private rows,
          // so the same fraction is a different message.
          const expectSamePlace = (
            label: string,
            before: Awaited<ReturnType<typeof readConnector>>,
            after: Awaited<ReturnType<typeof readConnector>>
          ) => {
            if (!before?.firstVisible)
              throw new Error(`${label}: no message was being read`)
            if (!after) throw new Error(`${label}: connector scroller missing`)
            const row = before.firstVisible
            const from = before.tops[row]
            const to = after.tops[row]
            if (to === undefined || Math.abs(to - from) > 4) {
              throw new Error(
                `${label}: ${row} moved from ${from}px to ${to}px, now reading ${after.firstVisible} (fraction ${after.fraction})`
              )
            }
          }

          // 1. Remount: leave the surface and come back.
          await page.evaluate(() => window.__dittoSimulator!.openThread("main"))
          await page.waitForTimeout(1000)
          await openConnector()
          const afterRemount = await readConnector()
          expectSamePlace("after remount", reading, afterRemount)

          // 2. Cache reset: the transcript query is cleared and repopulated.
          await park()
          await page.waitForTimeout(300)
          const beforeReset = await readConnector()
          await page.evaluate(
            (id) => window.__dittoSimulator!.resetConnectorMessages(id),
            TELEGRAM
          )
          await page.waitForTimeout(800)
          const afterReset = await readConnector()
          expectSamePlace("after cache reset", beforeReset, afterReset)

          // 3. A scroll reset the reader never asked for. The guard must put
          // them back, and they must not be stranded at the top on ANY frame.
          await park()
          await page.waitForTimeout(300)
          const beforeSilentReset = await readConnector()
          const frames = await page.evaluate(
            ({ sel, count }) =>
              new Promise<
                Array<{ scrollTop: number; maxScroll: number; rows: number }>
              >((resolve) => {
                const el = document.querySelector(sel) as HTMLElement
                const out: Array<{
                  scrollTop: number
                  maxScroll: number
                  rows: number
                }> = []
                el.scrollTop = 0
                el.dispatchEvent(new Event("scroll"))
                let frame = 0
                const tick = () => {
                  out.push({
                    scrollTop: Math.round(el.scrollTop),
                    maxScroll: Math.round(
                      Math.max(0, el.scrollHeight - el.clientHeight)
                    ),
                    rows: el.querySelectorAll("[data-message-id]").length,
                  })
                  frame += 1
                  if (frame < count) requestAnimationFrame(tick)
                  else resolve(out)
                }
                requestAnimationFrame(tick)
              }),
            { sel: SCROLLER, count: 60 }
          )
          const afterSilentReset = await readConnector()
          expectSamePlace(
            "after unconsented scroll reset",
            beforeSilentReset,
            afterSilentReset
          )
          const stranded = frames.filter(
            (f) => f.rows > 0 && f.maxScroll > 200 && f.scrollTop <= 2
          )
          if (stranded.length === frames.length) {
            throw new Error(
              `stranded at the top for all ${frames.length} frames after an unconsented scroll reset`
            )
          }
          return {
            anchorRow,
            reading,
            afterRemount,
            afterReset,
            afterSilentReset,
            strandedFrames: stranded.length,
          }
        },
      },
      {
        id: "v2-connector-programmatic-scroll-keeps-target",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only connector surface" }
          }
          await connectorResetBetweenScenarios(page)
          await openConnectorThread(page, "external:telegram-sim-1")
          const before = await page
            .locator(CONNECTOR_SCROLLER)
            .evaluate((scroller) => {
              const el = scroller as HTMLElement
              return {
                top: el.scrollTop,
                max: el.scrollHeight - el.clientHeight,
              }
            })
          if (before.max < 300 || before.max - before.top > 48) {
            throw new Error(
              `connector did not start pinned with enough history: ${JSON.stringify(before)}`
            )
          }
          await page.evaluate((sel) => {
            const scroller = document.querySelector<HTMLElement>(sel)!
            const rows = [
              ...scroller.querySelectorAll<HTMLElement>("[data-message-id]"),
            ]
            rows[Math.floor(rows.length / 2)]?.scrollIntoView({
              block: "center",
              behavior: "smooth",
            })
          }, CONNECTOR_SCROLLER)
          await page.waitForTimeout(1500)
          const after = await page
            .locator(CONNECTOR_SCROLLER)
            .evaluate((scroller) => {
              const el = scroller as HTMLElement
              const rows = [
                ...el.querySelectorAll<HTMLElement>("[data-message-id]"),
              ]
              const target = rows[Math.floor(rows.length / 2)]
              const box = target?.getBoundingClientRect()
              const viewport = el.getBoundingClientRect()
              return {
                top: el.scrollTop,
                targetVisible:
                  !!box &&
                  box.top >= viewport.top &&
                  box.bottom <= viewport.bottom,
              }
            })
          if (!after.targetVisible || before.top - after.top < 100) {
            throw new Error(
              `programmatic scroll was overridden by bottom pin: ${JSON.stringify({ before, after })}`
            )
          }
          return { before, after }
        },
      },
      {
        id: "v2-slack-image-collage-gallery",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only connector surface" }
          }
          await connectorResetBetweenScenarios(page)
          let releaseImages!: () => void
          const gate = new Promise<void>((resolve) => {
            releaseImages = resolve
          })
          const routePattern =
            /\/assets\/simulator\/slow-(wide|portrait|square)\.svg\?gallery=/
          await page.route(routePattern, async (route) => {
            await gate
            await route.continue().catch(() => undefined)
          })
          try {
            await openConnectorThread(page, "external:slack-sim-frontend")
            const collage = page.locator(".image-collage")
            try {
              await collage.waitFor({ state: "visible", timeout: 5_000 })
            } catch {
              const diagnostic = await page
                .locator(CONNECTOR_SCROLLER)
                .innerText()
              throw new Error(
                `collage missing from Slack transcript: ${diagnostic.slice(-1200)}`
              )
            }
            const before = await page.evaluate(() => {
              const collage =
                document.querySelector<HTMLElement>(".image-collage")!
              const scroller = document.querySelector<HTMLElement>(
                ".connector-chat-scroll"
              )!
              return {
                height: collage.getBoundingClientRect().height,
                tiles: collage.querySelectorAll(
                  ".connector-attachment.is-image"
                ).length,
                loaded: [
                  ...collage.querySelectorAll<HTMLImageElement>("img"),
                ].filter((img) => img.complete && img.naturalWidth > 0).length,
                distance:
                  scroller.scrollHeight -
                  scroller.scrollTop -
                  scroller.clientHeight,
              }
            })
            if (
              before.tiles !== 3 ||
              before.loaded !== 0 ||
              before.height < 180 ||
              before.distance > 48
            ) {
              throw new Error(
                `collage lacks stable unloaded footprint: ${JSON.stringify(before)}`
              )
            }
            releaseImages()
            await page.waitForFunction(
              () =>
                [
                  ...document.querySelectorAll<HTMLImageElement>(
                    ".image-collage img"
                  ),
                ].length === 3 &&
                [
                  ...document.querySelectorAll<HTMLImageElement>(
                    ".image-collage img"
                  ),
                ].every((img) => img.complete && img.naturalWidth > 0)
            )
            const after = await page.evaluate(() => {
              const collage =
                document.querySelector<HTMLElement>(".image-collage")!
              const scroller = document.querySelector<HTMLElement>(
                ".connector-chat-scroll"
              )!
              return {
                height: collage.getBoundingClientRect().height,
                distance:
                  scroller.scrollHeight -
                  scroller.scrollTop -
                  scroller.clientHeight,
              }
            })
            if (
              Math.abs(after.height - before.height) > 2 ||
              after.distance > 48
            ) {
              throw new Error(
                `collage shifted after decode: ${JSON.stringify({ before, after })}`
              )
            }
            await collage
              .locator(".connector-attachment-image-link")
              .first()
              .click()
            await page
              .locator(".media-viewer-container .image-viewer-img")
              .waitFor({ state: "visible" })
            await page.keyboard.press("ArrowRight")
            const counter = page.locator(".media-gallery-count")
            if ((await counter.textContent())?.trim() !== "2 / 3")
              throw new Error("gallery arrow key did not select image 2")
            await page.getByRole("button", { name: "Next image" }).click()
            if ((await counter.textContent())?.trim() !== "3 / 3")
              throw new Error("gallery visible control did not select image 3")
            const fullImage = await page
              .locator(".media-viewer-container .image-viewer-img")
              .evaluate((image) => ({
                width: (image as HTMLImageElement).naturalWidth,
                height: (image as HTMLImageElement).naturalHeight,
                fit: getComputedStyle(image).objectFit,
              }))
            if (
              fullImage.width < 1 ||
              fullImage.height < 1 ||
              fullImage.fit !== "contain"
            ) {
              throw new Error(
                `gallery did not show the complete image: ${JSON.stringify(fullImage)}`
              )
            }
            await page.keyboard.press("Escape")
            await openConnectorThread(page, "external:discord-sim-general")
            await openConnectorThread(page, "external:slack-sim-frontend")
            await collage.waitFor({ state: "visible" })
            const afterSwitchHeight = await collage.evaluate(
              (element) => element.getBoundingClientRect().height
            )
            if (Math.abs(afterSwitchHeight - before.height) > 2) {
              throw new Error(
                `collage resized after thread switch: ${before.height} -> ${afterSwitchHeight}`
              )
            }
            return { before, after, fullImage, afterSwitchHeight }
          } finally {
            releaseImages()
            await page.unroute(routePattern)
          }
        },
      },
      {
        id: "v2-slack-cold-image-keeps-bottom",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only connector surface" }
          }
          await connectorResetBetweenScenarios(page)
          let releaseImage!: () => void
          const imageGate = new Promise<void>((resolve) => {
            releaseImage = resolve
          })
          const imageRoute = "**/assets/simulator/slow-portrait.svg"
          await page.route(imageRoute, async (route) => {
            await imageGate
            // The scenario may fail and close its page while the request is
            // held. That cancellation is not a second test failure.
            await route.continue().catch(() => undefined)
          })
          try {
            await openConnectorThread(page, "external:slack-sim-frontend")
            const frame = page.locator(".connector-attachment.is-image").last()
            await frame.waitFor({ state: "visible" })
            const before = await page.evaluate((sel) => {
              const el = document.querySelector(sel) as HTMLElement
              const frame = [
                ...el.querySelectorAll<HTMLElement>(
                  ".connector-attachment.is-image"
                ),
              ].at(-1)!
              const image = frame.querySelector("img")
              return {
                frameHeight: frame.getBoundingClientRect().height,
                frameWidth: frame.getBoundingClientRect().width,
                columnWidth: frame.parentElement?.getBoundingClientRect().width,
                imageLoaded:
                  !!image && image.complete && image.naturalWidth > 0,
                distance: el.scrollHeight - el.scrollTop - el.clientHeight,
              }
            }, CONNECTOR_SCROLLER)
            if (
              before.frameHeight < 120 ||
              Math.abs(before.frameHeight / before.frameWidth - 0.75) > 0.02 ||
              before.imageLoaded ||
              before.distance > 48
            ) {
              throw new Error(
                `cold Slack image lacked reserved space or bottom pin: ${JSON.stringify(before)}`
              )
            }
            releaseImage()
            await page.waitForFunction(() => {
              const image = [
                ...document.querySelectorAll<HTMLImageElement>(
                  ".connector-attachment.is-image img"
                ),
              ].at(-1)
              return !!image && image.complete && image.naturalWidth > 0
            })
            const after = await page.evaluate((sel) => {
              const el = document.querySelector(sel) as HTMLElement
              const frame = [
                ...el.querySelectorAll<HTMLElement>(
                  ".connector-attachment.is-image"
                ),
              ].at(-1)!
              const image = frame.querySelector<HTMLImageElement>("img")
              return {
                frameHeight: frame.getBoundingClientRect().height,
                fit: image ? getComputedStyle(image).objectFit : null,
                imageRatio: image
                  ? image.naturalWidth / image.naturalHeight
                  : null,
                distance: el.scrollHeight - el.scrollTop - el.clientHeight,
              }
            }, CONNECTOR_SCROLLER)
            if (
              Math.abs(after.frameHeight - before.frameHeight) > 2 ||
              after.fit !== "contain" ||
              !after.imageRatio ||
              after.imageRatio >= 1 ||
              after.distance > 48
            ) {
              throw new Error(
                `Slack image decode shifted layout or lost bottom: ${JSON.stringify({ before, after })}`
              )
            }
            return { before, after }
          } finally {
            releaseImage()
            await page.unroute(imageRoute)
          }
        },
      },
      {
        /**
         * Each connected chat keeps ITS OWN reading position, and a first visit
         * lands on the newest message.
         *
         * A cached thread switch does not recreate the surface (Solid's
         * non-keyed <Match>), so the previous thread's `pinned` flag and
         * scrollTop used to be inherited: parked at the top of A, opening B
         * showed B at the top too. Two fully paged threads also share a row
         * count, so nothing keyed on the count alone ever ran for the switch.
         * Sampled after paint: a correct final position reached through a
         * visible intermediate frame still fails.
         */
        id: "v2-connector-thread-switch-isolates-reading-position",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only connector surface" }
          }
          await connectorResetBetweenScenarios(page)
          await page.evaluate(
            (id) => window.__dittoSimulator!.seedConnectorThread(id, 120),
            CONNECTOR_TELEGRAM_B
          )
          const A = CONNECTOR_TELEGRAM_A
          const B = CONNECTOR_TELEGRAM_B

          await openConnectorThread(page, A)
          const firstA = await readConnector(page)
          if (!firstA || firstA.rows === 0 || firstA.max < 200) {
            return { skipped: "connector transcript too short to scroll" }
          }
          if (!firstA.atBottom) {
            throw new Error(
              `first visit to A did not land on the newest message (top ${firstA.top}/${firstA.max})`
            )
          }
          await parkConnectorReader(page, 0)
          const parkedA = await readConnector(page)
          if (!parkedA?.first) throw new Error("could not park the reader in A")

          // First visit to B: bottom, with no painted frame at the top.
          const toB = await sampleConnectorPaints(page, 90, {
            control: "openThread",
            args: [B],
          })
          const lastToB = toB[toB.length - 1]
          if (lastToB.rows === 0 || lastToB.max - lastToB.top > 48) {
            throw new Error(
              `B's first visit did not land on the newest message: top ${lastToB.top}/${lastToB.max}, rows ${lastToB.rows} (A's position leaked)`
            )
          }
          const topFramesToB = connectorTopFrames(toB)
          if (topFramesToB.length > 0) {
            throw new Error(
              `B's first visit painted ${topFramesToB.length} frame(s) at the top before landing (first at f${topFramesToB[0].f})`
            )
          }

          // Back to A: its own place, with no painted frame at the bottom.
          await page.waitForTimeout(400)
          const toA = await sampleConnectorPaints(page, 90, {
            control: "openThread",
            args: [A],
          })
          const lastToA = toA[toA.length - 1]
          if (lastToA.first !== parkedA.first || lastToA.top > 50) {
            throw new Error(
              `returning to A did not restore its place: expected ${parkedA.first} near the top, got ${lastToA.first} at ${lastToA.top}/${lastToA.max}`
            )
          }
          const bottomFramesToA = connectorBottomFrames(toA)
          if (bottomFramesToA.length > 0) {
            throw new Error(
              `returning to A painted ${bottomFramesToA.length} frame(s) at the bottom before restoring (first at f${bottomFramesToA[0].f})`
            )
          }

          // B again: it was left at the bottom, so it opens at the bottom.
          await page.waitForTimeout(400)
          const backToB = await sampleConnectorPaints(page, 90, {
            control: "openThread",
            args: [B],
          })
          const lastBackToB = backToB[backToB.length - 1]
          if (lastBackToB.max - lastBackToB.top > 48) {
            throw new Error(
              `revisiting B (left at the bottom) opened at ${lastBackToB.top}/${lastBackToB.max}`
            )
          }
          if (connectorTopFrames(backToB).length > 0) {
            throw new Error("revisiting B painted a frame at the top first")
          }

          // Park B mid-history; A must still be at the top; B must come back
          // to the same row with no frame at the top or the bottom.
          await parkConnectorReader(page, 0.4)
          const parkedB = await readConnector(page)
          if (!parkedB?.first) throw new Error("could not park the reader in B")
          await page.waitForTimeout(300)
          await openConnectorThread(page, A)
          const aAgain = await readConnector(page)
          if (aAgain?.first !== parkedA.first || (aAgain?.top ?? 99) > 50) {
            throw new Error(
              `A lost its place after B was read: ${aAgain?.first} at ${aAgain?.top}`
            )
          }
          const bAgain = await sampleConnectorPaints(page, 90, {
            control: "openThread",
            args: [B],
          })
          const lastBAgain = bAgain[bAgain.length - 1]
          if (lastBAgain.first !== parkedB.first) {
            throw new Error(
              `B did not restore its mid-history place: expected ${parkedB.first}, got ${lastBAgain.first} at ${lastBAgain.top}/${lastBAgain.max}`
            )
          }
          const transient = [
            ...connectorTopFrames(bAgain),
            ...connectorBottomFrames(bAgain),
          ]
          if (transient.length > 0) {
            throw new Error(
              `B's restore passed through ${transient.length} transient frame(s) (first at f${transient[0].f}, top ${transient[0].top}/${transient[0].max})`
            )
          }
          await connectorResetBetweenScenarios(page)
          return {
            parkedA: parkedA.first,
            parkedB: parkedB.first,
            firstVisitB: lastToB,
            returnA: lastToA,
            restoreB: lastBAgain,
          }
        },
      },
      {
        id: "v2-connector-destination-geometry-across-providers",
        run: async () => {
          const baseUrl = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
          const qaUrl = new URL(baseUrl)
          qaUrl.searchParams.set("whatsappQA", "1")
          await page.goto(qaUrl.toString())
          await page.waitForFunction(() => !!window.__dittoSimulator)
          await leaveMobileHome(page)
          const providers = [
            ["Telegram", "external:telegram-sim-1"],
            ["Slack", "external:slack-sim-frontend"],
            ["Discord", "external:discord-sim-general"],
            ["WhatsApp", "external:whatsapp-qa-group"],
            ["Google Messages", "external:googlemessages-qa-dm"],
          ] as const
          try {
            for (const [provider, threadId] of providers) {
              await openConnectorThread(page, threadId)
              // Clear focus from the previous provider to measure the resting
              // dock with destination choices kept visible and stable.
              await page.evaluate(() =>
                (document.activeElement as HTMLElement | null)?.blur()
              )
              await page.waitForTimeout(200)
              const idleDock = await page
                .locator(".connector-composer")
                .evaluate((element) => {
                  if (
                    element.matches('[data-composer-disabled="true"]') ||
                    element.querySelector(".is-action-needed")
                  )
                    return { blankAbove: 0, disclosed: true }
                  const row = element.querySelector(".connector-composer-row")!
                  const meta = element.querySelector(
                    ".connector-composer-meta"
                  )!
                  return {
                    blankAbove:
                      row.getBoundingClientRect().top -
                      element.getBoundingClientRect().top -
                      meta.getBoundingClientRect().height,
                  }
                })
              // Desktop also includes the command card's outer inset.
              if (idleDock.blankAbove > (viewport.id === "desktop" ? 32 : 24))
                throw new Error(
                  `${provider} leaves ${idleDock.blankAbove}px of empty space above the input`
                )
              const idleTranscript = await page
                .locator(CONNECTOR_SCROLLER)
                .boundingBox()
              const idleComposerRow = await page
                .locator(".connector-composer-row")
                .boundingBox()
              const idleToggle = await page
                .getByTestId("composer-mode-thread")
                .boundingBox()
              const idleToggleVisibility = await page
                .locator(".connector-destination-shelf")
                .evaluate((element) => {
                  const style = getComputedStyle(element)
                  return {
                    opacity: Number(style.opacity),
                    visibility: style.visibility,
                  }
                })
              if (
                idleToggleVisibility.visibility !== "visible" ||
                idleToggleVisibility.opacity < 0.99
              )
                throw new Error(
                  `${provider} hid destination choices while resting: ${JSON.stringify(idleToggleVisibility)}`
                )
              await page.locator(CONNECTOR_FIELD).focus()
              await page.waitForTimeout(200)
              const transcript = page.locator(CONNECTOR_SCROLLER)
              const before = await transcript.boundingBox()
              const threadComposer = await page
                .locator(".connector-composer-row")
                .boundingBox()
              if (
                !idleTranscript ||
                !before ||
                !idleComposerRow ||
                !threadComposer ||
                !idleToggle ||
                Math.abs(before.y - idleTranscript.y) > 1 ||
                Math.abs(before.height - idleTranscript.height) > 1 ||
                Math.abs(threadComposer.y - idleComposerRow.y) > 1 ||
                Math.abs(threadComposer.height - idleComposerRow.height) > 1
              )
                throw new Error(
                  `${provider} shifted layout between resting and focused states: transcript ${JSON.stringify(idleTranscript)} -> ${JSON.stringify(before)}, composer ${JSON.stringify(idleComposerRow)} -> ${JSON.stringify(threadComposer)}`
                )
              const statusHeight = await page
                .locator(".connector-composer-meta")
                .evaluate((element) => element.getBoundingClientRect().height)
              const transcriptToInput =
                before && threadComposer
                  ? threadComposer.y - (before.y + before.height) - statusHeight
                  : Number.POSITIVE_INFINITY
              if (transcriptToInput > (viewport.id === "desktop" ? 44 : 24))
                throw new Error(
                  `${provider} leaves ${transcriptToInput}px between the transcript and input`
                )
              const toggle = await page
                .getByTestId("composer-mode-thread")
                .boundingBox()
              const hint = page
                .locator(".connector-composer-hint:visible")
                .first()
              if (toggle && (await hint.count())) {
                const hintBox = await hint.boundingBox()
                if (
                  hintBox &&
                  hintBox.x < toggle.x + toggle.width + 8 &&
                  hintBox.x + hintBox.width > toggle.x &&
                  hintBox.y < toggle.y + toggle.height &&
                  hintBox.y + hintBox.height > toggle.y
                )
                  throw new Error(
                    `${provider} read-only status overlaps destination toggle: ${JSON.stringify(hintBox)} / ${JSON.stringify(toggle)}`
                  )
              }
              const threadFrameStyle = await page
                .locator(".connector-composer-row")
                .evaluate((element) => {
                  const style = getComputedStyle(element)
                  return [
                    style.borderTopColor,
                    style.borderTopWidth,
                    style.borderTopLeftRadius,
                    style.backgroundColor,
                  ]
                })
              await page.getByTestId("composer-mode-ditto").click()
              await page
                .getByTestId("chat-composer-textarea")
                .waitFor({ state: "visible" })
              const after = await transcript.boundingBox()
              const privateComposer = await page
                .locator(".primary-compose-shell .composer-form-body")
                .boundingBox()
              const privateToggle = await page
                .getByTestId("composer-mode-thread")
                .boundingBox()
              const privateFrameStyle = await page
                .locator(".primary-compose-shell .composer-form-body")
                .evaluate((element) => {
                  const style = getComputedStyle(element)
                  return [
                    style.borderTopColor,
                    style.borderTopWidth,
                    style.borderTopLeftRadius,
                    style.backgroundColor,
                  ]
                })
              if (
                !before ||
                !after ||
                !threadComposer ||
                !privateComposer ||
                !toggle ||
                !privateToggle ||
                Math.abs(after.y - before.y) > 1 ||
                Math.abs(after.height - before.height) > 1 ||
                Math.abs(privateComposer.x - threadComposer.x) > 1 ||
                Math.abs(privateComposer.width - threadComposer.width) > 1 ||
                Math.abs(privateToggle.y - toggle.y) > 1
              )
                throw new Error(
                  `${provider} moved on private toggle: transcript ${JSON.stringify(before)} -> ${JSON.stringify(after)}, composer ${JSON.stringify(threadComposer)} -> ${JSON.stringify(privateComposer)}, toggle ${JSON.stringify(toggle)} -> ${JSON.stringify(privateToggle)}`
                )
              if (
                viewport.id === "desktop" &&
                (Math.abs(privateComposer.y - threadComposer.y) > 0.5 ||
                  Math.abs(privateComposer.height - threadComposer.height) >
                    0.5 ||
                  JSON.stringify(privateFrameStyle) !==
                    JSON.stringify(threadFrameStyle))
              )
                throw new Error(
                  `${provider} composer frame changed: ${JSON.stringify(threadComposer)} ${JSON.stringify(threadFrameStyle)} -> ${JSON.stringify(privateComposer)} ${JSON.stringify(privateFrameStyle)}`
                )
              await page.getByTestId("chat-composer-textarea").click()
              // Focus shows the context chips. Since DITTO-2108 they are an
              // overlay over the feed when no row is in flow, so wait for the
              // deck to be visible rather than for an in-flow first row.
              if (viewport.id !== "desktop")
                await page.waitForFunction(() => {
                  const form = document.querySelector(
                    ".primary-compose-shell .composer-form-body"
                  )
                  const deck = form?.querySelector<HTMLElement>(
                    ".composer-context-deck"
                  )
                  return (
                    form?.getAttribute("data-v2-composer-layout") ===
                      "context" &&
                    !!deck &&
                    getComputedStyle(deck).visibility === "visible" &&
                    deck.getBoundingClientRect().height >= 40
                  )
                })
              const focusedPrivateToggle = await page
                .getByTestId("composer-mode-thread")
                .boundingBox()
              if (
                viewport.id !== "desktop" &&
                !(await page.locator(".composer-context-panel:visible").count())
              )
                throw new Error(`${provider} focused private context is hidden`)
              if (
                viewport.id !== "desktop" &&
                toggle &&
                focusedPrivateToggle &&
                Math.abs(focusedPrivateToggle.y - toggle.y) > 0.25
              )
                throw new Error(
                  `${provider} focused private context moved toggle: ${toggle.y} -> ${focusedPrivateToggle.y}`
                )
              await page.getByTestId("composer-mode-thread").click()
              const returnedThreadTranscript = await transcript.boundingBox()
              if (
                viewport.id !== "desktop" &&
                before &&
                returnedThreadTranscript &&
                Math.abs(returnedThreadTranscript.height - before.height) > 0.25
              )
                throw new Error(
                  `${provider} returning to thread moved transcript: ${before.height} -> ${returnedThreadTranscript.height}`
                )
            }
          } finally {
            await page.goto(baseUrl)
          }
          return { providers: providers.map(([name]) => name) }
        },
      },
      {
        id: "v2-connector-destination-buttons-stay-stable-on-blur",
        run: async () => {
          await connectorResetBetweenScenarios(page)
          await openConnectorThread(page, CONNECTOR_TELEGRAM_A)

          const readGeometry = () =>
            page.evaluate(() => {
              const shelf = document.querySelector<HTMLElement>(
                ".connector-destination-shelf"
              )
              const threadBtn = document.querySelector<HTMLButtonElement>(
                '[data-testid="composer-mode-thread"]'
              )
              const dittoBtn = document.querySelector<HTMLButtonElement>(
                '[data-testid="composer-mode-ditto"]'
              )
              const transcript = document.querySelector<HTMLElement>(
                ".connector-chat-scroll"
              )
              const nativeRow = document.querySelector<HTMLElement>(
                ".connector-composer-row"
              )
              const privateRow = document.querySelector<HTMLElement>(
                ".primary-compose-shell .composer-form-body"
              )
              const composerEl =
                nativeRow && nativeRow.getBoundingClientRect().height > 0
                  ? nativeRow
                  : privateRow
              const measureButton = (btn: HTMLButtonElement | null) => {
                if (!btn) return null
                const rect = btn.getBoundingClientRect()
                const style = getComputedStyle(btn)
                const cx = rect.left + rect.width / 2
                const cy = rect.top + rect.height / 2
                const hit =
                  rect.width > 0 && rect.height > 0
                    ? document.elementFromPoint(cx, cy)
                    : null
                return {
                  text: btn.textContent?.trim() ?? "",
                  pressed: btn.getAttribute("aria-pressed"),
                  opacity: Number(style.opacity),
                  visibility: style.visibility,
                  x: rect.x,
                  y: rect.y,
                  width: rect.width,
                  height: rect.height,
                  hittable: !!hit && (hit === btn || btn.contains(hit)),
                }
              }
              const shelfStyle = shelf ? getComputedStyle(shelf) : null
              const transcriptRect = transcript?.getBoundingClientRect() ?? null
              const composerRect = composerEl?.getBoundingClientRect() ?? null
              const active = document.activeElement as HTMLElement | null
              return {
                shelf: shelfStyle
                  ? {
                      opacity: Number(shelfStyle.opacity),
                      visibility: shelfStyle.visibility,
                    }
                  : null,
                threadBtn: measureButton(threadBtn),
                dittoBtn: measureButton(dittoBtn),
                transcript: transcriptRect
                  ? {
                      y: transcriptRect.y,
                      height: transcriptRect.height,
                      bottom: transcriptRect.bottom,
                    }
                  : null,
                composer: composerRect
                  ? {
                      x: composerRect.x,
                      y: composerRect.y,
                      width: composerRect.width,
                      height: composerRect.height,
                    }
                  : null,
                focusInsideComposer: !!(
                  active &&
                  active.closest(
                    ".connector-composer, .primary-compose-shell, .connector-destination-shelf"
                  )
                ),
              }
            })

          type GeometrySnapshot = Awaited<ReturnType<typeof readGeometry>>

          const assertButtonsVisible = (
            phase: string,
            state: GeometrySnapshot
          ) => {
            if (
              !state.shelf ||
              state.shelf.visibility !== "visible" ||
              state.shelf.opacity < 0.99
            ) {
              throw new Error(
                `${phase}: destination shelf is hidden (${JSON.stringify(state.shelf)})`
              )
            }
            for (const [label, btn, expectedText] of [
              ["thread", state.threadBtn, "Reply in Telegram"],
              ["ditto", state.dittoBtn, "Ask Ditto privately"],
            ] as const) {
              if (
                !btn ||
                btn.text !== expectedText ||
                btn.visibility !== "visible" ||
                btn.opacity < 0.99 ||
                btn.width < 43.5 ||
                btn.height < 43.5 ||
                !btn.hittable
              ) {
                throw new Error(
                  `${phase}: ${label} button is not stably visible/clickable (${JSON.stringify(btn)})`
                )
              }
            }
          }

          const assertNoShift = (
            phase: string,
            before: GeometrySnapshot,
            after: GeometrySnapshot
          ) => {
            if (
              !before.transcript ||
              !after.transcript ||
              !before.composer ||
              !after.composer ||
              !before.threadBtn ||
              !after.threadBtn ||
              !before.dittoBtn ||
              !after.dittoBtn
            ) {
              throw new Error(
                `${phase}: missing geometry (${JSON.stringify({ before, after })})`
              )
            }
            const deltas = {
              transcriptY: Math.abs(after.transcript.y - before.transcript.y),
              transcriptHeight: Math.abs(
                after.transcript.height - before.transcript.height
              ),
              composerY: Math.abs(after.composer.y - before.composer.y),
              composerHeight: Math.abs(
                after.composer.height - before.composer.height
              ),
              threadBtnY: Math.abs(after.threadBtn.y - before.threadBtn.y),
              dittoBtnY: Math.abs(after.dittoBtn.y - before.dittoBtn.y),
            }
            const shifted = Object.entries(deltas).filter(([, d]) => d > 1)
            if (shifted.length > 0) {
              throw new Error(
                `${phase}: layout shifted (${JSON.stringify({ deltas, before, after })})`
              )
            }
          }

          const clickAwayOnTranscript = async () => {
            const point = await page.evaluate(() => {
              const scroller = document.querySelector<HTMLElement>(
                ".connector-chat-scroll"
              )
              if (!scroller) return null
              const rect = scroller.getBoundingClientRect()
              const interactive =
                'a, button, img, video, audio, input, textarea, [role="button"]'
              for (const yRatio of [0.15, 0.3, 0.5, 0.7, 0.85]) {
                for (const xOffset of [8, rect.width - 8, rect.width / 2]) {
                  const x = rect.left + xOffset
                  const y = rect.top + rect.height * yRatio
                  const el = document.elementFromPoint(x, y)
                  if (el && scroller.contains(el) && !el.closest(interactive)) {
                    return { x, y }
                  }
                }
              }
              return null
            })
            if (!point) {
              throw new Error(
                "Could not find a non-interactive click-away point in transcript"
              )
            }
            await page.mouse.click(point.x, point.y)
            await page.waitForTimeout(250)
          }

          // 1. Initial resting state (no focus in composer)
          await page.evaluate(() =>
            (document.activeElement as HTMLElement | null)?.blur()
          )
          await page.waitForTimeout(250)
          const resting = await readGeometry()
          if (resting.focusInsideComposer) {
            throw new Error("Resting check did not clear composer focus")
          }
          assertButtonsVisible("resting", resting)
          // Verify the transparent dock overlap above the native composer does
          // not swallow clicks meant for the bottom of the transcript.
          const overlapPassesThrough = await page.evaluate(() => {
            const composer = document.querySelector<HTMLElement>(
              ".connector-composer"
            )
            const scroller = document.querySelector<HTMLElement>(
              ".connector-chat-scroll"
            )
            if (!composer || !scroller) return false
            const cRect = composer.getBoundingClientRect()
            const sRect = scroller.getBoundingClientRect()
            const probeY = Math.min(cRect.top - 12, sRect.bottom - 12)
            const hit = document.elementFromPoint(
              cRect.left + cRect.width / 2,
              probeY
            )
            return !!hit && !hit.classList.contains("connector-composer-dock")
          })
          if (!overlapPassesThrough) {
            throw new Error(
              "Transparent connector-composer-dock overlap intercepted transcript pointer events"
            )
          }

          // 2. Focus native Telegram composer -> click away -> explicit blur
          await page.locator(CONNECTOR_FIELD).focus()
          await page.waitForTimeout(250)
          const nativeFocused = await readGeometry()
          if (!nativeFocused.focusInsideComposer) {
            throw new Error("Native composer did not receive focus")
          }
          assertButtonsVisible("native-focused", nativeFocused)
          assertNoShift("resting -> native-focused", resting, nativeFocused)

          await clickAwayOnTranscript()
          const nativeClickedAway = await readGeometry()
          if (nativeClickedAway.focusInsideComposer) {
            throw new Error("Clicking transcript did not blur native composer")
          }
          assertButtonsVisible("native-click-away", nativeClickedAway)
          assertNoShift(
            "native-focused -> click-away",
            nativeFocused,
            nativeClickedAway
          )

          await page.locator(CONNECTOR_FIELD).focus()
          await page.waitForTimeout(250)
          await page.evaluate(() =>
            (document.activeElement as HTMLElement | null)?.blur()
          )
          await page.waitForTimeout(250)
          const nativeBlurred = await readGeometry()
          assertButtonsVisible("native-blur", nativeBlurred)
          assertNoShift("native-focused -> blur", nativeFocused, nativeBlurred)

          // 3. Switch directly to "Ask Ditto privately" while blurred, focus
          //    private composer, then click away and verify no shift.
          await page.getByTestId("composer-mode-ditto").click()
          await page
            .getByTestId("chat-composer-textarea")
            .waitFor({ state: "visible" })
          await page.getByTestId("chat-composer-textarea").focus()
          await page.waitForTimeout(250)
          const privateFocused = await readGeometry()
          if (!privateFocused.focusInsideComposer) {
            throw new Error("Private composer did not receive focus")
          }
          assertButtonsVisible("private-focused", privateFocused)

          await clickAwayOnTranscript()
          const privateClickedAway = await readGeometry()
          if (privateClickedAway.focusInsideComposer) {
            throw new Error("Clicking transcript did not blur private composer")
          }
          assertButtonsVisible("private-click-away", privateClickedAway)
          assertNoShift(
            "private-focused -> click-away",
            privateFocused,
            privateClickedAway
          )
          if (
            !nativeFocused.transcript ||
            !privateClickedAway.transcript ||
            Math.abs(
              privateClickedAway.transcript.height -
                nativeFocused.transcript.height
            ) > 1
          ) {
            throw new Error(
              `Transcript height drifted across native/private click-away: ${JSON.stringify({ native: nativeFocused.transcript, private: privateClickedAway.transcript })}`
            )
          }

          // 4. Switch directly back to "Reply in Telegram" from the blurred
          //    private state and confirm the button works immediately.
          await page.getByTestId("composer-mode-thread").click()
          await page.locator(CONNECTOR_FIELD).waitFor({ state: "visible" })
          const returnedThread = await readGeometry()
          assertButtonsVisible("returned-thread", returnedThread)
          if (returnedThread.threadBtn?.pressed !== "true") {
            throw new Error(
              "Reply in Telegram button did not become selected on click"
            )
          }

          return {
            restingTranscriptHeight: resting.transcript?.height,
            nativeClickedAwayTranscriptHeight:
              nativeClickedAway.transcript?.height,
            privateClickedAwayTranscriptHeight:
              privateClickedAway.transcript?.height,
            threadBtnY: nativeClickedAway.threadBtn?.y,
            dittoBtnY: nativeClickedAway.dittoBtn?.y,
          }
        },
      },
      {
        /**
         * Background query churn must not touch the composer or the scroller.
         *
         * Every observer emission on a Solid Query makes solid-query refetch
         * the resource behind `.data`; a TRACKED read under the connector
         * <Suspense> had registered that boundary, so the next refetch swapped
         * the live surface for its skeleton and back inside one task. Nothing
         * painted and nothing was disposed — but the DOM was detached, which
         * zeroes scrollTop and blurs the focused textarea. Measured before the
         * fix: scroller 1390 → 0, activeElement → body, two swaps 2ms apart.
         */
        id: "v2-connector-private-pair-stays-inline",
        run: async () => {
          await connectorResetBetweenScenarios(page)
          await openConnectorThread(page, CONNECTOR_TELEGRAM_A)
          const native = page.locator(CONNECTOR_SCROLLER)
          await native.evaluate((element) =>
            element.setAttribute("data-inline-identity", "original")
          )
          await page.locator(CONNECTOR_FIELD).focus()
          const rows = await native.locator("[data-message-id]").count()
          const transcriptBefore = await native.boundingBox()
          const threadComposerBefore = await page
            .locator(".connector-composer-row")
            .boundingBox()
          const toggle = page.getByTestId("composer-mode-thread")
          let toggleBefore = await toggle.boundingBox()
          const assertTogglePosition = async (compact = true) => {
            const after = await toggle.boundingBox()
            if (
              !toggleBefore ||
              !after ||
              Math.abs(after.x - toggleBefore.x) > 1 ||
              Math.abs(after.y - toggleBefore.y) > 1
            )
              throw new Error(
                `Destination toggle moved when switching modes: ${JSON.stringify(toggleBefore)} -> ${JSON.stringify(after)}`
              )
            // The private Ditto composer is a card whose action line sits
            // under its field (DITTO-2180), so the toggle follows the card.
            const input = await page
              .locator(
                `${CONNECTOR_FIELD}:visible, .primary-compose-shell .composer-form-body:visible`
              )
              .boundingBox()
            if (!input || after.y < input.y + input.height)
              throw new Error(
                "Destination toggle is not below the message input"
              )
            if (
              compact &&
              after.y - (input.y + input.height) >
                (viewport.id === "desktop" ? 40 : 20)
            )
              throw new Error(
                "Destination toggle leaves an oversized input gap"
              )
          }
          await assertTogglePosition()
          await page.getByTestId("composer-mode-ditto").click()
          await page
            .getByTestId("chat-composer-textarea")
            .waitFor({ state: "visible" })
          const transcriptAfter = await native.boundingBox()
          const privateComposerAfter = await page
            .locator(".primary-compose-shell .composer-form-body")
            .boundingBox()
          if (
            !transcriptBefore ||
            !transcriptAfter ||
            Math.abs(transcriptAfter.y - transcriptBefore.y) > 1 ||
            Math.abs(transcriptAfter.height - transcriptBefore.height) > 1
          )
            throw new Error(
              `Destination toggle changed transcript geometry: ${JSON.stringify(transcriptBefore)} -> ${JSON.stringify(transcriptAfter)}`
            )
          if (
            !threadComposerBefore ||
            !privateComposerAfter ||
            Math.abs(privateComposerAfter.x - threadComposerBefore.x) > 1 ||
            Math.abs(privateComposerAfter.width - threadComposerBefore.width) >
              1
          )
            throw new Error(
              `Destination toggle changed composer rail: ${JSON.stringify(threadComposerBefore)} -> ${JSON.stringify(privateComposerAfter)}`
            )
          await assertTogglePosition()
          if (
            (await native.getAttribute("data-inline-identity")) !== "original"
          )
            throw new Error("Ditto toggle replaced connector feed")
          if ((await native.locator("[data-message-id]").count()) !== rows)
            throw new Error("Ditto toggle changed the transcript")
          // The return control is next to the composer and works even before
          // sending a private turn, without needing to find the thread header.
          if (
            (await page
              .getByTestId("composer-mode-ditto")
              .getAttribute("aria-pressed")) !== "true"
          )
            throw new Error("Ditto destination toggle is not selected")
          await page.getByTestId("composer-mode-thread").click()
          await page.locator(CONNECTOR_FIELD).waitFor({ state: "visible" })
          await assertTogglePosition()
          await page.getByTestId("composer-mode-ditto").click()
          const prompt = `inline private summary ${viewport.id}`
          await page
            .getByTestId("chat-composer-textarea")
            .fill("Context row layout check")
          await page.waitForTimeout(350)
          await assertTogglePosition()
          const contextPanel = page.locator(".composer-context-panel:visible")
          if (await contextPanel.count()) {
            if (
              await page.locator(".connector-private-context-label").isVisible()
            )
              throw new Error("Private context label covers the active chips")
            const recallChip = contextPanel.locator(".composer-recall-chip")
            if (await recallChip.count()) {
              await recallChip.click({ trial: true })
            } else {
              await page
                .getByRole("button", {
                  name: "Add context or action",
                  exact: true,
                })
                .click()
              await page
                .getByRole("menuitemcheckbox", {
                  name: "Automatic recall",
                  exact: true,
                })
                .click({ trial: true })
              await page.keyboard.press("Escape")
            }
            await contextPanel
              .locator(".composer-model-chip")
              .click({ trial: true })
            const controls = await contextPanel.locator("button:visible").all()
            const toggleBox = await toggle.boundingBox()
            for (const control of controls) {
              const box = await control.boundingBox()
              if (
                box &&
                toggleBox &&
                box.x < toggleBox.x + 100 &&
                box.y < toggleBox.y + toggleBox.height &&
                box.y + box.height > toggleBox.y
              )
                throw new Error(
                  "Context controls overlap the destination toggle"
                )
            }
          }
          await page.getByTestId("composer-mode-thread").click()
          await assertTogglePosition()
          await page.getByTestId("composer-mode-ditto").click()
          const connectorGeometry = () =>
            page.evaluate(() => {
              const root = document.querySelector<HTMLElement>(
                ".chat-feed-container.has-inline-connector"
              )!
              const scroller = root.querySelector<HTMLElement>(
                ".connector-chat-scroll"
              )!
              const region = root.querySelector<HTMLElement>(
                ".mobile-command-region:not(.is-composer-hidden)"
              )!
              return {
                feedHeight: scroller.clientHeight,
                regionTop: region.getBoundingClientRect().top,
                marginTop: getComputedStyle(region).marginTop,
                dockOverlap: getComputedStyle(root)
                  .getPropertyValue("--connector-dock-overlap")
                  .trim(),
                growth: root.style.getPropertyValue("--composer-growth"),
              }
            })
          const connectorBeforeGrowth = await connectorGeometry()
          await page
            .getByTestId("chat-composer-textarea")
            .fill(Array(16).fill("Long private draft").join("\n"))
          await page.waitForTimeout(300)
          const connectorAfterGrowth = await connectorGeometry()
          if (
            viewport.id !== "desktop" &&
            (connectorBeforeGrowth.feedHeight <= 0 ||
              connectorAfterGrowth.feedHeight !==
                connectorBeforeGrowth.feedHeight ||
              connectorAfterGrowth.regionTop >
                connectorBeforeGrowth.regionTop - 40)
          )
            throw new Error(
              `Growing private draft resized the connector transcript or failed to lift: ${JSON.stringify({ connectorBeforeGrowth, connectorAfterGrowth })}`
            )
          toggleBefore = await toggle.boundingBox()
          await assertTogglePosition(false)
          await page.getByTestId("composer-mode-thread").click()
          await page.locator(CONNECTOR_FIELD).waitFor({ state: "visible" })
          await assertTogglePosition(false)
          await page.getByTestId("composer-mode-ditto").click()
          await parkConnectorReader(page, 0.35)
          // Jump to latest is an overlay over the transcript now, not a
          // composer deck panel (DITTO-2108 stage 1): same action, new id.
          const jumpToLatest = page.locator(
            '.connector-jump-latest[data-testid="chat-jump-to-latest"]'
          )
          await jumpToLatest.waitFor({ state: "visible", timeout: 5_000 })
          // Visible is not reachable: the overlay must not sit under the
          // composer, whatever height a long draft gives it.
          const jumpHit = await jumpToLatest.evaluate((button) => {
            const box = button.getBoundingClientRect()
            const hit = document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2
            )
            const describe = (node: Element | null) =>
              node
                ? `${node.tagName.toLowerCase()}.${String(node.className).split(" ")[0]}`
                : null
            const composer = document
              .querySelector('[data-testid="chat-composer-textarea"]')
              ?.closest(".primary-compose-shell, .composer-form-body")
            return {
              reachable: !!hit && button.contains(hit),
              hit: describe(hit),
              pill: { top: box.top, bottom: box.bottom },
              composerTop: composer?.getBoundingClientRect().top ?? null,
              chatBottom:
                button.parentElement?.getBoundingClientRect().bottom ?? null,
            }
          })
          if (!jumpHit.reachable)
            throw new Error(
              `Jump to latest is covered: ${JSON.stringify(jumpHit)}`
            )
          const topsAfterJump: number[] = []
          await page.evaluate(() => {
            const el = document.querySelector<HTMLElement>(
              ".connector-chat-scroll"
            )!
            const tops: number[] = []
            ;(window as unknown as { __jumpTops: number[] }).__jumpTops = tops
            const sample = () => {
              tops.push(Math.round(el.scrollTop))
              if (tops.length < 40) requestAnimationFrame(sample)
            }
            requestAnimationFrame(sample)
          })
          await jumpToLatest.click()
          await page
            .waitForFunction(() => {
              const scroller = document.querySelector<HTMLElement>(
                ".connector-chat-scroll"
              )!
              return (
                scroller.scrollHeight -
                  scroller.scrollTop -
                  scroller.clientHeight <
                100
              )
            })
            .catch(async (error: unknown) => {
              const state = await page.evaluate(() => {
                const el = document.querySelector<HTMLElement>(
                  ".connector-chat-scroll"
                )!
                return {
                  top: el.scrollTop,
                  height: el.scrollHeight,
                  client: el.clientHeight,
                }
              })
              topsAfterJump.push(
                ...(await page.evaluate(
                  () =>
                    (window as unknown as { __jumpTops?: number[] })
                      .__jumpTops ?? []
                ))
              )
              throw new Error(
                `Jump to latest did not reach the newest message: ${JSON.stringify({ ...state, frames: topsAfterJump })} (${String(error)})`
              )
            })
          await parkConnectorReader(page, 0.35)
          await page.getByTestId("chat-composer-textarea").fill(prompt)
          await page
            .getByRole("button", { name: "Send message", exact: true })
            .click()
          const pair = native
            .getByTestId("connector-private-pair")
            .filter({ hasText: prompt })
          await pair.waitFor({ state: "visible", timeout: 30_000 })
          await page
            .getByRole("button", { name: "Stop generation", exact: true })
            .waitFor({ state: "hidden", timeout: 45_000 })
          await page.waitForFunction(
            () => {
              const pair = document.querySelector(
                '[data-testid="connector-private-pair"] .message-pair'
              )
              // (Waits for the private reply to finish streaming.)
              return (
                pair &&
                pair.getAttribute("data-streaming") !== "true" &&
                pair.textContent!.length > 80
              )
            },
            undefined,
            { timeout: 45_000 }
          )
          if ((await pair.locator(".message-pair").count()) !== 1)
            throw new Error(
              "Private turn must use exactly one regular message pair"
            )
          if (process.env.SCROLL_HARNESS_SCREENSHOTS) {
            await page.screenshot({
              path: `${process.env.SCROLL_HARNESS_SCREENSHOTS}/ditto-completed-${viewport.id}.png`,
            })
          }
          await page.waitForFunction(() => {
            const scroller = document.querySelector(".connector-chat-scroll")!
            return (
              scroller.scrollHeight -
                scroller.scrollTop -
                scroller.clientHeight <
              100
            )
          })
          if (process.env.SCROLL_HARNESS_SCREENSHOTS) {
            await page.screenshot({
              path: `${process.env.SCROLL_HARNESS_SCREENSHOTS}/ditto-inline-${viewport.id}.png`,
            })
          }
          await page.getByTestId("composer-mode-thread").click()
          await page.locator(CONNECTOR_FIELD).waitFor({ state: "visible" })
          if (
            (await native.getAttribute("data-inline-identity")) !== "original"
          )
            throw new Error("Returning to provider replaced the timeline")
          if ((await pair.count()) !== 1)
            throw new Error("Private pair disappeared on provider toggle")
          return {
            platformRows: rows,
            privatePairs: await pair.count(),
            connectorBeforeGrowth,
            connectorAfterGrowth,
            jumpHit,
          }
        },
      },
      {
        id: "v2-connector-refetch-keeps-focus-and-place",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only connector surface" }
          }
          await connectorResetBetweenScenarios(page)
          const A = CONNECTOR_TELEGRAM_A
          await openConnectorThread(page, A)
          const field = page.locator(CONNECTOR_FIELD)
          const toggle = page.locator(".connector-mode-toggle")
          const visibleChoices = toggle.locator("button:visible")
          const composerGeometry = () =>
            field.evaluate((element) => {
              const wrapper = element.parentElement!
              const composer = element.closest(".connector-composer")!
              const dock = composer.parentElement!
              const meta = composer.querySelector(".connector-composer-meta")!
              const wrapperBox = wrapper.getBoundingClientRect()
              const center = wrapperBox.top + wrapperBox.height / 2
              const fieldStyle = getComputedStyle(element)
              const canvas = document.createElement("canvas")
              const context = canvas.getContext("2d")!
              context.font = `${fieldStyle.fontSize} ${fieldStyle.fontFamily}`
              const fontMetrics = context.measureText("Message")
              const textCenter =
                element.getBoundingClientRect().top +
                parseFloat(fieldStyle.paddingTop) +
                parseFloat(fieldStyle.lineHeight) / 2
              const toggle = element
                .closest(".chat-feed-container")!
                .querySelector(
                  ".connector-destination-shelf .connector-mode-toggle"
                )!
              const controls = [
                composer.querySelector(".connector-composer-attach")!,
                composer.querySelector(".connector-composer-send")!,
              ].filter((control) => control.getBoundingClientRect().height > 0)
              const controlOffsets = controls
                .filter((control) => control.getBoundingClientRect().height > 0)
                .map((control) => {
                  const box = control.getBoundingClientRect()
                  return box.top + box.height / 2 - center
                })
              return {
                toggleBelowInput:
                  toggle.getBoundingClientRect().top >= wrapperBox.bottom,
                controlOffsets,
                caretFontHeight:
                  fontMetrics.fontBoundingBoxAscent +
                  fontMetrics.fontBoundingBoxDescent,
                textCenterOffset: textCenter - center,
                // Chromium rounds half-pixel viewport-edge coordinates out
                // of bounds (844 - .5 returned [] while 843 hit the border).
                // Probe the last contained pixel and separately reject clipping.
                bottomBorderVisible:
                  wrapperBox.bottom <= window.innerHeight &&
                  document
                    .elementsFromPoint(
                      wrapperBox.left + wrapperBox.width / 2,
                      Math.ceil(wrapperBox.bottom) - 1
                    )
                    .includes(wrapper),
                controlHeights: [...controls, toggle].map(
                  (control) => control.getBoundingClientRect().height
                ),
                expectedControlHeight: 48,
                field: element.getBoundingClientRect().height,
                wrapper: wrapper.getBoundingClientRect().height,
                composer: composer.getBoundingClientRect().height,
                dock: dock.getBoundingClientRect().height,
                blankAbove:
                  wrapper.getBoundingClientRect().top -
                  composer.getBoundingClientRect().top -
                  meta.getBoundingClientRect().height,
                shadow: getComputedStyle(wrapper).boxShadow,
                focusBorder: getComputedStyle(
                  window.innerWidth < 1024 ? wrapper : composer
                ).borderTopColor,
                transform: getComputedStyle(composer).transform,
              }
            })
          await field.focus()
          await field.press("Tab")
          await page.waitForTimeout(250)
          const restingGeometry = await composerGeometry()
          await field.focus()
          await page.waitForTimeout(250)
          const focusedGeometry = await composerGeometry()
          if (focusedGeometry.focusBorder === restingGeometry.focusBorder) {
            throw new Error("Composer must visibly indicate keyboard focus")
          }
          await field.fill("Short draft")
          await page.waitForTimeout(250)
          const typingGeometry = await composerGeometry()
          for (const geometry of [focusedGeometry, typingGeometry]) {
            if (
              geometry.dock < 187.5 ||
              geometry.dock > 189 ||
              geometry.blankAbove > (viewport.id === "desktop" ? 32 : 24) ||
              Math.abs(geometry.wrapper - restingGeometry.wrapper) > 1 ||
              geometry.shadow !== "none" ||
              geometry.caretFontHeight > 17 ||
              Math.abs(geometry.textCenterOffset) > 0.5 ||
              !geometry.bottomBorderVisible ||
              !geometry.toggleBelowInput ||
              geometry.transform !== "none" ||
              geometry.controlOffsets.some((offset) => Math.abs(offset) > 0.5)
            ) {
              throw new Error(
                `Focus or short typing changed composer geometry or added glow: ${JSON.stringify({ restingGeometry, focusedGeometry, typingGeometry })}`
              )
            }
          }
          // Focus intentionally discloses the 188px dock. Short typing must
          // retain that documented size instead of creating another reflow.
          if (
            Math.abs(typingGeometry.dock - focusedGeometry.dock) > 1 ||
            Math.abs(typingGeometry.composer - focusedGeometry.composer) > 1
          ) {
            throw new Error(
              `Short typing changed the focused 188px dock: ${JSON.stringify({ focusedGeometry, typingGeometry })}`
            )
          }
          if (
            Math.abs(restingGeometry.textCenterOffset) > 0.5 ||
            !restingGeometry.bottomBorderVisible ||
            restingGeometry.dock > focusedGeometry.dock
          ) {
            throw new Error(
              `Resting composer pill is not centered around its toggle: ${JSON.stringify(restingGeometry)}`
            )
          }
          await field.fill("First line\nSecond line\nThird line")
          await page.waitForTimeout(250)
          const multilineGeometry = await composerGeometry()
          if (multilineGeometry.field <= typingGeometry.field) {
            throw new Error("Composer must still grow for multiline drafts")
          }
          await field.fill("")
          // The provider surface owns only provider sends now. Its Ditto
          // choice hands off to the ordinary ChatFeed, so do not click it in a
          // test whose remaining assertions intentionally stay on this
          // surface. Keep both choices visible and verify the provider choice
          // remains a focus-safe, explicit destination.
          await field.focus()
          await field.press("Tab")
          await page.mouse.move(0, 0)
          if ((await visibleChoices.count()) !== 2) {
            throw new Error(
              "Tab focus within the destination shelf must keep both choices visible"
            )
          }
          await page.getByTestId("composer-mode-thread").click()
          if (
            (await visibleChoices.count()) !== 2 ||
            (await page
              .getByTestId("connector-composer")
              .getAttribute("data-mode")) !== "thread" ||
            !(await toggle.isVisible()) ||
            (await field.evaluate(
              (element) => element === document.activeElement
            ))
          ) {
            throw new Error(
              "Provider destination must keep both choices available without activating the composer"
            )
          }
          await field.click()
          await field.pressSequentially("kept through every refetch", {
            delay: 5,
          })
          const destinationToggle = page.locator(".connector-mode-toggle")
          const selectedDestination = await page
            .locator('.connector-mode-option[aria-pressed="true"]')
            .getAttribute("data-testid")
          if (
            !(await destinationToggle.isVisible()) ||
            (await destinationToggle.locator("button:visible").count()) !== 2
          ) {
            throw new Error(
              "Both destination choices must remain visible while typing"
            )
          }
          await parkConnectorReader(page, 0.5)
          await field.click()
          await page.waitForTimeout(300)
          const before = await readConnector(page)
          if (!before || before.rows === 0 || before.max < 200) {
            return { skipped: "connector transcript too short to scroll" }
          }
          if (!before.active.startsWith("textarea")) {
            throw new Error(`composer did not take focus (${before.active})`)
          }
          await watchConnectorSurfaceSwaps(page)

          const triggers: Array<{ control: string; args?: unknown[] }> = [
            { control: "refetchConnectorMessages", args: [A] },
            { control: "invalidateConversations" },
            { control: "refetchFeatures" },
            { control: "refetchConnectorMessages", args: [A] },
          ]
          const perTrigger: Array<Record<string, unknown>> = []
          for (const trigger of triggers) {
            const frames = await sampleConnectorPaints(page, 75, trigger)
            const blurred = frames.filter(
              (s) => !s.active.startsWith("textarea")
            )
            const moved = frames.filter(
              (s) => s.rows > 0 && Math.abs(s.top - before.top) > 4
            )
            const swaps = await connectorSurfaceSwaps(page)
            perTrigger.push({
              trigger: trigger.control,
              blurredFrames: blurred.length,
              movedFrames: moved.length,
              skeletonFrames: frames.filter((s) => s.skeleton).length,
              swaps: swaps.length,
            })
            if (blurred.length > 0) {
              throw new Error(
                `${trigger.control}: composer lost focus on ${blurred.length} frame(s) (activeElement ${blurred[0].active} at f${blurred[0].f})`
              )
            }
            if (moved.length > 0) {
              throw new Error(
                `${trigger.control}: reader moved from ${before.top} to ${moved[0].top} at f${moved[0].f}`
              )
            }
            if (swaps.length > 0) {
              throw new Error(
                `${trigger.control}: the connector surface was swapped out ${swaps.length} time(s): ${JSON.stringify(swaps[0])}`
              )
            }
          }
          const after = await readConnector(page)
          if (after?.fieldLength !== before.fieldLength) {
            throw new Error(
              `composer text changed length ${before.fieldLength} -> ${after?.fieldLength}`
            )
          }
          if (after.first !== before.first) {
            throw new Error(
              `reader moved off ${before.first} to ${after.first} across the refetches`
            )
          }
          await field.press("Tab")
          if (!(await destinationToggle.isVisible())) {
            throw new Error(
              "Destination toggle did not return after leaving the field"
            )
          }
          if (
            (await page
              .locator('.connector-mode-option[aria-pressed="true"]')
              .getAttribute("data-testid")) !== selectedDestination ||
            (await readComposerValue(field)) !== "kept through every refetch"
          ) {
            throw new Error(
              "Hiding the destination toggle changed its mode or draft"
            )
          }
          await connectorResetBetweenScenarios(page)
          return {
            before,
            after,
            perTrigger,
            restingGeometry,
            focusedGeometry,
            typingGeometry,
            multilineGeometry,
          }
        },
      },
      {
        /**
         * A failed background poll must not tear the surface down.
         *
         * Solid Query keeps the rows and reports status "error" when a refetch
         * fails. The native-vs-legacy decision answered "legacy" for that, so
         * two 500s replaced the whole surface — composer, focus, place — with
         * the legacy batch cards for the length of the outage (159 frames
         * measured) and remounted it cold when the poll recovered.
         */
        id: "v2-connector-failed-poll-keeps-surface",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only connector surface" }
          }
          await connectorResetBetweenScenarios(page)
          const A = CONNECTOR_TELEGRAM_A
          await openConnectorThread(page, A)
          const field = page.locator(CONNECTOR_FIELD)
          await field.click()
          await field.pressSequentially("still here after the outage", {
            delay: 5,
          })
          await parkConnectorReader(page, 0.5)
          await field.click()
          await page.waitForTimeout(300)
          const before = await readConnector(page)
          if (!before || before.rows === 0 || before.max < 200) {
            return { skipped: "connector transcript too short to scroll" }
          }
          // Element identity tells a remount apart from a detach/reattach.
          const fieldIdBefore = await page.evaluate((sel) => {
            const w = window as unknown as {
              __fieldIds?: WeakMap<Element, number>
            }
            w.__fieldIds ??= new WeakMap()
            const el = document.querySelector(sel)!
            if (!w.__fieldIds.has(el)) w.__fieldIds.set(el, Date.now())
            return w.__fieldIds.get(el)
          }, CONNECTOR_FIELD)
          await page.evaluate(
            (id) =>
              window.__dittoSimulator!.setEndpointOverride(
                new RegExp(
                  `connector-threads/${encodeURIComponent(id)}/messages(\\?|$)`
                ),
                {
                  status: 500,
                  method: "GET",
                  times: 4,
                  body: { error: "simulated outage" },
                }
              ),
            A
          )
          await watchConnectorSurfaceSwaps(page)
          // Long enough for the initial attempt plus Solid Query's one retry.
          const outage = await sampleConnectorPaints(page, 200, {
            control: "refetchConnectorMessages",
            args: [A],
          })
          const gone = outage.filter(
            (s) => !s.surface || s.legacy || s.skeleton
          )
          if (gone.length > 0) {
            throw new Error(
              `surface was replaced for ${gone.length} frame(s) during the outage (first at f${gone[0].f}: surface=${gone[0].surface} legacy=${gone[0].legacy} skeleton=${gone[0].skeleton})`
            )
          }
          const blurred = outage.filter((s) => !s.active.startsWith("textarea"))
          if (blurred.length > 0) {
            throw new Error(
              `composer lost focus during the outage on ${blurred.length} frame(s)`
            )
          }
          await page.evaluate(() =>
            window.__dittoSimulator!.clearEndpointOverrides()
          )
          const recovery = await sampleConnectorPaints(page, 120, {
            control: "refetchConnectorMessages",
            args: [A],
          })
          const goneOnRecovery = recovery.filter(
            (s) => !s.surface || s.legacy || s.skeleton
          )
          if (goneOnRecovery.length > 0) {
            throw new Error(
              `surface was replaced for ${goneOnRecovery.length} frame(s) when the poll recovered`
            )
          }
          const fieldIdAfter = await page.evaluate((sel) => {
            const w = window as unknown as {
              __fieldIds?: WeakMap<Element, number>
            }
            const el = document.querySelector(sel)
            return el ? w.__fieldIds?.get(el) : undefined
          }, CONNECTOR_FIELD)
          if (fieldIdAfter !== fieldIdBefore) {
            throw new Error("the composer was remounted across the outage")
          }
          const after = await readConnector(page)
          if (
            after?.fieldLength !== before.fieldLength ||
            after.first !== before.first
          ) {
            throw new Error(
              `outage changed the composer (${before.fieldLength} -> ${after?.fieldLength}) or the reader's place (${before.first} -> ${after?.first})`
            )
          }
          const swaps = await connectorSurfaceSwaps(page)
          if (swaps.length > 0) {
            throw new Error(
              `surface swapped ${swaps.length} time(s) across the outage`
            )
          }
          await connectorResetBetweenScenarios(page)
          return { before, after, outageFrames: outage.length }
        },
      },
      {
        /**
         * A remount paints its FINAL position first: no frame at the top on
         * the way to the newest message, and no frame at the bottom on the way
         * back to a remembered place.
         *
         * The bottom pin used to wait for a requestAnimationFrame, so every
         * remount painted one frame with the rows present and scrollTop 0 —
         * the "jumps to the top, then the bottom" of the reports.
         */
        id: "v2-connector-remount-paints-no-transient-position",
        run: async () => {
          if ((await page.locator('[data-app-shell="v2"]').count()) === 0) {
            return { skipped: "V2-only connector surface" }
          }
          await connectorResetBetweenScenarios(page)
          const A = CONNECTOR_TELEGRAM_A
          await openConnectorThread(page, A)
          const first = await readConnector(page)
          if (!first || first.rows === 0 || first.max < 200) {
            return { skipped: "connector transcript too short to scroll" }
          }
          // Cold remount (no remembered place): the first painted frame with
          // rows is already the bottom.
          // Earlier scenarios deliberately leave a remembered reading place.
          // Return to the newest message to clear that anchor before testing
          // a cold remount; clearing composer drafts does not clear anchors.
          await parkConnectorReader(page, 1)
          await page.evaluate(() => window.__dittoSimulator!.openThread("main"))
          await page.waitForTimeout(800)
          const cold = await sampleConnectorPaints(page, 90, {
            control: "openThread",
            args: [A],
          })
          const coldLast = cold[cold.length - 1]
          if (coldLast.rows === 0 || coldLast.max - coldLast.top > 48) {
            throw new Error(
              `cold remount did not land on the newest message: ${coldLast.top}/${coldLast.max}`
            )
          }
          const coldTop = connectorTopFrames(cold)
          if (coldTop.length > 0) {
            throw new Error(
              `cold remount painted ${coldTop.length} frame(s) at the top before the bottom (first at f${coldTop[0].f})`
            )
          }
          // Remount with a remembered place: the first painted frame with rows
          // is already that place, never the bottom.
          await page.waitForTimeout(400)
          await parkConnectorReader(page, 0.4)
          const parked = await readConnector(page)
          if (!parked?.first) throw new Error("could not park the reader")
          await page.evaluate(() => window.__dittoSimulator!.openThread("main"))
          await page.waitForTimeout(800)
          const warm = await sampleConnectorPaints(page, 90, {
            control: "openThread",
            args: [A],
          })
          const warmLast = warm[warm.length - 1]
          if (warmLast.first !== parked.first) {
            throw new Error(
              `remount did not restore ${parked.first}: got ${warmLast.first} at ${warmLast.top}/${warmLast.max}`
            )
          }
          const warmTransient = [
            ...connectorBottomFrames(warm),
            ...connectorTopFrames(warm),
          ]
          if (warmTransient.length > 0) {
            throw new Error(
              `remount with a remembered place passed through ${warmTransient.length} transient frame(s) (first at f${warmTransient[0].f}, top ${warmTransient[0].top}/${warmTransient[0].max})`
            )
          }
          // Remembered place whose row is GONE (deleted, or beyond the loaded
          // page), cache reset while away: the remount fetches a transcript
          // with different ids, so the restore cannot land — cold-open
          // behaviour, not a scroller left at 0 waiting for the next message
          // to drag it down. Park on a provider row: reseeding replaces those
          // ids, while private Ditto pairs in the same rail remain intact.
          // Which row sits at a given fraction depends on row heights (a
          // bubbled private reply is taller than a flat one), so look for a
          // provider row near the top instead of trusting one fraction.
          await page.waitForTimeout(400)
          let orphan: ConnectorReading | null = null
          for (const fraction of [0.2, 0.15, 0.25, 0.1, 0.3, 0.05, 0.35]) {
            await parkConnectorReader(page, fraction)
            orphan = await readConnector(page)
            if (orphan?.first?.startsWith("plat-")) break
          }
          if (!orphan?.first?.startsWith("plat-"))
            throw new Error(
              `could not park on a replaceable provider row: ${orphan?.first}`
            )
          await page.evaluate(() => window.__dittoSimulator!.openThread("main"))
          await page.waitForTimeout(600)
          await page.evaluate(async (id) => {
            await window.__dittoSimulator!.seedConnectorThread(id, 60)
            await window.__dittoSimulator!.resetConnectorMessages(id)
          }, A)
          await page.waitForTimeout(400)
          const orphaned = await sampleConnectorPaints(page, 120, {
            control: "openThread",
            args: [A],
          })
          const orphanedLast = orphaned[orphaned.length - 1]
          if (
            orphanedLast.rows === 0 ||
            orphanedLast.max - orphanedLast.top > 48
          ) {
            throw new Error(
              `remount with a remembered row that no longer exists did not land on the newest message: ${orphanedLast.top}/${orphanedLast.max} (first ${orphanedLast.first})`
            )
          }
          if (connectorTopFrames(orphaned).length > 0) {
            throw new Error(
              `remount with an orphaned anchor painted ${connectorTopFrames(orphaned).length} frame(s) at the top`
            )
          }
          // The same replacement landing while the reader is mid-history (a
          // stale transcript refetched on mount). Whether the rows collapse
          // depends on their heights: when they do, the scroller reads 0 with
          // no user intent behind it and the reset guard has no row to
          // restore — it must hand the reader the newest message rather than
          // leave them at the top of a page they never scrolled to. When they
          // do not, the reader keeps a mid-history offset in the new rows,
          // which is not a jump. Either way: never stranded at the top.
          await page.waitForTimeout(400)
          await parkConnectorReader(page, 0.4)
          const midway = await readConnector(page)
          if (!midway?.first) throw new Error("could not park the reader")
          await page.evaluate(() => window.__dittoSimulator!.openThread("main"))
          await page.waitForTimeout(600)
          await page.evaluate(
            (id) => window.__dittoSimulator!.seedConnectorThread(id, 45),
            A
          )
          await page.waitForTimeout(400)
          const replaced = await sampleConnectorPaints(page, 150, {
            control: "openThread",
            args: [A],
          })
          const replacedLast = replaced[replaced.length - 1]
          if (
            replacedLast.rows === 0 ||
            (replacedLast.max > 200 && replacedLast.top < 50)
          ) {
            throw new Error(
              `transcript replaced under a mid-history reader stranded them at the top: ${replacedLast.top}/${replacedLast.max} (first ${replacedLast.first})`
            )
          }
          await connectorResetBetweenScenarios(page)
          return {
            cold: coldLast,
            parked: parked.first,
            warm: warmLast,
            orphanedAnchor: orphan.first,
            orphaned: orphanedLast,
            replacedFrom: midway.first,
            replaced: replacedLast,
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

          const composer = page.getByTestId("chat-composer-textarea")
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
      {
        // DITTO-2110 folded-thread pills in an agent's main chat, inside the
        // column-reverse feed. With `fold_threads` on from a cold boot, the
        // Launch agent's main chat (sim-history-long) lists three of its other
        // chats, each begun between two of the newest pairs. Asserts:
        //   - the chat still loads at the latest message, with each pill
        //     painted between the two pairs it fell between;
        //   - a conversation history refetch keeps every pill node (no row
        //     remount from re-parsed fixtures);
        //   - opening a pill and pressing Back keeps one composer textarea
        //     mounted and painted on every frame, shows the back bar only on
        //     the opened chat, and returns to the main chat at its latest
        //     message with the draft it had.
        id: "folded-thread-pills-keep-composer-and-rows",
        prepare: async () => {
          await page.addInitScript(() => {
            sessionStorage.setItem(
              "ditto-simulator-flags",
              JSON.stringify({ fold_threads: true })
            )
            // The pills' lookup: chats that began between pairs 36/37, 37/38
            // and 38/39 (sim-long-N is at 18:NN). They are real fixture chats,
            // so opening one loads a real transcript.
            const pill = (id: string, title: string, firstAt: string) => ({
              id,
              type: "chat",
              title,
              status: "active",
              pinned: false,
              metadata: { folded: { firstAt, pairs: 3 } },
              agentId: "sim-history-long",
              threadKind: "normal",
              createdAt: firstAt,
              updatedAt: firstAt,
            })
            localStorage.setItem(
              "ditto-simulator-endpoint-overrides",
              JSON.stringify([
                {
                  matcher: "/api/v5/chat-agents/sim-history-long/threads",
                  override: {
                    status: 200,
                    method: "GET",
                    body: {
                      items: [
                        pill(
                          "sim-agent-message-origin",
                          "Agent Message QA",
                          "2026-04-29T18:36:30.000Z"
                        ),
                        pill(
                          "sim-usage-footer-race",
                          "Usage Footer Race QA",
                          "2026-04-29T18:37:30.000Z"
                        ),
                        pill(
                          "sim-workflow-proposal",
                          "Workflow Proposal QA",
                          "2026-04-29T18:38:30.000Z"
                        ),
                      ],
                      nextCursor: "",
                    },
                  },
                },
              ])
            )
          })
        },
        run: async () => {
          const pills = page.getByTestId("folded-thread-pill")
          await page
            .locator(
              '[data-testid="folded-thread-pill"][data-thread-id="sim-workflow-proposal"]'
            )
            .waitFor({ state: "attached", timeout: 15_000 })
          await page.waitForTimeout(600)

          const placement = await page.evaluate(() => {
            const rect = (selector: string) => {
              const el = document.querySelector(selector)
              if (!el) return null
              const box = el.getBoundingClientRect()
              return { top: box.top, bottom: box.bottom }
            }
            const row = (n: number) =>
              rect(`.message-pair[data-message-id="sim-long-${n}"]`)
            const pill = (id: string) =>
              rect(`[data-testid="folded-thread-pill"][data-thread-id="${id}"]`)
            const between = (
              id: string,
              before: number,
              after: number
            ): string | null => {
              const p = pill(id)
              const a = row(before)
              const b = row(after)
              if (!p || !a || !b) return `${id}: missing pill or rows`
              // One pixel of tolerance for sub-pixel rounding.
              if (p.top < a.bottom - 1 || p.bottom > b.top + 1)
                return `${id}: painted at ${p.top}-${p.bottom}, not between sim-long-${before} (ends ${a.bottom}) and sim-long-${after} (starts ${b.top})`
              return null
            }
            return {
              count: document.querySelectorAll(
                '[data-testid="folded-thread-pill"]'
              ).length,
              errors: [
                between("sim-agent-message-origin", 36, 37),
                between("sim-usage-footer-race", 37, 38),
                between("sim-workflow-proposal", 38, 39),
              ].filter((error): error is string => error !== null),
            }
          })
          if (placement.count !== 3)
            throw new Error(`expected 3 pills, found ${placement.count}`)
          if (placement.errors.length > 0)
            throw new Error(`pill placement: ${placement.errors.join("; ")}`)

          const loaded = await readScroll(page)
          if (!loaded.wasAtBottom && loaded.fractionFromTop < 0.85)
            throw new Error(
              `main chat with pills did not load at the latest message: fraction ${loaded.fractionFromTop.toFixed(3)}`
            )

          // Watch pill and composer nodes from here on, sampling every frame
          // after paint (rAF → MessageChannel) for a visible composer.
          await page.evaluate(() => {
            const composerSelector = "[data-testid='chat-composer-textarea']"
            const probe: NonNullable<Window["__dittoFoldedProbe"]> = {
              pills: Array.from(
                document.querySelectorAll('[data-testid="folded-thread-pill"]')
              ),
              composer: document.querySelector(composerSelector),
              pillRemovals: 0,
              composerRemovals: 0,
              hiddenComposerFrames: 0,
              frames: 0,
              sampling: false,
            }
            window.__dittoFoldedProbe = probe
            new MutationObserver((records) => {
              for (const record of records)
                for (const node of record.removedNodes) {
                  if (node.nodeType !== Node.ELEMENT_NODE) continue
                  const el = node as Element
                  if (
                    probe.pills.some((pill) => el === pill || el.contains(pill))
                  )
                    probe.pillRemovals += 1
                  if (
                    probe.composer &&
                    (el === probe.composer || el.contains(probe.composer))
                  )
                    probe.composerRemovals += 1
                }
            }).observe(document.body, { childList: true, subtree: true })
            const channel = new MessageChannel()
            channel.port1.onmessage = () => {
              const ta =
                document.querySelector<HTMLTextAreaElement>(composerSelector)
              const box = ta?.getBoundingClientRect()
              const visible =
                !!ta &&
                !!box &&
                box.width > 0 &&
                box.height > 0 &&
                ta.checkVisibility({
                  checkOpacity: true,
                  checkVisibilityCSS: true,
                })
              probe.frames += 1
              if (!visible) probe.hiddenComposerFrames += 1
            }
            const loop = () => {
              if (!probe.sampling) return
              channel.port2.postMessage(0)
              requestAnimationFrame(loop)
            }
            probe.sampling = true
            requestAnimationFrame(loop)
          })

          await page.evaluate(() =>
            window.__dittoSimulator!.refetchConversations()
          )
          await page.waitForTimeout(800)
          const afterRefetch = await page.evaluate(() => {
            const probe = window.__dittoFoldedProbe!
            const now = Array.from(
              document.querySelectorAll('[data-testid="folded-thread-pill"]')
            )
            return {
              removals: probe.pillRemovals,
              sameNodes:
                now.length === probe.pills.length &&
                now.every((pill, index) => pill === probe.pills[index]),
            }
          })
          if (afterRefetch.removals > 0 || !afterRefetch.sameNodes)
            throw new Error(
              `history refetch remounted pill rows: ${JSON.stringify(afterRefetch)}`
            )

          const composer = page.getByTestId("chat-composer-textarea")
          const draft = "draft kept across a folded chat"
          await composer.fill(draft)

          await page
            .locator(
              '[data-testid="folded-thread-pill"][data-thread-id="sim-agent-message-origin"] button'
            )
            .click()
          await page
            .locator('[data-message-id="origin-agent-long"]')
            .first()
            .waitFor({ state: "attached", timeout: 15_000 })
          const backBar = page.getByTestId("folded-thread-back-bar")
          await backBar.waitFor({ state: "visible", timeout: 15_000 })
          const backBarFirst = await backBar.evaluate(
            (bar) => bar.parentElement?.firstElementChild === bar
          )
          if (!backBarFirst)
            throw new Error("back bar is not the first row of .messages-list")
          if ((await pills.count()) !== 0)
            throw new Error("pills rendered inside the opened folded chat")

          await page.getByTestId("folded-thread-back").click()
          await page
            .locator('.message-pair[data-message-id="sim-long-40"]')
            .waitFor({ state: "attached", timeout: 15_000 })
          await backBar.waitFor({ state: "detached", timeout: 15_000 })
          await page.waitForTimeout(800)

          const composerAfter = await page.evaluate(() => {
            const probe = window.__dittoFoldedProbe!
            probe.sampling = false
            const ta = document.querySelector<HTMLElement & { value?: string }>(
              "[data-testid='chat-composer-textarea']"
            )
            return {
              sameNode: !!ta && ta === probe.composer,
              removals: probe.composerRemovals,
              hiddenFrames: probe.hiddenComposerFrames,
              frames: probe.frames,
              value: ta?.value ?? null,
              pillsBack: document.querySelectorAll(
                '[data-testid="folded-thread-pill"]'
              ).length,
            }
          })
          if (composerAfter.frames < 10)
            throw new Error(
              `sampled only ${composerAfter.frames} painted frames`
            )
          if (
            !composerAfter.sameNode ||
            composerAfter.removals > 0 ||
            composerAfter.hiddenFrames > 0
          )
            throw new Error(
              `composer did not stay mounted through pill → Back: ${JSON.stringify(composerAfter)}`
            )
          if (composerAfter.value !== draft)
            throw new Error(
              `main chat draft ${JSON.stringify(draft)} came back as ${JSON.stringify(composerAfter.value)}`
            )
          if (composerAfter.pillsBack !== 3)
            throw new Error(
              `expected 3 pills after Back, found ${composerAfter.pillsBack}`
            )
          const back = await readScroll(page)
          if (!back.wasAtBottom && back.fractionFromTop < 0.85)
            throw new Error(
              `Back did not return to the latest message: fraction ${back.fractionFromTop.toFixed(3)}`
            )
          await composer.fill("")

          return {
            pills: placement.count,
            loadedFraction: loaded.fractionFromTop,
            backFraction: back.fractionFromTop,
            framesSampled: composerAfter.frames,
          }
        },
      },
    ]

    const selectedScenarios = SCENARIO_FILTER
      ? scenarios.filter((scenario) => SCENARIO_FILTER.has(scenario.id))
      : scenarios
    if (SCENARIO_FILTER && selectedScenarios.length !== SCENARIO_FILTER.size) {
      const missing = [...SCENARIO_FILTER].filter(
        (id) => !selectedScenarios.some((scenario) => scenario.id === id)
      )
      throw new Error(`Unknown scroll scenario(s): ${missing.join(", ")}`)
    }
    if (selectedScenarios.length === 0) {
      throw new Error(
        `No matching scenarios for SCROLL_HARNESS_SCENARIOS=${process.env.SCROLL_HARNESS_SCENARIOS}`
      )
    }

    for (const scenario of selectedScenarios) {
      page = await createScenarioPage(
        scenario.android,
        scenario.ios,
        scenario.pwa
      )
      try {
        await scenario.prepare?.()
        results.push(
          await runScenario(page, viewport.id, scenario.id, scenario.run, {
            skipLongThread: scenario.skipLongThread,
          })
        )
      } finally {
        closingPages.add(page)
        await page.close().catch(() => undefined)
      }
    }
  }

  await browser.close()

  const passed = results.filter((r) => r.pass).length
  // A scenario that returns `{ skipped }` did not assert anything; it must
  // not be read as a pass in the headline.
  const skipped = results.filter(
    (r) => r.pass && r.metrics !== undefined && "skipped" in r.metrics
  ).length
  const report: HarnessReport = {
    generatedAt: new Date().toISOString(),
    simulatorUrl: process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/",
    summary: {
      total: results.length,
      passed,
      failed: results.length - passed,
      skipped,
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
      `Result: ${report.summary.passed}/${report.summary.total} passed (${report.summary.passRate})` +
        (skipped > 0 ? ` — ${skipped} skipped, counted above` : "") +
        "\n"
    )
    for (const result of results) {
      const isSkipped =
        result.pass &&
        result.metrics !== undefined &&
        "skipped" in result.metrics
      const status = isSkipped ? "SKIP" : result.pass ? "PASS" : "FAIL"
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
