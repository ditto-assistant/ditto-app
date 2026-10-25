#!/usr/bin/env bun
/**
 * Shell stability harness for the Ditto simulator.
 *
 * Prerequisites:
 *   bun run simulator --host 127.0.0.1 --port 3001
 *
 * Usage:
 *   SIMULATOR_URL=http://127.0.0.1:3001/ bun scripts/tests/simulator-stability-harness.ts
 */
import { chromium, type Locator, type Page } from "playwright"
import {
  agentChatScenarios,
  closeMobileAppMenu,
  navigateMobilePrimary,
  openAgentChatDirectory,
  openMobileAppMenu,
  selectChatFilter,
  selectMobileSettingsSection,
} from "./simulator-agent-chats"
import {
  narrowChatCases,
  prepareNarrowChatLayout,
  runNarrowChatLayout,
} from "./simulator-narrow-chat-layout"
import {
  mobileChatNavigationCases,
  runMobileChatNavigation,
} from "./simulator-mobile-chat-navigation"

type ScenarioResult = {
  id: string
  pass: boolean
  durationMs: number
  metrics?: Record<string, unknown>
  error?: string
  // A scenario that reproduces a known, unfixed defect. It still runs and still
  // prints its failure, but it does not fail the harness — so the defect stays
  // visible in every CI log instead of being deleted or silently skipped. When
  // the defect is fixed, delete the flag; the scenario then gates merges.
  knownFailing?: string
}

type StabilitySnapshot = {
  mainContentRemovals: number
  mainContentRemovalPendingQueries: unknown[]
  mainContentRemovalEvents: Array<Record<string, unknown>>
  composerRemovals: number
  composerRemovalEvents: Array<Record<string, unknown>>
  composerAdditions: number
  composerFocusCalls: number
  composerFocusEvents: number
  composerBlurEvents: number
}

type SettingsAppsToggleSnapshot = {
  mainContentStable: boolean
  settingsPanelStable: boolean
  appsContentStable: boolean
  settingsPanelRemovals: number
  appsContentRemovals: number
}

type SettingsAppsLayoutSnapshot = {
  chatFeedScrollTop: number
  settingsScrollTop: number
  settingsSurfaceTop: number
  settingsSurfaceBottom: number
  appsHeight: number
  appsScrollHeight: number
}

declare global {
  interface Window {
    __dittoStabilityProbe?: {
      observer: MutationObserver
      resetFocusCount: () => void
      resetComposerMutationCount: () => void
      resetMainContentRemovalCount: () => void
      restoreFocus: () => void
      snapshot: () => StabilitySnapshot
    }
    __dittoSettingsAppsToggleProbe?: {
      observer: MutationObserver
      snapshot: () => SettingsAppsToggleSnapshot
    }
    __dittoMCPScrollProbe?: {
      dispose: () => void
      observer: MutationObserver
      scrollEvents: number[]
      serverFormRemovals: number
    }
    __dittoEndpointStabilityProbe?: {
      dispose: () => void
      scrollEvents: number[]
      removals: Record<string, number>
      panelRemovalPendingQueries: unknown[]
      panelRemovalEvents: Array<Record<string, unknown>>
      settingsSkeletonEvents: Array<Record<string, unknown>>
    }
  }
}

const { version: APP_VERSION } = await import("../../package.json")

// ---------------------------------------------------------------------------
// Vacuous-pass protection: a scenario must not "pass" while the app it drove
// was actually broken. Two failure classes are tracked per page and asserted
// after every scenario:
//   1. pageerror — any uncaught exception in the page fails the scenario.
//   2. requestfailed against a localhost origin — the simulator serves the app
//      from localhost and mocks every Ditto API call in-page, so a failed
//      localhost request means a fetch escaped the mock layer (missing
//      fixture) and died against a dead local backend (ERR_CONNECTION_REFUSED).
//      Third-party hosts are excluded to keep offline CI runs deterministic,
//      and net::ERR_ABORTED is routine SPA noise (navigation + AbortController
//      cancellations), not a missing mock.
// Scenarios that intentionally run offline can opt out of the network check
// with `allowLocalNetworkFailures: true`; page errors always fail.
// ---------------------------------------------------------------------------

type PageIssues = {
  pageErrors: string[]
  failedLocalRequests: string[]
}

const pageIssuesByPage = new Map<Page, PageIssues>()

const isLocalRequestUrl = (rawUrl: string) => {
  try {
    const { hostname } = new URL(rawUrl)
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]"
    )
  } catch {
    return false
  }
}

function trackPageIssues(page: Page) {
  const issues: PageIssues = { pageErrors: [], failedLocalRequests: [] }
  pageIssuesByPage.set(page, issues)
  page.on("pageerror", (error) => {
    console.error(`page error ${error.message}`)
    issues.pageErrors.push(error.message)
  })
  page.on("requestfailed", (request) => {
    const failure = request.failure()?.errorText ?? "unknown failure"
    if (failure === "net::ERR_ABORTED") return
    if (!isLocalRequestUrl(request.url())) return
    const entry = `${failure} ${request.method()} ${request.url()}`
    console.error(`request failed ${entry}`)
    issues.failedLocalRequests.push(entry)
  })
}

function resetPageIssues(page: Page) {
  const issues = pageIssuesByPage.get(page)
  if (!issues) return
  issues.pageErrors = []
  issues.failedLocalRequests = []
}

function describePageIssues(
  page: Page,
  options: { allowLocalNetworkFailures?: boolean }
): string[] {
  const issues = pageIssuesByPage.get(page)
  if (!issues) return []
  const problems: string[] = []
  if (issues.pageErrors.length > 0) {
    problems.push(
      `${issues.pageErrors.length} unexpected page error(s): ${[
        ...new Set(issues.pageErrors),
      ]
        .slice(0, 5)
        .join(" | ")}`
    )
  }
  if (
    !options.allowLocalNetworkFailures &&
    issues.failedLocalRequests.length > 0
  ) {
    problems.push(
      `${issues.failedLocalRequests.length} failed local request(s) — missing simulator mock?: ${[
        ...new Set(issues.failedLocalRequests),
      ]
        .slice(0, 5)
        .join(" | ")}`
    )
  }
  return problems
}

const SIMULATOR_URL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const SCENARIO_FILTER = new Set(
  (process.env.STABILITY_HARNESS_SCENARIOS ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
)

const selected = (id: string) =>
  SCENARIO_FILTER.size === 0 || SCENARIO_FILTER.has(id)

const simulatorUrlWithSearch = (search: Record<string, string>) => {
  const url = new URL(SIMULATOR_URL)
  for (const [key, value] of Object.entries(search)) {
    url.searchParams.set(key, value)
  }
  return url.toString()
}

const oauthConsentSimulatorUrl = (search: Record<string, string>) => {
  const url = new URL(simulatorUrlWithSearch(search))
  url.pathname = "/oauth/consent"
  return url.toString()
}

async function prepareSimulatorContext(page: Page) {
  await page.addInitScript((dismissedVersion: string) => {
    localStorage.setItem("ditto-simulator-email", "stability@omniaura.ai")
    localStorage.setItem(
      "whats-new-dismissed-versions",
      JSON.stringify([dismissedVersion])
    )
    localStorage.removeItem("ditto-simulator-endpoint-overrides")
    localStorage.removeItem("show-whats-new-version")
  }, APP_VERSION)
}

async function dismissBlockingOverlays(page: Page) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const overlayCount = await page
      .locator('[data-slot="dialog-overlay"]')
      .count()
    if (overlayCount === 0) return

    const closeButton = page.getByRole("button", { name: "Close" })
    if (await closeButton.count()) {
      await closeButton.first().click({ force: true, timeout: 2_000 })
    } else {
      await page.keyboard.press("Escape")
    }
    await page.waitForTimeout(250)
  }
}

async function clearPersistedQueryCache(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        if (!window.indexedDB) {
          resolve()
          return
        }

        const openRequest = window.indexedDB.open("ditto-query-cache", 1)
        openRequest.onerror = () => resolve()
        openRequest.onsuccess = () => {
          const db = openRequest.result
          if (!db.objectStoreNames.contains("query-cache")) {
            db.close()
            resolve()
            return
          }

          const tx = db.transaction("query-cache", "readwrite")
          tx.objectStore("query-cache").clear()
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => {
            db.close()
            resolve()
          }
        }
      })
  )
}

// The simulator defaults to the V2 shell, so every scenario states which shell
// it exercises. Legacy is what production serves today and keeps its coverage;
// V2 scenarios assert the same #main-content invariant against the new chrome.
type ShellVariant = "legacy" | "v2"

async function waitForSimulator(
  page: Page,
  shell: ShellVariant = "v2",
  initialPath?: string
) {
  await prepareSimulatorContext(page)
  const url = new URL(simulatorUrlWithSearch({ shell }))
  if (initialPath) url.pathname = initialPath
  await page.goto(url.href, {
    waitUntil: "commit",
    timeout: 20_000,
  })
  await page.waitForFunction(
    () =>
      !!window.__dittoSimulator && !!document.querySelector("#main-content"),
    undefined,
    { timeout: 30_000 }
  )
  await dismissBlockingOverlays(page)
  // The first #main-content can mount before startup query hydration finishes.
  // Installing a scenario probe at that point attributes an expected bootstrap
  // replacement to whichever scenario happens to run next, so the failure
  // moves between otherwise-independent cases on slower CI runners. Wait for
  // a quiet shell window before measuring scenario-owned mutations.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const root = document.getElementById("root")!
        let settleTimer = 0
        const settle = () => {
          window.clearTimeout(settleTimer)
          settleTimer = window.setTimeout(() => {
            observer.disconnect()
            resolve()
          }, 1_000)
        }
        const observer = new MutationObserver((mutations) => {
          if (
            mutations.some((mutation) =>
              Array.from(mutation.removedNodes).some(
                (node) =>
                  node.nodeType === Node.ELEMENT_NODE &&
                  ((node as Element).id === "main-content" ||
                    !!(node as Element).querySelector?.("#main-content"))
              )
            )
          ) {
            settle()
          }
        })
        observer.observe(root, { childList: true, subtree: true })
        settle()
      })
  )
}

async function runOAuthConsentLayout(page: Page) {
  const common = {
    oauthConsent: "1",
    redirect_uri: "https://client.example/callback",
    state: "simulator-state",
    code_challenge: "simulator-challenge",
    code_challenge_method: "S256",
    response_type: "code",
    scope:
      "openid email profile credits:spend memory:read memory:write memory:delete memory:publish offline_access",
  }
  await page.goto(
    oauthConsentSimulatorUrl({
      ...common,
      client_id: "https://claude.ai/.well-known/mcp-oauth-client-metadata",
    }),
    { waitUntil: "commit", timeout: 20_000 }
  )
  await page.getByText("Authorize Application", { exact: true }).waitFor()

  const mcpPermissionLists = await page
    .getByLabel("Requested permissions")
    .count()
  const mcpSpendingControls = await page
    .getByRole("checkbox", { name: "Spend your Ditto credits" })
    .count()
  if (mcpPermissionLists !== 0 || mcpSpendingControls !== 0) {
    throw new Error(
      `MCP consent exposed app-only controls: ${JSON.stringify({ mcpPermissionLists, mcpSpendingControls })}`
    )
  }

  const scrollRoot = page.getByTestId("oauth-consent-scroll")
  const before = await scrollRoot.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    scrollTop: element.scrollTop,
    overflowY: getComputedStyle(element).overflowY,
  }))
  if (
    before.scrollHeight <= before.clientHeight ||
    before.overflowY !== "auto"
  ) {
    throw new Error(
      `OAuth consent is not vertically scrollable: ${JSON.stringify(before)}`
    )
  }
  await scrollRoot.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  await page.getByRole("button", { name: "Continue" }).scrollIntoViewIfNeeded()
  const after = await scrollRoot.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    scrollTop: element.scrollTop,
  }))
  if (after.scrollTop <= 0) {
    throw new Error(`OAuth consent did not scroll: ${JSON.stringify(after)}`)
  }
  const continueVisible = await page
    .getByRole("button", { name: "Continue" })
    .isVisible()
  if (!continueVisible) throw new Error("Continue action is not reachable")

  await page.setViewportSize({ width: 390, height: 667 })
  await page.reload({ waitUntil: "commit", timeout: 20_000 })
  await page.getByText("Authorize Application", { exact: true }).waitFor()
  const mobileScrollRoot = page.getByTestId("oauth-consent-scroll")
  const mobileBefore = await mobileScrollRoot.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    scrollTop: element.scrollTop,
    overflowY: getComputedStyle(element).overflowY,
  }))
  if (
    mobileBefore.scrollHeight <= mobileBefore.clientHeight ||
    mobileBefore.overflowY !== "auto"
  ) {
    throw new Error(
      `Mobile OAuth consent is not vertically scrollable: ${JSON.stringify(mobileBefore)}`
    )
  }
  await mobileScrollRoot.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  await page.getByRole("button", { name: "Continue" }).scrollIntoViewIfNeeded()
  const mobileAfter = await mobileScrollRoot.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    scrollTop: element.scrollTop,
  }))
  if (mobileAfter.scrollTop <= 0) {
    throw new Error(
      `Mobile OAuth consent did not scroll: ${JSON.stringify(mobileAfter)}`
    )
  }

  await page.goto(
    oauthConsentSimulatorUrl({ ...common, client_id: "simulator-app" }),
    { waitUntil: "commit", timeout: 20_000 }
  )
  await page
    .getByText("Sign in to Simulator App with Ditto", { exact: true })
    .waitFor()
  const appPermissionLists = await page
    .getByLabel("Requested permissions")
    .count()
  const appSpendingControls = await page
    .getByRole("checkbox", { name: "Spend your Ditto credits" })
    .count()
  if (appPermissionLists !== 1 || appSpendingControls !== 1) {
    throw new Error(
      `Registered app consent lost app controls: ${JSON.stringify({ appPermissionLists, appSpendingControls })}`
    )
  }

  return {
    desktopViewport: { width: 980, height: 480 },
    mobileViewport: page.viewportSize(),
    mcpPermissionLists,
    mcpSpendingControls,
    before,
    after,
    continueVisible,
    mobileBefore,
    mobileAfter,
    appPermissionLists,
    appSpendingControls,
  }
}

async function runMemoryMapLegendCollapse(page: Page, initiallyOpen: boolean) {
  await page.goto(simulatorUrlWithSearch({ snapshot: "memories:map" }), {
    waitUntil: "commit",
    timeout: 20_000,
  })
  await page
    .getByRole("button", { name: /^Explore .+, \d+ subjects$/ })
    .first()
    .click()
  await page.waitForFunction(
    () =>
      !!window.__dittoSimulator &&
      !!document.querySelector("#memory-map-legend"),
    undefined,
    { timeout: 30_000 }
  )
  await dismissBlockingOverlays(page)

  const toggle = page.getByRole("button", { name: "Legend" })
  const panel = page.locator("#memory-map-legend")
  await toggle.waitFor({ state: "visible", timeout: 30_000 })

  const initialExpanded = await toggle.getAttribute("aria-expanded")
  if (initialExpanded !== String(initiallyOpen)) {
    throw new Error(
      `legend initial aria-expanded was ${initialExpanded}, expected ${initiallyOpen}`
    )
  }
  if ((await panel.isVisible()) !== initiallyOpen) {
    throw new Error(`legend initial visibility did not match ${initiallyOpen}`)
  }

  await toggle.press("Enter")
  const toggledOpen = !initiallyOpen
  await page.waitForFunction(
    ({ open }) => {
      const button = document.querySelector<HTMLButtonElement>(
        'button[aria-controls="memory-map-legend"]'
      )
      const legend = document.querySelector<HTMLElement>("#memory-map-legend")
      return (
        button?.getAttribute("aria-expanded") === String(open) &&
        !!legend &&
        legend.getClientRects().length > 0 === open
      )
    },
    { open: toggledOpen }
  )

  await toggle.click()
  await page.waitForFunction(
    ({ open }) => {
      const button = document.querySelector<HTMLButtonElement>(
        'button[aria-controls="memory-map-legend"]'
      )
      const legend = document.querySelector<HTMLElement>("#memory-map-legend")
      return (
        button?.getAttribute("aria-expanded") === String(open) &&
        !!legend &&
        legend.getClientRects().length > 0 === open
      )
    },
    { open: initiallyOpen }
  )

  return {
    initiallyOpen,
    keyboardToggle: true,
    pointerToggle: true,
  }
}

async function installStabilityProbe(page: Page) {
  await page.evaluate(() => {
    const existing = window.__dittoStabilityProbe
    existing?.observer?.disconnect()
    existing?.restoreFocus?.()

    let mainContentRemovals = 0
    let mainContentRemovalPendingQueries: unknown[] = []
    let mainContentRemovalEvents: Array<Record<string, unknown>> = []
    let composerRemovals = 0
    let composerRemovalEvents: Array<Record<string, unknown>> = []
    let composerAdditions = 0
    let composerFocusCalls = 0
    let composerFocusEvents = 0
    let composerBlurEvents = 0
    const originalFocus = HTMLTextAreaElement.prototype.focus

    const isComposerTextarea = (element: Element | null) =>
      element instanceof HTMLTextAreaElement &&
      element.matches("textarea[data-testid='chat-composer-textarea']")
    const containsComposerTextarea = (node: Node) =>
      node.nodeType === Node.ELEMENT_NODE &&
      (isComposerTextarea(node as Element) ||
        !!(node as Element).querySelector?.(
          "textarea[data-testid='chat-composer-textarea']"
        ))

    HTMLTextAreaElement.prototype.focus = function focusWithProbe(...args) {
      if (isComposerTextarea(this)) {
        composerFocusCalls += 1
      }
      return originalFocus.apply(this, args as Parameters<typeof originalFocus>)
    }

    const onFocusIn = (event: FocusEvent) => {
      if (isComposerTextarea(event.target as Element | null)) {
        composerFocusEvents += 1
      }
    }
    const onFocusOut = (event: FocusEvent) => {
      if (isComposerTextarea(event.target as Element | null)) {
        composerBlurEvents += 1
      }
    }
    document.addEventListener("focusin", onFocusIn, true)
    document.addEventListener("focusout", onFocusOut, true)

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.removedNodes) {
          if (
            node.nodeType === Node.ELEMENT_NODE &&
            ((node as Element).id === "main-content" ||
              !!(node as Element).querySelector?.("#main-content"))
          ) {
            mainContentRemovals += 1
            mainContentRemovalPendingQueries =
              window.__dittoSimulator
                ?.queryStates?.()
                .filter(
                  (query) =>
                    query.status === "pending" &&
                    !query.hasData &&
                    query.observerCount > 0
                )
                .map((query) => query.queryKey) ?? []
            mainContentRemovalEvents.push({
              href: location.href,
              removedNode:
                node.nodeType === Node.ELEMENT_NODE
                  ? {
                      tag: (node as Element).tagName,
                      id: (node as Element).id,
                      className: (node as Element).className,
                    }
                  : null,
              activeElement:
                document.activeElement instanceof HTMLElement
                  ? {
                      tag: document.activeElement.tagName,
                      id: document.activeElement.id,
                      className: document.activeElement.className,
                    }
                  : null,
              isWidescreen: matchMedia("(min-width: 1280px)").matches,
              rootChildren: Array.from(
                document.getElementById("root")?.children ?? []
              ).map((child) => ({
                tag: child.tagName,
                id: child.id,
                className: child.className,
              })),
            })
          }
          if (containsComposerTextarea(node)) {
            composerRemovals += 1
            composerRemovalEvents.push({
              href: location.href,
              removedNode:
                node.nodeType === Node.ELEMENT_NODE
                  ? {
                      tag: (node as Element).tagName,
                      id: (node as Element).id,
                      className: (node as Element).className,
                    }
                  : null,
              activeElement:
                document.activeElement instanceof HTMLElement
                  ? {
                      tag: document.activeElement.tagName,
                      id: document.activeElement.id,
                      className: document.activeElement.className,
                    }
                  : null,
              composerShellClass:
                document.querySelector(".home-compose-shell")?.className ??
                document.querySelector(".chat-compose-boundary")?.className ??
                null,
              composerShellHtml: (
                document.querySelector(".home-compose-shell") ??
                document.querySelector(".chat-compose-boundary")
              )?.innerHTML.slice(0, 240),
            })
          }
        }
        for (const node of mutation.addedNodes) {
          if (containsComposerTextarea(node)) {
            composerAdditions += 1
          }
        }
      }
    })

    observer.observe(document.getElementById("root")!, {
      childList: true,
      subtree: true,
    })

    window.__dittoStabilityProbe = {
      observer,
      resetFocusCount: () => {
        composerFocusCalls = 0
        composerFocusEvents = 0
        composerBlurEvents = 0
      },
      resetComposerMutationCount: () => {
        composerRemovals = 0
        composerRemovalEvents = []
        composerAdditions = 0
      },
      resetMainContentRemovalCount: () => {
        mainContentRemovals = 0
        mainContentRemovalPendingQueries = []
        mainContentRemovalEvents = []
      },
      restoreFocus: () => {
        HTMLTextAreaElement.prototype.focus = originalFocus
        document.removeEventListener("focusin", onFocusIn, true)
        document.removeEventListener("focusout", onFocusOut, true)
      },
      snapshot: () => ({
        mainContentRemovals,
        mainContentRemovalPendingQueries,
        mainContentRemovalEvents,
        composerRemovals,
        composerRemovalEvents,
        composerAdditions,
        composerFocusCalls,
        composerFocusEvents,
        composerBlurEvents,
      }),
    }
  })
}

async function stabilitySnapshot(page: Page): Promise<StabilitySnapshot> {
  return page.evaluate(() => window.__dittoStabilityProbe!.snapshot())
}

async function installSettingsAppsToggleProbe(page: Page) {
  await page.evaluate(() => {
    window.__dittoSettingsAppsToggleProbe?.observer.disconnect()

    const root = document.getElementById("root")
    const mainContent = document.getElementById("main-content")
    const settingsPanel = document.querySelector(".settings-surface-panel")
    const appsContent = document.querySelector(".settings-apps-content")
    if (!root || !mainContent || !settingsPanel || !appsContent) {
      throw new Error("Settings Apps probe targets are not mounted")
    }

    let settingsPanelRemovals = 0
    let appsContentRemovals = 0
    const removedTarget = (node: Node, target: Element) =>
      node === target ||
      (node.nodeType === Node.ELEMENT_NODE &&
        (node as Element).contains(target))

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.removedNodes) {
          if (removedTarget(node, settingsPanel)) settingsPanelRemovals += 1
          if (removedTarget(node, appsContent)) appsContentRemovals += 1
        }
      }
    })
    observer.observe(root, { childList: true, subtree: true })

    window.__dittoSettingsAppsToggleProbe = {
      observer,
      snapshot: () => ({
        mainContentStable:
          document.getElementById("main-content") === mainContent,
        settingsPanelStable:
          document.querySelector(".settings-surface-panel") === settingsPanel,
        appsContentStable:
          document.querySelector(".settings-apps-content") === appsContent,
        settingsPanelRemovals,
        appsContentRemovals,
      }),
    }
  })
}

async function settingsAppsToggleSnapshot(
  page: Page
): Promise<SettingsAppsToggleSnapshot> {
  return page.evaluate(() => window.__dittoSettingsAppsToggleProbe!.snapshot())
}

async function settingsAppsLayoutSnapshot(
  page: Page
): Promise<SettingsAppsLayoutSnapshot> {
  return page.evaluate(() => {
    const chatFeed = document.querySelector(
      ".chat-feed-container"
    ) as HTMLElement | null
    const settingsScroll = document.querySelector(
      ".settings-surface-scroll"
    ) as HTMLElement | null
    const settingsSurface = document.querySelector(
      ".settings-surface-content"
    ) as HTMLElement | null
    const appsContent = document.querySelector(
      ".settings-apps-content"
    ) as HTMLElement | null
    if (!chatFeed || !settingsScroll || !settingsSurface || !appsContent) {
      throw new Error("Settings Apps layout probe targets are not mounted")
    }

    const settingsRect = settingsSurface.getBoundingClientRect()
    return {
      chatFeedScrollTop: chatFeed.scrollTop,
      settingsScrollTop: settingsScroll.scrollTop,
      settingsSurfaceTop: settingsRect.top,
      settingsSurfaceBottom: settingsRect.bottom,
      appsHeight: appsContent.getBoundingClientRect().height,
      appsScrollHeight: appsContent.scrollHeight,
    }
  })
}

function assertSettingsAppsLayoutStable(
  before: SettingsAppsLayoutSnapshot,
  after: SettingsAppsLayoutSnapshot,
  phase: string
) {
  const geometryDelta = Math.max(
    Math.abs(after.settingsSurfaceTop - before.settingsSurfaceTop),
    Math.abs(after.settingsSurfaceBottom - before.settingsSurfaceBottom),
    Math.abs(after.appsHeight - before.appsHeight),
    Math.abs(after.appsScrollHeight - before.appsScrollHeight)
  )
  const settingsScrollDelta = Math.abs(
    after.settingsScrollTop - before.settingsScrollTop
  )
  if (
    after.chatFeedScrollTop !== 0 ||
    geometryDelta > 2 ||
    settingsScrollDelta > 2
  ) {
    throw new Error(
      `Settings Apps layout shifted after Google toggle ${phase}: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`
    )
  }
}

async function runSettingsAppsGoogleToggleStability(page: Page) {
  await page.evaluate(() =>
    window.__dittoStabilityProbe!.resetMainContentRemovalCount()
  )
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("apps"))
  await page.locator(".settings-apps-content").waitFor({
    state: "visible",
    timeout: 30_000,
  })
  // Google's accounts and per-service toggles moved into the Google Workspace
  // app dialog when Apps absorbed the Connections tab. Open it, then drive the
  // same toggle: the invariant under test is that the settings shell BEHIND the
  // dialog neither scrolls nor remounts.
  await page
    .getByRole("button", {
      name: "Open Google Workspace (legacy)",
      exact: true,
    })
    .click()
  // Identify the dialog by the control this scenario drives rather than by its
  // heading text, which differs between the V1 card and the V2 legacy entry
  // point. Scoping matters for the teardown at the end: an unscoped wait would
  // be satisfied by any dialog, including one a previous scenario left open.
  const googleDialog = page.locator('[data-slot="dialog-content"]').filter({
    has: page.locator('[role="group"][aria-label="Toggle Gmail"]'),
  })
  await googleDialog.getByText("maya@omniaura.ai", { exact: true }).waitFor({
    state: "visible",
    timeout: 30_000,
  })
  if ((await googleDialog.getAttribute("role")) !== "dialog") {
    throw new Error("Google Workspace Manage surface is missing role=dialog")
  }
  const emptyCardCount = await page
    .locator(".settings-apps-content > [data-slot='card']")
    .evaluateAll(
      (cards) => cards.filter((card) => !card.textContent?.trim()).length
    )
  if (emptyCardCount > 0) {
    throw new Error(
      `Settings Apps rendered ${emptyCardCount} empty top-level card(s)`
    )
  }

  const gmailSwitch = page.locator('[role="group"][aria-label="Toggle Gmail"]')
  const gmailToggle = gmailSwitch.locator('input[role="switch"]')
  const gmailControl = gmailSwitch.locator('[id$="-control"]')
  await gmailToggle.waitFor({ state: "attached", timeout: 30_000 })
  if (await gmailToggle.isDisabled()) {
    throw new Error("Gmail toggle is disabled in the connected simulator state")
  }
  if (await gmailToggle.isChecked()) {
    throw new Error("Gmail toggle should start unchecked")
  }

  // The legacy controls now live in the app's Manage dialog. A switch click may
  // focus Kobalte's visually hidden input, but it must not scroll or remount
  // the underlying Settings and ChatFeed shells.
  await page.evaluate(() => {
    const gmailControl = document.querySelector(
      '[role="group"][aria-label="Toggle Gmail"] [id$="-control"]'
    ) as HTMLElement | null
    const chatFeed = document.querySelector(
      ".chat-feed-container"
    ) as HTMLElement | null
    if (!gmailControl || !chatFeed) return

    // Inside the dialog's own scroller. A switch click may focus Kobalte's
    // visually hidden input, and that focus must not scroll the shell behind.
    gmailControl.scrollIntoView({ block: "center" })
    chatFeed.scrollTop = 0
  })
  await installSettingsAppsToggleProbe(page)
  const beforeLayout = await settingsAppsLayoutSnapshot(page)

  await gmailControl.click()
  await page.waitForFunction(
    () =>
      (
        document.querySelector(
          '[role="group"][aria-label="Toggle Gmail"] input[role="switch"]'
        ) as HTMLInputElement | null
      )?.checked === true,
    undefined,
    { timeout: 10_000 }
  )
  await page
    .locator(".v2-settings-row-description", { hasText: "1 service on" })
    .first()
    .waitFor({ state: "visible", timeout: 10_000 })
  const afterEnableLayout = await settingsAppsLayoutSnapshot(page)
  assertSettingsAppsLayoutStable(beforeLayout, afterEnableLayout, "on")

  await gmailControl.click()
  await page.waitForFunction(
    () =>
      (
        document.querySelector(
          '[role="group"][aria-label="Toggle Gmail"] input[role="switch"]'
        ) as HTMLInputElement | null
      )?.checked === false,
    undefined,
    { timeout: 10_000 }
  )
  const afterDisableLayout = await settingsAppsLayoutSnapshot(page)
  assertSettingsAppsLayoutStable(afterEnableLayout, afterDisableLayout, "off")

  const appsSnapshot = await settingsAppsToggleSnapshot(page)
  const shellSnapshot = await stabilitySnapshot(page)
  if (
    !appsSnapshot.mainContentStable ||
    !appsSnapshot.settingsPanelStable ||
    !appsSnapshot.appsContentStable ||
    appsSnapshot.settingsPanelRemovals > 0 ||
    appsSnapshot.appsContentRemovals > 0
  ) {
    throw new Error(
      `Settings Apps DOM was replaced during Google toggle: ${JSON.stringify(appsSnapshot)}`
    )
  }
  if (shellSnapshot.mainContentRemovals > 0) {
    throw new Error(
      `#main-content was removed ${shellSnapshot.mainContentRemovals} time(s); pending queries=${JSON.stringify(shellSnapshot.mainContentRemovalPendingQueries)}; events=${JSON.stringify(shellSnapshot.mainContentRemovalEvents)}`
    )
  }

  const gmailEnabledAfterSecondToggle = await gmailToggle.isChecked()
  // Subsequent scenarios navigate Settings through simulator controls. Close
  // the modal first, matching the only path a user can take before selecting a
  // different Settings tab; leaving the blocking portal mounted makes later
  // direct state changes exercise an impossible stacked-surface state.
  await page.keyboard.press("Escape")
  await googleDialog.waitFor({ state: "detached", timeout: 10_000 })

  return {
    ...appsSnapshot,
    chatFeedScrollTop: afterDisableLayout.chatFeedScrollTop,
    settingsScrollTop: afterDisableLayout.settingsScrollTop,
    mainContentRemovals: shellSnapshot.mainContentRemovals,
    gmailEnabledAfterSecondToggle,
  }
}

async function runSettingsAppsCatalogResetStability(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("apps"))
  const panel = page.locator(".settings-surface-scroll")
  const content = page.locator(".settings-apps-content")
  await content.waitFor({ state: "visible", timeout: 30_000 })
  const search = content.getByRole("searchbox")
  await search.fill("Gmail")
  const gmail = content.getByRole("button", { name: "Open Gmail", exact: true })
  await gmail.waitFor()
  await gmail.click()
  const dialog = page.getByRole("dialog", { name: "Manage Gmail accounts" })
  await dialog.waitFor()
  await dialog.getByRole("button", { name: "Edit label" }).click()
  const alias = dialog.getByRole("textbox", {
    name: "Label for Gmail account",
  })
  await alias.fill("QA unsaved label")
  await page.waitForTimeout(650)

  const before = await panel.evaluate(async (element) => {
    await document.fonts.ready
    const apps = document.querySelector(".settings-apps-content")!
    const search = apps.querySelector<HTMLInputElement>('input[type="search"]')!
    const gmail = apps
      .querySelector<HTMLButtonElement>(
        '.v2-settings-row-open[aria-label="Open Gmail"]'
      )!
      .closest(".v2-connection-row")!
    const dialog = [
      ...document.querySelectorAll<HTMLElement>('[role="dialog"]'),
    ].find((candidate) =>
      candidate.textContent?.includes("Manage Gmail accounts")
    )!
    const alias = dialog.querySelector<HTMLInputElement>(
      'input[placeholder="Optional label, e.g. Work"]'
    )!
    gmail.setAttribute("data-apps-catalog-probe", "gmail")
    alias.focus({ preventScroll: true })
    element.scrollTop = Math.min(
      400,
      element.scrollHeight - element.clientHeight
    )
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
    const targets = [
      document.querySelector("#main-content")!,
      element,
      apps,
      gmail,
      dialog,
      alias,
    ]
    const removals: number[] = []
    // What was removed, not just that something was. A bare index cannot tell a
    // real remount from a re-parent: CI reports removals [1,2,3] with every
    // captured reference still connected and scroll, focus, search, draft and
    // dialog geometry all preserved, which is either a wrapper being moved or a
    // genuine remount that happened to preserve state. Those need opposite
    // fixes, and the index alone cannot choose between them.
    //
    // `self` separates "the target itself was removed" from "an ancestor was".
    // `reconnected` is read INSIDE the mutation callback, so it distinguishes a
    // move (insert-before-remove, still connected) from a real detach.
    const removalDetail: string[] = []
    const describe = (node: Node) => {
      const el = node instanceof Element ? node : null
      if (!el) return node.nodeName
      const cls =
        typeof el.className === "string" && el.className.trim()
          ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".")
          : ""
      return `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${cls}`
    }
    const scrolls = [element.scrollTop]
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const node of mutation.removedNodes)
          targets.forEach((target, index) => {
            if (node === target || node.contains(target)) {
              removals.push(index)
              if (removalDetail.length < 8)
                removalDetail.push(
                  `${index}:${describe(node)}|self=${node === target}|reconnected=${target.isConnected}`
                )
            }
          })
    })
    const onScroll = () => scrolls.push(element.scrollTop)
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", onScroll)
    const snapshot = () => {
      const rect = dialog.getBoundingClientRect()
      const query = window
        .__dittoSimulator!.queryStates()
        .find(
          (candidate) =>
            candidate.queryKey[0] === "composio-apps" &&
            candidate.observerCount > 0
        )
      return {
        top: element.scrollTop,
        connected: targets.every((target) => target.isConnected),
        focused: document.activeElement === alias,
        search: search.value,
        alias: alias.value,
        dialogTop: rect.top,
        dialogHeight: rect.height,
        removals: [...removals],
        removalDetail: [...removalDetail],
        scrolls: [...scrolls],
        query: query
          ? { status: query.status, fetchStatus: query.fetchStatus }
          : null,
      }
    }
    ;(window as Window & { __appsCatalogProbe?: unknown }).__appsCatalogProbe =
      {
        snapshot,
        dispose: () => {
          observer.disconnect()
          element.removeEventListener("scroll", onScroll)
        },
      }
    return snapshot()
  })
  if (before.top < 100)
    throw new Error(
      `Apps catalog was not scrollable: ${JSON.stringify(before)}`
    )

  const reset = page
    .evaluate(() => window.__dittoSimulator!.resetAppsCatalog(600))
    .then(
      () => null,
      (error: unknown) => error
    )
  const checks: Record<string, unknown>[] = []
  for (const phase of ["pending", "settled"] as const) {
    if (phase === "pending") await page.waitForTimeout(100)
    else {
      const error = await reset
      if (error) throw error
    }
    const snapshot = await page.evaluate(() =>
      (
        window as typeof window & {
          __appsCatalogProbe: {
            snapshot: () => {
              top: number
              connected: boolean
              focused: boolean
              search: string
              alias: string
              dialogTop: number
              dialogHeight: number
              removals: number[]
              removalDetail: string[]
              scrolls: number[]
              query: { status: string; fetchStatus: string } | null
            }
          }
        }
      ).__appsCatalogProbe.snapshot()
    )
    if (
      !snapshot.connected ||
      !snapshot.focused ||
      snapshot.search !== "Gmail" ||
      snapshot.alias !== "QA unsaved label" ||
      snapshot.removals.length ||
      Math.abs(snapshot.top - before.top) > 2 ||
      snapshot.scrolls.some((top) => Math.abs(top - before.top) > 2) ||
      Math.abs(snapshot.dialogTop - before.dialogTop) > 2 ||
      Math.abs(snapshot.dialogHeight - before.dialogHeight) > 2 ||
      (phase === "pending" && snapshot.query?.fetchStatus !== "fetching") ||
      (phase === "settled" &&
        (snapshot.query?.status !== "success" ||
          snapshot.query.fetchStatus !== "idle"))
    )
      throw new Error(
        `Apps catalog changed during ${phase}: ${JSON.stringify({ before, snapshot })}`
      )
    checks.push({ phase, ...snapshot })
  }
  await page.evaluate(() =>
    (
      window as typeof window & { __appsCatalogProbe: { dispose: () => void } }
    ).__appsCatalogProbe.dispose()
  )
  return { before, checks }
}

async function runSettingsAccountQueryStability(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("general"))
  const account = page.locator(
    '.v2-account-surface[data-main-surface="account"]'
  )
  await account.waitFor({ state: "visible", timeout: 30_000 })
  await account
    .getByRole("button", { name: "Edit profile", exact: true })
    .click()
  const panel = page.locator(
    '.settings-surface-scroll[data-settings-tab="general"]'
  )
  await panel.waitFor({ state: "visible", timeout: 30_000 })
  const accountCard = panel.getByRole("region", {
    name: "Public profile",
    exact: true,
  })
  const firstName = accountCard.getByRole("textbox", { name: "First name" })
  if (
    !(await firstName.evaluate((element) => element === document.activeElement))
  ) {
    throw new Error("Edit profile did not focus the profile form directly")
  }
  await firstName.fill("Unsaved account draft")
  await firstName.focus()

  const before = await panel.evaluate((element) => {
    const input = element.querySelector<HTMLInputElement>(
      "input[name='firstName']"
    )
    const card = input?.closest(".v2-settings-group")
    const main = document.querySelector("#main-content")
    if (!card || !input || !main)
      throw new Error("Account probe targets are not mounted")
    element.scrollTop = Math.max(
      80,
      Math.floor((element.scrollHeight - element.clientHeight) * 0.65)
    )
    element.dispatchEvent(new Event("scroll", { bubbles: true }))
    const scrollEvents = [element.scrollTop]
    const removals = { main: 0, panel: 0, card: 0, input: 0 }
    const removedTarget = (node: Node, target: Element) =>
      node === target ||
      (node.nodeType === Node.ELEMENT_NODE &&
        (node as Element).contains(target))
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.removedNodes) {
          if (removedTarget(node, main)) removals.main += 1
          if (removedTarget(node, element)) removals.panel += 1
          if (removedTarget(node, card)) removals.card += 1
          if (removedTarget(node, input)) removals.input += 1
        }
      }
    })
    const onScroll = () => scrollEvents.push(element.scrollTop)
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", onScroll)
    ;(
      window as Window & {
        __dittoAccountProbe?: {
          observer: MutationObserver
          scrollEvents: number[]
          removals: Record<string, number>
          main: Element
          panel: Element
          card: Element
          input: Element
          dispose: () => void
        }
      }
    ).__dittoAccountProbe = {
      observer,
      scrollEvents,
      removals,
      main,
      panel: element,
      card,
      input,
      dispose: () => {
        observer.disconnect()
        element.removeEventListener("scroll", onScroll)
      },
    }
    input.focus({ preventScroll: true })
    return {
      top: element.scrollTop,
      max: element.scrollHeight - element.clientHeight,
      blocks: Array.from(element.firstElementChild?.children ?? []).map(
        (node) => ({
          text: node.textContent?.trim().slice(0, 32),
          height: (node as HTMLElement).offsetHeight,
          children: Array.from(node.children).map((child) => ({
            tag: child.tagName,
            text: child.textContent?.trim().slice(0, 20),
            height: (child as HTMLElement).offsetHeight,
          })),
        })
      ),
    }
  })
  if (before.top < 60 || before.max < 80) {
    throw new Error(
      `Account page was not tall enough to test scroll: ${JSON.stringify(before)}`
    )
  }

  const snapshot = async () =>
    panel.evaluate((element) => {
      const probe = (
        window as Window & {
          __dittoAccountProbe?: {
            main: Element
            panel: Element
            card: Element
            input: Element
            removals: Record<string, number>
            scrollEvents: number[]
          }
        }
      ).__dittoAccountProbe!
      return {
        top: element.scrollTop,
        sameMain:
          document.querySelector("#main-content") === probe.main &&
          probe.main.isConnected,
        samePanel: probe.panel === element && probe.panel.isConnected,
        sameCard: probe.card.isConnected,
        sameInput: probe.input.isConnected,
        focused: document.activeElement === probe.input,
        draft: (probe.input as HTMLInputElement).value,
        removals: probe.removals,
        scrollEvents: probe.scrollEvents,
      }
    })
  const assertStable = (
    state: Awaited<ReturnType<typeof snapshot>>,
    phase: string
  ) => {
    if (
      Math.abs(state.top - before.top) > 2 ||
      !state.sameMain ||
      !state.samePanel ||
      !state.sameCard ||
      !state.sameInput ||
      !state.focused ||
      state.draft !== "Unsaved account draft" ||
      Object.values(state.removals).some((count) => count > 0)
    ) {
      throw new Error(`Account lost state ${phase}: ${JSON.stringify(state)}`)
    }
  }

  const subcases: Array<Record<string, unknown>> = []
  await page.waitForTimeout(1_000)
  const idle = await snapshot()
  assertStable(idle, "while idle")
  for (const source of ["user", "aiConsent"] as const) {
    await firstName.evaluate((element) =>
      element.focus({ preventScroll: true })
    )
    await page.evaluate(
      ({ source }) =>
        void window.__dittoSimulator!.resetAccountQuery(source, 800),
      { source }
    )
    await page.waitForTimeout(120)
    const pending = await snapshot()
    assertStable(pending, `while ${source} was pending`)
    const pendingQuery = await page.evaluate(
      (source) =>
        window
          .__dittoSimulator!.queryStates()
          .find(
            (state) =>
              state.queryKey[0] ===
              (source === "user" ? "user" : "aiDataConsent")
          ),
      source
    )
    if (
      pendingQuery?.status !== "pending" ||
      pendingQuery.fetchStatus !== "fetching"
    ) {
      throw new Error(
        `Account ${source} did not enter delayed pending fetch: ${JSON.stringify(pendingQuery)}`
      )
    }
    await page.waitForFunction(
      (source) => {
        const prefix = source === "user" ? "user" : "aiDataConsent"
        return window.__dittoSimulator!.queryStates().some((state) => {
          const key = Array.isArray(state.queryKey)
            ? state.queryKey
            : [state.queryKey]
          return (
            key[0] === prefix && state.status === "success" && state.hasData
          )
        })
      },
      source,
      { timeout: 10_000 }
    )
    const settled = await snapshot()
    assertStable(settled, `after ${source} settled`)
    subcases.push({ source, pendingQuery, pending, settled })
  }

  await firstName.evaluate((element) => element.focus({ preventScroll: true }))
  await page.evaluate(() => window.__dittoSimulator!.refetchAccount())
  const refetched = await snapshot()
  assertStable(refetched, "after normal refetch")
  const final = await snapshot()
  const minScrollTop = Math.min(...final.scrollEvents)
  if (minScrollTop < 60) {
    throw new Error(
      `Account visibly hit the top: ${JSON.stringify(final.scrollEvents)}`
    )
  }
  await panel.evaluate(() => {
    const probe = (
      window as Window & { __dittoAccountProbe?: { dispose: () => void } }
    ).__dittoAccountProbe
    probe?.dispose()
  })
  await accountCard.getByRole("button", { name: "Cancel", exact: true }).click()
  await page.waitForFunction(() =>
    document.activeElement?.matches(".v2-account-edit-profile")
  )
  // A microtask focus can be lost when Suspense swaps the overview back in.
  // Verify it remains focused after that handoff has painted.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  )
  if (
    !(await account
      .getByRole("button", { name: "Edit profile", exact: true })
      .evaluate((element) => element === document.activeElement))
  ) {
    throw new Error(
      "Cancel lost Edit profile focus after the overview returned"
    )
  }
  return { before, minScrollTop, idle, subcases, refetched }
}

async function runSettingsFriendsQueryStability(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("friends"))
  const panel = page.locator(".settings-surface-scroll")
  const root = panel.locator("#friends-add-heading").locator("..")
  await root.waitFor({ state: "visible", timeout: 30_000 })
  const input = panel.getByRole("combobox", {
    name: "Add a friend",
  })
  await input.fill("jordan")
  await page.getByRole("option", { name: /@jordanlee/ }).waitFor({
    state: "visible",
    timeout: 10_000,
  })
  const friendRow = panel
    .getByRole("list", { name: "Friends", exact: true })
    .getByRole("listitem")
    .filter({ hasText: "Jordan Lee" })
  await friendRow.waitFor({ state: "visible", timeout: 10_000 })
  const requestRow = panel
    .getByRole("list", { name: "Incoming friend requests" })
    .getByRole("listitem")
    .filter({ hasText: "Sam Patel" })
  await requestRow.waitFor({ state: "visible", timeout: 10_000 })

  const before = await panel.evaluate((element) => {
    const root = element.querySelector("#friends-add-heading")?.parentElement
      ?.parentElement
    const input = element.querySelector<HTMLInputElement>(
      "#friend-search-input"
    )
    const row = Array.from(element.querySelectorAll("li")).find((item) =>
      item.textContent?.includes("Jordan Lee")
    )
    const requestRow = Array.from(element.querySelectorAll("li")).find((item) =>
      item.textContent?.includes("Sam Patel")
    )
    if (!root || !input || !row || !requestRow)
      throw new Error("Friends probe targets are not mounted")
    element.scrollTop = Math.max(
      60,
      Math.floor((element.scrollHeight - element.clientHeight) * 0.6)
    )
    element.dispatchEvent(new Event("scroll", { bubbles: true }))
    input.focus({ preventScroll: true })
    const scrollEvents = [element.scrollTop]
    const removals = { panel: 0, root: 0, input: 0, row: 0, requestRow: 0 }
    const removedTarget = (node: Node, target: Element) =>
      node === target ||
      (node.nodeType === Node.ELEMENT_NODE &&
        (node as Element).contains(target))
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.removedNodes) {
          if (removedTarget(node, element)) removals.panel += 1
          if (removedTarget(node, root)) removals.root += 1
          if (removedTarget(node, input)) removals.input += 1
          if (removedTarget(node, row)) removals.row += 1
          if (removedTarget(node, requestRow)) removals.requestRow += 1
        }
      }
    })
    const onScroll = () => scrollEvents.push(element.scrollTop)
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", onScroll)
    ;(
      window as Window & {
        __dittoFriendsProbe?: {
          panel: Element
          root: Element
          input: Element
          row: Element
          requestRow: Element
          removals: Record<string, number>
          scrollEvents: number[]
          dispose: () => void
        }
      }
    ).__dittoFriendsProbe = {
      panel: element,
      root,
      input,
      row,
      requestRow,
      removals,
      scrollEvents,
      dispose: () => {
        observer.disconnect()
        element.removeEventListener("scroll", onScroll)
      },
    }
    return {
      top: element.scrollTop,
      max: element.scrollHeight - element.clientHeight,
      rowTop: row.getBoundingClientRect().top,
    }
  })
  if (before.top < 40 || before.max < 60) {
    throw new Error(
      `Friends page was not tall enough to test scroll: ${JSON.stringify(before)}`
    )
  }

  const snapshot = async () =>
    panel.evaluate((element) => {
      const probe = (
        window as Window & {
          __dittoFriendsProbe?: {
            panel: Element
            root: Element
            input: Element
            row: Element
            requestRow: Element
            removals: Record<string, number>
            scrollEvents: number[]
          }
        }
      ).__dittoFriendsProbe!
      return {
        top: element.scrollTop,
        samePanel: probe.panel === element && probe.panel.isConnected,
        sameRoot: probe.root.isConnected,
        sameInput: probe.input.isConnected,
        sameRow: probe.row.isConnected,
        sameRequestRow: probe.requestRow.isConnected,
        rowTop: probe.row.getBoundingClientRect().top,
        focused: document.activeElement === probe.input,
        draft: (probe.input as HTMLInputElement).value,
        expanded: (probe.input as HTMLInputElement).getAttribute(
          "aria-expanded"
        ),
        removals: probe.removals,
        scrollEvents: probe.scrollEvents,
      }
    })
  const assertStable = (
    state: Awaited<ReturnType<typeof snapshot>>,
    phase: string
  ) => {
    if (
      Math.abs(state.top - before.top) > 2 ||
      Math.abs(state.rowTop - before.rowTop) > 2 ||
      !state.samePanel ||
      !state.sameRoot ||
      !state.sameInput ||
      !state.sameRow ||
      !state.sameRequestRow ||
      !state.focused ||
      state.draft !== "jordan" ||
      state.expanded !== "true" ||
      Object.values(state.removals).some((count) => count > 0)
    ) {
      throw new Error(`Friends lost state ${phase}: ${JSON.stringify(state)}`)
    }
  }

  const subcases: Array<Record<string, unknown>> = []
  for (const source of ["friends", "requests"] as const) {
    await input.evaluate((element) => element.focus({ preventScroll: true }))
    await page.evaluate(
      ({ source }) =>
        void window.__dittoSimulator!.resetFriendsQuery(source, 800),
      { source }
    )
    await page.waitForTimeout(120)
    const pending = await snapshot()
    assertStable(pending, `while ${source} was pending`)
    await page.waitForFunction(
      (source) => {
        const prefix = source === "friends" ? "friends" : "friend-requests"
        return window.__dittoSimulator!.queryStates().some((state) => {
          const key = Array.isArray(state.queryKey)
            ? state.queryKey
            : [state.queryKey]
          return (
            key[0] === prefix && state.status === "success" && state.hasData
          )
        })
      },
      source,
      { timeout: 10_000 }
    )
    const settled = await snapshot()
    assertStable(settled, `after ${source} settled`)
    subcases.push({ source, pending, settled })
  }

  await input.evaluate((element) => element.focus({ preventScroll: true }))
  await page.evaluate(() => window.__dittoSimulator!.refetchFriends())
  const refetched = await snapshot()
  assertStable(refetched, "after normal refetch")
  await page.evaluate(() =>
    window.__dittoSimulator!.failFriendsRefetch("friends")
  )
  const failed = await snapshot()
  assertStable(failed, "after background failure")
  const failedQuery = await page.evaluate(() =>
    window
      .__dittoSimulator!.queryStates()
      .find((state) => state.queryKey[0] === "friends")
  )
  if (failedQuery?.status !== "error" || !failedQuery.hasData) {
    throw new Error(
      `Friends failure did not retain cached data in an error state: ${JSON.stringify(failedQuery)}`
    )
  }
  const minScrollTop = Math.min(...failed.scrollEvents)
  await panel.evaluate(() => {
    const probe = (
      window as Window & { __dittoFriendsProbe?: { dispose: () => void } }
    ).__dittoFriendsProbe
    probe?.dispose()
  })
  return {
    before,
    minScrollTop,
    subcases,
    refetched,
    failed,
    failedQuery,
  }
}

/** This transfer-layout scenario exercises an existing legacy org wallet. */
async function withLegacyOrgBilling<T>(page: Page, scenario: () => Promise<T>) {
  const cleanup = () =>
    page.evaluate(async () => {
      window.__dittoSimulator!.clearEndpointOverride(
        /^\/api\/v5\/billing\/resources\?companyId=/
      )
      await window.__dittoSimulator!.refetchUsage()
    })
  try {
    await page.evaluate(async () => {
      window.__dittoSimulator!.setEndpointOverride(
        /^\/api\/v5\/billing\/resources\?companyId=/,
        {
          method: "GET",
          status: 200,
          body: {
            enabled: false,
            status: "legacy",
            creditUnitsPerUSD: 1_000_000_000,
            payerScope: "company",
            payerId: "sim-company",
            planVersion: "",
            planKey: "",
            planName: "",
            paidSeats: 0,
            periodStart: "",
            periodEnd: "",
            resources: [],
            capacities: [],
            ownerFunded: false,
            wallet: {
              balance: 0,
              reserved: 0,
              available: 0,
              debt: 0,
              overageEnabled: false,
              spendingBudgetCreditUnits: 0,
            },
            features: {
              review: false,
              customDomains: false,
              remoteControl: false,
            },
          },
        }
      )
      await window.__dittoSimulator!.refetchUsage()
    })
    return await scenario()
  } finally {
    await cleanup()
  }
}

async function runSettingsUsageQueryStability(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("usage"))
  // Usage nests the whole settings surface inside its own `.v2-usage-page`
  // scroller, which leaves `.settings-surface-scroll` inert at full content
  // height. The page element is an ancestor, so it still holds every control
  // this scenario drives — it is just the one that actually scrolls.
  const panel = page.locator(".v2-usage-page")
  await panel.locator(".v2-usage-provider-disclosure > summary").click()
  await panel.getByText("API Keys", { exact: true }).waitFor({
    state: "visible",
    timeout: 30_000,
  })
  const provider = panel.getByRole("button", { name: /OpenAI-compatible/ })
  await provider.click()
  const keyInput = panel.getByPlaceholder("Paste API key")
  await keyInput.fill(`sk-${"u".repeat(48)}`)
  const baseURLInput = panel.getByRole("textbox", { name: "Base URL" })
  await baseURLInput.fill("https://example.invalid/v1")
  const orgInput = panel.getByRole("textbox", {
    name: "Credits to transfer to Omni Aura",
  })
  await orgInput.fill("123456")
  await page.waitForFunction(
    () =>
      !window
        .__dittoSimulator!.queryStates()
        .some(
          (query) =>
            query.observerCount > 0 &&
            !query.hasData &&
            query.fetchStatus === "fetching"
        )
  )
  await page.waitForTimeout(650)
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
  })
  const before = await panel.evaluate((element) => {
    const root = element.firstElementChild
    const keyInput = element.querySelector<HTMLInputElement>(
      "input[placeholder='Paste API key']"
    )
    const orgInput = element.querySelector<HTMLInputElement>(
      "input[aria-label='Credits to transfer to Omni Aura']"
    )
    const orgCard = element.querySelector(
      "[data-testid='org-usage-sim-company']"
    )
    const provider = Array.from(element.querySelectorAll("button")).find(
      (button) => button.textContent?.includes("OpenAI-compatible")
    )
    if (!root || !keyInput || !orgInput || !orgCard || !provider)
      throw new Error("Usage probe targets are not mounted")
    element.scrollTop = Math.floor(
      (element.scrollHeight - element.clientHeight) * 0.42
    )
    element.dispatchEvent(new Event("scroll", { bubbles: true }))
    const removals = {
      panel: 0,
      root: 0,
      keyInput: 0,
      orgInput: 0,
      orgCard: 0,
      provider: 0,
    }
    const scrollEvents = [element.scrollTop]
    const targets = { root, keyInput, orgInput, orgCard, provider }
    const removedTarget = (node: Node, target: Element) =>
      node === target ||
      (node.nodeType === Node.ELEMENT_NODE &&
        (node as Element).contains(target))
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const node of mutation.removedNodes)
          for (const [name, target] of Object.entries(targets))
            if (removedTarget(node, target))
              removals[name as keyof typeof removals] += 1
    })
    const onScroll = () => scrollEvents.push(element.scrollTop)
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", onScroll)
    ;(window as any).__dittoUsageProbe = {
      panel: element,
      ...targets,
      removals,
      scrollEvents,
      dispose: () => {
        observer.disconnect()
        element.removeEventListener("scroll", onScroll)
      },
    }
    return {
      top: element.scrollTop,
      max: element.scrollHeight - element.clientHeight,
    }
  })
  if (before.top < 100)
    throw new Error(
      `Usage scroll baseline too small: ${JSON.stringify(before)}`
    )

  const snapshot = async () =>
    panel.evaluate((element) => {
      const p = (window as any).__dittoUsageProbe
      return {
        top: element.scrollTop,
        samePanel: p.panel === element && p.panel.isConnected,
        sameRoot: p.root.isConnected,
        sameKeyInput: p.keyInput.isConnected,
        sameOrgInput: p.orgInput.isConnected,
        sameOrgCard: p.orgCard.isConnected,
        sameProvider: p.provider.isConnected,
        keyDraft: p.keyInput.value,
        baseURLDraft:
          element.querySelector<HTMLInputElement>("#provider-base-url")?.value,
        orgDraft: p.orgInput.value,
        selectedProvider: p.provider.className.includes("border-primary"),
        focused:
          document.activeElement === p.keyInput
            ? "key"
            : document.activeElement === p.orgInput
              ? "org"
              : "other",
        removals: p.removals,
        scrollEvents: p.scrollEvents,
      }
    })
  const expectedKey = `sk-${"u".repeat(48)}`
  const assertStable = (
    state: Awaited<ReturnType<typeof snapshot>>,
    focus: "key" | "org",
    phase: string
  ) => {
    if (
      Math.abs(state.top - before.top) > 2 ||
      !state.samePanel ||
      !state.sameRoot ||
      !state.sameKeyInput ||
      !state.sameOrgInput ||
      !state.sameOrgCard ||
      !state.sameProvider ||
      state.keyDraft !== expectedKey ||
      state.baseURLDraft !== "https://example.invalid/v1" ||
      state.orgDraft !== "123456" ||
      !state.selectedProvider ||
      state.focused !== focus ||
      Object.values<number>(state.removals).some((count) => count > 0)
    )
      throw new Error(`Usage lost state ${phase}: ${JSON.stringify(state)}`)
  }
  const companyId = "sim-company"
  const cases = [
    { source: "providers", focus: "key" },
    { source: "keys", focus: "key" },
    { source: "companies", focus: "org" },
    { source: "credits", focus: "org" },
    { source: "usage", focus: "org" },
    { source: "user", focus: "org" },
    { source: "tiers", focus: "org" },
  ] as const
  const subcases: Array<Record<string, unknown>> = []
  for (const item of cases) {
    await (item.focus === "key" ? keyInput : orgInput).evaluate((el) =>
      el.focus({ preventScroll: true })
    )
    await page.evaluate(
      ({ source, companyId }) =>
        void window.__dittoSimulator!.resetUsageQuery(source, companyId, 800),
      { source: item.source, companyId }
    )
    await page.waitForTimeout(120)
    const pending = await snapshot()
    assertStable(pending, item.focus, `while ${item.source} pending`)
    await page.waitForTimeout(900)
    const settled = await snapshot()
    assertStable(settled, item.focus, `after ${item.source} settled`)
    subcases.push({ source: item.source, pending, settled })
  }
  await orgInput.evaluate((el) => el.focus({ preventScroll: true }))
  await page.evaluate(() => window.__dittoSimulator!.refetchUsage())
  const refetched = await snapshot()
  assertStable(refetched, "org", "after normal refetch")
  await panel.evaluate(() => (window as any).__dittoUsageProbe.dispose())
  return { before, subcases, refetched }
}

async function runSettingsInterfaceUserResetStability(page: Page) {
  await page.evaluate(() =>
    window.__dittoSimulator!.openSettingsTab("preferences")
  )
  const panel = page.locator(".settings-surface-scroll")
  const radio = panel.getByRole("radio", { name: "Enter starts a line" })
  await radio.waitFor({ state: "visible", timeout: 30_000 })
  // Appearance hydration changes font metrics during first paint. Establish
  // the scroll baseline only after that normal local-only initialization.
  await page.waitForTimeout(1_500)
  const before = await panel.evaluate((element) => {
    const radio = Array.from(element.querySelectorAll("[role='radio']")).find(
      (item) => item.textContent?.includes("Enter starts a line")
    )
    const language = element.querySelector("select[aria-label='App language']")
    const root = element.firstElementChild
    if (!radio || !language || !root)
      throw new Error("Interface probe targets are not mounted")
    element.scrollTop = Math.floor(
      (element.scrollHeight - element.clientHeight) * 0.75
    )
    element.dispatchEvent(new Event("scroll", { bubbles: true }))
    ;(radio as HTMLElement).focus({ preventScroll: true })
    const removals = { panel: 0, root: 0, radio: 0, language: 0 }
    const scrollEvents = [element.scrollTop]
    const targets = { root, radio, language }
    const removedTarget = (node: Node, target: Element) =>
      node === target ||
      (node.nodeType === Node.ELEMENT_NODE &&
        (node as Element).contains(target))
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const node of mutation.removedNodes)
          for (const [name, target] of Object.entries(targets))
            if (removedTarget(node, target))
              removals[name as keyof typeof removals] += 1
    })
    const onScroll = () => scrollEvents.push(element.scrollTop)
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", onScroll)
    ;(window as any).__dittoInterfaceProbe = {
      panel: element,
      ...targets,
      removals,
      scrollEvents,
      dispose: () => {
        observer.disconnect()
        element.removeEventListener("scroll", onScroll)
      },
    }
    return {
      top: element.scrollTop,
      max: element.scrollHeight - element.clientHeight,
      language: (language as HTMLSelectElement).value,
      checked: radio.getAttribute("aria-checked"),
    }
  })
  if (before.top < 100)
    throw new Error(
      `Interface scroll baseline too small: ${JSON.stringify(before)}`
    )
  const snapshot = () =>
    panel.evaluate((element) => {
      const p = (window as any).__dittoInterfaceProbe
      return {
        top: element.scrollTop,
        samePanel: p.panel === element && p.panel.isConnected,
        sameRoot: p.root.isConnected,
        sameRadio: p.radio.isConnected,
        sameLanguage: p.language.isConnected,
        focused: document.activeElement === p.radio,
        language: p.language.value,
        checked: p.radio.getAttribute("aria-checked"),
        removals: p.removals,
        scrollEvents: p.scrollEvents,
      }
    })
  const assertStable = (
    state: Awaited<ReturnType<typeof snapshot>>,
    phase: string
  ) => {
    if (
      Math.abs(state.top - before.top) > 2 ||
      !state.samePanel ||
      !state.sameRoot ||
      !state.sameRadio ||
      !state.sameLanguage ||
      !state.focused ||
      state.language !== before.language ||
      state.checked !== before.checked ||
      Object.values<number>(state.removals).some((count) => count > 0)
    )
      throw new Error(`Interface lost state ${phase}: ${JSON.stringify(state)}`)
  }
  await page.waitForTimeout(1_000)
  const idle = await snapshot()
  assertStable(idle, "while idle")
  await page.evaluate(
    () => void window.__dittoSimulator!.resetAccountQuery("user", 800)
  )
  await page.waitForTimeout(120)
  const pending = await snapshot()
  assertStable(pending, "while user pending")
  await page.waitForTimeout(900)
  const settled = await snapshot()
  assertStable(settled, "after user settled")
  await panel.evaluate(() => (window as any).__dittoInterfaceProbe.dispose())
  return { before, idle, pending, settled }
}

async function runSettingsKeyboardRecorderStability(page: Page) {
  await page.evaluate(() =>
    window.__dittoSimulator!.openSettingsTab("keyboard")
  )
  const panel = page.locator(".settings-surface-scroll")
  const button = panel.getByRole("button", {
    name: /Change Focus chat input shortcut/,
  })
  await button.waitFor({ state: "visible", timeout: 30_000 })
  await button.scrollIntoViewIfNeeded()
  await button.click()
  await panel.getByText("Press new keys…").waitFor({ state: "visible" })
  const before = await panel.evaluate((element) => {
    const button = Array.from(element.querySelectorAll("button")).find((item) =>
      item
        .getAttribute("aria-label")
        ?.includes("Change Focus chat input shortcut")
    )
    const root = element.firstElementChild
    const help = element.querySelector("#shortcut-recording-help")
    if (!button || !root || !help)
      throw new Error("Keyboard recorder probe targets are not mounted")
    const removals = { panel: 0, root: 0, button: 0 }
    const scrollEvents = [element.scrollTop]
    const targets = { root, button }
    const removedTarget = (node: Node, target: Element) =>
      node === target ||
      (node.nodeType === Node.ELEMENT_NODE &&
        (node as Element).contains(target))
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const node of mutation.removedNodes)
          for (const [name, target] of Object.entries(targets))
            if (removedTarget(node, target))
              removals[name as keyof typeof removals] += 1
    })
    const onScroll = () => scrollEvents.push(element.scrollTop)
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", onScroll)
    ;(window as any).__dittoKeyboardProbe = {
      panel: element,
      ...targets,
      removals,
      scrollEvents,
      label: button.getAttribute("aria-label"),
      dispose: () => {
        observer.disconnect()
        element.removeEventListener("scroll", onScroll)
      },
    }
    return {
      top: element.scrollTop,
      max: element.scrollHeight - element.clientHeight,
    }
  })
  if (before.top < 100)
    throw new Error(
      `Keyboard scroll baseline too small: ${JSON.stringify(before)}`
    )
  await page.waitForTimeout(1_000)
  const recording = await panel.evaluate((element) => {
    const p = (window as any).__dittoKeyboardProbe
    return {
      top: element.scrollTop,
      samePanel: p.panel === element && p.panel.isConnected,
      sameRoot: p.root.isConnected,
      sameButton: p.button.isConnected,
      focused: document.activeElement === p.button,
      help: !!element.querySelector("#shortcut-recording-help"),
      removals: p.removals,
      scrollEvents: p.scrollEvents,
    }
  })
  await page.keyboard.press("Escape")
  await panel.getByText("Press new keys…").waitFor({ state: "detached" })
  const canceled = await panel.evaluate((element) => {
    const p = (window as any).__dittoKeyboardProbe
    return {
      top: element.scrollTop,
      samePanel: p.panel === element && p.panel.isConnected,
      sameRoot: p.root.isConnected,
      sameButton: p.button.isConnected,
      focused: document.activeElement === p.button,
      help: !!element.querySelector("#shortcut-recording-help"),
      label: p.button.getAttribute("aria-label"),
      originalLabel: p.label,
      removals: p.removals,
      scrollEvents: p.scrollEvents,
    }
  })
  if (
    Math.abs(recording.top - before.top) > 2 ||
    !recording.samePanel ||
    !recording.sameRoot ||
    !recording.sameButton ||
    !recording.focused ||
    !recording.help ||
    Math.abs(canceled.top - before.top) > 2 ||
    !canceled.samePanel ||
    !canceled.sameRoot ||
    !canceled.sameButton ||
    !canceled.focused ||
    canceled.help ||
    canceled.label !== canceled.originalLabel ||
    Object.values<number>(canceled.removals).some((count) => count > 0)
  )
    throw new Error(
      `Keyboard recorder lost state: ${JSON.stringify({ recording, canceled })}`
    )
  await panel.evaluate(() => (window as any).__dittoKeyboardProbe.dispose())
  return { before, recording, canceled }
}

// The scenario originally exercised Settings -> Admin feature-flag rollout
// inputs; #2001 moved staff admin controls out of Settings entirely, so it now
// targets the Developer tab's query-backed app-creation form — same invariant:
// a background refetch of a query observed by the always-mounted Settings
// shell must not reset scroll, steal focus, drop the input draft, or remount
// #main-content.
async function openSettingsDeveloper(page: Page) {
  await page.evaluate(() =>
    window.__dittoSimulator!.openSettingsTab("developer")
  )
  await page.getByText("My apps").first().waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await page.locator(".settings-surface-scroll").waitFor({
    state: "visible",
    timeout: 30_000,
  })
}

// InferenceEndpointsSection (the endpoint list, editor, savings card, and
// traces) moved out of the Developer tab into its own top-level "Endpoints"
// tab. The expanded-endpoint retention scenarios below open it here; the shell
// invariant is identical — a background reset of a query the always-mounted
// Settings shell observes must not reset scroll, steal focus, drop the draft,
// or remount #main-content.
async function openSettingsEndpoints(page: Page) {
  await page.evaluate(() =>
    window.__dittoSimulator!.openSettingsTab("endpoints")
  )
  await page.getByText("Router", { exact: true }).first().waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await page.locator(".settings-surface-scroll").waitFor({
    state: "visible",
    timeout: 30_000,
  })
}

async function runSettingsDeveloperStability(page: Page) {
  await openSettingsDeveloper(page)

  const panel = page.locator(".settings-surface-scroll")
  const keyNameInput = panel.locator("input[placeholder='New app name']")
  await keyNameInput.waitFor({ state: "visible", timeout: 30_000 })

  await keyNameInput.scrollIntoViewIfNeeded()
  await panel.evaluate((element) => {
    element.dispatchEvent(new Event("scroll", { bubbles: true }))
  })
  await keyNameInput.fill("37")
  await keyNameInput.focus()
  const beforeTop = await panel.evaluate((element) => element.scrollTop)
  await page.evaluate(() => window.__dittoSimulator!.refetchDeveloperApps())
  await page.waitForTimeout(900)

  const afterTop = await panel.evaluate((element) => element.scrollTop)
  const value = await keyNameInput.inputValue()
  const activeElementStable = await keyNameInput.evaluate(
    (element) => document.activeElement === element
  )
  const snapshot = await stabilitySnapshot(page)
  const delta = Math.abs(afterTop - beforeTop)

  if (snapshot.mainContentRemovals > 0) {
    throw new Error(
      `#main-content was removed ${snapshot.mainContentRemovals} time(s); pending queries=${JSON.stringify(snapshot.mainContentRemovalPendingQueries)}; events=${JSON.stringify(snapshot.mainContentRemovalEvents)}`
    )
  }
  if (delta > 120) {
    throw new Error(
      `settings scroll moved ${delta.toFixed(1)}px (${beforeTop.toFixed(1)} -> ${afterTop.toFixed(1)})`
    )
  }
  if (!activeElementStable) {
    throw new Error("focused app name input lost focus during refetch")
  }
  if (value !== "37") {
    throw new Error(`app name draft value changed to ${value}`)
  }

  return {
    beforeTop,
    afterTop,
    scrollDelta: delta,
    mainContentRemovals: snapshot.mainContentRemovals,
  }
}

// A transient reset of any query observed by an expanded endpoint used to
// replace the Developer card, sending the settings scroller to its top. Keep
// these sources separate: endpoint metadata and organization permissions own
// the card; savings, observed models and keys are descendants that must not
// disturb an open editor either.
async function runExpandedEndpointResetStability(page: Page) {
  await openSettingsEndpoints(page)

  const panel = page.locator(".settings-surface-scroll")
  const card = panel.locator("[data-endpoint-slug='coding']")
  await card.waitFor({ state: "visible", timeout: 30_000 })
  await card.getByRole("button", { name: "Settings", exact: true }).click()

  const name = card.locator("#name-sim-endpoint-coding")
  const pickerSearch = card.locator("input[placeholder='Search models…']")
  await name.waitFor({ state: "visible", timeout: 15_000 })
  await card.getByRole("button", { name: "Change", exact: true }).click()
  await pickerSearch.waitFor({ state: "visible", timeout: 15_000 })
  // The picker is mounted before its catalog settles. Wait for its normal
  // simulator response to paint so that initial catalog growth cannot be
  // mistaken for a reset-induced scroll movement.
  await page.waitForTimeout(1_000)
  await card.getByTestId("inference-savings").waitFor({
    state: "visible",
    timeout: 15_000,
  })
  await card.getByText("Activity on this endpoint", { exact: true }).waitFor({
    state: "visible",
    timeout: 15_000,
  })
  await name.fill("Company endpoint draft survives reset")
  await name.focus()
  const before = await panel.evaluate((element) => {
    element.dataset.endpointStabilityProbe = "true"
    element.scrollTop = Math.max(
      120,
      Math.floor((element.scrollHeight - element.clientHeight) * 0.62)
    )
    element.dispatchEvent(new Event("scroll", { bubbles: true }))
    return {
      top: element.scrollTop,
      samePanel: element.dataset.endpointStabilityProbe === "true",
      max: element.scrollHeight - element.clientHeight,
    }
  })
  if (before.top < 100 || before.max < 200) {
    throw new Error(
      `expanded endpoint did not establish a meaningful scroll position: ${JSON.stringify(before)}`
    )
  }

  await panel.evaluate((element) => {
    const card = element.querySelector("[data-endpoint-slug='coding']")
    const name = element.querySelector("#name-sim-endpoint-coding")
    const picker = element.querySelector("input[placeholder='Search models…']")
    if (!card || !name || !picker) {
      throw new Error("expanded endpoint probe targets are not mounted")
    }
    const scrollEvents = [element.scrollTop]
    const removals: Record<string, number> = {
      panel: 0,
      card: 0,
      name: 0,
      picker: 0,
    }
    let panelRemovalPendingQueries: unknown[] = []
    const panelRemovalEvents: Array<Record<string, unknown>> = []
    const settingsSkeletonEvents: Array<Record<string, unknown>> = []
    const queryStateSnapshot = () =>
      window.__dittoSimulator
        ?.queryStates()
        .filter((query) => query.observerCount > 0)
        .map((query) => ({
          queryKey: query.queryKey,
          status: query.status,
          fetchStatus: query.fetchStatus,
          hasData: query.hasData,
        }))
    const targets = { card, name, picker }
    const removedTarget = (node: Node, target: Element) =>
      node === target ||
      (node.nodeType === Node.ELEMENT_NODE &&
        (node as Element).contains(target))
    const onScroll = () => scrollEvents.push(element.scrollTop)
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (
            node instanceof Element &&
            (node.matches('[role="status"][aria-label="Loading settings"]') ||
              !!node.querySelector(
                '[role="status"][aria-label="Loading settings"]'
              ))
          ) {
            settingsSkeletonEvents.push({
              queryStates: queryStateSnapshot(),
            })
          }
        }
        for (const node of mutation.removedNodes) {
          if (removedTarget(node, element)) {
            removals.panel += 1
            panelRemovalPendingQueries =
              window.__dittoSimulator
                ?.queryStates()
                .filter(
                  (query) =>
                    query.status === "pending" &&
                    !query.hasData &&
                    query.observerCount > 0
                )
                .map((query) => query.queryKey) ?? []
            panelRemovalEvents.push({
              removedNode:
                node instanceof HTMLElement
                  ? {
                      tag: node.tagName,
                      id: node.id,
                      className: node.className,
                    }
                  : { nodeType: node.nodeType },
              parent:
                mutation.target instanceof HTMLElement
                  ? {
                      tag: mutation.target.tagName,
                      id: mutation.target.id,
                      className: mutation.target.className,
                    }
                  : { nodeType: mutation.target.nodeType },
              queryStates: window.__dittoSimulator
                ?.queryStates()
                .filter(
                  (query) =>
                    query.observerCount > 0 &&
                    (query.status === "pending" || query.status === "error")
                )
                .map((query) => ({
                  queryKey: query.queryKey,
                  status: query.status,
                  hasData: query.hasData,
                })),
            })
          }
          for (const [targetName, target] of Object.entries(targets)) {
            if (removedTarget(node, target)) removals[targetName] += 1
          }
        }
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", onScroll)
    window.__dittoEndpointStabilityProbe = {
      scrollEvents,
      removals,
      panelRemovalPendingQueries,
      panelRemovalEvents,
      settingsSkeletonEvents,
      dispose: () => {
        observer.disconnect()
        element.removeEventListener("scroll", onScroll)
      },
    }
  })

  const endpointId = "sim-endpoint-coding"
  const sources = [
    {
      id: "endpoints",
      query: "endpoints",
    },
    { id: "companies", query: "companies" },
    {
      id: "savings",
      query: "savings",
    },
    {
      id: "models-seen",
      query: "modelsSeen",
    },
    { id: "tools", query: "tools" },
    {
      id: "keys",
      query: "keys",
    },
  ] as const
  const subcases: Array<Record<string, unknown>> = []

  for (const source of sources) {
    // Each source is an independent browser lifecycle. Keep the draft focused
    // without scrolling it back into view, so a prior source's asynchronous
    // browser focus bookkeeping cannot become this source's baseline.
    await name.evaluate((element) => element.focus({ preventScroll: true }))
    await page.evaluate(
      ({ query, endpointId }) => {
        // The targeted simulator control reuses its cached success payload and
        // delays only the next request, giving reset → pending → success.
        void window.__dittoSimulator!.resetExpandedEndpointQuery(
          endpointId,
          query as
            | "endpoints"
            | "companies"
            | "savings"
            | "modelsSeen"
            | "tools"
            | "keys",
          900
        )
      },
      { ...source, endpointId }
    )
    await page.waitForTimeout(120)

    const pending = await panel.evaluate((element) => ({
      top: element.scrollTop,
      samePanel: element.dataset.endpointStabilityProbe === "true",
      sameCard: element.querySelector("[data-endpoint-slug='coding']") !== null,
      sameName: element.querySelector("#name-sim-endpoint-coding") !== null,
      samePicker:
        element.querySelector("input[placeholder='Search models…']") !== null,
      focusedDraft:
        document.activeElement ===
        element.querySelector("#name-sim-endpoint-coding"),
      activeElement:
        document.activeElement instanceof HTMLElement
          ? {
              tag: document.activeElement.tagName,
              id: document.activeElement.id,
              placeholder: document.activeElement.getAttribute("placeholder"),
            }
          : null,
      draft: (
        element.querySelector(
          "#name-sim-endpoint-coding"
        ) as HTMLInputElement | null
      )?.value,
      max: element.scrollHeight - element.clientHeight,
      blocks: Array.from(element.firstElementChild?.children ?? []).map(
        (node) => ({
          text: node.textContent?.trim().slice(0, 32),
          height: (node as HTMLElement).offsetHeight,
          children: Array.from(node.children).map((child) => ({
            tag: child.tagName,
            text: child.textContent?.trim().slice(0, 20),
            height: (child as HTMLElement).offsetHeight,
          })),
        })
      ),
      nameDisabled: (
        element.querySelector(
          "#name-sim-endpoint-coding"
        ) as HTMLInputElement | null
      )?.disabled,
      removals: window.__dittoEndpointStabilityProbe?.removals,
      panelRemovalPendingQueries:
        window.__dittoEndpointStabilityProbe?.panelRemovalPendingQueries,
      panelRemovalEvents:
        window.__dittoEndpointStabilityProbe?.panelRemovalEvents,
      settingsSkeletonEvents:
        window.__dittoEndpointStabilityProbe?.settingsSkeletonEvents,
    }))
    if (
      pending.top < 100 ||
      Math.abs(pending.top - before.top) > 2 ||
      !pending.samePanel ||
      !pending.sameCard ||
      !pending.sameName ||
      !pending.samePicker ||
      !pending.focusedDraft ||
      pending.draft !== "Company endpoint draft survives reset"
    ) {
      throw new Error(
        `expanded endpoint lost state while ${source.id} was pending: ${JSON.stringify(pending)}`
      )
    }

    await page.waitForFunction(
      ({ query, endpointId }) => {
        const target =
          query === "endpoints"
            ? "inferenceEndpoints"
            : query === "companies"
              ? "companies"
              : query === "savings"
                ? "inferenceSavings"
                : query === "modelsSeen"
                  ? "inferenceModelsSeen"
                  : query === "tools"
                    ? "inferenceTools"
                    : "inferenceEndpointKeys"
        return window
          .__dittoSimulator!.queryStates()
          .some(
            (state) =>
              (Array.isArray(state.queryKey)
                ? state.queryKey
                : [state.queryKey])[0] === target &&
              (target === "inferenceEndpoints" ||
                target === "companies" ||
                target === "inferenceTools" ||
                (Array.isArray(state.queryKey)
                  ? state.queryKey
                  : [state.queryKey])[1] === endpointId) &&
              state.status === "success" &&
              state.hasData
          )
      },
      { query: source.query, endpointId },
      { timeout: 10_000 }
    )
    const settled = await panel.evaluate((element) => ({
      top: element.scrollTop,
      samePanel: element.dataset.endpointStabilityProbe === "true",
      sameCard: element.querySelector("[data-endpoint-slug='coding']") !== null,
      sameName: element.querySelector("#name-sim-endpoint-coding") !== null,
      samePicker:
        element.querySelector("input[placeholder='Search models…']") !== null,
      focusedDraft:
        document.activeElement ===
        element.querySelector("#name-sim-endpoint-coding"),
      activeElement:
        document.activeElement instanceof HTMLElement
          ? {
              tag: document.activeElement.tagName,
              id: document.activeElement.id,
              placeholder: document.activeElement.getAttribute("placeholder"),
            }
          : null,
      draft: (
        element.querySelector(
          "#name-sim-endpoint-coding"
        ) as HTMLInputElement | null
      )?.value,
      nameDisabled: (
        element.querySelector(
          "#name-sim-endpoint-coding"
        ) as HTMLInputElement | null
      )?.disabled,
      removals: window.__dittoEndpointStabilityProbe?.removals,
      panelRemovalPendingQueries:
        window.__dittoEndpointStabilityProbe?.panelRemovalPendingQueries,
      panelRemovalEvents:
        window.__dittoEndpointStabilityProbe?.panelRemovalEvents,
      settingsSkeletonEvents:
        window.__dittoEndpointStabilityProbe?.settingsSkeletonEvents,
    }))
    if (
      settled.top < 100 ||
      Math.abs(settled.top - before.top) > 2 ||
      !settled.samePanel ||
      !settled.sameCard ||
      !settled.sameName ||
      !settled.samePicker ||
      !settled.focusedDraft ||
      settled.draft !== "Company endpoint draft survives reset"
    ) {
      throw new Error(
        `expanded endpoint lost state after ${source.id} succeeded: ${JSON.stringify(settled)}`
      )
    }
    subcases.push({ source: source.id, pending, settled })
  }

  const probe = await page.evaluate(() => ({
    scrollEvents: window.__dittoEndpointStabilityProbe!.scrollEvents,
    removals: window.__dittoEndpointStabilityProbe!.removals,
    panelRemovalPendingQueries:
      window.__dittoEndpointStabilityProbe!.panelRemovalPendingQueries,
    panelRemovalEvents:
      window.__dittoEndpointStabilityProbe!.panelRemovalEvents,
    settingsSkeletonEvents:
      window.__dittoEndpointStabilityProbe!.settingsSkeletonEvents,
  }))
  await page.evaluate(() => window.__dittoEndpointStabilityProbe!.dispose())
  const minimumObservedScrollTop = Math.min(...probe.scrollEvents)
  if (minimumObservedScrollTop < 100) {
    throw new Error(
      `expanded endpoint visibly hit the top: min=${minimumObservedScrollTop}; events=${probe.scrollEvents.join(",")}`
    )
  }
  if (Object.values(probe.removals).some((count) => count > 0)) {
    throw new Error(
      `expanded endpoint DOM was replaced: ${JSON.stringify(probe.removals)}`
    )
  }

  return {
    beforeTop: before.top,
    minimumObservedScrollTop,
    ...probe,
    subcases,
  }
}

async function runExpandedEndpointTracesResetStability(page: Page) {
  await page.evaluate(() => {
    window.__dittoSimulator!.setEndpointOverride(
      "/api/v5/inference/endpoints/sim-endpoint-coding/sessions",
      {
        method: "GET",
        status: 200,
        body: {
          sessions: [
            {
              id: "trace-session-1",
              endpointId: "sim-endpoint-coding",
              sessionKey: "QA session",
              model: "qa",
              turnCount: 4,
              firstSeenAt: "2026-09-01T00:00:00Z",
              lastSeenAt: "2026-09-02T00:00:00Z",
              traceBytes: 2048,
            },
          ],
        },
      }
    )
    window.__dittoSimulator!.setEndpointOverride(
      "/api/v5/inference/sessions/trace-session-1/traces",
      {
        method: "GET",
        status: 200,
        body: {
          session: {
            id: "trace-session-1",
            endpointId: "sim-endpoint-coding",
            sessionKey: "QA session",
            model: "qa",
            turnCount: 4,
            firstSeenAt: "2026-09-01T00:00:00Z",
            lastSeenAt: "2026-09-02T00:00:00Z",
            traceBytes: 2048,
          },
          // Seed a long trace list so the standalone Endpoints tab's scroller
          // overflows (the old Developer tab added Admin UI above the section
          // for height; the Endpoints-only panel has to earn it from content).
          traces: Array.from({ length: 40 }, (_, index) => ({
            id: `trace-${index + 1}`,
            sessionId: "trace-session-1",
            model: "qa-trace-model",
            turnIndex: index + 1,
            promptTokens: 10,
            completionTokens: 20,
            toolCalls: 1,
            bytes: 100,
            createdAt: "2026-09-02T00:00:00Z",
          })),
        },
      }
    )
  })
  await openSettingsEndpoints(page)
  const panel = page.locator("#settings-surface-panel")
  await panel
    .locator("[data-endpoint-slug='coding']")
    .getByRole("button", { name: "Traces" })
    .click()
  const session = panel.getByRole("button", { name: /session/i }).first()
  await session.click()
  const trace = panel.getByRole("button", { name: "Download trace" }).first()
  await trace.waitFor()
  await page.evaluate(() => window.__dittoSimulator!.clearEndpointOverrides())
  await trace.focus()
  const before = await panel.evaluate((element) => {
    element.scrollTop = Math.max(
      120,
      Math.floor((element.scrollHeight - element.clientHeight) * 0.62)
    )
    const session = element.querySelector<HTMLButtonElement>(
      "[aria-expanded='true']"
    )!
    const trace = Array.from(
      element.querySelectorAll<HTMLButtonElement>("button")
    ).find((button) => button.getAttribute("aria-label") === "Download trace")!
    const roots = [element, session, trace]
    const removals: number[] = [],
      scrolls = [element.scrollTop]
    // Keep the evidence the sibling endpoint scenario records: which node was
    // detached, from where, and which observed queries were pending or in
    // error at that moment, so a CI-only remount names its suspending query.
    const removalEvents: Array<Record<string, unknown>> = []
    const describe = (node: Node) =>
      node instanceof HTMLElement
        ? { tag: node.tagName, id: node.id, className: node.className }
        : { nodeType: node.nodeType }
    const observer = new MutationObserver((mutations) =>
      mutations.forEach((mutation) =>
        mutation.removedNodes.forEach((node) => {
          let hit = false
          roots.forEach((root, index) => {
            if (node === root || node.contains(root)) {
              removals.push(index)
              hit = true
            }
          })
          if (hit)
            removalEvents.push({
              removedNode: describe(node),
              parent: describe(mutation.target),
              skeleton: !!document.querySelector(
                '[role="status"][aria-label="Loading settings"]'
              ),
              queryStates: window.__dittoSimulator
                ?.queryStates()
                .filter(
                  (query) =>
                    query.observerCount > 0 &&
                    (query.status === "pending" || query.status === "error")
                )
                .map((query) => ({
                  queryKey: query.queryKey,
                  status: query.status,
                  fetchStatus: query.fetchStatus,
                  hasData: query.hasData,
                })),
            })
        })
      )
    )
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", () => scrolls.push(element.scrollTop))
    ;(
      window as Window & { __endpointTraceProbe?: unknown }
    ).__endpointTraceProbe = {
      snapshot: () => ({
        top: element.scrollTop,
        focus: document.activeElement === trace,
        connected: roots.every((root) => root.isConnected),
        removals: [...removals],
        removalEvents: [...removalEvents],
        scrolls: [...scrolls],
      }),
      dispose: () => observer.disconnect(),
    }
    return (
      window as typeof window & {
        __endpointTraceProbe: { snapshot: () => { top: number } }
      }
    ).__endpointTraceProbe.snapshot()
  })
  if (before.top < 100)
    throw new Error(`trace fixture did not scroll: ${before.top}`)
  const sessionId = await page.evaluate(() => {
    const query = window
      .__dittoSimulator!.queryStates()
      .find(
        (state) =>
          state.queryKey[0] === "inferenceTraces" &&
          !!state.queryKey[1] &&
          state.hasData
      )
    return String(query?.queryKey[1] ?? "")
  })
  await page.waitForFunction(
    (sessionId) =>
      window
        .__dittoSimulator!.queryStates()
        .some(
          (state) =>
            state.queryKey[0] === "inferenceTraces" &&
            state.queryKey[1] === sessionId &&
            state.status === "success" &&
            state.hasData
        ),
    sessionId
  )
  const checks: Array<Record<string, unknown>> = []
  for (const query of ["sessions", "traces"] as const) {
    const reset = page.evaluate(
      ({ query, sessionId }) =>
        query === "sessions"
          ? window.__dittoSimulator!.resetExpandedEndpointQuery(
              "sim-endpoint-coding",
              "sessions",
              700
            )
          : window.__dittoSimulator!.resetEndpointTraces(sessionId, 700),
      { query, sessionId }
    )
    void reset.catch(() => undefined)
    for (const phase of ["pending", "settled"] as const) {
      if (phase === "pending") await page.waitForTimeout(120)
      else await reset
      const state = await panel.evaluate(
        (_element, { query, sessionId }) => ({
          ...(
            window as typeof window & {
              __endpointTraceProbe: {
                snapshot: () => {
                  top: number
                  focus: boolean
                  connected: boolean
                  removals: number[]
                  scrolls: number[]
                }
              }
            }
          ).__endpointTraceProbe.snapshot(),
          query: window
            .__dittoSimulator!.queryStates()
            .find(
              (state) =>
                state.queryKey[0] ===
                  (query === "sessions"
                    ? "inferenceSessions"
                    : "inferenceTraces") &&
                state.queryKey[1] ===
                  (query === "sessions" ? "sim-endpoint-coding" : sessionId)
            ),
        }),
        { query, sessionId }
      )
      if (
        !state.connected ||
        !state.focus ||
        state.removals.length ||
        Math.abs(state.top - before.top) > 2 ||
        state.scrolls.some((top) => Math.abs(top - before.top) > 2) ||
        state.query?.status !== (phase === "pending" ? "pending" : "success") ||
        state.query?.fetchStatus !== (phase === "pending" ? "fetching" : "idle")
      ) {
        throw new Error(
          `trace ${query} ${phase} lost state: ${JSON.stringify(state)}`
        )
      }
      checks.push({ phase, ...state })
    }
  }
  await page.evaluate(() =>
    (
      window as typeof window & {
        __endpointTraceProbe: { dispose: () => void }
      }
    ).__endpointTraceProbe.dispose()
  )
  return { before, checks }
}

async function runSettingsImportPasteStability(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("import"))
  const panel = page.locator("#settings-surface-panel")
  const textarea = panel.locator("#passport-paste-json")
  await textarea.waitFor()
  await textarea.fill('{"vendor":"paste","memories":[]}')
  await textarea.focus()
  await page.waitForTimeout(500)
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
  })
  const before = await panel.evaluate((element) => {
    const input = element.querySelector<HTMLTextAreaElement>(
      "#passport-paste-json"
    )!
    element.scrollTop = Math.min(
      900,
      element.scrollHeight - element.clientHeight
    )
    const roots = [element, input],
      removals: number[] = [],
      scrolls = [element.scrollTop]
    const observer = new MutationObserver((mutations) =>
      mutations.forEach((mutation) =>
        mutation.removedNodes.forEach((node) =>
          roots.forEach((root, index) => {
            if (node === root || node.contains(root)) removals.push(index)
          })
        )
      )
    )
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", () => scrolls.push(element.scrollTop))
    ;(window as Window & { __importProbe?: unknown }).__importProbe = {
      snapshot: () => ({
        top: element.scrollTop,
        connected: roots.every((root) => root.isConnected),
        focused: document.activeElement === input,
        value: input.value,
        removals: [...removals],
        scrolls: [...scrolls],
      }),
      dispose: () => observer.disconnect(),
    }
    return (
      window as typeof window & {
        __importProbe: { snapshot: () => { top: number } }
      }
    ).__importProbe.snapshot()
  })
  if (before.top < 100)
    throw new Error(`Import fixture did not scroll: ${before.top}`)
  const refetch = page.evaluate(() =>
    window.__dittoSimulator!.resetAccountQuery("user", 700)
  )
  for (const phase of ["pending", "settled"] as const) {
    if (phase === "pending")
      await page.waitForFunction(() =>
        window
          .__dittoSimulator!.queryStates()
          .some(
            (query) =>
              query.queryKey[0] === "user" &&
              query.status === "pending" &&
              query.fetchStatus === "fetching"
          )
      )
    else await refetch
    const state = await panel.evaluate(() =>
      (
        window as typeof window & {
          __importProbe: {
            snapshot: () => {
              top: number
              connected: boolean
              focused: boolean
              value: string
              removals: number[]
              scrolls: number[]
            }
          }
        }
      ).__importProbe.snapshot()
    )
    const query = await page.evaluate(() =>
      window
        .__dittoSimulator!.queryStates()
        .find((item) => item.queryKey[0] === "user")
    )
    if (
      !state.connected ||
      !state.focused ||
      state.value !== '{"vendor":"paste","memories":[]}' ||
      state.removals.length ||
      state.scrolls.some((top) => Math.abs(top - before.top) > 2) ||
      (phase === "settled" &&
        (query?.status !== "success" || query.fetchStatus !== "idle"))
    )
      throw new Error(
        `Import ${phase} lost paste draft: ${JSON.stringify(state)}`
      )
  }
  await page.evaluate(() =>
    (
      window as typeof window & { __importProbe: { dispose: () => void } }
    ).__importProbe.dispose()
  )
  return { before }
}

async function runSettingsPassportResetStability(page: Page) {
  await page.evaluate(() =>
    window.__dittoSimulator!.setEndpointOverride(
      "/api/v5/passport/export/estimate",
      {
        method: "GET",
        status: 200,
        body: {
          memories: 24,
          subjects: 8,
          subject_links: 16,
          approx_bytes: 4096,
        },
      }
    )
  )
  await page.evaluate(() =>
    window.__dittoSimulator!.openSettingsTab("passport")
  )
  const panel = page.locator("#settings-surface-panel")
  const verify = panel.getByRole("link", {
    name: "Verify a passport without signing in",
  })
  await verify.waitFor()
  await panel.getByText("Memories", { exact: true }).waitFor()
  await panel.getByText("Show technical details", { exact: true }).click()
  await panel.getByRole("list", { name: "Passport contents" }).waitFor()
  await verify.focus()
  await page.waitForTimeout(500)
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
  })
  const before = await panel.evaluate((element) => {
    // v2 renders this through V2SettingsActionRow, whose accessible name comes
    // from `ariaLabel` and whose visible text sits in child <span>s — there is
    // no <a> carrying the text any more, so a tag+text search found nothing and
    // the probe blew up on `undefined.isConnected`. Match the accessible name,
    // which is what the Playwright locator above already waits on.
    const link = (element.querySelector<HTMLElement>(
      '[aria-label="Verify a passport without signing in"]'
    ) ??
      Array.from(element.querySelectorAll<HTMLAnchorElement>("a")).find(
        (item) =>
          item.textContent?.includes("Verify a passport without signing in")
      ))!
    const estimate = Array.from(
      element.querySelectorAll<HTMLElement>("div")
    ).find(
      (item) =>
        item.textContent?.includes("Memories") &&
        item.textContent?.includes("Approx. size")
    )!
    element.scrollTop = Math.min(
      900,
      element.scrollHeight - element.clientHeight
    )
    const roots = [element, link, estimate],
      removals: number[] = [],
      scrolls = [element.scrollTop]
    const observer = new MutationObserver((mutations) =>
      mutations.forEach((mutation) =>
        mutation.removedNodes.forEach((node) =>
          roots.forEach((root, index) => {
            if (node === root || node.contains(root)) removals.push(index)
          })
        )
      )
    )
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", () => scrolls.push(element.scrollTop))
    ;(window as Window & { __passportProbe?: unknown }).__passportProbe = {
      snapshot: () => ({
        top: element.scrollTop,
        connected: roots.every((root) => root.isConnected),
        focused: document.activeElement === link,
        removals: [...removals],
        scrolls: [...scrolls],
      }),
      dispose: () => observer.disconnect(),
    }
    return (
      window as typeof window & {
        __passportProbe: { snapshot: () => { top: number } }
      }
    ).__passportProbe.snapshot()
  })
  if (before.top < 100)
    throw new Error(`Passport fixture did not scroll: ${before.top}`)
  const reset = page.evaluate(() =>
    window.__dittoSimulator!.resetAccountQuery("user", 700)
  )
  await page.waitForFunction(() =>
    window
      .__dittoSimulator!.queryStates()
      .some(
        (query) =>
          query.queryKey[0] === "user" &&
          query.status === "pending" &&
          query.fetchStatus === "fetching"
      )
  )
  for (const phase of ["pending", "settled"] as const) {
    if (phase === "settled") await reset
    const state = await panel.evaluate(() =>
      (
        window as typeof window & {
          __passportProbe: {
            snapshot: () => {
              top: number
              connected: boolean
              focused: boolean
              removals: number[]
              scrolls: number[]
            }
          }
        }
      ).__passportProbe.snapshot()
    )
    const query = await page.evaluate(() =>
      window
        .__dittoSimulator!.queryStates()
        .find((item) => item.queryKey[0] === "user")
    )
    if (
      !state.connected ||
      !state.focused ||
      state.removals.length ||
      state.scrolls.some((top) => Math.abs(top - before.top) > 2) ||
      (phase === "settled" &&
        (query?.status !== "success" || query.fetchStatus !== "idle"))
    )
      throw new Error(
        `Passport ${phase} lost stable DOM: ${JSON.stringify(state)}`
      )
  }
  await page.evaluate(() =>
    (
      window as typeof window & { __passportProbe: { dispose: () => void } }
    ).__passportProbe.dispose()
  )
  await page.evaluate(() => window.__dittoSimulator!.clearEndpointOverrides())
  return { before }
}

async function runSettingsMCPInteractionStability(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("mcp"))
  const panel = page.locator(".settings-surface-scroll")
  await panel.waitFor({ state: "visible", timeout: 30_000 })
  await page.getByText("Connected servers", { exact: true }).waitFor({
    state: "visible",
    timeout: 30_000,
  })

  const addServer = panel.getByRole("button", { name: "Add Server" })
  // Isolate the explicit MCP cache reset below from unrelated initial query
  // loads caused by switching settings tabs on a slower CI browser.
  await page.waitForFunction(
    () =>
      !window
        .__dittoSimulator!.queryStates()
        .some(
          (query) =>
            query.observerCount > 0 &&
            !query.hasData &&
            query.fetchStatus === "fetching"
        )
  )
  await addServer.click()
  const nameInput = panel.locator("#server-name")
  await nameInput.waitFor({ state: "visible", timeout: 10_000 })
  await nameInput.scrollIntoViewIfNeeded()
  await nameInput.fill("scroll-stability-probe")
  await nameInput.focus()
  // Let the browser deliver the setup scroll before resetting the queries.
  // Otherwise the tab's pending scroll restoration races this baseline.
  await panel.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      })
  )

  const before = await panel.evaluate((element) => {
    element.dataset.mcpStabilityProbe = "true"
    const serverForm = element.querySelector("#server-name")?.closest("form")
    if (!serverForm) throw new Error("MCP server form is not mounted")
    const maxScrollTop = Math.max(
      0,
      element.scrollHeight - element.clientHeight
    )
    const targetScrollTop = Math.min(240, maxScrollTop)
    element.scrollTop = targetScrollTop
    const scrollEvents = [element.scrollTop]
    const recordScroll = () => scrollEvents.push(element.scrollTop)
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.removedNodes) {
          if (
            node === serverForm ||
            (node instanceof Element && node.contains(serverForm))
          ) {
            window.__dittoMCPScrollProbe!.serverFormRemovals += 1
          }
        }
      }
    })
    const probe = {
      scrollEvents,
      serverFormRemovals: 0,
      observer,
      dispose: () => {
        observer.disconnect()
        element.removeEventListener("scroll", recordScroll)
      },
    }
    element.addEventListener("scroll", recordScroll)
    probe.observer.observe(element, { childList: true, subtree: true })
    window.__dittoMCPScrollProbe = probe
    return { scrollTop: element.scrollTop, maxScrollTop, targetScrollTop }
  })
  if (Math.abs(before.scrollTop - before.targetScrollTop) > 2) {
    throw new Error(
      `MCP settings could not establish its available scroll position: target=${before.targetScrollTop} actual=${before.scrollTop} max=${before.maxScrollTop}`
    )
  }

  await page.evaluate(() => {
    window.__dittoSimulator!.setEndpointOverride("/api/v2/mcp/keys", {
      method: "GET",
      status: 200,
      body: { keys: [] },
      delayMs: 900,
    })
    window.__dittoSimulator!.setEndpointOverride("/api/v2/mcp/servers", {
      method: "GET",
      status: 200,
      body: { servers: [] },
      delayMs: 900,
    })
    return Promise.all([
      window.__dittoSimulator!.resetMCPKeys(),
      window.__dittoSimulator!.resetMCPServers(),
    ])
  })
  await page.getByText("Connected servers", { exact: true }).waitFor({
    state: "visible",
    timeout: 10_000,
  })
  await page.waitForTimeout(900)

  const afterColdReset = await panel.evaluate((element) => element.scrollTop)
  const coldState = await panel.evaluate((element: HTMLElement) => ({
    scrollTop: element.scrollTop,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
    formMounted: !!element.querySelector("#server-name"),
    probeAttached: element.dataset.mcpStabilityProbe === "true",
    mainContent: !!document.querySelector("#main-content"),
    text: element.innerText.slice(0, 400).replace(/\n+/g, " | "),
  }))
  console.log("MCP cold-reset panel state", JSON.stringify(coldState))
  const valueAfterColdReset = await nameInput.inputValue()
  const samePanelAfterColdReset = await panel.evaluate(
    (element) => element.dataset.mcpStabilityProbe === "true"
  )
  await page.evaluate(() => window.__dittoSimulator!.clearEndpointOverrides())

  const oauthOption = panel.getByRole("radio", {
    name: "OAuth",
    exact: true,
  })
  await oauthOption.locator("..").click({ force: true })
  await page.waitForTimeout(100)
  const afterOAuth = await panel.evaluate((element) => element.scrollTop)

  await page.evaluate(() => window.__dittoSimulator!.refetchMCPSettings())
  await page.waitForTimeout(300)
  const afterRefetch = await panel.evaluate((element) => element.scrollTop)
  const valueAfterRefetch = await nameInput.inputValue()
  const snapshot = await stabilitySnapshot(page)

  const probe = await page.evaluate(() => ({
    scrollEvents: window.__dittoMCPScrollProbe!.scrollEvents,
    serverFormRemovals: window.__dittoMCPScrollProbe!.serverFormRemovals,
  }))
  await page.evaluate(() => window.__dittoMCPScrollProbe!.dispose())
  const positions = [afterColdReset, afterOAuth, afterRefetch]
  const minimumObservedScrollTop = Math.min(...probe.scrollEvents)
  const minimumAllowedScrollTop = Math.max(0, before.scrollTop - 2)
  if (positions.some((scrollTop) => scrollTop < minimumAllowedScrollTop)) {
    throw new Error(
      `MCP settings jumped toward the top: before=${before.scrollTop.toFixed(1)} max=${before.maxScrollTop.toFixed(1)} positions=${positions.map((value) => value.toFixed(1)).join(",")}`
    )
  }
  if (minimumObservedScrollTop < minimumAllowedScrollTop) {
    throw new Error(
      `MCP settings visibly moved above its starting position during query refresh: before=${before.scrollTop.toFixed(1)} max=${before.maxScrollTop.toFixed(1)} min=${minimumObservedScrollTop.toFixed(1)} events=${probe.scrollEvents.map((value) => value.toFixed(1)).join(",")}`
    )
  }
  if (!samePanelAfterColdReset) {
    throw new Error("MCP settings replaced its scroll container during reset")
  }
  if (
    valueAfterColdReset !== "scroll-stability-probe" ||
    valueAfterRefetch !== "scroll-stability-probe"
  ) {
    throw new Error(
      `MCP server draft changed during query refresh: cold=${valueAfterColdReset} refetch=${valueAfterRefetch}; positions=${positions.map((value) => value.toFixed(1)).join(",")}; min=${minimumObservedScrollTop.toFixed(1)}; formRemovals=${probe.serverFormRemovals}`
    )
  }
  if (probe.serverFormRemovals > 0) {
    throw new Error(
      `MCP server form was removed ${probe.serverFormRemovals} time(s) during query refresh`
    )
  }
  if (snapshot.mainContentRemovals > 0) {
    throw new Error(
      `#main-content was removed ${snapshot.mainContentRemovals} time(s); pending queries=${JSON.stringify(snapshot.mainContentRemovalPendingQueries)}`
    )
  }

  return {
    beforeTop: before.scrollTop,
    maxScrollTop: before.maxScrollTop,
    scrollAvailable: before.maxScrollTop > 0,
    afterColdReset,
    afterOAuth,
    afterRefetch,
    minimumObservedScrollTop,
    serverFormRemovals: probe.serverFormRemovals,
    mainContentRemovals: snapshot.mainContentRemovals,
  }
}

async function runComposerRefocusStability(page: Page) {
  await page.evaluate(() =>
    window.__dittoSimulator!.openThread("sim-history-long")
  )
  const textarea = page.getByTestId("chat-composer-textarea")
  await textarea.waitFor({ state: "visible", timeout: 30_000 })
  await textarea.focus()
  await page.waitForTimeout(1_100)
  await textarea.focus()
  await page.evaluate(() => {
    window.__dittoStabilityProbe!.resetFocusCount()
    window.__dittoStabilityProbe!.resetComposerMutationCount()
    window.__dittoStabilityProbe!.resetMainContentRemovalCount()
  })

  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"))
  })
  await page.waitForTimeout(700)

  const snapshot = await stabilitySnapshot(page)

  if (snapshot.composerFocusCalls > 0) {
    throw new Error(
      `composer was refocused ${snapshot.composerFocusCalls} time(s) while already focused`
    )
  }

  return { composerFocusCalls: snapshot.composerFocusCalls }
}

async function runRepoMentionFocusStability(page: Page) {
  await page.evaluate(async () => {
    window.__dittoSimulator!.openNewChat()
    await window.__dittoSimulator!.configureGitHub({
      connected: true,
      repoDelayMs: 900,
      repos: [
        {
          id: 1,
          name: "ditto-app",
          fullName: "ditto-assistant/ditto-app",
          private: true,
          description: "Ditto desktop app",
          htmlUrl: "https://github.com/ditto-assistant/ditto-app",
          cloneUrl: "https://github.com/ditto-assistant/ditto-app.git",
          language: "TypeScript",
          defaultBranch: "main",
        },
      ],
    })
  })

  const textarea = page.getByPlaceholder("Message Ditto")
  await textarea.waitFor({ state: "visible", timeout: 30_000 })
  // A persisted draft from another scenario must not alter this mention.
  await textarea.fill("")
  await textarea.focus()
  await page.evaluate(() => {
    window.__dittoStabilityProbe!.resetFocusCount()
    window.__dittoStabilityProbe!.resetComposerMutationCount()
    window.__dittoStabilityProbe!.resetMainContentRemovalCount()
  })

  await page.keyboard.down("Shift")
  await page.keyboard.press("Digit2")
  await page.keyboard.up("Shift")
  await page.getByText("ditto-app", { exact: true }).waitFor({
    state: "visible",
    timeout: 5_000,
  })
  // Task cards mount with the composer even while the repo picker is open.
  // Refresh their already-read jobs query twice so a warm resource cannot
  // quietly register the local composer Suspense boundary and detach it later.
  await page.evaluate(async () => {
    for (let refresh = 0; refresh < 2; refresh += 1) {
      await window.__dittoSimulator!.refetchAgentTasks()
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      )
    }
  })
  // Reproduce the delayed focusout that the old one-frame workaround missed:
  // the picker/query has finished opening before the browser drops focus.
  await textarea.evaluate((element) => element.blur())
  await page.waitForFunction(() => {
    const composer = document.querySelector(
      "textarea[placeholder='Message Ditto'], textarea[aria-label='Message Ditto']"
    )
    return document.activeElement === composer
  })
  await textarea.pressSequentially("ditto", { delay: 180 })

  const [value, textareaFocused, snapshot] = await Promise.all([
    textarea.inputValue(),
    textarea.evaluate((element) => document.activeElement === element),
    stabilitySnapshot(page),
  ])

  if (value !== "@ditto") {
    throw new Error(
      `repo mention typing was interrupted after opening the picker: value=${JSON.stringify(value)}`
    )
  }
  if (!textareaFocused) {
    throw new Error("repo mention picker stole focus from the composer")
  }
  if (snapshot.mainContentRemovals > 0 || snapshot.composerRemovals > 0) {
    throw new Error(
      `repo mention picker remounted UI: mainContentRemovals=${snapshot.mainContentRemovals}, composerRemovals=${snapshot.composerRemovals}, pendingQueries=${JSON.stringify(snapshot.mainContentRemovalPendingQueries)}, mainEvents=${JSON.stringify(snapshot.mainContentRemovalEvents)}, composerEvents=${JSON.stringify(snapshot.composerRemovalEvents)}`
    )
  }
  if (snapshot.composerBlurEvents !== 1) {
    throw new Error(
      `expected one injected repo-picker blur, saw ${snapshot.composerBlurEvents}`
    )
  }

  return {
    value,
    textareaFocused,
    recoveredInjectedBlur: snapshot.composerBlurEvents === 1,
    composerBlurEvents: snapshot.composerBlurEvents,
    composerRemovals: snapshot.composerRemovals,
    mainContentRemovals: snapshot.mainContentRemovals,
  }
}

// Each shell names the surface roots this scenario has to wait on. Legacy keys
// off the Settings heading and `.new-chat-surface`; V2 keys off the
// `data-main-surface` markers its own surfaces already carry.
const SETTINGS_RETURN_TARGETS: Record<
  ShellVariant,
  { settings: string; home: string }
> = {
  legacy: {
    settings: "[data-main-surface='settings']",
    home: ".new-chat-surface",
  },
  v2: { settings: "[data-main-surface='account']", home: ".v2-home-surface" },
}

async function runNewChatSettingsReturnFocusStability(
  page: Page,
  shell: ShellVariant = "legacy"
) {
  const targets = SETTINGS_RETURN_TARGETS[shell]
  await page.evaluate(() => window.__dittoSimulator!.openNewChat())
  const textarea = page.getByTestId("chat-composer-textarea")
  await textarea.waitFor({ state: "visible", timeout: 30_000 })
  await page.waitForTimeout(1_100)
  await textarea.focus()
  await page.evaluate(() => {
    window.__dittoStabilityProbe!.resetFocusCount()
    window.__dittoStabilityProbe!.resetComposerMutationCount()
    window.__dittoStabilityProbe!.resetMainContentRemovalCount()
  })

  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("general"))
  await page.locator(targets.settings).waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await page.evaluate(() => {
    window.__dittoStabilityProbe!.resetFocusCount()
    window.__dittoStabilityProbe!.resetComposerMutationCount()
    window.__dittoStabilityProbe!.resetMainContentRemovalCount()
  })
  // Legacy dismisses Settings with Escape; V2 makes the return explicit through
  // the depth-surface back control.
  if (shell === "legacy") {
    await page.keyboard.press("Escape")
  } else {
    await page.evaluate(() => window.__dittoSimulator!.openNewChat())
  }
  await page.locator(targets.home).waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await page.waitForTimeout(1_200)

  const snapshot = await stabilitySnapshot(page)

  if (snapshot.mainContentRemovals > 0) {
    throw new Error(
      `#main-content was removed ${snapshot.mainContentRemovals} time(s); pending queries=${JSON.stringify(snapshot.mainContentRemovalPendingQueries)}; events=${JSON.stringify(snapshot.mainContentRemovalEvents)}`
    )
  }
  if (
    snapshot.composerRemovals > 0 &&
    snapshot.composerRemovalEvents.some(
      (event) =>
        (event.activeElement as { tag?: string } | null | undefined)?.tag ===
        "TEXTAREA"
    )
  ) {
    throw new Error(
      `composer textarea was removed ${snapshot.composerRemovals} time(s) while returning from Settings; events=${JSON.stringify(snapshot.composerRemovalEvents)}`
    )
  }
  if (snapshot.composerBlurEvents > 0) {
    throw new Error(
      `composer blurred ${snapshot.composerBlurEvents} time(s) while returning from Settings`
    )
  }
  if (snapshot.composerFocusEvents > 1 || snapshot.composerFocusCalls > 1) {
    throw new Error(
      `composer focus changed after Settings return: focusEvents=${snapshot.composerFocusEvents}, focusCalls=${snapshot.composerFocusCalls}`
    )
  }

  return {
    composerFocusCalls: snapshot.composerFocusCalls,
    composerFocusEvents: snapshot.composerFocusEvents,
    composerBlurEvents: snapshot.composerBlurEvents,
    composerRemovals: snapshot.composerRemovals,
    composerAdditions: snapshot.composerAdditions,
    mainContentRemovals: snapshot.mainContentRemovals,
  }
}

/**
 * Search and an active Chat share one always-mounted composer element in V2,
 * but they do not share text state. The sole narrow directory lives in the
 * drawer, preserving the underlying composer; reopening a thread must reveal
 * the same chat draft and DOM node. Drive the exact 390x844 navigation
 * path from #2384 and keep the shell / DOM identity assertions beside the value
 * assertions so the fix cannot trade the leak for a focus- or scroll-destroying
 * remount.
 */
async function runV2MobileTemporaryChatDraftIsolation(page: Page) {
  const threadId = "sim-history-long"
  await page.evaluate((id) => window.__dittoSimulator!.openThread(id), threadId)
  // Launch already has a visible composer. Wait for this real fixture's scope
  // and transcript, not the previous pending draft, before starting the probe.
  await page.waitForFunction(
    (id) => {
      const active = window.__dittoSimulator!.activeChat()
      return active.threadId === id && active.agentId === id
    },
    threadId,
    { timeout: 30_000 }
  )
  await page.locator('[data-message-id="sim-long-40"]').waitFor({
    state: "visible",
    timeout: 30_000,
  })
  const textarea = page.getByTestId("chat-composer-textarea")
  await textarea.waitFor({ state: "visible", timeout: 30_000 })
  await textarea.fill("private chat draft")

  await page.evaluate(() => {
    const main = document.querySelector("#main-content")
    const composer = document.querySelector(
      '[data-testid="chat-composer-textarea"]'
    )
    if (!main || !composer) throw new Error("draft isolation probe is missing")
    main.setAttribute("data-draft-isolation-probe", "main")
    composer.setAttribute("data-draft-isolation-probe", "composer")
    window.__dittoStabilityProbe!.resetComposerMutationCount()
    window.__dittoStabilityProbe!.resetMainContentRemovalCount()
  })

  await navigateMobilePrimary(page, "Temporary")
  await page.locator("[data-main-surface='temporary']").waitFor({
    state: "visible",
    timeout: 30_000,
  })
  if ((await textarea.inputValue()) !== "") {
    throw new Error("Temporary Chats inherited the private chat draft")
  }

  await textarea.fill("ux-leak-test")
  if (await page.locator(".v2-studio-shell").count()) {
    await openMobileAppMenu(page)
    await page
      .getByRole("dialog", { name: "App menu", exact: true })
      .getByRole("navigation", { name: "Primary navigation", exact: true })
      .getByRole("link", { name: "Chats", exact: true })
      .click()
    await openMobileAppMenu(page)
    const appMenu = page.getByRole("dialog", {
      name: "App menu",
      exact: true,
    })
    const expandDittoChats = appMenu.getByRole("button", {
      name: "Expand Ditto chats",
      exact: true,
    })
    if (await expandDittoChats.count()) await expandDittoChats.click()
    const owningAgent = appMenu.locator(`[data-chat-agent-id="${threadId}"]`)
    const expandAgentThreads = owningAgent.getByRole("button", {
      name: "Expand Launch threads",
      exact: true,
    })
    if (await expandAgentThreads.count()) await expandAgentThreads.click()
    await owningAgent.locator(`[data-chat-thread-id="${threadId}"]`).click()
  } else {
    await openAgentChatDirectory(page)
    const contacts = page.getByRole("region", {
      name: "Dittos and chats",
      exact: true,
    })
    await selectChatFilter(page, contacts, "Recents")
    await contacts.locator(`[data-chat-thread-id="${threadId}"]`).click()
  }
  await textarea.waitFor({ state: "visible", timeout: 30_000 })
  const restoredChatDraft = await textarea.inputValue()
  if (restoredChatDraft !== "private chat draft") {
    throw new Error(
      `Chats restored ${JSON.stringify(restoredChatDraft)} instead of the existing draft`
    )
  }

  await page.getByRole("button", { name: "Open app menu", exact: true }).click()
  await page.getByRole("dialog", { name: "App menu", exact: true }).waitFor({
    state: "visible",
    timeout: 30_000,
  })
  if (
    (await textarea.inputValue()) !== "private chat draft" ||
    (await page.evaluate(
      () => window.__dittoSimulator!.activeChat().threadId
    )) !== threadId
  )
    throw new Error("Back-to-owner changed the underlying chat or draft")
  await closeMobileAppMenu(page)
  await textarea.waitFor({ state: "visible", timeout: 30_000 })
  const restoredAfterDirectory = await textarea.inputValue()
  if (restoredAfterDirectory !== "private chat draft") {
    throw new Error(
      `Reopened chat restored ${JSON.stringify(restoredAfterDirectory)} instead of the existing draft`
    )
  }

  await navigateMobilePrimary(page, "Temporary")
  await page.locator("[data-main-surface='temporary']").waitFor({
    state: "visible",
    timeout: 30_000,
  })
  const restoredSearchQuery = await textarea.inputValue()
  if (restoredSearchQuery !== "ux-leak-test") {
    throw new Error(
      `Temporary Chats restored ${JSON.stringify(restoredSearchQuery)} instead of its own draft`
    )
  }

  const identity = await page.evaluate(() => ({
    mainContentStable:
      document
        .querySelector("#main-content")
        ?.getAttribute("data-draft-isolation-probe") === "main",
    composerStable:
      document
        .querySelector('[data-testid="chat-composer-textarea"]')
        ?.getAttribute("data-draft-isolation-probe") === "composer",
  }))
  const snapshot = await stabilitySnapshot(page)
  if (
    !identity.mainContentStable ||
    !identity.composerStable ||
    snapshot.mainContentRemovals > 0 ||
    snapshot.composerRemovals > 0
  ) {
    throw new Error(
      `Search/Chat navigation replaced stable UI: identity=${JSON.stringify(identity)} snapshot=${JSON.stringify(snapshot)}`
    )
  }

  return {
    viewport: `${await page.evaluate(() => window.innerWidth)}x${await page.evaluate(() => window.innerHeight)}`,
    restoredChatDraft,
    restoredAfterDirectory,
    restoredSearchQuery,
    mainContentRemovals: snapshot.mainContentRemovals,
    composerRemovals: snapshot.composerRemovals,
  }
}

/**
 * The V2 counterpart to the legacy mobile-drawer scenario. V2 replaces the
 * legacy ThreadDrawer with the mixed App menu and `.v2-mobile-sidebar`, but
 * the invariant is identical: opening the drawer and walking cold Settings tabs
 * must never remove `#main-content` (that remount is what loses scroll + focus
 * across every surface at once).
 */
async function runV2MobileSidebarColdSettingsStability(page: Page) {
  await clearPersistedQueryCache(page)
  await page.goto(simulatorUrlWithSearch({ shell: "v2" }), {
    waitUntil: "commit",
    timeout: 20_000,
  })
  await page.waitForFunction(
    () =>
      !!window.__dittoSimulator && !!document.querySelector("#main-content"),
    undefined,
    { timeout: 30_000 }
  )
  await dismissBlockingOverlays(page)
  await installStabilityProbe(page)

  // V2_DESKTOP_MEDIA_QUERY — below it the drawer is the sole route into
  // settings, which is exactly the path this scenario protects.
  const isMobileLayout = await page.evaluate(
    () => !matchMedia("(min-width: 1024px)").matches
  )
  if (!isMobileLayout) {
    throw new Error(
      "expected the V2 mobile layout (viewport must be narrower than 1024px)"
    )
  }

  // Walk two cold Settings tabs through the drawer. Each tap must close the
  // drawer and mount the selected tab on the canonical full Settings surface,
  // without ever suspending the app-wide boundary.
  for (const tab of [
    {
      id: "preferences",
      label: "Appearance",
      section: "Preferences",
    },
    { id: "models", label: "Models", section: "Agents & AI" },
  ] as const) {
    await openMobileSettingsLayoutTab(page, tab)
    await page.waitForTimeout(700)
  }

  // Navigate real primary destinations from the drawer — the surface-navigation
  // path that used to remount .main-layout under ?shell=v2.
  await navigateMobilePrimary(page, "Library")
  await page.locator("[data-main-surface='files']").waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await page.waitForTimeout(700)
  await navigateMobilePrimary(page, "Temporary")
  await page.locator("[data-main-surface='temporary']").waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await page.waitForTimeout(700)

  // Return to Main before checking the composer stability invariant. The
  // directory now remains in the drawer rather than replacing this surface.
  await page.evaluate(() => window.__dittoSimulator!.openMainThread())
  await page.getByTestId("chat-composer-textarea").waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await page.waitForTimeout(900)

  const snapshot = await stabilitySnapshot(page)
  if (snapshot.mainContentRemovals > 0) {
    throw new Error(
      `#main-content was removed ${snapshot.mainContentRemovals} time(s); pending queries=${JSON.stringify(snapshot.mainContentRemovalPendingQueries)}; events=${JSON.stringify(snapshot.mainContentRemovalEvents)}`
    )
  }

  return {
    mainContentRemovals: snapshot.mainContentRemovals,
    composerRemovals: snapshot.composerRemovals,
    isMobileLayout,
  }
}

type MobileSettingsTab = {
  id: "apps" | "companies" | "models" | "preferences"
  label: "Apps & services" | "Companies" | "Models" | "Appearance"
  section: "Account" | "Connections" | "Preferences" | "Agents & AI"
}

const MOBILE_SETTINGS_LAYOUT_TABS: MobileSettingsTab[] = [
  { id: "companies", label: "Companies", section: "Account" },
  { id: "models", label: "Models", section: "Agents & AI" },
  { id: "apps", label: "Apps & services", section: "Connections" },
]

async function openMobileSettingsLayoutTab(page: Page, tab: MobileSettingsTab) {
  const destination =
    tab.id === "models"
      ? "Agents & AI"
      : tab.id === "apps"
        ? "Connections"
        : "Settings"
  const sectionLabel =
    tab.id === "models"
      ? "Agents & AI section"
      : tab.id === "apps"
        ? "Connections section"
        : "Settings section"
  await openMobileAppMenu(page)
  const menu = page.getByRole("dialog", { name: "App menu", exact: true })
  // Agents & AI and Connections are the two halves of the rail's Customize
  // entry; the page's switch picks the half.
  await menu
    .getByRole(destination === "Settings" ? "button" : "link", {
      name: destination === "Settings" ? "Settings" : "Customize",
      exact: true,
    })
    .click()
  await menu.waitFor({
    state: "detached",
    timeout: 30_000,
  })
  // Customize lands on Agents & AI; its mobile picker also lists the
  // Connections sections, so both halves are one picker choice away.
  await selectMobileSettingsSection(
    page,
    tab.label,
    destination === "Settings" ? sectionLabel : "Agents & AI section"
  )
  try {
    await page
      .locator(`.settings-surface-scroll[data-settings-tab="${tab.id}"]`)
      .waitFor({ state: "visible", timeout: 30_000 })
  } catch (error) {
    const destination = await page.evaluate(() => ({
      url: location.href,
      surface: document
        .querySelector("[data-main-surface]")
        ?.getAttribute("data-main-surface"),
      tabs: [...document.querySelectorAll("[data-settings-tab]")].map(
        (node) => ({
          tab: node.getAttribute("data-settings-tab"),
          visible: !!node.getClientRects().length,
        })
      ),
      picker: document.querySelector("#settings-mobile-section")?.textContent,
      focus: document.activeElement?.outerHTML.slice(0, 600),
      body: document.body.innerText.slice(0, 1500),
    }))
    throw new Error(
      `Settings ${tab.id} destination missing: ${JSON.stringify(destination)}; ${String(error)}`
    )
  }
  await page.waitForTimeout(500)
}

async function mobileSettingsLayoutSnapshot(page: Page) {
  return page.evaluate(() => {
    const surface = document.querySelector<HTMLElement>(".v2-settings-surface")
    const content = surface?.querySelector<HTMLElement>(
      ".settings-surface-content"
    )
    const scroll = surface?.querySelector<HTMLElement>(
      ".settings-surface-scroll"
    )
    const redundantHeader = surface?.querySelector<HTMLElement>(
      ".v2-settings-depth-header"
    )
    if (!surface || !content || !scroll) {
      throw new Error("mobile Settings layout probe targets are not mounted")
    }
    if (redundantHeader) {
      throw new Error("mobile Settings rendered the redundant nested header")
    }

    const panelRect = content.getBoundingClientRect()
    const isInsideHorizontalScroller = (element: HTMLElement): boolean => {
      let parent = element.parentElement
      while (parent && parent !== content) {
        const overflowX = getComputedStyle(parent).overflowX
        if (
          (overflowX === "auto" || overflowX === "scroll") &&
          parent.scrollWidth > parent.clientWidth + 1
        ) {
          return true
        }
        parent = parent.parentElement
      }
      return false
    }
    const bounds = [
      ...content.querySelectorAll<HTMLElement>(
        "button, input, select, textarea, [data-slot='card'], [data-model-quick-filters], h1, h2, h3, p"
      ),
    ]
      .filter((element) => {
        const style = getComputedStyle(element)
        const rect = element.getBoundingClientRect()
        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          rect.width > 0 &&
          rect.height > 0 &&
          !isInsideHorizontalScroller(element)
        )
      })
      .map((element) => {
        const rect = element.getBoundingClientRect()
        return {
          label:
            element.getAttribute("aria-label") ||
            element.textContent?.trim().replaceAll(/\s+/g, " ").slice(0, 80) ||
            element.tagName,
          left: rect.left,
          right: rect.right,
        }
      })
    const clipped = bounds.filter(
      (element) =>
        element.left < panelRect.left - 1 || element.right > panelRect.right + 1
    )
    const rect = (element: HTMLElement) => {
      const elementRect = element.getBoundingClientRect()
      return {
        left: elementRect.left,
        right: elementRect.right,
        width: elementRect.width,
        height: elementRect.height,
      }
    }

    return {
      viewportWidth: innerWidth,
      documentClientWidth: document.documentElement.clientWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
      surface: rect(surface),
      content: rect(content),
      scrollClientWidth: scroll.clientWidth,
      scrollScrollWidth: scroll.scrollWidth,
      clipped,
    }
  })
}

async function runV2MobileSettingsResponsiveLayout(
  page: Page,
  expectedViewport: { width: number; height: number }
) {
  await clearPersistedQueryCache(page)
  await page.goto(simulatorUrlWithSearch({ shell: "v2" }), {
    waitUntil: "commit",
    timeout: 20_000,
  })
  await page.waitForFunction(
    () =>
      !!window.__dittoSimulator && !!document.querySelector("#main-content"),
    undefined,
    { timeout: 30_000 }
  )
  await dismissBlockingOverlays(page)
  await installStabilityProbe(page)

  const viewport = page.viewportSize()
  if (
    viewport?.width !== expectedViewport.width ||
    viewport.height !== expectedViewport.height
  ) {
    throw new Error(
      `expected ${expectedViewport.width}x${expectedViewport.height} viewport, got ${viewport?.width}x${viewport?.height}`
    )
  }

  const snapshots: Record<
    string,
    Awaited<ReturnType<typeof mobileSettingsLayoutSnapshot>>
  > = {}
  for (const tab of MOBILE_SETTINGS_LAYOUT_TABS) {
    await openMobileSettingsLayoutTab(page, tab)
    const snapshot = await mobileSettingsLayoutSnapshot(page)
    snapshots[tab.id] = snapshot

    if (snapshot.documentScrollWidth > snapshot.documentClientWidth + 1) {
      throw new Error(
        `${tab.label} widened the document: ${snapshot.documentScrollWidth}px > ${snapshot.documentClientWidth}px`
      )
    }
    if (snapshot.scrollScrollWidth > snapshot.scrollClientWidth + 1) {
      throw new Error(
        `${tab.label} settings scroll clips horizontally: ${snapshot.scrollScrollWidth}px > ${snapshot.scrollClientWidth}px`
      )
    }
    if (snapshot.clipped.length > 0) {
      throw new Error(
        `${tab.label} has controls or content outside the visible panel: ${JSON.stringify(snapshot.clipped.slice(0, 5))}`
      )
    }
    const horizontalGutter = Math.max(
      snapshot.surface.left,
      expectedViewport.width - snapshot.surface.right
    )
    if (horizontalGutter > 20) {
      throw new Error(
        `${tab.label} Settings has excessive side gutter (${horizontalGutter.toFixed(1)}px per side): ${JSON.stringify(snapshot.surface)}`
      )
    }
  }

  const firstSnapshot = snapshots.companies!

  const stability = await stabilitySnapshot(page)
  if (stability.mainContentRemovals > 0) {
    throw new Error(
      `#main-content was removed ${stability.mainContentRemovals} time(s) while checking responsive Settings tabs`
    )
  }

  return {
    viewport,
    settingsSurfaceWidth: firstSnapshot.surface.width,
    checkedTabs: MOBILE_SETTINGS_LAYOUT_TABS.map((tab) => tab.id),
    mainContentRemovals: stability.mainContentRemovals,
  }
}

/**
 * Reproduces the persisted-cache boot remount: with a warm IndexedDB query
 * cache, first-render `.data` reads happen while the solid-query resource
 * behind the `.data` proxy has not yet resolved its first promise, so tracked
 * reads in always-mounted gate positions (historically the removed V2 access
 * gate on the features query; today useRegionStatus is the remaining gate)
 * register with the Suspense boundary that wraps the entire shell. Any later
 * observer emission on that query — the 30s staleTime timer during real usage
 * (the "#main-content remounted ~20s after a cold boot" report), or the
 * explicit refetch used here for determinism — re-runs the resource fetcher,
 * whose promise is unresolved for one microtask: long enough to flip that
 * boundary to its fallback and back, detaching and re-attaching #main-content
 * and losing scroll + focus everywhere. Guarded at the source by UNTRACKING
 * gate-level `.data` reads (useRegionStatus); this scenario keeps pinning that
 * no features refetch can remount the shell, so a future gate that reads the
 * features query above the shell cannot silently reintroduce the flash.
 */
async function runV2PersistedReloadFeaturesRefetchStability(page: Page) {
  // The harness's waitForSimulator already loaded the app once; give the
  // persister's 1s write throttle time to flush the warm cache to IndexedDB.
  await page.waitForTimeout(3_000)
  // Reload: hydration now restores query data BEFORE the per-hook solid-query
  // resources resolve — the exact window that registers the gate reads.
  await page.reload({ waitUntil: "commit" })
  await page.waitForFunction(
    () =>
      !!window.__dittoSimulator && !!document.querySelector("#main-content"),
    undefined,
    { timeout: 30_000 }
  )
  await dismissBlockingOverlays(page)
  // Let the shell settle past the boot-churn window the guard also ignores.
  await page.waitForTimeout(2_500)
  await installStabilityProbe(page)

  // Stand-in for the 30s staleTime timer: any observer emission on the
  // features query triggers the same resource refetch.
  await page.evaluate(() => window.__dittoSimulator!.refetchFeatures())
  await page.waitForTimeout(1_200)

  const snapshot = await stabilitySnapshot(page)
  if (snapshot.mainContentRemovals > 0) {
    throw new Error(
      `#main-content was removed ${snapshot.mainContentRemovals} time(s) after a persisted-cache reload + features refetch; pending queries=${JSON.stringify(snapshot.mainContentRemovalPendingQueries)}; events=${JSON.stringify(snapshot.mainContentRemovalEvents)}`
    )
  }

  return {
    mainContentRemovals: snapshot.mainContentRemovals,
    composerRemovals: snapshot.composerRemovals,
  }
}

/**
 * A file sent into a connector thread must land fully visible.
 *
 * The bubble's picture gets its height a frame or two AFTER the row renders,
 * and that late growth used to push the just-sent message past the composer's
 * pin threshold — the user hit send and was left looking at the top edge of
 * their own image. Text sends never showed it, which is why this is pinned here
 * with a real paste-and-send.
 */
async function runV2ConnectorMediaSendStaysPinned(page: Page) {
  await openSimulatorConnectorThread(page)
  const field = page.locator("[data-testid=v2-connector-composer] textarea")
  await field.click()

  // A real clipboard paste of a real PNG: the composer's paste path, the
  // multipart send, and the local preview that renders the sent row.
  await page.evaluate(() => {
    const png = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAXklEQVR42u3QMQEAAAgDoC251a3g" +
          "LyRgcncAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
          "AAAAAAAAAAAAAAAA4G8DHOEAAWfDS8QAAAAASUVORK5CYII="
      ),
      (character) => character.charCodeAt(0)
    )
    const data = new DataTransfer()
    data.items.add(new File([png], "image.png", { type: "image/png" }))
    document
      .querySelector("[data-testid=v2-connector-composer] textarea")!
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true })
      )
  })

  const tray = page.getByTestId("composer-attachments")
  await tray.waitFor({ state: "visible", timeout: 10_000 })
  await field.type("sending a screenshot")

  // PRE-SEND BASELINE. A bare `blob:` match is not an identity: the thread can
  // already hold a blob-backed image (an earlier send in the same session
  // keeps its local preview), and that one would satisfy the match and let a
  // send that rendered nothing pass. Snapshot the blob srcs present BEFORE the
  // send so the assertion can bind to a NEWLY introduced one by set
  // difference. Captured immediately before Enter so nothing else can land in
  // between.
  const preSendBlobs = await page.evaluate(() =>
    [...document.querySelectorAll(".v2-connector-attachment-image")]
      .map((image) => (image as HTMLImageElement).src)
      .filter((src) => src.startsWith("blob:"))
  )

  await page.keyboard.press("Enter")
  await page.waitForTimeout(2_500)

  const state = await page.evaluate((pre: string[]) => {
    const scroller = document.querySelector(
      ".v2-connector-chat-scroll"
    ) as HTMLElement | null
    const images = [
      ...document.querySelectorAll(".v2-connector-attachment-image"),
    ] as HTMLImageElement[]
    // Identify the just-sent image by its local object-URL preview rather than
    // by DOM position, because position here depends on the WALL CLOCK.
    // images.at(-1) took the chronologically last attachment out of a
    // document-wide query, and the fixture thread already holds an image
    // timestamped daysAgoAt(0, 11, 3) — today at 11:03 LOCAL. The sent
    // message is timestamped now, so before 11:03 the fixture sorts after it
    // and at(-1) returned that data: URI, which can never be blob:. After
    // 11:03 the same code passes. That is why this scenario failed in CI runs
    // starting before 11:03 UTC (34557163989 at 03:06, both jobs) and passed
    // in later ones (34611540746 at 14:40, 34613606677 at 15:01), and it is
    // reproducible on demand with TZ=Etc/GMT+8 against the simulator.
    // The sender's copy is the one served from their own bytes (blob:),
    // because the platform copy is not downloadable until a later sync
    // mirrors the message. But `blob:` alone identifies a CLASS, not this
    // send, so intersect against the pre-send snapshot: the just-sent image is
    // the blob src that was not there a moment ago.
    const blobs = images
      .map((image) => image.src)
      .filter((src) => src.startsWith("blob:"))
    const newBlobs = blobs.filter((src) => !pre.includes(src))
    const sent = images.find((image) => newBlobs.includes(image.src))
    return {
      fromBottom: scroller
        ? Math.round(
            scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
          )
        : -1,
      sentImageHeight: sent
        ? Math.round(sent.getBoundingClientRect().height)
        : 0,
      sentImageIsLocalPreview: !!sent,
      preSendBlobCount: pre.length,
      blobCount: blobs.length,
      newBlobCount: newBlobs.length,
      attachmentImageSrcs: images.map((image) => image.src.slice(0, 32)),
      trayCleared: !document.querySelector(
        "[data-testid=composer-attachments]"
      ),
    }
  }, preSendBlobs)

  // FAIL CONTROL. This branch is the false pass the previous assertion allowed:
  // blobs present, but none of them new. Reported distinctly so a reviewer can
  // tell "credited a pre-existing preview" apart from "nothing rendered".
  if (state.newBlobCount === 0 && state.blobCount > 0) {
    throw new Error(
      `no NEW local preview appeared: ${state.blobCount} blob image(s) present ` +
        `but all ${state.preSendBlobCount} existed before the send, so a bare ` +
        `blob: match would have credited a pre-existing image: ` +
        JSON.stringify(state.attachmentImageSrcs)
    )
  }
  if (!state.sentImageIsLocalPreview) {
    throw new Error(
      `the sent image is not rendering the sender's own local preview ` +
        `(pre-send blobs=${state.preSendBlobCount}, now=${state.blobCount}, ` +
        `new=${state.newBlobCount}): ${JSON.stringify(state.attachmentImageSrcs)}`
    )
  }
  if (state.sentImageHeight <= 0) {
    throw new Error("the sent image did not render in the thread")
  }
  if (!state.trayCleared) {
    throw new Error("the composer kept the files after sending them")
  }
  if (state.fromBottom > 8) {
    throw new Error(
      `the just-sent image left the thread ${state.fromBottom}px above the bottom`
    )
  }
  return state
}

/**
 * Opens the fixture Telegram thread, from wherever the shared page happens to
 * be. Scenarios run in sequence against ONE page, so a scenario that assumes a
 * fresh shell passes alone and fails in the suite — clicking the connector
 * folder again would collapse the folder a previous scenario left open.
 */
async function openSimulatorConnectorThread(page: Page) {
  await dismissBlockingOverlays(page)
  const composer = page.locator("[data-testid=v2-connector-composer] textarea")
  if (await composer.isVisible().catch(() => false)) return
  // The sole narrow directory is in the drawer. Open it without changing the
  // underlying surface; the gestures below drive the real connector UI.
  const narrow = await page.evaluate(
    () => !matchMedia("(min-width: 1024px)").matches
  )
  if (narrow) {
    await openAgentChatDirectory(page)
  }
  const thread = page.getByText("Aurora Launch Crew", { exact: false }).first()
  if (!(await thread.isVisible().catch(() => false))) {
    await page.getByText("Telegram", { exact: false }).first().click()
    await thread.waitFor({ state: "visible", timeout: 30_000 })
  }
  await thread.click()
  await composer.waitFor({ state: "visible", timeout: 30_000 })
}

/** A keyboard context menu must land on an action, never a live reaction. */
async function runV2ConnectorKeyboardMenuFocus(page: Page) {
  const sessionID = "external:telegram-sim-1"
  await page.evaluate(
    (id) => window.__dittoSimulator!.openThread(id),
    sessionID
  )
  await page
    .locator("[data-testid=v2-connector-composer] textarea")
    .waitFor({ state: "visible", timeout: 10_000 })

  const row = page
    .locator(".connector-message[data-message-id]")
    .filter({ has: page.locator(".markdown-content") })
    .first()
  await row.waitFor({ state: "visible", timeout: 10_000 })
  const reactionCalls = async () =>
    page.evaluate(
      (id) =>
        window.__dittoSimulator?.connectorReactionCalls?.(id)?.calls ?? -1,
      sessionID
    )
  const before = await reactionCalls()
  if (before < 0)
    throw new Error("connector reaction-call probe is unavailable")

  await row.focus()
  await page.keyboard.press("Shift+F10")
  const menu = page.getByTestId("message-menu")
  await menu.waitFor({ state: "visible", timeout: 5_000 })
  const focusedAction = await page.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.textContent?.trim()
  )
  if (focusedAction !== "Reply") {
    throw new Error(
      `keyboard context menu focused ${JSON.stringify(focusedAction)} instead of Reply`
    )
  }

  await page.keyboard.press("Enter")
  await menu.waitFor({ state: "hidden", timeout: 5_000 })
  const after = await reactionCalls()
  if (after !== before) {
    throw new Error(
      `Enter after keyboard menu open sent a reaction (${before}->${after})`
    )
  }
  return { focusedAction, reactionCalls: after - before }
}

/** Hovering an action rail must not resize a row or move the reader's anchor. */
async function runV2ConnectorHoverGeometry(page: Page) {
  const coverage = new Set<string>()
  const checks: Array<Record<string, unknown>> = []
  let historyChecks = 0
  let latestChecks = 0
  let adjacentTransitions = 0
  let replyClicks = 0
  let flippedRails = 0

  for (const [platform, sessionId] of [
    ["telegram", "external:telegram-sim-1"],
    ["slack", "external:slack-sim-frontend"],
    ["discord", "external:discord-sim-general"],
  ] as const) {
    // This scenario measures the renderer; the simulator control avoids
    // coupling it to whether a provider folder starts expanded.
    await page.evaluate(
      (id) => window.__dittoSimulator!.openThread(id),
      sessionId
    )
    const stream = page.locator(
      `.v2-connector-chat-stream[data-platform="${platform}"]`
    )
    await stream.waitFor({ state: "visible", timeout: 10_000 })
    if (platform === "telegram") {
      // The hand-written fixture has no long outgoing text. Send one synthetic
      // simulator message so the same renderer is measured with wrapped text.
      const composer = page.locator(
        "[data-testid=v2-connector-composer] textarea"
      )
      await composer.fill(
        "Hover geometry fixture: this outgoing message deliberately wraps across several lines so its bubble, the action row underneath it, and the messages nearby can be measured while the pointer moves between them."
      )
      await composer.press("Enter")
      await stream
        .getByText("Hover geometry fixture:", { exact: false })
        .waitFor()
    }
    // The surface follows the bottom on cold open. A real upward wheel gesture
    // releases that latch before the history rows are measured.
    const scrollBox = await page
      .locator(".v2-connector-chat-scroll")
      .boundingBox()
    if (!scrollBox) throw new Error(`${platform}: missing transcript scroller`)
    await page.mouse.move(
      scrollBox.x + scrollBox.width / 2,
      scrollBox.y + scrollBox.height / 2
    )
    await page.mouse.wheel(0, -10_000)
    await page.waitForTimeout(160)
    const rows = await stream
      .locator(".connector-message")
      .evaluateAll((elements) =>
        elements
          .map((row) => {
            const bubble = row.querySelector(".connector-bubble")
            const markdown = bubble?.querySelector(".markdown-content")
            const lineHeight = markdown
              ? Number.parseFloat(getComputedStyle(markdown).lineHeight)
              : 0
            return {
              id: row.getAttribute("data-message-id") ?? "",
              own: row.classList.contains("is-own"),
              grouped: row.classList.contains("is-continuation"),
              multiline:
                !!markdown &&
                lineHeight > 0 &&
                markdown.getBoundingClientRect().height > lineHeight * 1.5,
              hasActions: !!row.querySelector(".v2-connector-message-actions"),
              hasBubble: !!bubble,
            }
          })
          .filter((row) => row.id && row.hasActions && row.hasBubble)
      )
    if (rows.length < 4) throw new Error(`${platform}: too few action rows`)
    const targets = new Map<string, (typeof rows)[number]>()
    for (const row of rows) {
      const direction = row.own ? "outgoing" : "incoming"
      const length = row.multiline ? "multiline" : "single-line"
      coverage.add(`${direction}-${length}`)
      if (row.grouped) coverage.add(`${direction}-grouped`)
      const category = `${direction}-${length}${row.grouped ? "-grouped" : ""}`
      if (
        ![...targets.values()].some(
          (target) =>
            `${target.own ? "outgoing" : "incoming"}-${target.multiline ? "multiline" : "single-line"}${target.grouped ? "-grouped" : ""}` ===
            category
        )
      )
        targets.set(row.id, row)
    }
    targets.set(
      rows[Math.floor(rows.length / 2)].id,
      rows[Math.floor(rows.length / 2)]
    )
    targets.set(rows[rows.length - 1].id, rows[rows.length - 1])

    for (const rowInfo of targets.values()) {
      const row = stream.locator(
        `.connector-message[data-message-id=${JSON.stringify(rowInfo.id)}]`
      )
      await row.scrollIntoViewIfNeeded()
      await page.mouse.move(0, 0)
      await page.waitForTimeout(160)
      const snapshot = () =>
        page.evaluate((id) => {
          const scroller = document.querySelector<HTMLElement>(
            ".v2-connector-chat-scroll"
          )!
          const rows = [
            ...scroller.querySelectorAll<HTMLElement>(
              ".connector-message[data-message-id]"
            ),
          ]
          const target = rows.find(
            (candidate) => candidate.getAttribute("data-message-id") === id
          )!
          const bubble = target.querySelector<HTMLElement>(".connector-bubble")!
          const bar = target.querySelector<HTMLElement>(
            ".v2-connector-message-actions"
          )!
          const bubbleRect = bubble.getBoundingClientRect()
          return {
            scrollTop: scroller.scrollTop,
            scrollHeight: scroller.scrollHeight,
            clientHeight: scroller.clientHeight,
            rowHeight: target.getBoundingClientRect().height,
            bubbleTop: bubbleRect.top,
            barHeight: bar.getBoundingClientRect().height,
            barOpacity: Number.parseFloat(getComputedStyle(bar).opacity),
            barFlipped: bar.classList.contains("is-above"),
            rowTops: rows.map(
              (candidate) => candidate.getBoundingClientRect().top
            ),
            bubblePoint: {
              x: bubbleRect.left + bubbleRect.width / 2,
              y: bubbleRect.top + bubbleRect.height / 2,
            },
          }
        }, rowInfo.id)
      const before = await snapshot()
      // An invisible rail must consume no resting transcript space. This
      // compares the rendered row to the same row with its rail removed, so a
      // permanent 32px blank slot fails even when hover itself is stable.
      const restingRailSpace = await row.evaluate((element) => {
        const rail = element.querySelector<HTMLElement>(
          ".v2-connector-message-actions"
        )!
        const scroller = element.closest<HTMLElement>(
          ".v2-connector-chat-scroll"
        )!
        const rowHeight = element.getBoundingClientRect().height
        const scrollHeight = scroller.scrollHeight
        const display = rail.style.display
        rail.style.display = "none"
        const difference = Math.max(
          Math.abs(element.getBoundingClientRect().height - rowHeight),
          Math.abs(scroller.scrollHeight - scrollHeight)
        )
        rail.style.display = display
        return difference
      })
      if (restingRailSpace > 1)
        throw new Error(
          `${platform} ${rowInfo.id}: invisible actions reserve ${restingRailSpace}px`
        )
      const fromBottom =
        before.scrollHeight - before.scrollTop - before.clientHeight
      if (fromBottom > 100) historyChecks += 1
      if (fromBottom < 40) latestChecks += 1
      await page.mouse.move(before.bubblePoint.x, before.bubblePoint.y)
      await page.waitForTimeout(160)
      const hovered = await snapshot()
      if (hovered.barFlipped) flippedRails += 1
      if (
        platform === "telegram" &&
        rowInfo.id === rows[0].id &&
        process.env.CONNECTOR_HOVER_SCREENSHOT
      ) {
        await page.screenshot({ path: process.env.CONNECTOR_HOVER_SCREENSHOT })
      }
      const movement = Math.max(
        Math.abs(hovered.scrollTop - before.scrollTop),
        Math.abs(hovered.scrollHeight - before.scrollHeight),
        Math.abs(hovered.rowHeight - before.rowHeight),
        Math.abs(hovered.bubbleTop - before.bubbleTop),
        ...hovered.rowTops.map((top, index) =>
          Math.abs(top - before.rowTops[index])
        )
      )
      if (movement > 1 || hovered.barOpacity < 0.95) {
        throw new Error(
          `${platform} ${rowInfo.id}: hover moved geometry ${movement}px; ` +
            JSON.stringify({ before, hovered })
        )
      }
      const action = row.getByTestId("action-reply")
      const box = await action.boundingBox()
      if (!box || !box.width || !box.height) {
        throw new Error(`${platform} ${rowInfo.id}: reply action has no target`)
      }
      const railBox = await row
        .locator(".v2-connector-message-actions")
        .boundingBox()
      if (
        !railBox ||
        railBox.x < scrollBox.x - 1 ||
        railBox.x + railBox.width > scrollBox.x + scrollBox.width + 1
      )
        throw new Error(
          `${platform} ${rowInfo.id}: action rail is clipped horizontally`
        )
      const hit = await page.evaluate(
        ({ x, y }) =>
          document
            .elementFromPoint(x, y)
            ?.closest("[data-testid=action-reply]")
            ?.getAttribute("aria-label") ?? null,
        { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      )
      if (!hit)
        throw new Error(
          `${platform} ${rowInfo.id}: reply action is obscured ${JSON.stringify(
            {
              box,
              scrollBox,
              blocker: await page.evaluate(
                ({ x, y }) => {
                  const element = document.elementFromPoint(x, y)
                  return element
                    ? {
                        tag: element.tagName,
                        className: String(element.className).slice(0, 120),
                      }
                    : null
                },
                { x: box.x + box.width / 2, y: box.y + box.height / 2 }
              ),
            }
          )}`
        )
      const next =
        rows[rows.findIndex((candidate) => candidate.id === rowInfo.id) + 1]
      if (next) {
        const nextBox = await stream
          .locator(
            `.connector-message[data-message-id=${JSON.stringify(next.id)}] .connector-bubble`
          )
          .boundingBox()
        if (
          nextBox &&
          nextBox.y + nextBox.height / 2 > scrollBox.y &&
          nextBox.y + nextBox.height / 2 < scrollBox.y + scrollBox.height
        ) {
          await page.mouse.move(
            nextBox.x + nextBox.width / 2,
            nextBox.y + nextBox.height / 2
          )
          await page.waitForTimeout(160)
          const crossed = await snapshot()
          if (
            Math.abs(crossed.scrollHeight - before.scrollHeight) > 1 ||
            Math.abs(crossed.rowHeight - before.rowHeight) > 1 ||
            Math.abs(crossed.scrollTop - before.scrollTop) > 1
          )
            throw new Error(
              `${platform} ${rowInfo.id}: crossing to adjacent row moved the transcript`
            )
          adjacentTransitions += 1
        }
      }
      await page.mouse.move(0, 0)
      await page.waitForTimeout(160)
      const left = await snapshot()
      if (
        Math.abs(left.scrollHeight - before.scrollHeight) > 1 ||
        Math.abs(left.rowHeight - before.rowHeight) > 1 ||
        Math.abs(left.scrollTop - before.scrollTop) > 1
      )
        throw new Error(
          `${platform} ${rowInfo.id}: leaving the row moved the transcript`
        )
      await action.focus()
      const focused = await snapshot()
      if (
        Math.abs(focused.rowHeight - before.rowHeight) > 1 ||
        Math.abs(focused.scrollHeight - before.scrollHeight) > 1
      )
        throw new Error(
          `${platform} ${rowInfo.id}: keyboard focus changed geometry`
        )
      await action.evaluate((element) => (element as HTMLElement).blur())
      checks.push({
        platform,
        id: rowInfo.id,
        movement,
        restingRailSpace,
        hit,
        fromBottom,
      })
    }
    if (platform === "telegram") {
      const latest = stream.locator(".connector-message").last()
      await latest.hover()
      await latest.getByTestId("action-reply").click()
      await page.getByTestId("composer-context").waitFor({ state: "visible" })
      replyClicks += 1
    }
  }
  for (const category of [
    "incoming-single-line",
    "incoming-multiline",
    "incoming-grouped",
    "outgoing-single-line",
    "outgoing-multiline",
    "outgoing-grouped",
  ]) {
    if (!coverage.has(category))
      throw new Error(`Missing hover fixture: ${category}`)
  }
  if (
    !historyChecks ||
    !latestChecks ||
    !adjacentTransitions ||
    !replyClicks ||
    !flippedRails
  ) {
    throw new Error(
      `Missing reading positions or action checks: ${JSON.stringify({ historyChecks, latestChecks, adjacentTransitions, replyClicks, flippedRails })}`
    )
  }
  return {
    coverage: [...coverage],
    checkedRows: checks.length,
    platforms: [...new Set(checks.map((check) => check.platform))],
    maxMovement: Math.max(...checks.map((check) => Number(check.movement))),
    maxRestingRailSpace: Math.max(
      ...checks.map((check) => Number(check.restingRailSpace))
    ),
    historyChecks,
    latestChecks,
    adjacentTransitions,
    replyClicks,
    flippedRails,
  }
}

/**
 * The parity loop, end to end against the simulator: react to a message, reply
 * to one, and mention someone.
 *
 * Each of these is a round trip (provider call → stored row → re-render), and
 * each has a way of half-working that unit tests cannot see: a reaction that
 * posts but never re-renders, a reply that loses its quote, a mention picker
 * that steals the Enter key from the send.
 */
async function runV2ConnectorMessageParity(page: Page) {
  await openSimulatorConnectorThread(page)
  const field = page.locator("[data-testid=v2-connector-composer] textarea")

  // --- reactions: the fixture thread ships one, and it must toggle.
  const pills = page.getByTestId("message-reactions").first()
  await pills.waitFor({ state: "visible", timeout: 10_000 })
  // A reaction container can disappear when its last pill is removed.
  // Follow the same message throughout remove/add/replace, not whichever
  // message happens to have the first remaining reaction container.
  const messageId = await pills.evaluate((element) =>
    element.closest(".connector-message")?.getAttribute("data-message-id")
  )
  if (!messageId) throw new Error("reaction fixture has no message identity")
  const messageRow = page.locator(
    `.connector-message[data-message-id=${JSON.stringify(messageId)}]`
  )
  const mine = pills.locator("button[aria-pressed=true]").first()
  const mineBefore = await mine.textContent()
  const startReactionTimeline = async () => {
    await messageRow.evaluate((row) => {
      const timeline: { at: number; mine: string | null }[] = []
      const sample = () =>
        timeline.push({
          at: performance.now(),
          mine:
            row
              .querySelector("button[aria-pressed=true]")
              ?.textContent?.trim() ?? null,
        })
      sample()
      const observer = new MutationObserver(sample)
      observer.observe(row, {
        attributes: true,
        childList: true,
        subtree: true,
        attributeFilter: ["aria-pressed"],
      })
      ;(
        window as typeof window & {
          __connectorReactionTimeline?: typeof timeline
          __connectorReactionObserver?: MutationObserver
        }
      ).__connectorReactionTimeline = timeline
      ;(
        window as typeof window & {
          __connectorReactionObserver?: MutationObserver
        }
      ).__connectorReactionObserver = observer
    })
  }
  const finishReactionTimeline = async () =>
    messageRow.evaluate((row) => {
      const state = window as typeof window & {
        __connectorReactionTimeline?: { at: number; mine: string | null }[]
        __connectorReactionObserver?: MutationObserver
      }
      state.__connectorReactionObserver?.disconnect()
      state.__connectorReactionTimeline?.push({
        at: performance.now(),
        mine:
          row.querySelector("button[aria-pressed=true]")?.textContent?.trim() ??
          null,
      })
      const timeline = state.__connectorReactionTimeline ?? []
      const startedAt = timeline[0]?.at ?? 0
      return timeline.map((entry) => ({
        elapsedMs: Math.round(entry.at - startedAt),
        mine: entry.mine,
      }))
    })
  const chooseReaction = async (emoji: string) => {
    await messageRow.hover()
    await messageRow.getByTestId("action-react").click()
    await messageRow
      .getByTestId("reaction-picker")
      .waitFor({ state: "visible" })
    // Transcript scrolling can land between opening and selecting (incoming
    // messages, layout settling, or browser scroll-into-view). Force that real
    // event here: the inline picker must follow its row and remain usable.
    await messageRow.evaluate(
      (row) =>
        new Promise<void>((resolve, reject) => {
          const scroller = row.closest<HTMLElement>(
            ".v2-connector-chat-scroll"
          )!
          const timeout = window.setTimeout(() => {
            scroller.removeEventListener("scroll", moved)
            reject(
              new Error("Reaction fixture did not produce a transcript scroll")
            )
          }, 10_000)
          const moved = () => {
            clearTimeout(timeout)
            resolve()
          }
          scroller.addEventListener("scroll", moved, { once: true })
          scroller.scrollTop += scroller.scrollTop > 0 ? -1 : 1
        })
    )
    await messageRow
      .getByTestId("reaction-picker")
      .getByRole("menuitem", { name: `React with ${emoji}`, exact: true })
      .click()
  }

  // REMOVE: once the optimistic removal renders, a stale HTTP response may
  // not bring the user's reaction back.
  await startReactionTimeline()
  await mine.click()
  await page.waitForTimeout(600)
  const removeTimeline = await finishReactionTimeline()
  const firstRemoved = removeTimeline.findIndex((entry) => entry.mine === null)
  if (
    firstRemoved < 0 ||
    removeTimeline.slice(firstRemoved).some((entry) => entry.mine !== null)
  ) {
    throw new Error(
      `reaction removal flickered while stale HTTP settled: ${JSON.stringify(removeTimeline)}`
    )
  }

  // ADD: starting from no own reaction, the optimistic pill must stay present
  // while the intentionally stale HTTP row says it is still absent.
  await startReactionTimeline()
  await chooseReaction("👍")
  await page.waitForTimeout(600)
  const addTimeline = await finishReactionTimeline()
  const firstAdded = addTimeline.findIndex((entry) =>
    entry.mine?.startsWith("👍")
  )
  if (
    firstAdded < 0 ||
    addTimeline.slice(firstAdded).some((entry) => !entry.mine?.startsWith("👍"))
  ) {
    throw new Error(
      `reaction addition flickered while stale HTTP settled: ${JSON.stringify(addTimeline)}`
    )
  }

  // RAPID REPLACE: two requests overlap. The second local intent wins even if
  // the first response arrives after it.
  await startReactionTimeline()
  await chooseReaction("❤️")
  await chooseReaction("🔥")
  await page.waitForTimeout(700)
  const replaceTimeline = await finishReactionTimeline()
  const firstFinal = replaceTimeline.findIndex((entry) =>
    entry.mine?.startsWith("🔥")
  )
  if (
    firstFinal < 0 ||
    replaceTimeline
      .slice(firstFinal)
      .some((entry) => !entry.mine?.startsWith("🔥"))
  ) {
    throw new Error(
      `rapid reaction replacement regressed: ${JSON.stringify(replaceTimeline)}`
    )
  }

  // Let the 15-second intent fence expire. The simulator's authoritative GET
  // already contains the final provider state, so expiry/refetch must remain
  // visually stable. The reducer test separately proves a genuine conflicting
  // canonical removal becomes visible after this same boundary.
  await startReactionTimeline()
  await page.waitForTimeout(15_300)
  const expiryTimeline = await finishReactionTimeline()
  if (expiryTimeline.some((entry) => !entry.mine?.startsWith("🔥"))) {
    throw new Error(
      `reaction changed across bounded expiry: ${JSON.stringify(expiryTimeline)}`
    )
  }

  // --- replies: reply to the newest message and check the composer quotes it.
  const rows = page.locator(".connector-message")
  await rows.last().hover()
  await page.locator("[data-testid=action-reply]").last().click()
  const context = page.getByTestId("composer-context")
  await context.waitFor({ state: "visible", timeout: 10_000 })
  const contextText = (await context.textContent()) ?? ""
  if (!contextText.includes("Replying to")) {
    throw new Error(`composer context = ${contextText}, want a reply chip`)
  }

  // --- mentions: "@" opens the picker, and Enter completes rather than sends.
  await field.click()
  await field.type("hey @ma")
  const picker = page.getByTestId("mention-picker")
  await picker.waitFor({ state: "visible", timeout: 10_000 })
  await page.keyboard.press("Enter")
  await page.waitForTimeout(400)
  const draft = await field.inputValue()
  if (!draft.startsWith("hey @")) {
    throw new Error(`draft after completing a mention = ${draft}`)
  }
  if (draft === "hey @ma") {
    throw new Error("Enter did not complete the highlighted mention")
  }

  // Sending posts the reply with its quote and clears the chip.
  await field.type("all good")
  await page.keyboard.press("Enter")
  // Wait for this round trip's visible result on loaded CI runners. A fixed
  // delay can sample the fixture quote before the new reply has rendered.
  await page
    .locator(".connector-message")
    .filter({ hasText: "all good" })
    .getByTestId("reply-quote")
    .waitFor({ state: "visible", timeout: 10_000 })
  const state = await page.evaluate(() => ({
    contextCleared: !document.querySelector("[data-testid=composer-context]"),
    replyQuotes: document.querySelectorAll("[data-testid=reply-quote]").length,
    draft: (
      document.querySelector(
        "[data-testid=v2-connector-composer] textarea"
      ) as HTMLTextAreaElement | null
    )?.value,
  }))
  if (!state.contextCleared) {
    throw new Error("the reply chip survived the send it belonged to")
  }
  if (state.draft !== "") {
    throw new Error(`composer kept the draft after sending: ${state.draft}`)
  }
  if (state.replyQuotes < 2) {
    throw new Error(
      `reply quotes = ${state.replyQuotes}, want the fixture's plus the one just sent`
    )
  }
  return {
    ...state,
    reactionRemoved: mineBefore?.trim(),
    reactionTimelines: {
      add: addTimeline,
      remove: removeTimeline,
      rapidReplace: replaceTimeline,
      expiry: expiryTimeline,
    },
  }
}

/**
 * Typing indicators, both directions, against the simulator.
 *
 * Inbound is driven through the simulator control rather than a real socket:
 * the point is that a notice pushed for THIS thread renders, times out, and
 * never leaks into another thread. Outbound is the composer's own pings, which
 * the simulator counts because it answers them before they become requests.
 */
/**
 * Types a reply (with a reply target) into a connected chat, forces a remount
 * with no page navigation, and requires the text and the target to come back.
 *
 * Records draft LENGTH only — never contents.
 */
async function runV2ConnectorReplySurvivesRemount(page: Page) {
  const FIELD = "textarea.v2-connector-composer-field"
  await openSimulatorConnectorThread(page)

  // Identity probe: a WeakMap-assigned id on the textarea is what tells a
  // REMOUNT apart from state being overwritten in place.
  await page.evaluate(() => {
    const w = window as unknown as {
      __ids?: WeakMap<Element, number>
      __next?: number
      __idOf?: (el: Element | null) => number
    }
    w.__ids = new WeakMap()
    w.__next = 1
    w.__idOf = (el: Element | null) => {
      if (!el) return -1
      let id = w.__ids!.get(el)
      if (id === undefined) {
        id = w.__next!++
        w.__ids!.set(el, id)
      }
      return id
    }
  })

  const row = page.locator("[data-message-id]").last()
  await row.scrollIntoViewIfNeeded().catch(() => undefined)
  await row.click({ button: "right" }).catch(() => undefined)
  await page.waitForTimeout(400)
  const reply = page
    .locator('[data-testid="message-menu"] button')
    .filter({ hasText: /^Reply$/ })
    .first()
  const armed = await reply.isVisible().catch(() => false)
  if (armed) {
    await reply.click().catch(() => undefined)
    await page.waitForTimeout(300)
  }

  const field = page.locator(FIELD)
  await field.click()
  await field.pressSequentially("a reply that must survive a remount", {
    delay: 6,
  })
  await page.waitForTimeout(400)

  const before = await page.evaluate((sel) => {
    const w = window as unknown as { __idOf: (el: Element | null) => number }
    const el = document.querySelector(sel) as HTMLTextAreaElement | null
    return {
      len: el?.value.length ?? -1,
      id: w.__idOf(el),
      chip: !!document.querySelector('[data-testid="composer-context"]'),
      nav: performance.getEntriesByType("navigation").length,
    }
  }, FIELD)
  if (before.len <= 0) {
    return { skipped: "composer did not accept text" }
  }

  // Force a real remount WITHOUT navigating: leave the surface and return.
  await page.evaluate(() => window.__dittoSimulator!.openThread("main"))
  await page.waitForTimeout(1200)
  await openSimulatorConnectorThread(page)
  await page.waitForTimeout(1600)

  const after = await page.evaluate((sel) => {
    const w = window as unknown as { __idOf: (el: Element | null) => number }
    const el = document.querySelector(sel) as HTMLTextAreaElement | null
    return {
      len: el?.value.length ?? -1,
      id: w.__idOf(el),
      chip: !!document.querySelector('[data-testid="composer-context"]'),
      nav: performance.getEntriesByType("navigation").length,
    }
  }, FIELD)

  if (after.nav !== before.nav) {
    throw new Error(
      `the page navigated (${before.nav} -> ${after.nav}); this scenario must test the NO-navigation path`
    )
  }
  if (after.len !== before.len) {
    throw new Error(
      `reply text lost across a remount: length ${before.len} -> ${after.len}` +
        ` (composer id ${before.id} -> ${after.id}, so this was ` +
        `${after.id === before.id ? "state overwritten in place" : "a view remount"})`
    )
  }
  if (armed && before.chip && !after.chip) {
    throw new Error(
      "reply TARGET lost across a remount, though the text survived"
    )
  }
  return {
    lengthPreserved: after.len,
    composerRemounted: after.id !== before.id,
    replyTargetArmed: armed,
    replyTargetPreserved: armed ? after.chip : "n/a",
    navigationEntries: after.nav,
  }
}

async function runV2ConnectorTypingIndicators(page: Page) {
  await openSimulatorConnectorThread(page)
  const sessionID = "external:telegram-sim-1"

  // --- inbound
  await page.evaluate((session) => {
    window.__dittoSimulator!.connectorTyping({
      sessionId: session,
      senderName: "Maya Chen",
      action: "typing",
    })
  }, sessionID)
  const indicator = page.getByTestId("connector-typing")
  await indicator.waitFor({ state: "visible", timeout: 10_000 })
  const single = (await indicator.textContent()) ?? ""
  if (!single.includes("Maya Chen is typing")) {
    throw new Error(`indicator = ${single}, want the typer named`)
  }

  // A second person collapses the sentence rather than stacking rows.
  await page.evaluate((session) => {
    window.__dittoSimulator!.connectorTyping({
      sessionId: session,
      senderId: "22",
      senderName: "Jordan Avery",
      action: "voice",
    })
  }, sessionID)
  await page.waitForTimeout(300)
  const together = (await indicator.textContent()) ?? ""
  if (!together.includes("and")) {
    throw new Error(`two typers rendered as ${together}`)
  }

  // --- it must expire on its own: nobody sends a cancel when they wander off.
  await page.evaluate((session) => {
    window.__dittoSimulator!.connectorTyping({
      sessionId: session,
      senderName: "Maya Chen",
      action: "typing",
      expiresInMs: 500,
    })
    window.__dittoSimulator!.connectorTyping({
      sessionId: session,
      senderId: "22",
      senderName: "Jordan Avery",
      action: "voice",
      expiresInMs: 500,
    })
  }, sessionID)
  await page.waitForTimeout(2_000)
  if (await indicator.isVisible().catch(() => false)) {
    throw new Error("an expired typing notice is still on screen")
  }

  // --- outbound: typing in the composer tells the platform, once.
  const field = page.locator("[data-testid=v2-connector-composer] textarea")
  await field.click()
  await field.type("hey there")
  await page.waitForTimeout(400)
  const afterTyping = await page.evaluate(
    (session) => window.__dittoSimulator!.connectorTypingPings(session),
    sessionID
  )
  if (afterTyping.typing < 1) {
    throw new Error("the composer never told the platform the user is typing")
  }
  if (afterTyping.typing > 2) {
    throw new Error(
      `the composer sent ${afterTyping.typing} pings for one burst of typing`
    )
  }

  // Sending must clear the status, or it hangs under a delivered message.
  await page.keyboard.press("Enter")
  await page.waitForTimeout(600)
  const afterSend = await page.evaluate(
    (session) => window.__dittoSimulator!.connectorTypingPings(session),
    sessionID
  )
  if (afterSend.cancel < 1) {
    throw new Error("sending did not stop the typing status")
  }
  return { ...afterSend, indicatorCleared: true }
}

/**
 * Connected-chat phone layout, asserted as geometry rather than as CSS text.
 *
 * On touch the react / reply / more bar must take NO room beside a bubble (the
 * hold menu carries those actions). A channel time joins its author at run start;
 * a DM time follows the run, neither overlapping its content. Every count is
 * reported and required, so renamed selectors cannot pass with no coverage.
 */
async function assertV2ConnectorTouchLayout(page: Page) {
  const result = await page.evaluate(() => {
    const failures: string[] = []
    const rendered = (element: Element) => {
      const rect = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      return (
        rect.width > 1 &&
        rect.height > 1 &&
        style.display !== "none" &&
        style.visibility !== "hidden"
      )
    }
    const rows = [...document.querySelectorAll(".connector-message")]
    let bars = 0
    let bubbles = 0
    let own = 0
    let others = 0
    let reacted = 0
    for (const row of rows) {
      const id = row.getAttribute("data-message-id") ?? "?"
      const rowRect = row.getBoundingClientRect()
      const bar = row.querySelector(".v2-connector-message-actions")
      if (bar) {
        bars += 1
        const barRect = bar.getBoundingClientRect()
        if (barRect.width > 1) {
          failures.push(`${id}: action bar occupies ${barRect.width}px`)
        }
        for (const button of bar.querySelectorAll(
          ".v2-connector-message-action"
        )) {
          const rect = button.getBoundingClientRect()
          if (rect.width > 2 || rect.height > 2) {
            failures.push(
              `${id}: action button is ${rect.width}x${rect.height}`
            )
          }
        }
      }
      const column = row.querySelector(".connector-bubble-column")
      if (!column) {
        failures.push(`${id}: no bubble column`)
        continue
      }
      // With the bar gone the column reaches the row's content edge. Own
      // messages with an avatar keep space for it; continuations keep the
      // matching inset so their bubbles still align.
      const columnRect = column.getBoundingClientRect()
      if (row.classList.contains("is-own")) {
        own += 1
        const inlineEndInset =
          Number.parseFloat(getComputedStyle(row).paddingInlineEnd) || 0
        const avatar = row.querySelector(".connector-avatar")
        const avatarRect = avatar?.getBoundingClientRect()
        const avatarSpace =
          avatar &&
          avatarRect &&
          rendered(avatar) &&
          avatarRect.left >= columnRect.right
            ? avatarRect.width + 8
            : 0
        const extraSpace =
          rowRect.right - columnRect.right - inlineEndInset - avatarSpace
        if (extraSpace > 1.5) {
          failures.push(
            `${id}: own bubble leaves ${extraSpace}px beyond its avatar/inset`
          )
        }
      } else {
        others += 1
      }
      const bubble = row.querySelector(".connector-bubble")
      if (!bubble) continue
      bubbles += 1
      const bubbleRect = bubble.getBoundingClientRect()
      if (bubble.querySelector("time")) {
        failures.push(`${id}: timestamp is still inside its bubble`)
      }
      const authorTime =
        row
          .closest(".v2-connector-chat")
          ?.getAttribute("data-conversation-layout") === "channel" &&
        !row.classList.contains("is-unattributed")
      const times = column.querySelectorAll(".v2-connector-time")
      const expectedTimes = authorTime
        ? Number(!row.classList.contains("is-continuation"))
        : Number(row.classList.contains("is-run-end"))
      if (times.length !== expectedTimes) {
        failures.push(
          `${id}: expected ${expectedTimes} ${authorTime ? "author" : "run-end"} time, got ${times.length}`
        )
      }
      for (const time of times) {
        const timeRect = time.getBoundingClientRect()
        if (!rendered(time) || !time.textContent?.trim()) {
          failures.push(`${id}: time is not visible`)
        } else if (
          (authorTime
            ? !time.closest(".v2-connector-author-line") ||
              timeRect.bottom > bubbleRect.top + 1
            : time.parentElement !== column ||
              timeRect.top < bubbleRect.bottom - 1) ||
          timeRect.left < columnRect.left - 1 ||
          timeRect.right > columnRect.right + 1
        ) {
          failures.push(`${id}: time overlaps or escapes its column`)
        }
      }
      // Reactions remain inside the bubble without a timestamp competing for
      // their last row.
      const pillRow = row.querySelector(".v2-connector-reactions")
      if (pillRow) {
        reacted += 1
        if (pillRow.parentElement !== bubble) {
          failures.push(`${id}: reactions are outside the bubble`)
        }
        for (const pill of pillRow.querySelectorAll(".v2-connector-reaction")) {
          const pillRect = pill.getBoundingClientRect()
          if (
            pillRect.left < bubbleRect.left - 1 ||
            pillRect.right > bubbleRect.right + 1 ||
            pillRect.bottom > bubbleRect.bottom + 1
          ) {
            failures.push(`${id}: a reaction pill spills out of its bubble`)
          }
        }
      }
      for (const stray of column.querySelectorAll(".v2-connector-hover-time")) {
        if (rendered(stray)) {
          failures.push(`${id}: hover-only time is visible on mobile`)
        }
      }
    }
    return { rows: rows.length, bars, bubbles, own, others, reacted, failures }
  })
  const counts = `rows=${result.rows} bars=${result.bars} bubbles=${result.bubbles} own=${result.own} others=${result.others} reacted=${result.reacted}`
  if (
    result.rows === 0 ||
    result.bars === 0 ||
    result.bubbles === 0 ||
    result.own === 0 ||
    result.others === 0 ||
    result.reacted === 0
  ) {
    throw new Error(`touch layout probe lacks coverage: ${counts}`)
  }
  if (result.failures.length > 0) {
    throw new Error(
      `touch layout (${counts}): ${result.failures.slice(0, 8).join("; ")}`
    )
  }
  console.log(`  touch layout ok: ${counts}`)
}

/**
 * Telegram's touch grammar on a message bubble, driven by a real touchscreen.
 *
 * `page.touchscreen.tap` goes through Chromium's actual input pipeline, so the
 * pointer events under test are the browser's own — dispatching synthetic ones
 * would prove the handler runs, not that a finger can reach it.
 *
 * The browser-level failures this is built to catch:
 *
 * 1. a single tap that opens the hold-only menu, or a double tap that leaves it on screen,
 * 2. a double tap that sends TWO reaction requests (one pill either way, so
 *    the DOM cannot tell you — the request count can),
 * 3. a hold gesture that fights scrolling,
 * 4. reaction layout changes retargeting a compatibility click to an image.
 */
async function runV2ConnectorTouchGestures(page: Page) {
  // This scenario measures message gestures, so open the fixture through the
  // simulator control instead of depending on mobile directory navigation.
  await page.evaluate(
    (id) => window.__dittoSimulator!.openThread(id),
    "external:telegram-sim-1"
  )
  await page
    .locator("[data-testid=v2-connector-composer] textarea")
    .waitFor({ state: "visible", timeout: 10_000 })
  await assertV2ConnectorTouchLayout(page)

  const viewport = page.viewportSize()
  if (!viewport) throw new Error("touch gesture scenario has no viewport")
  const coarsePointer = await page.evaluate(
    () => matchMedia("(pointer: coarse)").matches
  )
  if (!coarsePointer) {
    throw new Error("touch gesture page does not expose a coarse pointer")
  }

  // Kept only to PROVE it stays zero: see reactionCalls() below.
  let networkReactionPosts = 0
  const countNetworkPosts = (request: { method(): string; url(): string }) => {
    if (request.method() !== "POST") return
    if (
      !/\/connector-threads\/[^/]+\/messages\/[^/]+\/reactions/.test(
        request.url()
      )
    ) {
      return
    }
    networkReactionPosts += 1
  }
  page.on("request", countNetworkPosts)

  let phase = "open menu"
  try {
    const menu = page.getByTestId("message-menu")
    const sessionID = "external:telegram-sim-1"

    /**
     * Reaction calls the simulator has actually served for this thread.
     *
     * NOT page.on("request"): in simulator builds Vite aliases the app's fetch
     * helpers to in-module mocks, so an API call never becomes an HTTP request
     * and a network watcher counts zero on a perfectly working build — an
     * assertion that cannot fail. The simulator counts the calls itself, the
     * same way it already counts outbound typing pings. A missing control
     * returns -1, so it reads as a failure rather than as a convincing zero.
     */
    const reactionCalls = async (): Promise<number> =>
      page.evaluate(
        (session) =>
          window.__dittoSimulator?.connectorReactionCalls?.(session)?.calls ??
          -1,
        sessionID
      )

    /**
     * The bubble itself, tapped as an ELEMENT.
     *
     * Not hand-computed coordinates: boundingBox() then touchscreen.tap() is
     * two operations with a scroll-shaped gap between them, and a transcript
     * that moves in that gap sends the tap somewhere else entirely — measured
     * here as two delivered taps that reached document and no message row.
     * Locator.tap() re-checks actionability and hit-testing at tap time, so it
     * either hits this bubble or fails saying what covered it.
     *
     * The TEXT of the bubble, not the bubble box. Reactions render inside the
     * bubble, so once a message has a pill the centre of a one-line bubble is
     * the pill row — and a pill owns its own tap. Aimed at the box, the first
     * tap of "double tap to take it back" toggled the pill directly and the
     * second became a lone tap that opened the menu (seen in CI, where font
     * metrics put the centre a few px lower than they do locally).
     */
    const bubbleOf = (row: Locator) =>
      row.locator(".connector-bubble .markdown-content").first()

    // A row with no reaction of mine, so the add direction is unambiguous.
    // Pinned by message id straight away: a locator FILTERED on "has no
    // aria-pressed" stops matching the moment the reaction lands, so every
    // later assertion against it would silently address a different row.
    const plainRow = page
      .locator(".connector-message")
      .filter({ hasNot: page.locator("[aria-pressed=true]") })
      // A media tap intentionally opens its viewer, not the bubble menu.
      // Choose text-only content so any opened viewer is an unintended
      // compatibility click, not an intentional tap on a media attachment.
      .filter({ hasNot: page.locator(".v2-connector-attachment") })
      .last()
    await plainRow.waitFor({ state: "visible", timeout: 10_000 })
    const messageID = await plainRow.getAttribute("data-message-id")
    if (!messageID) throw new Error("the chosen message row carries no id")
    const row = page.locator(`[data-message-id="${messageID}"]`)
    const bubble = bubbleOf(row)
    const mine = row.locator("[aria-pressed=true]").first()

    const baselineCalls = await reactionCalls()
    if (baselineCalls < 0) {
      throw new Error(
        "the simulator exposes no connectorReactionCalls control, so a" +
          " duplicate reaction could not be detected"
      )
    }

    // Records where every tap actually LANDS, so a failure names the element
    // that received it instead of leaving it to be inferred.
    await page.evaluate(() => {
      const probe = {
        ups: [] as number[],
        scrolls: [] as number[],
        targets: [] as string[],
        inputs: [] as Array<{
          type: string
          at: number
          row: string | null
          target: string
          x: number
          y: number
        }>,
      }
      for (const type of ["pointerdown", "pointerup", "click"] as const) {
        document.addEventListener(
          type,
          (event) => {
            const target = event.target as Element | null
            probe.inputs.push({
              type,
              at: Math.round(event.timeStamp),
              row:
                target
                  ?.closest("[data-message-id]")
                  ?.getAttribute("data-message-id") ?? null,
              target: target?.className?.toString().slice(0, 100) ?? "unknown",
              x: event.clientX,
              y: event.clientY,
            })
          },
          true
        )
      }
      ;(window as unknown as { __tapProbe: typeof probe }).__tapProbe = probe
      document.addEventListener(
        "pointerdown",
        (event) => {
          const element = event.target as Element | null
          const landed = element?.closest?.("[data-message-id]")
          probe.targets.push(
            landed?.getAttribute("data-message-id") ??
              element?.className?.toString?.().slice(0, 40) ??
              "unknown"
          )
        },
        true
      )
      document.addEventListener(
        "pointerup",
        (event) => probe.ups.push(Math.round(event.timeStamp)),
        true
      )
      document.addEventListener(
        "scroll",
        () => probe.scrolls.push(Math.round(performance.now())),
        true
      )
    })
    const readProbe = async () =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __tapProbe?: {
                ups: number[]
                scrolls: number[]
                targets: string[]
              }
            }
          ).__tapProbe ?? { ups: [], scrolls: [], targets: [] }
      )
    const readDecisions = async () =>
      page.evaluate(
        () =>
          (window as unknown as { __connectorGestureLog?: string[] })
            .__connectorGestureLog ?? []
      )

    // --- 1. A tap reads; a hold opens the focused selection -----------------
    if (await page.locator(".media-viewer-container").count()) {
      throw new Error("gesture scenario started with an existing media viewer")
    }
    await bubble.tap()
    await page.waitForTimeout(350)
    if (await menu.isVisible().catch(() => false)) {
      throw new Error("a plain tap opened the hold-only message menu")
    }
    const holdBox = await bubble.boundingBox()
    if (!holdBox) throw new Error("the hold target bubble has no box")
    const heldPoint = {
      x: holdBox.x + holdBox.width / 2,
      y: holdBox.y + holdBox.height / 2,
    }
    const heldTouch = await page.context().newCDPSession(page)
    await heldTouch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [heldPoint],
    })
    // Allow the 450ms hold timer to fire even on a busy browser main thread.
    await page.waitForTimeout(700)
    await heldTouch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    })
    await heldTouch.detach()
    await menu.waitFor({ state: "visible", timeout: 5_000 })
    await page.waitForFunction(
      () => {
        const menu = document.querySelector(
          '.v2-connector-message-menu.is-touch-context[role="menu"]'
        )
        const firstAction = menu?.querySelector(':scope > [role="menuitem"]')
        return firstAction !== null && document.activeElement === firstAction
      },
      undefined,
      { timeout: 2_000 }
    )

    // It must be reachable and on-screen: a menu clamped to the layout
    // viewport can sit under the keyboard or off a short landscape screen.
    const menuBox = await menu.boundingBox()
    if (!menuBox) throw new Error("the message menu has no box")
    if (
      menuBox.x < 0 ||
      menuBox.y < 0 ||
      menuBox.x + menuBox.width > viewport.width + 0.5 ||
      menuBox.y + menuBox.height > viewport.height + 0.5
    ) {
      throw new Error(
        `the held menu is outside the ${viewport.width}x${viewport.height} viewport: ${JSON.stringify(menuBox)}`
      )
    }
    // A long selected message must remain readable inside the height-capped
    // preview. Grow only the cloned preview so the fixture and transcript keep
    // their original geometry, then use Chromium's touch input to scroll it.
    const selection = menu.getByTestId("selected-message-preview")
    const previewExtent = await selection.evaluate((element) => {
      const content = element.querySelector(".markdown-content")
      if (!content) return null
      for (let index = 0; index < 40; index += 1) {
        const line = document.createElement("p")
        line.textContent = `Selected message line ${index + 1}`
        content.append(line)
      }
      return {
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
      }
    })
    if (
      !previewExtent ||
      previewExtent.scrollHeight <= previewExtent.clientHeight + 40
    ) {
      throw new Error(
        `the selected-message preview did not overflow: ${JSON.stringify(previewExtent)}`
      )
    }
    const selectionBox = await selection.boundingBox()
    if (!selectionBox)
      throw new Error("the selected-message preview has no box")
    const transcriptScrollBefore = await page
      .locator(".v2-connector-chat-scroll")
      .evaluate((element) => element.scrollTop)
    const previewTouch = await page.context().newCDPSession(page)
    const touchX = selectionBox.x + selectionBox.width / 2
    const touchStartY = selectionBox.y + selectionBox.height * 0.8
    try {
      await previewTouch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: touchX, y: touchStartY }],
      })
      for (let step = 1; step <= 6; step += 1) {
        await previewTouch.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [
            {
              x: touchX,
              y: touchStartY - (selectionBox.height * 0.55 * step) / 6,
            },
          ],
        })
        await page.waitForTimeout(20)
      }
      await previewTouch.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      })
    } finally {
      await previewTouch.detach()
    }
    // Scrolling is handled by Chromium's compositor and can settle after the
    // CDP touchEnd response, especially on a loaded CI runner.
    await page
      .waitForFunction(
        () =>
          (document.querySelector<HTMLElement>(
            '[data-testid="selected-message-preview"]'
          )?.scrollTop ?? 0) >= 8,
        undefined,
        { timeout: 3_000 }
      )
      .catch(() => null)
    const previewScrollTop = await selection.evaluate((element) =>
      Math.round(element.scrollTop)
    )
    const transcriptScrollAfter = await page
      .locator(".v2-connector-chat-scroll")
      .evaluate((element) => element.scrollTop)
    if (
      previewScrollTop < 8 ||
      !(await menu.isVisible()) ||
      Math.abs(transcriptScrollAfter - transcriptScrollBefore) > 1
    ) {
      throw new Error(
        `touch drag changed the wrong scroll surface or closed the menu (preview=${previewScrollTop}, transcript=${transcriptScrollBefore}->${transcriptScrollAfter})`
      )
    }
    // Telegram's order: reactions above the actions.
    const reactionBar = menu.locator(".v2-connector-menu-reactions")
    if (!(await reactionBar.isVisible())) {
      throw new Error("the held menu has no reaction bar")
    }
    // The emoji options themselves, NOT merely "a button": the bar also holds
    // the "More" button, so counting any button passes even when the chat
    // offers zero reactions — which is exactly the state that makes a double
    // tap a silent no-op.
    const reactionChoices = reactionBar.locator(
      'button[aria-label^="React with"]'
    )
    const reactionChoiceCount = await reactionChoices.count()
    if (reactionChoiceCount === 0) {
      throw new Error(
        "the reaction bar offers no emoji, so a quick reaction cannot be chosen"
      )
    }
    const firstAction = menu.locator("> button").first()
    const actionTarget = await measureTouchTarget(firstAction, "menu action")
    const reactionTarget = await measureTouchTarget(
      reactionChoices.first(),
      "menu reaction"
    )
    const pickerEntry = reactionBar.locator(
      "button.v2-connector-menu-reactions-more"
    )
    const pickerEntryAlignment = await pickerEntry.evaluate((button) => {
      const icon = button.querySelector("svg")
      const label = [...button.childNodes].find(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()
      )
      if (!icon || !label) return null
      const text = document.createRange()
      text.selectNodeContents(label)
      const iconBox = icon.getBoundingClientRect()
      const labelBox = text.getBoundingClientRect()
      return Math.abs(
        iconBox.top + iconBox.height / 2 - (labelBox.top + labelBox.height / 2)
      )
    })
    if (pickerEntryAlignment === null || pickerEntryAlignment > 6) {
      throw new Error(
        `the full-picker icon and label are stacked instead of aligned: ${pickerEntryAlignment}`
      )
    }

    // The focused selection intentionally covers the composer. A tap on the
    // dimmed backdrop dismisses it without activating the underlying shell.
    phase = "dismiss menu via backdrop"
    await menu.tap({ position: { x: 4, y: viewport.height / 2 } })
    await menu.waitFor({ state: "hidden", timeout: 5_000 })

    // --- 2. TWO taps react, exactly once, with no menu ---------------------
    // A double tap that silently becomes two SINGLE taps looks identical to a
    // gesture that never fired: both end with no pill. The decision timeline,
    // the landing targets and the served call count separate them.
    const beforeAdd = await reactionCalls()
    phase = "double tap add"
    await bubble.tap()
    await bubble.tap()

    try {
      await mine.waitFor({ state: "visible", timeout: 10_000 })
    } catch {
      const probe = await readProbe()
      const menuOpened = await menu.isVisible().catch(() => false)
      // Two locator.tap() calls are two CDP round trips, and they must land
      // inside CONNECTOR_DOUBLE_TAP_MS or the gesture legitimately degrades
      // into two single taps. On a loaded shared runner that is a TIMING miss,
      // not a product regression, and it must not be reported as one.
      const ups = probe.ups
      const lastGap =
        ups.length > 1 ? ups[ups.length - 1] - ups[ups.length - 2] : -1
      if (lastGap > 260) {
        throw new Error(
          `RUNNER TIMING: the two taps landed ${lastGap}ms apart, outside the` +
            ` 260ms double-tap window, so this is a machine-speed miss rather` +
            ` than a gesture defect (menuOpen=${menuOpened}). Re-run before` +
            ` treating it as a regression.`
        )
      }
      const served = (await reactionCalls()) - beforeAdd
      const servedEmojis = await page.evaluate(
        (session) =>
          window.__dittoSimulator?.connectorReactionCalls?.(session)?.emojis ??
          [],
        sessionID
      )
      console.log("reaction emojis served:", JSON.stringify(servedEmojis))
      console.log(
        "gesture decision timeline:",
        JSON.stringify(await readDecisions())
      )
      console.log("row html:", await row.innerHTML())
      throw new Error(
        `no reaction pill after a double tap: reactionsServed=${served}` +
          ` (0 means it never reached the simulator, 2 means it double-sent)` +
          `, menuOpen=${menuOpened}, wantedRow=${messageID}` +
          `, landedOn=${JSON.stringify(probe.targets)}` +
          `, pointerups=${JSON.stringify(probe.ups)}` +
          `, scrolls=${JSON.stringify(probe.scrolls)}`
      )
    }
    const addedEmoji = ((await mine.textContent()) ?? "").trim()
    if (!addedEmoji.startsWith("👍")) {
      throw new Error(
        `double tap added ${addedEmoji}, want the 👍 quick reaction`
      )
    }

    // Past the window in which a spurious delayed menu could appear.
    await page.waitForTimeout(600)
    if (await menu.isVisible().catch(() => false)) {
      throw new Error("a double tap left the first tap's menu on screen")
    }
    if (await page.locator(".media-viewer-container").count()) {
      throw new Error("adding a reaction clicked through into a media viewer")
    }
    const addCalls = (await reactionCalls()) - beforeAdd
    if (addCalls !== 1) {
      throw new Error(`a double tap sent ${addCalls} reactions, want exactly 1`)
    }

    // --- 3. Double tapping again TAKES IT BACK -----------------------------
    const beforeRemove = await reactionCalls()
    phase = "double tap remove"
    await bubble.tap()
    await bubble.tap()
    await mine.waitFor({ state: "hidden", timeout: 10_000 })
    const removeCalls = (await reactionCalls()) - beforeRemove
    if (removeCalls !== 1) {
      throw new Error(
        `taking a reaction back sent ${removeCalls} reactions, want exactly 1`
      )
    }
    await page.waitForTimeout(600)
    if (await menu.isVisible().catch(() => false)) {
      throw new Error("taking a reaction back opened a menu")
    }
    // Removing the pill can move a neighboring image under the finger before
    // the browser dispatches its compatibility click. It must be swallowed
    // even when that click targets a different message row.
    if (await page.locator(".media-viewer-container").count()) {
      throw new Error("removing a reaction clicked through into a media viewer")
    }

    // --- 4. A vertical finger drag scrolls without opening the hold menu ---
    const scroller = page.locator(".v2-connector-chat-scroll")
    phase = "drag to scroll"
    const scrollBefore = await scroller.evaluate((el) => el.scrollTop)
    const rowTopBefore = (await row.boundingBox())?.y ?? 0
    const scrollBox = await bubble.boundingBox()
    if (!scrollBox)
      throw new Error("the bubble has no box before the scroll drag")
    const scrollPoint = {
      x: scrollBox.x + scrollBox.width / 2,
      y: scrollBox.y + scrollBox.height / 2,
    }
    const scrollTouch = await page.context().newCDPSession(page)
    await scrollTouch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [scrollPoint],
    })
    for (let step = 1; step <= 8; step += 1) {
      await scrollTouch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: scrollPoint.x, y: scrollPoint.y + (90 * step) / 8 }],
      })
      await page.waitForTimeout(16)
    }
    await scrollTouch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    })
    await scrollTouch.detach()
    await page.waitForTimeout(520)
    const scrollAfter = await scroller.evaluate((el) => el.scrollTop)
    if (scrollBefore === scrollAfter) {
      throw new Error(
        `the transcript did not actually scroll (${scrollBefore} -> ${scrollAfter}),` +
          " so this step proves nothing about touch scroll cancellation"
      )
    }
    const rowTopAfter = (await row.boundingBox())?.y ?? 0
    const rowShift = rowTopAfter - rowTopBefore
    if (Math.abs(rowShift) < 1) {
      throw new Error(
        `the row did not move (${rowShift}px), so touch scrolling is untested here`
      )
    }
    if (await menu.isVisible().catch(() => false)) {
      throw new Error("scrolling a message opened the hold-only menu")
    }
    const finalProbe = await readProbe()

    // --- swipe left to reply.
    //
    // Real touch input through CDP, not synthetic PointerEvents, so the drag
    // goes through the browser's own touch pipeline (hit-testing, scroll
    // arbitration, pointer capture) the way a finger's does.
    //
    // What this does NOT prove: that the row's `touch-action` is necessary.
    // Chromium's emulation delivers the sideways drag under `manipulation` as
    // well (checked: this scenario passes either way), so that declaration is
    // defensive for real phones and is not covered here.
    phase = "swipe to reply"
    const touch = await page.context().newCDPSession(page)
    const drag = async (
      from: { x: number; y: number },
      delta: { x: number; y: number },
      midway?: () => Promise<void>
    ) => {
      const steps = 8
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [from],
      })
      for (let step = 1; step <= steps; step += 1) {
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [
            {
              x: from.x + (delta.x * step) / steps,
              y: from.y + (delta.y * step) / steps,
            },
          ],
        })
        await page.waitForTimeout(16)
      }
      await midway?.()
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      })
    }
    const swipeStart = async () => {
      await bubble.scrollIntoViewIfNeeded()
      await page.waitForTimeout(150)
      const box = await bubble.boundingBox()
      if (!box) throw new Error("the swipe target bubble has no box")
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    const replyContext = page.getByTestId("composer-context")
    const rowSwipeState = () =>
      row.evaluate((element) => {
        const glyph = element.querySelector(".v2-connector-swipe-reply")
        const glyphRect = glyph?.getBoundingClientRect()
        return {
          swiping: element.classList.contains("is-swiping"),
          armed: element.classList.contains("is-swipe-armed"),
          settling: element.classList.contains("is-swipe-settling"),
          offsetX: new DOMMatrixReadOnly(getComputedStyle(element).transform)
            .m41,
          glyphVisible:
            !!glyphRect && glyphRect.width > 8 && glyphRect.height > 8,
        }
      })

    // 1. A short swipe is a change of mind: nothing is replied to.
    await drag(await swipeStart(), { x: -30, y: 2 })
    await page.waitForTimeout(350)
    if (await replyContext.isVisible().catch(() => false)) {
      throw new Error("a 30px swipe started a reply")
    }

    // 2. A vertical drag is a scroll and must never become a reply.
    await drag(await swipeStart(), { x: -14, y: -90 })
    await page.waitForTimeout(350)
    if (await replyContext.isVisible().catch(() => false)) {
      throw new Error("a vertical drag started a reply")
    }

    // 3. A full swipe: the row follows, arms, and replies on release.
    let midSwipe: Awaited<ReturnType<typeof rowSwipeState>> | undefined
    await drag(await swipeStart(), { x: -96, y: 3 }, async () => {
      midSwipe = await rowSwipeState()
    })
    if (
      !midSwipe ||
      !midSwipe.swiping ||
      !midSwipe.armed ||
      !midSwipe.glyphVisible ||
      midSwipe.offsetX > -40
    ) {
      throw new Error(
        `the row did not follow the finger: ${JSON.stringify(midSwipe)}`
      )
    }
    await replyContext.waitFor({ state: "visible", timeout: 5_000 })
    const swipeContextText = (await replyContext.textContent()) ?? ""
    if (!swipeContextText.includes("Replying to")) {
      throw new Error(`swipe reply context = ${swipeContextText}`)
    }
    // The swipe must not ALSO have opened the hold menu, and the row must come
    // home: a stranded transform breaks every fixed-position child after it.
    await page.waitForTimeout(450)
    if (await menu.isVisible().catch(() => false)) {
      throw new Error("the swipe also opened the message menu")
    }
    const settled = await rowSwipeState()
    if (
      settled.swiping ||
      settled.settling ||
      Math.abs(settled.offsetX) > 0.5
    ) {
      throw new Error(`the row did not settle: ${JSON.stringify(settled)}`)
    }
    await page.locator(".v2-connector-compose-context-cancel").first().click()
    await replyContext.waitFor({ state: "hidden", timeout: 5_000 })
    await touch.detach()

    return {
      addedEmoji,
      reactionsServed: (await reactionCalls()) - baselineCalls,
      // Zero is EXPECTED, and is why the in-app counter above exists: the
      // simulator answers API calls in-module, so nothing reaches the network.
      networkReactionPosts,
      menuActionTarget: actionTarget,
      menuReactionTarget: reactionTarget,
      menuBox,
      scrolledWithFinger: scrollBefore !== scrollAfter,
      scrollDeltaPx: Math.round(scrollAfter - scrollBefore),
      // Every tap landed on the row it aimed at, and the gaps between them
      // stayed inside the double-tap window: the two things that make the
      // assertions above mean what they say.
      tapsLandedOn: finalProbe.targets,
      tapGapsMs: finalProbe.ups
        .slice(1)
        .map((up, index) => up - finalProbe.ups[index]),
      reactionChoiceCount,
      swipeMidOffsetPx: Math.round(midSwipe.offsetX),
      // The gesture layer's own decisions, on the PASSING path too: this is
      // what shows the compatibility click being swallowed, which is the
      // whole reason the double tap survives to render a pill.
      gestureDecisions: await readDecisions(),
    }
  } catch (error) {
    const state = await page.evaluate(() => ({
      probe: (window as unknown as { __tapProbe?: unknown }).__tapProbe,
      decisions: (window as unknown as { __connectorGestureLog?: string[] })
        .__connectorGestureLog,
      viewer: !!document.querySelector(".media-viewer-container"),
      focus: document.activeElement?.outerHTML.slice(0, 300),
    }))
    throw new Error(
      `Connector gesture failed during ${phase}: ${JSON.stringify(state)}; ${String(error)}`
    )
  } finally {
    page.off("request", countNetworkPosts)
  }
}

/** Focus must survive removal even when the browser dispatches no focusout. */
async function runV2ConnectorTouchFocusedActionRemoval(page: Page) {
  await page.evaluate(
    (id) => window.__dittoSimulator!.openThread(id),
    "external:telegram-sim-1"
  )
  await page
    .locator("[data-testid=v2-connector-composer] textarea")
    .waitFor({ state: "visible", timeout: 10_000 })
  const row = page
    .locator(".connector-message[data-message-id]")
    .filter({ has: page.locator(".markdown-content") })
    .first()
  await row.evaluate((element) =>
    element.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 120,
        clientY: 140,
      })
    )
  )
  const menu = page.getByTestId("message-menu")
  await menu.waitFor({ state: "visible", timeout: 5_000 })
  if (
    !(await menu.evaluate((element) =>
      element.classList.contains("is-touch-context")
    ))
  )
    throw new Error("focused-action removal did not open a touch menu")
  await page.waitForFunction(
    () => {
      const menu = document.querySelector('[data-testid="message-menu"]')
      return (
        menu?.querySelector(':scope > [role="menuitem"]') ===
        document.activeElement
      )
    },
    undefined,
    { timeout: 2_000 }
  )
  const focusouts = await menu.evaluate((element) => {
    let count = 0
    // Chromium currently emits focusout for direct removal. Intercept it at
    // capture so this exercises the independent removal path that browsers
    // without that event need, without changing the app's menu handler.
    element.addEventListener(
      "focusout",
      (event) => {
        count++
        event.stopImmediatePropagation()
      },
      { capture: true, once: true }
    )
    document.activeElement?.remove()
    return count
  })
  await page.waitForFunction(
    () => {
      const menu = document.querySelector('[data-testid="message-menu"]')
      return (
        !!menu &&
        menu.querySelector(':scope > [role="menuitem"]') ===
          document.activeElement
      )
    },
    undefined,
    { timeout: 2_000 }
  )
  return { focusouts, recoveredFocus: true }
}

/** A dismiss tap on the dim area cannot open a covered media attachment. */
async function runV2ConnectorTouchBackdropDismiss(page: Page) {
  await page.evaluate(
    (id) => window.__dittoSimulator!.openThread(id),
    "external:telegram-sim-1"
  )
  await page
    .locator("[data-testid=v2-connector-composer] textarea")
    .waitFor({ state: "visible", timeout: 10_000 })
  const image = page.locator(
    '.v2-connector-attachment-image-link:has(img[alt="launch-hero.png"])'
  )
  await image.scrollIntoViewIfNeeded()
  await image.waitFor({ state: "visible" })
  const row = page
    .locator(".connector-message[data-message-id]")
    .filter({ hasText: "🚀🚀🚀" })
    .first()
  const bubble = row.locator(".markdown-content").first()
  const holdBox = await bubble.boundingBox()
  if (!holdBox) throw new Error("text bubble beside image is not visible")
  const heldPoint = {
    x: holdBox.x + holdBox.width / 2,
    y: holdBox.y + holdBox.height / 2,
  }
  const touch = await page.context().newCDPSession(page)
  try {
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [heldPoint],
    })
    await page.waitForTimeout(650)
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    })
  } finally {
    await touch.detach()
  }
  const menu = page.getByTestId("message-menu")
  await menu.waitFor({ state: "visible", timeout: 5_000 })
  const backdropProbe = await page.evaluate(() => {
    const images = document.querySelectorAll<HTMLButtonElement>(
      ".v2-connector-attachment-image-link"
    )
    const overlay = document.querySelector<HTMLElement>(
      ".v2-connector-message-menu.is-touch-context"
    )
    if (!overlay) return { point: null, rect: null, hits: [] }
    const hits: string[] = []
    for (const image of images) {
      const rect = image.getBoundingClientRect()
      for (const x of [
        rect.left + 12,
        rect.left + rect.width / 2,
        rect.right - 12,
      ]) {
        for (const y of [
          rect.top + 12,
          rect.top + rect.height / 2,
          rect.bottom - 12,
        ]) {
          let underlyingImage = false
          if (document.elementFromPoint(x, y) === overlay) {
            overlay.style.pointerEvents = "none"
            underlyingImage =
              document
                .elementFromPoint(x, y)
                ?.closest(".v2-connector-attachment-image-link") === image
            overlay.style.pointerEvents = ""
          }
          hits.push(
            `${image.querySelector("img")?.alt}:${Math.round(x)},${Math.round(y)}:${document.elementFromPoint(x, y)?.className}:image=${underlyingImage}`
          )
          if (
            x > 0 &&
            y > 0 &&
            x < innerWidth &&
            y < innerHeight &&
            document.elementFromPoint(x, y) === overlay &&
            underlyingImage
          )
            return { point: { x, y }, rect: rect.toJSON(), hits }
        }
      }
    }
    return { point: null, rect: null, hits }
  })
  const point = backdropProbe.point
  if (!point)
    throw new Error(
      `no dim backdrop point covers a fixture image: ${JSON.stringify(backdropProbe)}`
    )
  await page.touchscreen.tap(point.x, point.y)
  await menu.waitFor({ state: "hidden", timeout: 2_000 })
  await page.waitForTimeout(100)
  const viewerCount = await page.locator(".media-viewer-container").count()
  if (viewerCount !== 0)
    throw new Error(`backdrop tap opened ${viewerCount} media viewer(s)`)
  const focusRestored = await row.evaluate(
    (element) => document.activeElement === element
  )
  if (!focusRestored) throw new Error("backdrop did not restore held-row focus")
  return { point, viewerCount, focusRestored }
}

async function measureTouchTarget(
  locator: Locator,
  label: string
): Promise<{ width: number; height: number }> {
  await locator.scrollIntoViewIfNeeded()
  const box = await locator.boundingBox()
  if (!box) throw new Error(`${label} is not rendered`)
  if (box.width < 43.9 || box.height < 43.9) {
    throw new Error(
      `${label} touch target is ${box.width.toFixed(1)}x${box.height.toFixed(1)}px`
    )
  }
  return { width: box.width, height: box.height }
}

async function runV2NewTaskTouchTargets(page: Page) {
  const viewport = page.viewportSize()
  if (!viewport) throw new Error("New Task geometry viewport is unavailable")
  const coarsePointer = await page.evaluate(
    () => matchMedia("(pointer: coarse)").matches
  )
  if (!coarsePointer) {
    throw new Error(
      "New Task touch geometry page does not expose a coarse pointer"
    )
  }

  await page.evaluate(async () => {
    await window.__dittoSimulator!.configureGitHub({
      connected: true,
      repos: [
        {
          id: 1,
          name: "ditto-app",
          fullName: "ditto-assistant/ditto-app",
          private: true,
          description: "The Ditto web app.",
          htmlUrl: "https://github.com/ditto-assistant/ditto-app",
          cloneUrl: "https://github.com/ditto-assistant/ditto-app.git",
          language: "TypeScript",
          defaultBranch: "v2",
        },
      ],
    })
    window.__dittoSimulator!.openAgentTasks()
  })
  const newTask = page.getByRole("button", { name: "New Task", exact: true })
  await newTask.waitFor({ state: "visible", timeout: 30_000 })
  const metrics: Record<string, { width: number; height: number }> = {
    queueNewTask: await measureTouchTarget(newTask, "Task queue New Task"),
  }
  await newTask.click()

  const dialog = page.getByRole("dialog", { name: "New Task" })
  await dialog.waitFor({ state: "visible", timeout: 30_000 })
  metrics.exitFullscreen = await measureTouchTarget(
    dialog.getByRole("button", { name: "Exit fullscreen" }),
    "Exit fullscreen"
  )
  metrics.close = await measureTouchTarget(
    dialog.getByRole("button", { name: "Close", exact: true }),
    "Close"
  )

  await dialog.getByRole("tab", { name: "Single task" }).click()
  for (const name of [
    "Refactor a folder",
    "Build a TODO app",
    "Add tests to a repo",
  ]) {
    metrics[`singleTemplate:${name}`] = await measureTouchTarget(
      dialog.getByRole("button", { name }),
      `Single task template ${name}`
    )
  }
  metrics.repository = await measureTouchTarget(
    dialog.getByRole("combobox", { name: "Repository (optional)" }),
    "Repository input"
  )
  metrics.repositoryToggle = await measureTouchTarget(
    dialog.getByRole("button", { name: "Toggle repository list" }),
    "Repository list toggle"
  )
  for (const name of ["Ditto credits", "BYOK OpenRouter"]) {
    metrics[`singleBilling:${name}`] = await measureTouchTarget(
      dialog.getByRole("button", { name }),
      `Single task billing ${name}`
    )
  }
  metrics.singleCancel = await measureTouchTarget(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
    "Single task Cancel"
  )
  metrics.runTask = await measureTouchTarget(
    dialog.getByRole("button", { name: "Run task" }),
    "Run task"
  )

  await dialog.getByRole("tab", { name: "Workflow" }).click()
  for (const name of [
    "Security + perf + correctness audit",
    "Build app: schema + backend + frontend",
    "Research a question from 3 angles",
  ]) {
    metrics[`workflowTemplate:${name}`] = await measureTouchTarget(
      dialog.getByRole("button", { name }),
      `Workflow template ${name}`
    )
  }
  metrics.workflowSlider = await measureTouchTarget(
    dialog.getByRole("slider", { name: /Max parallel sub-agents:/ }),
    "Max parallel sub-agents"
  )
  for (const name of ["Ditto credits", "BYOK OpenRouter"]) {
    metrics[`workflowBilling:${name}`] = await measureTouchTarget(
      dialog.getByRole("button", { name }),
      `Workflow billing ${name}`
    )
  }
  metrics.workflowCancel = await measureTouchTarget(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
    "Workflow Cancel"
  )
  const planWorkflow = dialog.getByRole("button", { name: "Plan workflow" })
  metrics.planWorkflow = await measureTouchTarget(planWorkflow, "Plan workflow")

  const footerBox = await planWorkflow.boundingBox()
  const dialogBox = await dialog.boundingBox()
  if (!footerBox || !dialogBox) {
    throw new Error("New Task landscape reachability geometry is unavailable")
  }
  if (
    footerBox.y < dialogBox.y - 0.5 ||
    footerBox.y + footerBox.height > dialogBox.y + dialogBox.height + 0.5
  ) {
    throw new Error(
      `Plan workflow remains outside the visible modal after scrolling: ${JSON.stringify({ footerBox, dialogBox })}`
    )
  }

  await dialog.getByRole("button", { name: "Close", exact: true }).click()
  await dialog.waitFor({ state: "detached", timeout: 30_000 })
  return {
    coarsePointer,
    viewport,
    dialogHeight: dialogBox.height,
    visibleFooterBottom: footerBox.y + footerBox.height,
    targets: metrics,
  }
}

/** Layout scenarios require explicit Pro access; unavailable access must stay closed. */
async function withProModelAccess<T>(
  page: Page,
  run: () => Promise<T>
): Promise<T> {
  const cleanup = () =>
    page.evaluate(async () => {
      window.__dittoSimulator!.clearEndpointOverride(
        /^\/api\/v5\/billing\/resources(?:\?|$)/
      )
      await window.__dittoSimulator!.refetchUsage()
    })
  try {
    await page.evaluate(async () => {
      window.__dittoSimulator!.setEndpointOverride(
        /^\/api\/v5\/billing\/resources(?:\?|$)/,
        {
          method: "GET",
          status: 200,
          body: {
            enabled: true,
            status: "active",
            billingModel: "flexible_credits",
            creditUnitsPerUSD: 1_000_000_000,
            payerScope: "personal",
            payerId: "demo-user",
            planVersion: "2026_10_actual_usage_v5",
            planKey: "pro",
            planName: "Pro layout fixture",
            paidSeats: 4,
            periodStart: "",
            periodEnd: "",
            resources: [],
            capacities: [],
            wallet: {
              balance: 0,
              reserved: 0,
              available: 0,
              debt: 0,
              overageEnabled: false,
              spendingBudgetCreditUnits: 0,
            },
            features: {
              review: false,
              customDomains: false,
              remoteControl: false,
              manualModels: true,
              paidChatConnections: false,
            },
          },
        }
      )
      await window.__dittoSimulator!.refetchUsage()
    })
  } catch (setupError) {
    try {
      await cleanup()
    } catch (cleanupError) {
      console.warn(
        "Model access cleanup failed after setup failure",
        cleanupError
      )
    }
    throw setupError
  }
  let result: T
  try {
    result = await run()
  } catch (scenarioError) {
    try {
      await cleanup()
    } catch (cleanupError) {
      console.warn(
        "Model access cleanup failed after scenario failure",
        cleanupError
      )
    }
    throw scenarioError
  }
  await cleanup()
  return result
}

/** A catalog reset must retain the independently-scrolling Models list. */
async function runSettingsModelsResetPreservesScroll(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("models"))
  const list = page.locator("[data-model-list-scroll='true']")
  await list.waitFor({ state: "visible", timeout: 30_000 })
  await page.waitForFunction(
    () =>
      document.querySelectorAll(
        "[data-model-list-scroll='true'] button[aria-label^='Select ']"
      ).length >= 3
  )
  const before = await list.evaluate((element) => {
    element.scrollTop = Math.min(
      240,
      element.scrollHeight - element.clientHeight
    )
    element.dataset.modelsResetProbe = "true"
    return {
      top: element.scrollTop,
      height: element.scrollHeight,
      client: element.clientHeight,
    }
  })
  if (before.top < 100) {
    throw new Error(
      `Models list was not tall enough to test reset: ${JSON.stringify(before)}`
    )
  }

  await page.evaluate(() => window.__dittoSimulator!.resetModels())
  await page.waitForFunction(
    () =>
      document.querySelectorAll(
        "[data-model-list-scroll='true'] button[aria-label^='Select ']"
      ).length >= 3
  )
  const after = await list.evaluate((element) => ({
    top: element.scrollTop,
    sameElement: element.dataset.modelsResetProbe === "true",
  }))
  if (!after.sameElement || after.top < 100) {
    throw new Error(
      `Models reset lost catalog scroll: ${JSON.stringify({ before, after })}`
    )
  }

  const firstFamily = list
    .locator("[role='group'][aria-label$='model options']")
    .first()
  await firstFamily.waitFor({ state: "visible", timeout: 30_000 })
  await firstFamily.evaluate((element) => {
    element.setAttribute("data-models-refetch-family-probe", "true")
  })
  await page.evaluate(() => window.__dittoSimulator!.refetchModels())
  const sameFamilyAfterRefetch = await list.evaluate(
    (element) =>
      element.querySelector("[data-models-refetch-family-probe='true']") !==
      null
  )
  if (!sameFamilyAfterRefetch) {
    throw new Error("Models refetch remounted an unchanged family row")
  }
  return {
    beforeTop: before.top,
    afterTop: after.top,
    sameFamilyAfterRefetch,
  }
}

/** Mobile filters must share the available height with the model list. */
async function runMobileModelsFiltersPreserveListHeight(page: Page) {
  const originalViewport = page.viewportSize()
  const originalDirection = await page.evaluate(() =>
    document.documentElement.getAttribute("dir")
  )
  const checks: Record<string, unknown>[] = []
  try {
    await page.evaluate(() =>
      window.__dittoSimulator!.openSettingsTab("models")
    )
    const list = page.locator("[data-model-list-scroll='true']")
    const search = page.getByPlaceholder("Search models", { exact: true })
    const filters = page.getByRole("button", { name: "Filter and sort models" })
    const panel = page.locator("#model-filter-panel")
    await list.waitFor({ state: "visible", timeout: 30_000 })
    await list.locator("button[aria-label^='Select ']").first().waitFor({
      state: "visible",
      timeout: 30_000,
    })
    await search.fill("gpt")

    const snapshot = () =>
      list.evaluate((element) => {
        const rect = element.getBoundingClientRect()
        const input = document.querySelector<HTMLInputElement>(
          '[data-model-preferences="true"] input[type="search"]'
        )
        return {
          top: rect.top,
          bottom: rect.bottom,
          height: rect.height,
          visibleHeight:
            Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top),
          viewportHeight: innerHeight,
          viewportWidth: innerWidth,
          horizontalOverflow:
            document.documentElement.scrollWidth > innerWidth + 1,
          sameList:
            element.getAttribute("data-mobile-models-height-probe") === "true",
          sameSearch:
            input?.getAttribute("data-mobile-models-height-probe") === "true",
          search: input?.value,
        }
      })
    const settleLayout = () =>
      page.evaluate(async () => {
        await document.fonts.ready
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
      })

    for (const viewport of [
      { width: 390, height: 844 },
      { width: 320, height: 740 },
    ]) {
      await page.setViewportSize(viewport)
      for (const direction of ["ltr", "rtl"]) {
        await page.evaluate(
          (dir) => document.documentElement.setAttribute("dir", dir),
          direction
        )
        if ((await filters.getAttribute("aria-expanded")) === "true")
          await page
            .getByRole("button", { name: "Show models", exact: true })
            .click()
        await panel.waitFor({ state: "hidden" })
        await settleLayout()
        for (const locator of [list, search])
          await locator.evaluate((element) =>
            element.setAttribute("data-mobile-models-height-probe", "true")
          )
        const before = await snapshot()

        await filters.click()
        await panel.waitFor({ state: "visible" })
        await settleLayout()
        const opened = await snapshot()
        const filterBox = await panel.evaluate((element) => {
          const rect = element
            .closest("[data-slot=dialog-content]")!
            .getBoundingClientRect()
          return {
            left: rect.left,
            right: rect.right,
            height: element.getBoundingClientRect().height,
          }
        })
        const filterHeight = filterBox.height
        if (
          opened.visibleHeight < 127.5 ||
          opened.top < -0.5 ||
          opened.bottom > viewport.height + 0.5 ||
          opened.horizontalOverflow ||
          !opened.sameList ||
          !opened.sameSearch ||
          opened.search !== "gpt" ||
          filterHeight < 44 ||
          filterBox.left < -0.5 ||
          filterBox.right > viewport.width + 0.5 ||
          Math.abs(
            (filterBox.left + filterBox.right) / 2 - viewport.width / 2
          ) > 1
        )
          throw new Error(
            `Opening mobile Models filters clipped or replaced the list/search: ${JSON.stringify({ viewport, direction, before, opened, filterBox })}`
          )

        await page
          .getByRole("button", { name: "Show models", exact: true })
          .click()
        await panel.waitFor({ state: "hidden" })
        await settleLayout()
        const closed = await snapshot()
        if (
          Math.abs(closed.height - before.height) > 2 ||
          closed.bottom > viewport.height + 0.5 ||
          closed.horizontalOverflow ||
          !closed.sameList ||
          !closed.sameSearch ||
          closed.search !== "gpt"
        )
          throw new Error(
            `Closing mobile Models filters did not restore the list: ${JSON.stringify({ viewport, before, opened, closed })}`
          )
        checks.push({ viewport, direction, before, opened, closed, filterBox })
      }
    }
    return { checks }
  } finally {
    try {
      await page.evaluate((dir) => {
        if (dir === null) document.documentElement.removeAttribute("dir")
        else document.documentElement.setAttribute("dir", dir)
      }, originalDirection)
    } finally {
      if (originalViewport) await page.setViewportSize(originalViewport)
    }
  }
}

async function runSettingsVoiceResetPreservesSelection(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("voice"))
  const panel = page.locator(".settings-surface-scroll")
  await panel.waitFor({ state: "visible", timeout: 30_000 })
  const selected = panel.locator('button[aria-pressed="true"]')
  await selected.waitFor({ state: "visible", timeout: 30_000 })
  await selected.evaluate((element) => element.focus({ preventScroll: true }))

  // Establish the reset baseline after the page's initial fonts and query-driven
  // layout have settled; the production/dev idle probes cover idle movement.
  await page.waitForFunction(
    () =>
      !window
        .__dittoSimulator!.queryStates()
        .some(
          (query) =>
            query.observerCount > 0 &&
            !query.hasData &&
            query.fetchStatus === "fetching"
        )
  )
  await page.waitForTimeout(650)
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
  })
  const before = await panel.evaluate((element) => {
    const button = element.querySelector('button[aria-pressed="true"]')
    if (!button) throw new Error("Selected Voice button is not mounted")
    element.scrollTop = Math.min(
      Math.max(
        160,
        Math.floor((element.scrollHeight - element.clientHeight) / 2)
      ),
      element.scrollHeight - element.clientHeight
    )
    button.setAttribute("data-voice-selection-probe", "true")
    const removals = { panel: 0, button: 0 }
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.removedNodes) {
          if (
            node === element ||
            (node instanceof Element && node.contains(element))
          )
            removals.panel += 1
          if (
            node === button ||
            (node instanceof Element && node.contains(button))
          )
            removals.button += 1
        }
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    ;(
      window as Window & {
        __voiceProbe?: {
          observer: MutationObserver
          removals: typeof removals
        }
      }
    ).__voiceProbe = { observer, removals }
    ;(button as HTMLElement).focus({ preventScroll: true })
    return {
      top: element.scrollTop,
      max: element.scrollHeight - element.clientHeight,
    }
  })
  if (before.top < 100)
    throw new Error(
      `Voice page was not tall enough to test scroll: ${JSON.stringify(before)}`
    )

  await page.evaluate(() => {
    void window.__dittoSimulator!.resetVoices(800)
  })
  await page.waitForTimeout(120)
  const pending = await panel.evaluate((element) => ({
    top: element.scrollTop,
    sameButton:
      element.querySelector('[data-voice-selection-probe="true"]') !== null,
    focused:
      document.activeElement ===
      element.querySelector('[data-voice-selection-probe="true"]'),
    removals: (
      window as Window & {
        __voiceProbe?: { removals: { panel: number; button: number } }
      }
    ).__voiceProbe?.removals,
  }))
  if (
    Math.abs(pending.top - before.top) > 2 ||
    !pending.sameButton ||
    !pending.focused ||
    pending.removals?.panel ||
    pending.removals?.button
  ) {
    throw new Error(
      `Voice selection detached while catalog was pending: ${JSON.stringify({ before, pending })}`
    )
  }

  await page.waitForFunction(() =>
    window
      .__dittoSimulator!.queryStates()
      .some(
        (state) =>
          (Array.isArray(state.queryKey)
            ? state.queryKey[0]
            : state.queryKey) === "voices" &&
          state.status === "success" &&
          state.hasData
      )
  )
  await page.evaluate(() => window.__dittoSimulator!.refetchVoices())
  await page.evaluate(() =>
    window.__dittoSimulator!.resetAccountQuery("user", 500)
  )
  const settled = await panel.evaluate((element) => {
    const probe = (
      window as Window & {
        __voiceProbe?: {
          observer: MutationObserver
          removals: { panel: number; button: number }
        }
      }
    ).__voiceProbe
    probe?.observer.disconnect()
    return {
      top: element.scrollTop,
      sameButton:
        element.querySelector('[data-voice-selection-probe="true"]') !== null,
      focused:
        document.activeElement ===
        element.querySelector('[data-voice-selection-probe="true"]'),
      pressed: element
        .querySelector('[data-voice-selection-probe="true"]')
        ?.getAttribute("aria-pressed"),
      removals: probe?.removals,
    }
  })
  if (
    Math.abs(settled.top - before.top) > 2 ||
    !settled.sameButton ||
    !settled.focused ||
    settled.pressed !== "true" ||
    settled.removals?.panel ||
    settled.removals?.button
  ) {
    throw new Error(
      `Voice selection changed after refetch: ${JSON.stringify({ before, settled })}`
    )
  }
  return { before, pending, settled }
}

async function runSettingsDittosResetPreservesDraftRows(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("groups"))
  const panel = page.locator(".settings-surface-scroll")
  await panel.waitFor({ state: "visible", timeout: 30_000 })
  const draft = panel.getByRole("textbox", { name: "New Space name" })
  const visibility = panel.getByRole("radio", { name: "Specific friends" })
  const subscriber = panel
    .getByRole("list", { name: "Space subscribers" })
    .locator("li")
    .first()
  const subscription = panel
    .getByRole("list", { name: "Subscribed Spaces" })
    .locator("li")
    .first()
  const dedicated = panel
    .getByText("Research", { exact: true })
    .locator("xpath=ancestor::li[1]")
  const incoming = panel
    .getByRole("list", { name: "Spaces shared with you" })
    .locator("li")
    .first()
  const appGraph = panel
    .getByRole("list", { name: "App Spaces" })
    .locator("li")
    .first()
  await Promise.all([
    draft.waitFor(),
    visibility.waitFor(),
    subscriber.waitFor(),
    subscription.waitFor(),
    dedicated.waitFor(),
    incoming.waitFor(),
    appGraph.waitFor(),
  ])
  await page.evaluate(() => document.fonts.ready)
  await visibility.evaluate((element) =>
    element.setAttribute("data-dittos-probe", "visibility")
  )
  await subscriber.evaluate((element) =>
    element.setAttribute("data-dittos-probe", "subscriber")
  )
  await subscription.evaluate((element) =>
    element.setAttribute("data-dittos-probe", "subscription")
  )
  await dedicated.evaluate((element) =>
    element.setAttribute("data-dittos-probe", "dedicated")
  )
  await incoming.evaluate((element) =>
    element.setAttribute("data-dittos-probe", "incoming")
  )
  await appGraph.evaluate((element) =>
    element.setAttribute("data-dittos-probe", "appGraph")
  )
  await draft.fill("Unsaved Space name")
  await draft.focus()
  await page.waitForFunction(
    () =>
      !window
        .__dittoSimulator!.queryStates()
        .some(
          (query) =>
            query.observerCount > 0 &&
            !query.hasData &&
            query.fetchStatus === "fetching"
        )
  )
  await page.waitForTimeout(650)
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
  })
  const before = await panel.evaluate((element) => {
    const targets = {
      input: element.querySelector('input[aria-label="New Space name"]')!,
      visibility: element.querySelector('[data-dittos-probe="visibility"]')!,
      subscriber: element.querySelector('[data-dittos-probe="subscriber"]')!,
      subscription: element.querySelector(
        '[data-dittos-probe="subscription"]'
      )!,
    }
    targets.input.setAttribute("data-dittos-probe", "input")
    element.scrollTop = Math.min(
      700,
      element.scrollHeight - element.clientHeight
    )
    ;(targets.input as HTMLElement).focus({ preventScroll: true })
    const marked = Array.from(element.querySelectorAll("[data-dittos-probe]"))
    const removals = { panel: 0, marked: 0 }
    const scrollEvents = [element.scrollTop]
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const node of mutation.removedNodes) {
          if (
            node === element ||
            (node instanceof Element && node.contains(element))
          )
            removals.panel += 1
          if (
            marked.some(
              (target) =>
                node === target ||
                (node instanceof Element && node.contains(target))
            )
          )
            removals.marked += 1
        }
    })
    const onScroll = () => scrollEvents.push(element.scrollTop)
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", onScroll)
    ;(
      window as Window & {
        __dittosProbe?: {
          observer: MutationObserver
          removals: typeof removals
          scrollEvents: number[]
          dispose: () => void
        }
      }
    ).__dittosProbe = {
      observer,
      removals,
      scrollEvents,
      dispose: () => {
        observer.disconnect()
        element.removeEventListener("scroll", onScroll)
      },
    }
    return {
      top: element.scrollTop,
      max: element.scrollHeight - element.clientHeight,
    }
  })
  if (before.top < 150)
    throw new Error(
      `Dittos page was not tall enough: ${JSON.stringify(before)}`
    )
  const sources = [
    "accessible",
    "companies",
    "sharing",
    "friendShares",
    "sharedWithMe",
    "subscribers",
    "subscriptions",
    "dedicated",
  ] as const
  const checks: Record<string, unknown>[] = []
  for (const source of sources) {
    await page.evaluate((source) => {
      void window.__dittoSimulator!.resetDittosQuery(source, 650)
    }, source)
    await page.waitForTimeout(100)
    const pending = await panel.evaluate((element) => ({
      source: "pending",
      top: element.scrollTop,
      count: element.querySelectorAll("[data-dittos-probe]").length,
      focused:
        document.activeElement ===
        element.querySelector('[data-dittos-probe="input"]'),
      draft: (
        element.querySelector(
          '[data-dittos-probe="input"]'
        ) as HTMLInputElement | null
      )?.value,
      visibilityChecked: element
        .querySelector('[data-dittos-probe="visibility"]')
        ?.getAttribute("aria-checked"),
      probe: (() => {
        const value = (
          window as Window & {
            __dittosProbe?: {
              removals: { panel: number; marked: number }
              scrollEvents: number[]
            }
          }
        ).__dittosProbe
        return value
          ? {
              removals: { ...value.removals },
              scrollEvents: [...value.scrollEvents],
            }
          : undefined
      })(),
    }))
    if (
      Math.abs(pending.top - before.top) > 2 ||
      pending.count !== 7 ||
      !pending.focused ||
      pending.draft !== "Unsaved Space name" ||
      pending.visibilityChecked !== "true" ||
      pending.probe?.removals.panel ||
      pending.probe?.removals.marked ||
      pending.probe?.scrollEvents.some((top) => Math.abs(top - before.top) > 2)
    ) {
      throw new Error(
        `Dittos lost state while ${source} was pending: ${JSON.stringify({ before, pending })}`
      )
    }
    await page.waitForFunction((source) => {
      const prefix =
        source === "accessible"
          ? "accessibleKnowledgeGraphs"
          : source === "sharing"
            ? "knowledge-graph-sharing-settings"
            : source === "friendShares"
              ? "knowledge-graph-friend-shares"
              : source === "sharedWithMe"
                ? "knowledge-graph-shares-to-me"
                : source === "subscribers"
                  ? "knowledge-graph-subscribers"
                  : source === "subscriptions"
                    ? "knowledge-graph-subscriptions"
                    : source === "dedicated"
                      ? "dedicatedGraphs"
                      : "companies"
      return window
        .__dittoSimulator!.queryStates()
        .some(
          (state) =>
            state.queryKey[0] === prefix &&
            state.status === "success" &&
            state.hasData
        )
    }, source)
    checks.push(pending)
  }

  await page.evaluate(() =>
    (
      window as Window & { __dittosProbe?: { dispose: () => void } }
    ).__dittosProbe?.dispose()
  )

  await page.evaluate(() =>
    window.__dittoSimulator!.selectDittosGraph("omniaura/ditto")
  )
  const groupPanel = page.locator(".settings-surface-scroll")
  const slug = groupPanel.getByRole("textbox", { name: "Space address" })
  const groupVisibility = groupPanel.getByRole("radio", { name: "Restricted" })
  const groupSubscriber = groupPanel
    .getByRole("list", { name: "Space subscribers" })
    .locator("li")
    .first()
  await Promise.all([
    slug.waitFor(),
    groupVisibility.waitFor(),
    groupSubscriber.waitFor(),
  ])
  await slug.fill("unsaved-company-group")
  await slug.evaluate((element) => {
    element.setAttribute("data-group-scope-probe", "slug")
    element.focus({ preventScroll: true })
  })
  await groupVisibility.evaluate((element) =>
    element.setAttribute("data-group-scope-probe", "visibility")
  )
  await groupSubscriber.evaluate((element) =>
    element.setAttribute("data-group-scope-probe", "subscriber")
  )
  const groupBefore = await groupPanel.evaluate((element) => {
    element.scrollTop = Math.min(
      500,
      element.scrollHeight - element.clientHeight
    )
    ;(
      element.querySelector('[data-group-scope-probe="slug"]') as HTMLElement
    ).focus({ preventScroll: true })
    return element.scrollTop
  })
  const groupChecks: Record<string, unknown>[] = []
  for (const source of ["accessible", "companies"] as const) {
    await page.evaluate((source) => {
      void window.__dittoSimulator!.resetDittosQuery(source, 500)
    }, source)
    await page.waitForTimeout(100)
    const pending = await groupPanel.evaluate((element) => ({
      top: element.scrollTop,
      count: element.querySelectorAll("[data-group-scope-probe]").length,
      focused:
        document.activeElement ===
        element.querySelector('[data-group-scope-probe="slug"]'),
      draft: (
        element.querySelector(
          '[data-group-scope-probe="slug"]'
        ) as HTMLInputElement | null
      )?.value,
    }))
    if (
      pending.count !== 3 ||
      !pending.focused ||
      pending.draft !== "unsaved-company-group" ||
      Math.abs(pending.top - groupBefore) > 2
    )
      throw new Error(
        `Selected group lost scoped controls while ${source} was pending: ${JSON.stringify({ groupBefore, pending })}`
      )
    await page.waitForFunction(
      (source) =>
        window
          .__dittoSimulator!.queryStates()
          .some(
            (state) =>
              state.queryKey[0] ===
                (source === "accessible"
                  ? "accessibleKnowledgeGraphs"
                  : "companies") &&
              state.status === "success" &&
              state.hasData
          ),
      source
    )
    groupChecks.push(pending)
  }
  return { before, checks, groupBefore, groupChecks }
}

async function runSettingsAgentsResetPreservesEditors(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("agents"))
  const panel = page.locator(".settings-surface-scroll")
  await panel.waitFor({ state: "visible", timeout: 30_000 })
  // Integrations now lives inside the directory's native disclosure; a
  // <summary> is not exposed as a button in every browser accessibility tree.
  await panel.locator(".v2-agent-integrations-disclosure > summary").click()
  const connectionRow = panel
    .getByTestId("agent-connection-row")
    .filter({ hasText: "Claude Desktop" })
  const agentRow = panel
    .getByRole("button", { name: "Readable threads for Research agent" })
    .locator("xpath=ancestor::div[contains(@class,'rounded-lg')][1]")
  await connectionRow.evaluate((element) =>
    element.setAttribute("data-agents-probe", "connection")
  )
  await connectionRow
    .getByRole("button", { name: "Edit Claude Desktop" })
    .click()
  const nameInput = panel.getByRole("textbox", { name: "Connection name" })
  await nameInput.fill("Unsaved connection name")
  await Promise.all([agentRow.waitFor(), nameInput.waitFor()])
  await agentRow.evaluate((element) =>
    element.setAttribute("data-agents-probe", "agent")
  )
  const before = await panel.evaluate((element) => {
    const connection = element.querySelector(
      '[data-agents-probe="connection"]'
    )!
    const agent = element.querySelector('[data-agents-probe="agent"]')!
    const input = connection.querySelector(
      'input[aria-label="Connection name"]'
    )!
    input.setAttribute("data-agents-probe", "input")
    element.scrollTop = Math.min(
      520,
      element.scrollHeight - element.clientHeight
    )
    ;(input as HTMLElement).focus({ preventScroll: true })
    const targets = [connection, agent, input]
    const removals = { panel: 0, marked: 0 }
    const scrollEvents = [element.scrollTop]
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const node of mutation.removedNodes) {
          if (
            node === element ||
            (node instanceof Element && node.contains(element))
          )
            removals.panel += 1
          if (
            targets.some(
              (target) =>
                node === target ||
                (node instanceof Element && node.contains(target))
            )
          )
            removals.marked += 1
        }
    })
    const onScroll = () => scrollEvents.push(element.scrollTop)
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", onScroll)
    ;(
      window as Window & {
        __agentsProbe?: {
          observer: MutationObserver
          removals: typeof removals
          scrollEvents: number[]
        }
      }
    ).__agentsProbe = { observer, removals, scrollEvents }
    return {
      top: element.scrollTop,
      max: element.scrollHeight - element.clientHeight,
    }
  })
  if (before.top < 100)
    throw new Error(
      `Agents page was not tall enough: ${JSON.stringify(before)}`
    )
  const checks: Record<string, unknown>[] = []
  for (const source of ["accounts", "keys", "grants", "chatAgents"] as const) {
    await page.evaluate((source) => {
      void window.__dittoSimulator!.resetAgentsQuery(source, undefined, 600)
    }, source)
    await page.waitForTimeout(100)
    const pending = await panel.evaluate((element) => {
      const probe = (
        window as Window & {
          __agentsProbe?: {
            removals: { panel: number; marked: number }
            scrollEvents: number[]
          }
        }
      ).__agentsProbe
      return {
        top: element.scrollTop,
        count: element.querySelectorAll("[data-agents-probe]").length,
        focused:
          document.activeElement ===
          element.querySelector('[data-agents-probe="input"]'),
        draft: (
          element.querySelector(
            '[data-agents-probe="input"]'
          ) as HTMLInputElement | null
        )?.value,
        removals: probe && { ...probe.removals },
        scrollEvents: probe && [...probe.scrollEvents],
      }
    })
    if (
      Math.abs(pending.top - before.top) > 2 ||
      pending.count !== 3 ||
      !pending.focused ||
      pending.draft !== "Unsaved connection name" ||
      pending.removals?.panel ||
      pending.removals?.marked ||
      pending.scrollEvents?.some((top) => Math.abs(top - before.top) > 2)
    )
      throw new Error(
        `Agents lost editor state while ${source} was pending: ${JSON.stringify({ before, pending })}`
      )
    const prefix =
      source === "accounts"
        ? "agentAccounts"
        : source === "keys"
          ? "mcpKeys"
          : source === "grants"
            ? "oauthGrants"
            : "chatAgents"
    await page.waitForFunction(
      (prefix) =>
        window
          .__dittoSimulator!.queryStates()
          .some(
            (state) =>
              state.queryKey[0] === prefix &&
              state.status === "success" &&
              state.hasData
          ),
      prefix
    )
    checks.push(pending)
  }
  await page.evaluate(() =>
    (
      window as Window & { __agentsProbe?: { observer: MutationObserver } }
    ).__agentsProbe?.observer.disconnect()
  )

  await panel
    .getByRole("button", { name: "Readable threads for Research agent" })
    .click()
  const search = page.getByRole("textbox", { name: "Search threads" })
  await search.fill("Founder")
  const visibleOption = page.getByRole("option", { name: "Founder Ops" })
  await visibleOption.waitFor()
  // The picker owns an on-demand bounded search lane, not the disabled global
  // Recents lane. Reset the exact query that rendered this filtered option.
  await page.waitForFunction(() =>
    window
      .__dittoSimulator!.queryStates()
      .some(
        (state) =>
          state.queryKey[0] === "sessions" &&
          state.queryKey[3] === "search" &&
          state.queryKey[4] === "founder" &&
          state.observerCount > 0 &&
          state.status === "success" &&
          state.hasData
      )
  )
  await visibleOption.evaluate((element) =>
    element.setAttribute("data-agent-thread-option", "true")
  )
  await search.evaluate((element) => {
    element.setAttribute("data-agent-thread-filter", "true")
    element.focus({ preventScroll: true })
  })
  const pickerChecks: Record<string, unknown>[] = []
  for (const source of ["threads", "sessions"] as const) {
    await page.evaluate((source) => {
      void window.__dittoSimulator!.resetAgentsQuery(
        source,
        "sim-account-1",
        600
      )
    }, source)
    await page.waitForFunction(
      (source) =>
        window
          .__dittoSimulator!.queryStates()
          .some(
            (state) =>
              (source === "threads"
                ? state.queryKey[0] === "agentThreads" &&
                  state.queryKey.includes("sim-account-1")
                : state.queryKey[0] === "sessions" &&
                  state.queryKey[3] === "search" &&
                  state.queryKey[4] === "founder") &&
              state.observerCount > 0 &&
              state.status === "pending" &&
              state.fetchStatus === "fetching" &&
              !state.hasData
          ),
      source
    )
    const pending = await page.evaluate(() => ({
      sameInput:
        document.querySelector('[data-agent-thread-filter="true"]') !== null,
      sameOption:
        document.querySelector('[data-agent-thread-option="true"]') !== null,
      focused:
        document.activeElement ===
        document.querySelector('[data-agent-thread-filter="true"]'),
      draft: (
        document.querySelector(
          '[data-agent-thread-filter="true"]'
        ) as HTMLInputElement | null
      )?.value,
    }))
    if (
      !pending.sameInput ||
      !pending.sameOption ||
      !pending.focused ||
      pending.draft !== "Founder"
    )
      throw new Error(
        `Agent thread picker lost visible filtered rows during ${source} reset: ${JSON.stringify(pending)}`
      )
    await page.waitForFunction(
      (source) =>
        window
          .__dittoSimulator!.queryStates()
          .some(
            (state) =>
              (source === "threads"
                ? state.queryKey[0] === "agentThreads" &&
                  state.queryKey.includes("sim-account-1")
                : state.queryKey[0] === "sessions" &&
                  state.queryKey[3] === "search" &&
                  state.queryKey[4] === "founder") &&
              state.observerCount > 0 &&
              state.status === "success" &&
              state.hasData
          ),
      source
    )
    pickerChecks.push(pending)
  }
  return { before, checks, pickerChecks }
}

async function runSettingsArchivedResetPreservesRows(page: Page) {
  await page.evaluate(() =>
    window.__dittoSimulator!.openSettingsTab("archived")
  )
  const panel = page.locator(
    '[data-main-surface="archived"] .v2-settings-detail'
  )
  await panel.waitFor({ state: "visible", timeout: 30_000 })
  await page.evaluate(() =>
    window.__dittoSimulator!.selectDittosGraph("omniaura")
  )
  const search = panel.getByRole("textbox", { name: "Search archived agents" })
  await search.fill("Archive Audit")
  const firstRow = panel.getByText("Archive Audit 01").locator("xpath=..")
  const lastRow = panel.getByText("Archive Audit 12").locator("xpath=..")
  await Promise.all([firstRow.waitFor(), lastRow.waitFor()])
  await firstRow.evaluate((element) =>
    element.setAttribute("data-archived-probe", "first")
  )
  await lastRow.evaluate((element) =>
    element.setAttribute("data-archived-probe", "last")
  )
  // Establish the reset baseline after the page's initial fonts and query-driven
  // layout have settled; the production/dev idle probes cover idle movement.
  await page.waitForFunction(
    () =>
      !window
        .__dittoSimulator!.queryStates()
        .some(
          (query) =>
            query.observerCount > 0 &&
            !query.hasData &&
            query.fetchStatus === "fetching"
        )
  )
  await page.waitForTimeout(650)
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
  })
  const before = await panel.evaluate(async (element) => {
    const input = element.querySelector(
      'input[aria-label="Search archived agents"]'
    )!
    input.setAttribute("data-archived-probe", "input")
    element.setAttribute("data-archived-panel", "true")
    ;(input as HTMLElement).focus({ preventScroll: true })
    element.scrollTop = Math.min(
      320,
      element.scrollHeight - element.clientHeight
    )
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
    const targets = [
      element,
      input,
      ...element.querySelectorAll("[data-archived-probe]"),
    ]
    const removals = { panel: 0, marked: 0 }
    const scrollEvents = [element.scrollTop]
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const node of mutation.removedNodes) {
          if (
            node === element ||
            (node instanceof Element && node.contains(element))
          )
            removals.panel += 1
          if (
            targets.some(
              (target) =>
                node === target ||
                (node instanceof Element && node.contains(target))
            )
          )
            removals.marked += 1
        }
    })
    const onScroll = () => scrollEvents.push(element.scrollTop)
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", onScroll)
    ;(window as Window & { __archivedProbe?: unknown }).__archivedProbe = {
      observer,
      removals,
      scrollEvents,
    }
    return {
      top: element.scrollTop,
      max: element.scrollHeight - element.clientHeight,
      rows: element.querySelectorAll(
        '[data-archived-probe="first"], [data-archived-probe="last"]'
      ).length,
    }
  })
  if (before.top < 100)
    throw new Error(
      `Archived page was not tall enough: ${JSON.stringify(before)}`
    )

  const checks: Record<string, unknown>[] = []
  for (const source of ["archived", "accessible"] as const) {
    await page.evaluate((source) => {
      if (source === "archived")
        void window.__dittoSimulator!.resetArchivedQuery(600)
      else void window.__dittoSimulator!.resetDittosQuery("accessible", 600)
    }, source)
    await page.waitForTimeout(100)
    const pending = await panel.evaluate((element) => {
      const probe = (
        window as Window & {
          __archivedProbe?: {
            removals: { panel: number; marked: number }
            scrollEvents: number[]
          }
        }
      ).__archivedProbe!
      return {
        top: element.scrollTop,
        rows: element.querySelectorAll(
          '[data-archived-probe="first"], [data-archived-probe="last"]'
        ).length,
        focused:
          document.activeElement ===
          element.querySelector('[data-archived-probe="input"]'),
        draft: (
          element.querySelector(
            '[data-archived-probe="input"]'
          ) as HTMLInputElement | null
        )?.value,
        removals: { ...probe.removals },
        scrollEvents: [...probe.scrollEvents],
      }
    })
    if (
      pending.rows !== 2 ||
      !pending.focused ||
      pending.draft !== "Archive Audit" ||
      Math.abs(pending.top - before.top) > 2 ||
      pending.removals.panel ||
      pending.removals.marked ||
      pending.scrollEvents.some((top) => Math.abs(top - before.top) > 2)
    )
      throw new Error(
        `Archived lost filtered rows during ${source} reset: ${JSON.stringify({ before, pending })}`
      )
    checks.push({ source, ...pending })
    await page.waitForTimeout(650)
  }
  const final = await panel.evaluate((element) => {
    const probe = (
      window as Window & {
        __archivedProbe?: {
          observer: MutationObserver
          removals: { panel: number; marked: number }
          scrollEvents: number[]
        }
      }
    ).__archivedProbe!
    probe.observer.disconnect()
    return {
      top: element.scrollTop,
      removals: { ...probe.removals },
      scrollEvents: [...probe.scrollEvents],
    }
  })
  if (
    final.removals.panel ||
    final.removals.marked ||
    final.scrollEvents.some((top) => Math.abs(top - before.top) > 2)
  )
    throw new Error(
      `Archived changed after reset settled: ${JSON.stringify({ before, final })}`
    )
  return { before, checks, final }
}

async function runSettingsCompaniesResetPreservesPanel(page: Page) {
  await page.evaluate(() =>
    window.__dittoSimulator!.openSettingsTab("companies")
  )
  const panel = page.locator(".settings-surface-scroll")
  await panel.waitFor({ state: "visible", timeout: 30_000 })
  const company = panel.getByRole("button", {
    name: /Omni Aura @omniaura owner/,
  })
  await company.waitFor()
  if ((await company.getAttribute("aria-expanded")) !== "true")
    await company.click()

  const marked = [
    company,
    panel.getByText("Northstar Labs", { exact: true }),
    panel.getByText("Example Team", { exact: true }),
    panel.getByRole("combobox", { name: "Role for Maya Chen", exact: true }),
    panel.getByRole("button", {
      name: "Revoke invite for pending@example.com",
      exact: true,
    }),
    panel.getByText("Company Search", { exact: true }),
    panel.getByText(/^Omni Aura graph/),
    panel.getByRole("button", { name: "Copy invite link", exact: true }),
    panel.getByRole("button", { name: "Remove example.com", exact: true }),
  ]
  for (const [index, locator] of marked.entries()) {
    await locator.waitFor()
    await locator.evaluate(
      (element, index) =>
        element.setAttribute("data-companies-probe", String(index)),
      index
    )
  }
  const draft = "scroll-audit@example.invalid"
  await panel
    .getByRole("textbox", { name: "Invite by email", exact: true })
    .fill(draft)
  const before = await panel.evaluate(async (element) => {
    await document.fonts.ready
    const input = element.querySelector<HTMLInputElement>(
      'input[id^="email-"]'
    )!
    input.setAttribute("data-companies-probe", "input")
    input.focus({ preventScroll: true })
    element.scrollTop = Math.min(
      650,
      element.scrollHeight - element.clientHeight
    )
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
    const targets = [
      document.querySelector("#main-content")!,
      element,
      ...element.querySelectorAll("[data-companies-probe]"),
    ]
    const removals: number[] = []
    // See the apps-catalog probe: an index alone cannot separate a real remount
    // from a re-parent, and this scenario fails in CI the same way.
    const removalDetail: string[] = []
    const describe = (node: Node) => {
      const el = node instanceof Element ? node : null
      if (!el) return node.nodeName
      const cls =
        typeof el.className === "string" && el.className.trim()
          ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".")
          : ""
      return `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${cls}`
    }
    const scrolls = [element.scrollTop]
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const node of mutation.removedNodes)
          targets.forEach((target, index) => {
            if (node === target || node.contains(target)) {
              removals.push(index)
              if (removalDetail.length < 8)
                removalDetail.push(
                  `${index}:${describe(node)}|self=${node === target}|reconnected=${target.isConnected}`
                )
            }
          })
    })
    const onScroll = () => scrolls.push(element.scrollTop)
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", onScroll)
    const snapshot = () => ({
      // The sample's own position on THIS page's clock, so the failure payload
      // carries the measurement window instead of leaving it to be inferred.
      //
      // Every count we tried as a discriminator came out anti-correlated —
      // eviction count, eviction/skeleton coincidences, evictions after the
      // scenario's first action — because each measures how much boot-and-reset
      // churn happened, and the churn is background on passing runs too. What
      // separates a failure is CONTAINMENT: whether a feed eviction falls
      // strictly between `before.t` and a phase's snapshot `t`, which is a much
      // narrower interval than "after the scenario started". These timestamps
      // share a clock with the eviction trace, so that question is answerable
      // from the payload alone.
      //
      // Correlating these against a per-page trace matches on VIEWPORT plus
      // this clock, not a load id, and that is exact only because the runner
      // loop is sequential (`for (const scenario of scenarios) { await
      // runScenario(...) }`) — no second load of the same viewport is ever
      // live at once. If that loop is ever parallelised, the correlation
      // weakens silently rather than failing, so change this comment with it.
      //
      // `t` must be read in the SAME synchronous evaluate that reads the DOM
      // below it. If anything ever puts an await between them, or hoists this
      // timestamp out of the snapshot, the window is wrong and the correlation
      // still looks clean — this is the only field here whose breakage is
      // silent and biased toward a false negative (an in-window eviction
      // attributed outside the window). Keep it first and keep it inline.
      t: Math.round(performance.now()),
      top: element.scrollTop,
      marked: element.querySelectorAll("[data-companies-probe]").length,
      connected: targets.every((target) => target.isConnected),
      focused: document.activeElement === input,
      draft: input.value,
      removals: [...removals],
      removalDetail: [...removalDetail],
      scrolls: [...scrolls],
    })
    ;(window as Window & { __companiesProbe?: unknown }).__companiesProbe = {
      snapshot,
      dispose: () => {
        observer.disconnect()
        element.removeEventListener("scroll", onScroll)
      },
    }
    return snapshot()
  })
  if (before.top < 100 || before.marked !== marked.length + 1)
    throw new Error(
      `Companies fixture was not populated and scrollable: ${JSON.stringify(before)}`
    )

  const checks: Record<string, unknown>[] = []
  // The sample immediately preceding the one under test, so a failure can name
  // its own one-phase window without borrowing timings from another run.
  let prev = before
  const sources = [
    "companies",
    "invitations",
    "joinOptions",
    "members",
    "domains",
    "invites",
    "mcpRequests",
    "graphs",
    "inviteLinks",
    "metrics",
    "user",
    "entitlements",
  ] as const
  for (const source of sources) {
    const reset = page
      .evaluate(
        (source) =>
          window.__dittoSimulator!.resetCompaniesQuery(
            source,
            "sim-company",
            600
          ),
        source
      )
      .then(
        () => null,
        (error: unknown) => error
      )
    for (const phase of ["pending", "settled"] as const) {
      if (phase === "pending") await page.waitForTimeout(100)
      else {
        const error = await reset
        if (error) throw error
      }
      const snapshot = await page.evaluate(() =>
        (
          window as typeof window & {
            __companiesProbe: {
              snapshot: () => {
                t: number
                top: number
                marked: number
                connected: boolean
                focused: boolean
                draft: string
                removals: number[]
                removalDetail: string[]
                scrolls: number[]
              }
            }
          }
        ).__companiesProbe.snapshot()
      )
      if (
        !snapshot.connected ||
        !snapshot.focused ||
        snapshot.draft !== draft ||
        snapshot.marked !== before.marked ||
        snapshot.removals.length ||
        Math.abs(snapshot.top - before.top) > 2 ||
        snapshot.scrolls.some((top) => Math.abs(top - before.top) > 2)
      )
        throw new Error(
          // `prev` is the point of this: removals are CUMULATIVE from `before`,
          // so the assertion fires at the first phase that OBSERVES an
          // eviction, and the eviction itself happened between the previous
          // sample and this one. Reporting only {before, snapshot} makes the
          // window look like the whole scenario — 2226->8318 in one CI failure,
          // which I misread as a six-second stall when it was before->phase-10.
          // Recovering the real window then required a median phase gap from a
          // PASSING run, i.e. a cross-run join, which is not evidence. With
          // `prev` the window is exact, self-contained, and immune to phase
          // cost changing on a loaded runner.
          `Companies lost its expanded form during ${source} ${phase}: ${JSON.stringify({ before, prev, snapshot })}`
        )
      checks.push({ source, phase, ...snapshot })
      prev = snapshot
    }
  }
  await page.evaluate(() =>
    (
      window as typeof window & { __companiesProbe: { dispose: () => void } }
    ).__companiesProbe.dispose()
  )
  await panel
    .getByRole("button", { name: "Delete company", exact: true })
    .click()
  const dialog = page.getByRole("dialog", {
    name: "Delete Omni Aura?",
    exact: true,
  })
  await dialog.waitFor()
  await dialog.evaluate(async (element) => {
    await Promise.all(
      element
        .getAnimations()
        .map((animation) => animation.finished.catch(() => {}))
    )
  })
  const confirmation = dialog.getByRole("textbox")
  await confirmation.fill("scroll audit draft")
  const summary = dialog.getByText(/^\d+ Spaces.*apps.*API keys/)
  await summary.waitFor()
  await summary.evaluate((element) =>
    element.setAttribute("data-company-impact", "true")
  )
  const dialogBefore = await dialog.evaluate(async (element) => {
    await document.fonts.ready
    const input = element.querySelector("input")!
    const summary = element.querySelector("[data-company-impact]")!
    const targets = [
      document.querySelector("#main-content")!,
      element,
      input,
      summary,
    ]
    let removals = 0
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const node of mutation.removedNodes)
          if (
            targets.some((target) => node === target || node.contains(target))
          )
            removals++
    })
    observer.observe(document.body, { childList: true, subtree: true })
    const snapshot = () => ({
      top: element.getBoundingClientRect().top,
      height: element.getBoundingClientRect().height,
      focused: document.activeElement === input,
      draft: input.value,
      connected: targets.every((target) => target.isConnected),
      summary: summary.textContent,
      removals,
    })
    ;(
      window as Window & { __companyDialogProbe?: unknown }
    ).__companyDialogProbe = { snapshot, dispose: () => observer.disconnect() }
    return snapshot()
  })
  const dialogChecks: Record<string, unknown>[] = []
  for (const source of ["lifecycle", "companies"] as const) {
    const reset = page
      .evaluate(
        (source) =>
          window.__dittoSimulator!.resetCompaniesQuery(
            source,
            "sim-company",
            600
          ),
        source
      )
      .then(
        () => null,
        (error: unknown) => error
      )
    for (const phase of ["pending", "settled"] as const) {
      if (phase === "pending") await page.waitForTimeout(100)
      else {
        const error = await reset
        if (error) throw error
      }
      const snapshot = await page.evaluate(() =>
        (
          window as typeof window & {
            __companyDialogProbe: {
              snapshot: () => {
                top: number
                height: number
                focused: boolean
                draft: string
                connected: boolean
                summary: string | null
                removals: number
              }
            }
          }
        ).__companyDialogProbe.snapshot()
      )
      if (
        !snapshot.connected ||
        !snapshot.focused ||
        snapshot.draft !== "scroll audit draft" ||
        snapshot.removals ||
        snapshot.summary !== dialogBefore.summary ||
        Math.abs(snapshot.top - dialogBefore.top) > 2 ||
        Math.abs(snapshot.height - dialogBefore.height) > 2
      )
        throw new Error(
          `Companies confirmation shifted during ${source} ${phase}: ${JSON.stringify({ dialogBefore, snapshot })}`
        )
      dialogChecks.push({ source, phase, ...snapshot })
    }
  }
  await page.evaluate(() =>
    (
      window as typeof window & {
        __companyDialogProbe: { dispose: () => void }
      }
    ).__companyDialogProbe.dispose()
  )
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
  return { before, checks, dialogBefore, dialogChecks }
}

async function runSettingsWorkflowsResetPreservesRows(page: Page) {
  await page.evaluate(() =>
    window.__dittoSimulator!.openSettingsTab("workflows")
  )
  // Inside Settings the surface's own scroller is deliberately neutralised
  // (v2.css: "Settings owns the only vertical scroller") because nesting it
  // here would create two competing scroll containers. Measure the scroller
  // the user actually scrolls, not the inert inner element.
  const panel = page.locator(
    '.settings-surface-scroll[data-settings-tab="workflows"]'
  )
  await panel.waitFor({ state: "visible", timeout: 30_000 })
  const row = panel.getByRole("button", {
    name: /Simulator workflow 15/,
  })
  await row.waitFor()
  // Let the Settings entrance transition and lazy Workflows chunk finish
  // sizing before the scroll baseline is captured.
  await page.waitForTimeout(650)
  const before = await panel.evaluate(async (element) => {
    await document.fonts.ready
    const workflow = [
      ...element.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.includes("Simulator workflow 15"))!
    workflow.setAttribute("data-workflows-probe", "row")
    workflow.focus({ preventScroll: true })
    element.scrollTop = Math.min(
      700,
      element.scrollHeight - element.clientHeight
    )
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
    const targets = [
      document.querySelector("#main-content")!,
      element,
      workflow,
    ]
    const removals: number[] = []
    const scrolls = [element.scrollTop]
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const node of mutation.removedNodes)
          targets.forEach((target, index) => {
            if (node === target || node.contains(target)) removals.push(index)
          })
    })
    const onScroll = () => scrolls.push(element.scrollTop)
    observer.observe(document.body, { childList: true, subtree: true })
    element.addEventListener("scroll", onScroll)
    const snapshot = () => ({
      top: element.scrollTop,
      scrollHeight: element.scrollHeight,
      connected: targets.every((target) => target.isConnected),
      focused: document.activeElement === workflow,
      rowCount: [...element.querySelectorAll("button")].filter((button) =>
        button.textContent?.includes("Simulator workflow")
      ).length,
      removals: [...removals],
      scrolls: [...scrolls],
      pending: window
        .__dittoSimulator!.queryStates()
        .filter((query) =>
          [
            "automations",
            "recipes",
            "recipe-pending-actions",
            "automation-tools",
          ].includes(String(query.queryKey[0]))
        )
        .map((query) => ({
          key: query.queryKey[0],
          status: query.status,
          fetchStatus: query.fetchStatus,
        })),
    })
    ;(window as Window & { __workflowsProbe?: unknown }).__workflowsProbe = {
      snapshot,
      dispose: () => {
        observer.disconnect()
        element.removeEventListener("scroll", onScroll)
      },
    }
    return snapshot()
  })
  if (before.top < 100 || before.rowCount < 15)
    throw new Error(
      `Workflows fixture was not populated and scrollable: ${JSON.stringify(before)}`
    )

  const checks: Record<string, unknown>[] = []
  for (const source of [
    "automations",
    "recipes",
    "actions",
    "tools",
  ] as const) {
    const reset = page
      .evaluate(
        (source) => window.__dittoSimulator!.resetWorkflowsQuery(source, 600),
        source
      )
      .then(
        () => null,
        (error: unknown) => error
      )
    for (const phase of ["pending", "settled"] as const) {
      if (phase === "pending") await page.waitForTimeout(100)
      else {
        const error = await reset
        if (error) throw error
      }
      const snapshot = await page.evaluate(() =>
        (
          window as typeof window & {
            __workflowsProbe: {
              snapshot: () => {
                top: number
                connected: boolean
                focused: boolean
                rowCount: number
                removals: number[]
                scrolls: number[]
                pending: Array<{
                  key: unknown
                  status: string
                  fetchStatus: string
                }>
              }
            }
          }
        ).__workflowsProbe.snapshot()
      )
      const targetKey =
        source === "actions"
          ? "recipe-pending-actions"
          : source === "tools"
            ? "automation-tools"
            : source
      const targetQuery = snapshot.pending.find(
        (query) => query.key === targetKey
      )
      if (
        !snapshot.connected ||
        !snapshot.focused ||
        snapshot.rowCount !== before.rowCount ||
        snapshot.removals.length ||
        Math.abs(snapshot.top - before.top) > 2 ||
        snapshot.scrolls.some((top) => Math.abs(top - before.top) > 2) ||
        (phase === "pending" &&
          (targetQuery?.status !== "pending" ||
            targetQuery.fetchStatus !== "fetching")) ||
        (phase === "settled" &&
          (targetQuery?.status !== "success" ||
            targetQuery.fetchStatus !== "idle"))
      )
        throw new Error(
          `Workflows lost row stability during ${source} ${phase}: ${JSON.stringify({ before, snapshot, targetQuery })}`
        )
      checks.push({ source, phase, ...snapshot })
    }
  }
  await page.evaluate(() =>
    (
      window as typeof window & { __workflowsProbe: { dispose: () => void } }
    ).__workflowsProbe.dispose()
  )
  return { before, checks }
}

type DittoCodeSnapshot = {
  top: number
  nestedTop: number
  focused: boolean
  connected: boolean
  draft: string
  removals: number[]
  scrolls: number[]
  nestedScrolls: number[]
}
type DittoCodeProbe = { snapshot: () => DittoCodeSnapshot; dispose: () => void }
async function runSettingsDittoCodeReset(page: Page) {
  await page.setViewportSize({ width: 1280, height: 600 })
  await page.evaluate(() =>
    window.__dittoSimulator!.openSettingsTab("ditto-code")
  )
  const panel = page.locator("#settings-surface-panel")
  const input = panel.getByPlaceholder(/Always write tests/)
  await input.waitFor()
  await panel.locator(".max-h-80 button").first().waitFor()
  await input.fill("QA unsaved instructions")
  await page.waitForTimeout(500)
  const before = await panel.evaluate(async (element) => {
    await document.fonts.ready
    const input = element.querySelector("textarea")!
    const nested = element.querySelector<HTMLElement>(".max-h-80")!
    input.focus({ preventScroll: true })
    element.scrollTop = Math.min(
      350,
      element.scrollHeight - element.clientHeight
    )
    nested.scrollTop = Math.min(500, nested.scrollHeight - nested.clientHeight)
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
    const roots = [
      document.querySelector("#main-content")!,
      element,
      input,
      nested,
      nested.querySelector("button")!,
    ]
    const removals: number[] = []
    const scrolls = [element.scrollTop],
      nestedScrolls = [nested.scrollTop]
    const observer = new MutationObserver((ms) => {
      for (const m of ms)
        for (const n of m.removedNodes)
          roots.forEach((r, i) => {
            if (n === r || n.contains(r)) removals.push(i)
          })
    })
    observer.observe(document.body, { childList: true, subtree: true })
    const onScroll = () => scrolls.push(element.scrollTop),
      onNested = () => nestedScrolls.push(nested.scrollTop)
    element.addEventListener("scroll", onScroll)
    nested.addEventListener("scroll", onNested)
    const snapshot = () => ({
      top: element.scrollTop,
      nestedTop: nested.scrollTop,
      focused: document.activeElement === input,
      connected: roots.every((r) => r.isConnected),
      draft: input.value,
      removals: [...removals],
      scrolls: [...scrolls],
      nestedScrolls: [...nestedScrolls],
    })
    ;(
      window as Window & { __dittoCodeProbe?: DittoCodeProbe }
    ).__dittoCodeProbe = {
      snapshot,
      dispose: () => {
        observer.disconnect()
        element.removeEventListener("scroll", onScroll)
        nested.removeEventListener("scroll", onNested)
      },
    }
    return snapshot()
  })
  if (before.top < 100 || before.nestedTop < 100)
    throw new Error("Ditto Code fixture must populate both scroll areas")
  const checks: unknown[] = []
  for (const source of ["user", "keys", "features"] as const) {
    const prefix = source === "keys" ? "keyStorage" : source
    const pending = page.evaluate(
      (source) =>
        source === "keys"
          ? window.__dittoSimulator!.resetUsageQuery("keys", "", 700)
          : window.__dittoSimulator!.resetAccountQuery(source, 700),
      source
    )
    for (const phase of ["pending", "settled"]) {
      if (phase === "pending") await page.waitForTimeout(120)
      else await pending
      const state = await page.evaluate(
        (prefix) => ({
          snapshot: (
            window as typeof window & { __dittoCodeProbe: DittoCodeProbe }
          ).__dittoCodeProbe.snapshot(),
          query: window
            .__dittoSimulator!.queryStates()
            .find((q) => q.queryKey[0] === prefix && q.observerCount > 0),
        }),
        prefix
      )
      const s = state.snapshot
      if (
        !s.connected ||
        !s.focused ||
        s.draft !== "QA unsaved instructions" ||
        s.removals.length ||
        Math.abs(s.top - before.top) > 2 ||
        Math.abs(s.nestedTop - before.nestedTop) > 2 ||
        s.scrolls.some((v) => Math.abs(v - before.top) > 2) ||
        s.nestedScrolls.some((v) => Math.abs(v - before.nestedTop) > 2) ||
        (phase === "pending" &&
          (state.query?.status !== "pending" ||
            state.query.fetchStatus !== "fetching")) ||
        (phase === "settled" &&
          (state.query?.status !== "success" ||
            state.query.fetchStatus !== "idle"))
      )
        throw new Error(
          `Ditto Code ${source}/${phase}: ${JSON.stringify({ before, state })}`
        )
      checks.push({ source, phase, ...state })
    }
  }
  await page.evaluate(() =>
    (
      window as typeof window & { __dittoCodeProbe: DittoCodeProbe }
    ).__dittoCodeProbe.dispose()
  )
  return { before, checks }
}

type SettingsResetSnapshot = {
  top: number
  focused: boolean
  draft: string
  connected: boolean
  removals: number[]
  scrolls: number[]
}
type SettingsResetProbe = {
  snapshot: () => SettingsResetSnapshot
  dispose: () => void
}

async function runSettingsMCPPopulatedReset(page: Page) {
  await page.setViewportSize({ width: 1280, height: 600 })
  const date = "2026-09-01T12:00:00Z"
  const keys = {
    keys: Array.from({ length: 12 }, (_, i) => ({
      id: 900 + i,
      name: `QA MCP key ${i}`,
      createdAt: date,
    })),
  }
  const servers = {
    servers: Array.from({ length: 8 }, (_, i) => ({
      id: `qa-server-${i}`,
      user_id: "sim-user",
      name: `QA MCP server ${i}`,
      transport: "sse",
      enabled: true,
      config: { url: "https://example.invalid/mcp" },
      created_at: date,
      updated_at: date,
    })),
  }
  const tools = {
    tools: Array.from({ length: 30 }, (_, i) => ({
      name: `qa_tool_${i}`,
      description: `QA tool description ${i}`,
      inputSchema: {},
    })),
  }
  await page.evaluate(
    ({ keys, servers, tools }) => {
      window.__dittoSimulator!.setEndpointOverride("/api/v2/mcp/keys", {
        method: "GET",
        status: 200,
        body: keys,
      })
      window.__dittoSimulator!.setEndpointOverride("/api/v2/mcp/servers", {
        method: "GET",
        status: 200,
        body: servers,
      })
      window.__dittoSimulator!.setEndpointOverride(
        "/api/v2/mcp/servers/qa-server-0/tools",
        { method: "GET", status: 200, body: tools }
      )
      window.__dittoSimulator!.openSettingsTab("mcp")
    },
    { keys, servers, tools }
  )
  const panel = page.locator("#settings-surface-panel")
  // v2 promoted the card header from a clickable <div> to a real button with
  // its own accessible name (MCPKeysTabContent.test.tsx drives the same one).
  // Clicking the bare text no longer toggles anything, so the keys never
  // expanded and every later step timed out.
  await panel.getByRole("button", { name: "Toggle API key management" }).click()
  await page.evaluate(() => window.__dittoSimulator!.refetchMCPSettings())
  await panel.getByText("QA MCP key 0", { exact: true }).waitFor()
  await panel.getByRole("button", { name: /QA MCP server 0/ }).click()
  await panel.getByText("qa_tool_0", { exact: true }).waitFor()
  await panel
    .getByRole("button", { name: "Edit server", exact: true })
    .last()
    .click()
  const input = panel.locator("#server-description")
  await input.fill("QA unsaved MCP draft")
  await page.evaluate(() => window.__dittoSimulator!.clearEndpointOverrides())
  const before = await panel.evaluate(async (element) => {
    await document.fonts.ready
    const input = element.querySelector<HTMLTextAreaElement>(
      "#server-description"
    )!
    input.focus({ preventScroll: true })
    element.scrollTop = 900
    await new Promise<void>((r) =>
      requestAnimationFrame(() => requestAnimationFrame(() => r()))
    )
    const key = Array.from(element.querySelectorAll("*")).find(
      (n) => n.childElementCount === 0 && n.textContent === "QA MCP key 0"
    )!
    const tool = Array.from(element.querySelectorAll("*")).find(
      (n) => n.childElementCount === 0 && n.textContent === "qa_tool_0"
    )!
    const roots = [
      document.querySelector("#main-content")!,
      element,
      input,
      key,
      tool,
    ]
    const removals: number[] = [],
      scrolls = [element.scrollTop]
    const observer = new MutationObserver((ms) => {
      for (const m of ms)
        for (const n of m.removedNodes)
          roots.forEach((r, i) => {
            if (n === r || n.contains(r)) removals.push(i)
          })
    })
    observer.observe(document.body, { childList: true, subtree: true })
    const onScroll = () => scrolls.push(element.scrollTop)
    element.addEventListener("scroll", onScroll)
    const probe: SettingsResetProbe = {
      snapshot: () => ({
        top: element.scrollTop,
        focused: document.activeElement === input,
        draft: input.value,
        connected: roots.every((r) => r.isConnected),
        removals: [...removals],
        scrolls: [...scrolls],
      }),
      dispose: () => {
        observer.disconnect()
        element.removeEventListener("scroll", onScroll)
      },
    }
    ;(
      window as typeof window & { __mcpResetProbe: SettingsResetProbe }
    ).__mcpResetProbe = probe
    return probe.snapshot()
  })
  if (before.top < 100) throw new Error("MCP fixture must scroll")
  const checks: unknown[] = []
  for (const source of ["keys", "servers", "tools"] as const) {
    const pending = page.evaluate(
      (source) => window.__dittoSimulator!.resetMCPQuery(source, 750),
      source
    )
    for (const phase of ["pending", "settled"]) {
      if (phase === "pending") await page.waitForTimeout(120)
      else await pending
      const state = await page.evaluate(
        (source) => ({
          snapshot: (
            window as typeof window & { __mcpResetProbe: SettingsResetProbe }
          ).__mcpResetProbe.snapshot(),
          query: window
            .__dittoSimulator!.queryStates()
            .find(
              (q) =>
                q.observerCount > 0 &&
                q.queryKey[0] ===
                  (source === "keys"
                    ? "mcpKeys"
                    : source === "servers"
                      ? "mcpServers"
                      : "mcpServerTools")
            ),
        }),
        source
      )
      const v = state.snapshot
      if (
        !v.connected ||
        !v.focused ||
        v.draft !== "QA unsaved MCP draft" ||
        v.removals.length ||
        Math.abs(v.top - before.top) > 2 ||
        v.scrolls.some((n) => Math.abs(n - before.top) > 2) ||
        (phase === "pending" &&
          (state.query?.status !== "pending" ||
            state.query.fetchStatus !== "fetching")) ||
        (phase === "settled" &&
          (state.query?.status !== "success" ||
            state.query.fetchStatus !== "idle"))
      )
        throw new Error(
          `MCP ${source}/${phase}: ${JSON.stringify({ before, state })}`
        )
      checks.push({ source, phase, ...state })
    }
  }
  await page.evaluate(() =>
    (
      window as typeof window & { __mcpResetProbe: SettingsResetProbe }
    ).__mcpResetProbe.dispose()
  )
  return { before, checks }
}

async function runSettingsStorageReset(page: Page) {
  await page.setViewportSize({ width: 1280, height: 500 })
  const matcher = "/storage/hippius"
  const body = {
    configured: true,
    enabled: true,
    defaultBucketID: "storage-bucket-0",
    buckets: Array.from({ length: 10 }, (_, index) => ({
      id: `storage-bucket-${index}`,
      name: `Storage bucket ${index + 1}`,
      bucket: `simulator-storage-bucket-${index + 1}`,
      endpoint: "https://s3.hippius.com",
      region: "decentralized",
      enabled: true,
      default: index === 0,
      updatedAt: `2026-09-${String(index + 1).padStart(2, "0")}T12:00:00.000Z`,
    })),
  }
  await page.evaluate(
    ({ matcher, body }) =>
      window.__dittoSimulator!.setEndpointOverride(matcher, {
        method: "GET",
        status: 200,
        body,
      }),
    { matcher, body }
  )
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("storage"))
  const panel = page.locator("#settings-surface-panel")
  const edit = panel.getByRole("button", { name: "Edit" }).last()
  await edit.waitFor()
  await edit.click()
  await page.evaluate(
    (matcher) => window.__dittoSimulator!.clearEndpointOverride(matcher),
    matcher
  )
  const input = panel.locator("#hippius-storage-bucket")
  await input.fill("storage-draft-survives-reset")
  // Let intentional navigation/editor layout settle before measuring idle resets.
  await page.waitForTimeout(500)
  const before = await panel.evaluate(async (element) => {
    await document.fonts.ready
    const input = element.querySelector<HTMLInputElement>(
      "#hippius-storage-bucket"
    )!
    input.focus({ preventScroll: true })
    element.scrollTop = Math.min(
      500,
      element.scrollHeight - element.clientHeight
    )
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
    const row = element.querySelector<HTMLElement>(
      "[aria-label^='Edit Hippius bucket']"
    )!
    const roots = [
      document.querySelector("#main-content")!,
      element,
      input,
      row,
    ]
    const removals: number[] = [],
      scrolls = [element.scrollTop]
    const observer = new MutationObserver((ms) =>
      ms.forEach((m) =>
        m.removedNodes.forEach((n) =>
          roots.forEach((r, i) => {
            if (n === r || n.contains(r)) removals.push(i)
          })
        )
      )
    )
    observer.observe(document.body, { childList: true, subtree: true })
    const onScroll = () => scrolls.push(element.scrollTop)
    element.addEventListener("scroll", onScroll)
    ;(window as Window & { __storageProbe?: unknown }).__storageProbe = {
      snapshot: () => ({
        top: element.scrollTop,
        focused: document.activeElement === input,
        draft: input.value,
        connected: roots.every((r) => r.isConnected),
        removals: [...removals],
        scrolls: [...scrolls],
      }),
      dispose: () => {
        observer.disconnect()
        element.removeEventListener("scroll", onScroll)
      },
    }
    return (
      window as typeof window & {
        __storageProbe: { snapshot: () => SettingsResetSnapshot }
      }
    ).__storageProbe.snapshot()
  })
  if (before.top < 100)
    throw new Error(
      `Storage fixture must scroll at least 100px before reset; got ${before.top}`
    )
  const reset = page.evaluate(() =>
    window.__dittoSimulator!.resetHippiusStorage(650)
  )
  // Keep a failed phase assertion from hiding its result behind teardown rejection.
  void reset.catch(() => undefined)
  const checks: Array<Record<string, unknown>> = []
  for (const phase of ["pending", "settled"] as const) {
    if (phase === "pending") await page.waitForTimeout(120)
    else await reset
    const state = await panel.evaluate(() => {
      const query = window
        .__dittoSimulator!.queryStates()
        .find((q) => q.queryKey[0] === "hippiusStorage")
      return {
        ...(
          window as typeof window & {
            __storageProbe: { snapshot: () => SettingsResetSnapshot }
          }
        ).__storageProbe.snapshot(),
        query,
      }
    })
    if (
      !state.connected ||
      !state.focused ||
      state.draft !== "storage-draft-survives-reset" ||
      state.removals.length ||
      state.scrolls.some((top) => Math.abs(top - before.top) > 2) ||
      Math.abs(state.top - before.top) > 2 ||
      (phase === "pending" &&
        (state.query?.status !== "pending" ||
          state.query.fetchStatus !== "fetching")) ||
      (phase === "settled" &&
        (state.query?.status !== "success" ||
          state.query.fetchStatus !== "idle"))
    )
      throw new Error(
        `Storage reset lost editor stability: ${JSON.stringify({ before, phase, state })}`
      )
    checks.push({ phase, ...state })
  }
  await page.evaluate(() =>
    (
      window as typeof window & { __storageProbe: { dispose: () => void } }
    ).__storageProbe.dispose()
  )
  return { before, checks }
}

async function runScenario(
  page: Page,
  id: string,
  fn: () => Promise<Record<string, unknown> | void>,
  options: {
    allowLocalNetworkFailures?: boolean
    shell?: ShellVariant
    initialPath?: string
  } = {}
): Promise<ScenarioResult> {
  const started = Date.now()
  resetPageIssues(page)
  try {
    await waitForSimulator(page, options.shell, options.initialPath)
    await installStabilityProbe(page)
    const metrics = (await fn()) ?? {}
    const issues = describePageIssues(page, options)
    if (issues.length > 0) {
      throw new Error(issues.join("; "))
    }
    return { id, pass: true, durationMs: Date.now() - started, metrics }
  } catch (error) {
    // Surface any tracked issues alongside the scenario's own failure — a
    // missing mock often *causes* the assertion failure, so both belong in
    // the report.
    const issues = describePageIssues(page, options)
    const baseMessage = error instanceof Error ? error.message : String(error)
    const issueSuffix =
      issues.length > 0 && !issues.every((issue) => baseMessage.includes(issue))
        ? `; ${issues.join("; ")}`
        : ""
    return {
      id,
      pass: false,
      durationMs: Date.now() - started,
      error: `${baseMessage}${issueSuffix}`,
    }
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true })
  const mobileNavigationPages = await Promise.all(
    mobileChatNavigationCases
      .filter((testCase) =>
        selected(`v2-mobile-chat-navigation-${testCase.id}`)
      )
      .map(async (testCase) => ({
        testCase,
        page: await browser.newPage({
          viewport: testCase.viewport,
          hasTouch: true,
        }),
      }))
  )
  // Theme and directory membership are cold-start contracts. Each narrow
  // case owns a context so edits/search/persisted queries cannot mask them.
  const narrowChatPages = await Promise.all(
    narrowChatCases
      .filter((testCase) => selected(`v2-narrow-chat-layout-${testCase.id}`))
      .map(async (testCase) => {
        const page = await browser.newPage({
          viewport: testCase.viewport,
          hasTouch: true,
        })
        await prepareNarrowChatLayout(page, testCase)
        return { testCase, page }
      })
  )
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  })
  const accountPage = await browser.newPage({
    viewport: { width: 1440, height: 560 },
  })
  const friendsPage = await browser.newPage({
    viewport: { width: 1280, height: 300 },
  })
  // Dedicated mobile-sized page (below the 1280px widescreen breakpoint) so
  // LayoutSelector mounts MobileLayout + ThreadDrawer from first paint —
  // resizing the shared desktop page would itself swap layouts and remove
  // #main-content, polluting the removal counter.
  const mobilePage = await browser.newPage({
    viewport: { width: 390, height: 844 },
  })
  // Metadata-by-id hydration is a cold-cache contract. Other agent scenarios
  // load Ops chats and persist their metadata across navigation, so sharing
  // their pages would correctly reuse cached rows instead of exercising it.
  // Keep the actual by-id request assertion and give each deep-link test its
  // own browser context (browser.newPage creates an isolated context).
  const deepLinkDesktopPage = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  })
  const deepLinkMobilePage = await browser.newPage({
    viewport: { width: 390, height: 844 },
  })
  // The connector composer persists its own draft. Keep parity independent of
  // the preceding remount test, which deliberately leaves a draft behind.
  const connectorParityPage = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  })
  const connectorHoverVideoDir = process.env.CONNECTOR_HOVER_VIDEO_DIR
  const connectorHoverPage = await browser.newPage({
    viewport: { width: 650, height: 620 },
    ...(connectorHoverVideoDir
      ? {
          recordVideo: {
            dir: connectorHoverVideoDir,
            size: { width: 650, height: 620 },
          },
        }
      : {}),
  })
  // Expanding without ever opening Details must fetch its own bounded lane.
  // Separate contexts prevent earlier detail tests/registered rows masking it.
  const inlineDesktopPage = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  })
  const inlineMobilePage = await browser.newPage({
    viewport: { width: 390, height: 844 },
  })
  // Configuration edits intentionally rename fixtures and persist context;
  // isolate them so sibling regression scenarios keep their original agents.
  const agentSettingsDesktopPage = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  })
  const agentSettingsMobilePage = await browser.newPage({
    viewport: { width: 390, height: 844 },
  })
  // Empty-Main onboarding needs a genuinely cold account, not persisted
  // conversation data from earlier established-account scenarios.
  const newUserDesktopPage = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  })
  const newUserMobilePage = await browser.newPage({
    viewport: { width: 390, height: 844 },
  })
  for (const target of [newUserDesktopPage, newUserMobilePage])
    await target.addInitScript(() =>
      sessionStorage.setItem("ditto.simulator.scenario", "new-user")
    )
  const narrowPhonePage = await browser.newPage({
    viewport: { width: 320, height: 568 },
  })
  const compactIOSPage = await browser.newPage({
    viewport: { width: 375, height: 667 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  })
  const touchPortraitPage = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  })
  const touchLandscapePage = await browser.newPage({
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  })
  // Reproduces the medium-height tablet/PWA viewport where the independently
  // positioned New Chat picker used to sit underneath the composer.
  const compactPage = await browser.newPage({
    viewport: { width: 1275, height: 567 },
  })
  const oauthConsentPage = await browser.newPage({
    viewport: { width: 980, height: 480 },
  })
  for (const target of [
    ...mobileNavigationPages.map(({ page }) => page),
    ...narrowChatPages.map(({ page }) => page),
    page,
    accountPage,
    friendsPage,
    mobilePage,
    deepLinkDesktopPage,
    deepLinkMobilePage,
    connectorParityPage,
    inlineDesktopPage,
    inlineMobilePage,
    agentSettingsDesktopPage,
    agentSettingsMobilePage,
    newUserDesktopPage,
    newUserMobilePage,
    narrowPhonePage,
    compactIOSPage,
    touchPortraitPage,
    touchLandscapePage,
    compactPage,
    oauthConsentPage,
  ]) {
    target.on("console", async (message) => {
      if (message.type() !== "error") return
      const args = await Promise.all(
        message.args().map(async (arg) => {
          try {
            return await arg.jsonValue()
          } catch {
            return "[unserializable console argument]"
          }
        })
      )
      console.error(message.text(), JSON.stringify(args))
    })
    trackPageIssues(target)
  }

  const scenarios: Array<{
    id: string
    page?: Page
    initialPath?: string
    // Opt-out for intentionally-offline scenarios only: skips the failed
    // localhost-request assertion (page errors still fail the scenario).
    allowLocalNetworkFailures?: boolean
    // Which app shell the scenario drives. Legacy is what production serves
    // today; V2 scenarios cover the same invariants on the new chrome.
    shell?: ShellVariant
    knownFailing?: string
    run: () => Promise<Record<string, unknown> | void>
    // The legacy shell is gone, and with it the five scenarios that drove it.
    // Two had V2 twins that already cover the same invariant here:
    // new-chat-settings-return-* -> v2-settings-return-keeps-composer-focus-stable
    // mobile-drawer-cold-settings-* -> v2-mobile-sidebar-cold-settings-keeps-main-content
    //
    // Three had no twin, so retiring them DOES drop coverage. They need V2 ports,
    // and the invariants they protected are worth naming so the gap is explicit:
    //   - new-chat-company-graph-refresh-keeps-home-layout: a ?graph= refresh must
    //     not drop New Chat into the chat-loading layout.
    //   - new-chat-agent-picker-clears-composer: choosing an agent clears the
    //     composer draft.
    //   - mobile-models-settings-preserves-list-height: the Models settings list
    //     keeps its height across a refetch on compact iOS.
    //
    // Retired 2026-09-10 for the same reason — Apps absorbed the Connections
    // tab, and `openSettingsTab("connections")` no longer typechecks against
    // SettingsSurfaceTab. This DOES drop coverage and needs a V2 port:
    //   - settings-connections-projection-preserves-phone-draft-scroll: a
    //     half-typed phone number, its scroll position and the connector rows
    //     must survive a connectors refetch. The flow still exists — the phone
    //     field moved into ChatAppDialog (PhoneInput), reachable from Apps —
    //     so the port is a retarget, not a rewrite.
  }> = [
    ...mobileNavigationPages.map(({ testCase, page }) => ({
      id: `v2-mobile-chat-navigation-${testCase.id}`,
      page,
      initialPath: testCase.path,
      run: () => runMobileChatNavigation(page),
    })),
    ...narrowChatPages.map(({ testCase, page }) => ({
      id: `v2-narrow-chat-layout-${testCase.id}`,
      page,
      run: () => runNarrowChatLayout(page, testCase),
    })),
    ...Object.entries(agentChatScenarios).flatMap(([name, scenario]) => {
      const desktopTarget =
        name === "new-user-creation"
          ? newUserDesktopPage
          : name === "deep-link"
            ? deepLinkDesktopPage
            : name === "inline-expansion"
              ? inlineDesktopPage
              : name === "settings"
                ? agentSettingsDesktopPage
                : page
      const mobileTarget =
        name === "new-user-creation"
          ? newUserMobilePage
          : name === "deep-link"
            ? deepLinkMobilePage
            : name === "inline-expansion"
              ? inlineMobilePage
              : name === "settings"
                ? agentSettingsMobilePage
                : mobilePage
      return [
        {
          id: `v2-agent-chats-${name}-desktop`,
          page: desktopTarget,
          run: () => scenario(desktopTarget),
        },
        {
          id: `v2-agent-chats-${name}-mobile`,
          page: mobileTarget,
          run: () => scenario(mobileTarget),
        },
      ]
    }),
    {
      id: "settings-apps-google-toggle-keeps-panel-shell",
      run: () => runSettingsAppsGoogleToggleStability(page),
    },
    {
      id: "settings-apps-catalog-reset-preserves-dialog-focus-scroll",
      run: () => runSettingsAppsCatalogResetStability(page),
    },
    {
      id: "settings-account-reset-refetch-preserves-panel-scroll-focus-draft",
      page: accountPage,
      shell: "v2" as const,
      // Enter the real V2 Account profile editor and preserve its local draft,
      // focus, scroll owner and shell while both Account queries reset/refetch.
      run: () => runSettingsAccountQueryStability(accountPage),
    },
    {
      id: "settings-friends-reset-refetch-failure-preserves-list-combobox",
      page: friendsPage,
      run: () => runSettingsFriendsQueryStability(friendsPage),
    },
    {
      id: "settings-usage-reset-refetch-preserves-drafts-selection-layout",
      page: friendsPage,
      run: () =>
        withLegacyOrgBilling(friendsPage, () =>
          runSettingsUsageQueryStability(friendsPage)
        ),
    },
    {
      id: "settings-interface-user-reset-preserves-radio-focus-scroll",
      page: friendsPage,
      run: () => runSettingsInterfaceUserResetStability(friendsPage),
    },
    {
      id: "settings-keyboard-recorder-cancel-preserves-scroll-focus",
      page: friendsPage,
      run: () => runSettingsKeyboardRecorderStability(friendsPage),
    },
    {
      id: "settings-developer-refetch-preserves-shell-scroll-focus",
      run: () => runSettingsDeveloperStability(page),
    },
    {
      id: "settings-endpoints-expanded-endpoint-reset-preserves-scroll-draft-picker",
      run: () => runExpandedEndpointResetStability(page),
    },
    {
      id: "settings-endpoints-expanded-traces-reset-preserves-session-detail",
      run: () => runExpandedEndpointTracesResetStability(page),
    },
    {
      id: "settings-import-paste-refetch-preserves-focus-scroll",
      run: () => runSettingsImportPasteStability(page),
    },
    {
      id: "settings-export-backup-reset-preserves-verify-focus-scroll",
      run: () => runSettingsPassportResetStability(page),
    },
    {
      id: "settings-mcp-interactions-preserve-scroll-and-draft",
      run: () => runSettingsMCPInteractionStability(page),
    },
    {
      id: "settings-models-reset-preserves-nested-scroll",
      run: () =>
        withProModelAccess(page, () =>
          runSettingsModelsResetPreservesScroll(page)
        ),
    },
    {
      id: "v2-mobile-models-filters-preserve-list-height",
      page: mobilePage,
      shell: "v2" as const,
      run: () =>
        withProModelAccess(mobilePage, () =>
          runMobileModelsFiltersPreserveListHeight(mobilePage)
        ),
    },
    {
      id: "settings-voice-reset-refetch-preserves-selection-focus-scroll",
      page: friendsPage,
      run: () => runSettingsVoiceResetPreservesSelection(friendsPage),
    },
    {
      id: "settings-dittos-reset-preserves-draft-rows-focus-scroll",
      page: friendsPage,
      run: () => runSettingsDittosResetPreservesDraftRows(friendsPage),
    },
    {
      id: "settings-agents-reset-preserves-editors-focus-scroll",
      page: friendsPage,
      run: () => runSettingsAgentsResetPreservesEditors(friendsPage),
    },
    {
      id: "settings-archived-reset-preserves-filtered-rows-focus-scroll",
      page: friendsPage,
      run: () => runSettingsArchivedResetPreservesRows(friendsPage),
    },
    {
      id: "settings-companies-reset-preserves-expanded-form-focus-scroll",
      page: friendsPage,
      run: () => runSettingsCompaniesResetPreservesPanel(friendsPage),
    },
    {
      id: "settings-workflows-reset-preserves-rows-focus-scroll",
      page: friendsPage,
      run: () => runSettingsWorkflowsResetPreservesRows(friendsPage),
    },
    {
      id: "settings-ditto-code-reset-preserves-draft-focus-scroll",
      page: friendsPage,
      run: () => runSettingsDittoCodeReset(friendsPage),
    },
    {
      id: "settings-mcp-populated-reset-preserves-editor-focus-scroll",
      page: friendsPage,
      run: () => runSettingsMCPPopulatedReset(friendsPage),
    },
    {
      id: "settings-storage-reset-preserves-editor-focus-scroll",
      page: friendsPage,
      run: () => runSettingsStorageReset(friendsPage),
    },
    {
      id: "composer-window-focus-does-not-double-refocus",
      run: () => runComposerRefocusStability(page),
    },
    {
      id: "repo-mention-keeps-composer-focused",
      run: () => runRepoMentionFocusStability(page),
    },
    {
      id: "v2-settings-return-keeps-composer-focus-stable",
      shell: "v2" as const,
      run: () => runNewChatSettingsReturnFocusStability(page, "v2"),
    },
    {
      id: "v2-persisted-reload-features-refetch-keeps-main-content",
      shell: "v2" as const,
      run: () => runV2PersistedReloadFeaturesRefetchStability(page),
    },
    {
      id: "v2-mobile-sidebar-cold-settings-keeps-main-content",
      page: mobilePage,
      shell: "v2" as const,
      run: () => runV2MobileSidebarColdSettingsStability(mobilePage),
    },
    {
      id: "v2-connector-media-send-stays-pinned",
      shell: "v2" as const,
      run: () => runV2ConnectorMediaSendStaysPinned(page),
    },
    {
      /**
       * A connected-chat reply survives a REMOUNT with no navigation.
       *
       * From the live reports of 2026-09-12: text disappeared from a Telegram
       * reply composer, once with a perceived refresh and once with none at
       * all. The composer's draft used to be a bare `createSignal("")`, so any
       * remount lost it — no reload required.
       *
       * This asserts the three things that distinguish the failure modes:
       * the view really did remount (composer node identity changed), the page
       * did NOT navigate (navigation entry count unchanged), and both the text
       * AND the reply target came back.
       */
      id: "v2-connector-reply-survives-remount-without-navigation",
      shell: "v2" as const,
      run: () => runV2ConnectorReplySurvivesRemount(page),
    },
    {
      id: "v2-connector-typing-indicators",
      shell: "v2" as const,
      run: () => runV2ConnectorTypingIndicators(page),
    },
    {
      id: "v2-connector-message-parity",
      page: connectorParityPage,
      shell: "v2" as const,
      run: () => runV2ConnectorMessageParity(connectorParityPage),
    },
    {
      id: "v2-connector-keyboard-menu-focus",
      page: connectorHoverPage,
      shell: "v2" as const,
      run: () => runV2ConnectorKeyboardMenuFocus(connectorHoverPage),
    },
    {
      id: "v2-connector-hover-geometry",
      page: connectorHoverPage,
      shell: "v2" as const,
      run: () => runV2ConnectorHoverGeometry(connectorHoverPage),
    },
    {
      /**
       * Hold for the menu, double tap for the quick reaction — Telegram's
       * mobile grammar, on a real touch viewport. Kept separate from
       * message-parity because that scenario drives the desktop page with a
       * mouse, and the gesture layer is touch-only by design.
       */
      id: "v2-connector-touch-gestures",
      page: touchPortraitPage,
      shell: "v2" as const,
      run: () => runV2ConnectorTouchGestures(touchPortraitPage),
    },
    {
      id: "v2-connector-touch-focused-action-removal",
      page: touchPortraitPage,
      shell: "v2" as const,
      run: () => runV2ConnectorTouchFocusedActionRemoval(touchPortraitPage),
    },
    {
      id: "v2-connector-touch-backdrop-dismiss",
      page: touchPortraitPage,
      shell: "v2" as const,
      run: () => runV2ConnectorTouchBackdropDismiss(touchPortraitPage),
    },
    {
      id: "v2-mobile-temporary-chat-drafts-are-isolated",
      page: mobilePage,
      shell: "v2" as const,
      run: () => runV2MobileTemporaryChatDraftIsolation(mobilePage),
    },
    {
      id: "v2-mobile-settings-layout-320",
      page: narrowPhonePage,
      shell: "v2" as const,
      run: () =>
        runV2MobileSettingsResponsiveLayout(narrowPhonePage, {
          width: 320,
          height: 568,
        }),
    },
    {
      id: "v2-mobile-settings-layout-390",
      page: mobilePage,
      shell: "v2" as const,
      run: () =>
        runV2MobileSettingsResponsiveLayout(mobilePage, {
          width: 390,
          height: 844,
        }),
    },
    {
      id: "oauth-consent-scrolls-and-separates-mcp-from-app-permissions",
      page: oauthConsentPage,
      run: () => runOAuthConsentLayout(oauthConsentPage),
    },
    // These scenarios navigate their shared pages to the Memories surface, so
    // keep them last to avoid leaving graph queries pending for shell tests.
    {
      id: "memory-map-legend-collapses-on-desktop",
      run: () => runMemoryMapLegendCollapse(page, true),
    },
    {
      id: "memory-map-legend-expands-on-mobile",
      page: mobilePage,
      run: () => runMemoryMapLegendCollapse(mobilePage, false),
    },
    {
      id: "v2-mobile-new-task-touch-targets",
      page: touchPortraitPage,
      shell: "v2" as const,
      run: () => runV2NewTaskTouchTargets(touchPortraitPage),
    },
    {
      id: "v2-mobile-landscape-new-task-controls-reachable",
      page: touchLandscapePage,
      shell: "v2" as const,
      run: () => runV2NewTaskTouchTargets(touchLandscapePage),
    },
  ].filter((scenario) => selected(scenario.id))

  if (SCENARIO_FILTER.size && scenarios.length !== SCENARIO_FILTER.size) {
    const missing = [...SCENARIO_FILTER].filter(
      (id) => !scenarios.some((scenario) => scenario.id === id)
    )
    throw new Error(`Unknown stability scenario(s): ${missing.join(", ")}`)
  }

  if (scenarios.length === 0) {
    throw new Error(
      `No matching scenarios for STABILITY_HARNESS_SCENARIOS=${process.env.STABILITY_HARNESS_SCENARIOS}`
    )
  }

  // Each page is an independent browser context. Run separate page sequences
  // concurrently, but retain declaration order and draft isolation within a
  // page; scenarios sharing a page can mutate the same simulator state.
  const results: ScenarioResult[] = new Array(scenarios.length)
  const byPage = new Map<Page, number[]>()
  scenarios.forEach((scenario, index) => {
    const target = scenario.page ?? page
    const indices = byPage.get(target) ?? []
    indices.push(index)
    byPage.set(target, indices)
  })
  await Promise.all(
    [...byPage].map(async ([target, indices]) => {
      for (const index of indices) {
        const scenario = scenarios[index]
        await target
          .evaluate(() => window.__dittoSimulator?.clearComposerDrafts?.())
          .catch(() => undefined)
        results[index] = {
          ...(await runScenario(target, scenario.id, scenario.run, {
            allowLocalNetworkFailures: scenario.allowLocalNetworkFailures,
            shell: scenario.shell,
            initialPath: scenario.initialPath,
          })),
          knownFailing: scenario.knownFailing,
        }
      }
    })
  )

  for (const { page } of narrowChatPages) await page.close()
  for (const { page } of mobileNavigationPages) await page.close()
  await page.close().catch(() => undefined)
  await mobilePage.close().catch(() => undefined)
  await deepLinkDesktopPage.close().catch(() => undefined)
  await deepLinkMobilePage.close().catch(() => undefined)
  await connectorParityPage.close().catch(() => undefined)
  await connectorHoverPage.close().catch(() => undefined)
  if (connectorHoverVideoDir && connectorHoverPage.video()) {
    console.log(
      `Connector hover recording: ${await connectorHoverPage.video()!.path()}`
    )
  }
  await inlineDesktopPage.close().catch(() => undefined)
  await inlineMobilePage.close().catch(() => undefined)
  await agentSettingsDesktopPage.close().catch(() => undefined)
  await agentSettingsMobilePage.close().catch(() => undefined)
  await newUserDesktopPage.close().catch(() => undefined)
  await newUserMobilePage.close().catch(() => undefined)
  await narrowPhonePage.close().catch(() => undefined)
  await compactIOSPage.close().catch(() => undefined)
  await touchPortraitPage.close().catch(() => undefined)
  await touchLandscapePage.close().catch(() => undefined)
  await compactPage.close().catch(() => undefined)
  await oauthConsentPage.close().catch(() => undefined)
  await browser.close()

  const label = (result: ScenarioResult) =>
    result.pass ? "PASS" : result.knownFailing ? "KNOWN-FAIL" : "FAIL"
  const gating = results.filter((result) => !result.knownFailing)
  const passed = gating.filter((result) => result.pass).length
  console.log("\nDitto Stability Harness Report")
  console.log("==============================")
  console.log(`URL: ${SIMULATOR_URL}`)
  console.log(`Result: ${passed}/${gating.length} passed\n`)
  for (const result of results) {
    console.log(`${label(result)} ${result.id} (${result.durationMs}ms)`)
    if (result.knownFailing)
      console.log(`     known defect: ${result.knownFailing}`)
    if (result.error) console.log(`     ${result.error}`)
    if (result.metrics) console.log(`     ${JSON.stringify(result.metrics)}`)
  }
  const unexpectedPass = results.filter(
    (result) => result.knownFailing && result.pass
  )
  for (const result of unexpectedPass) {
    console.log(
      `\nNOTE ${result.id} now passes — remove its knownFailing flag so it gates merges.`
    )
  }
  console.log("")

  if (passed !== gating.length) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
