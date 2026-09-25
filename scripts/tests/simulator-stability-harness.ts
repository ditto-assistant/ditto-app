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
import { chromium, type Page } from "playwright"

type ScenarioResult = {
  id: string
  pass: boolean
  durationMs: number
  metrics?: Record<string, unknown>
  error?: string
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
  codeModeConnected: boolean
  githubConnected: boolean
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
const COMPANY_GRAPH_KNOWLEDGE_GRAPHS_RESPONSE = {
  knowledgeGraphs: [
    {
      alias: "main",
      kgID: "user_memories_simulator",
      isMain: true,
      isCompanyMain: false,
      appID: "",
      graphSlug: "",
      mode: "personal",
      role: "owner",
      canRead: true,
      canWrite: true,
    },
    {
      alias: "omniaura",
      kgID: "app_omniaura_simulator",
      isMain: false,
      isCompanyMain: true,
      appID: "omniaura",
      graphSlug: "",
      mode: "company",
      role: "owner",
      name: "Omni Aura graph",
      canRead: true,
      canWrite: true,
      companyID: "sim-company",
      companySlug: "omniaura",
      companyName: "Omni Aura",
    },
  ],
}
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

async function waitForSimulator(page: Page) {
  await prepareSimulatorContext(page)
  await page.goto(SIMULATOR_URL, { waitUntil: "commit", timeout: 20_000 })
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
  await page.waitForFunction(() => !!window.__dittoSimulator, undefined, {
    timeout: 30_000,
  })
  await dismissBlockingOverlays(page)

  // The overview intentionally has no subject-graph legend. Enter a topic
  // first, then exercise the legend in the bounded subject view.
  const topics = page.getByRole("list", { name: "Memory topics" })
  await topics.waitFor({ state: "visible", timeout: 30_000 })
  const topicCount = await topics.getByRole("button").count()
  if (
    topicCount < 1 ||
    (await page.locator("#memory-map-legend").count()) !== 0
  ) {
    throw new Error(
      `Expected topic overview before legend test: ${JSON.stringify({ topicCount, legendCount: await page.locator("#memory-map-legend").count() })}`
    )
  }
  await topics.getByRole("button").first().click()
  await page.getByRole("button", { name: "All topics" }).waitFor()
  await page
    .locator("#memory-map-legend")
    .waitFor({ state: "attached", timeout: 30_000 })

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
    topicCount,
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
      (element.matches("textarea[placeholder='Message Ditto']") ||
        element.getAttribute("aria-label") === "Message Ditto")
    const containsComposerTextarea = (node: Node) =>
      node.nodeType === Node.ELEMENT_NODE &&
      (isComposerTextarea(node as Element) ||
        !!(node as Element).querySelector?.(
          "textarea[placeholder='Message Ditto'], textarea[aria-label='Message Ditto']"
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
    const cards = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".settings-apps-content > [data-slot='card']"
      )
    )
    const cardNamed = (name: string) =>
      cards.find(
        (card) =>
          card
            .querySelector("[data-slot='card-title']")
            ?.textContent?.trim() === name
      )
    const nativeAppNamed = (name: string) =>
      Array.from(
        document.querySelectorAll<HTMLElement>(".settings-apps-content article")
      ).find((app) => app.querySelector("h3")?.textContent?.trim() === name)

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
      codeModeConnected: cardNamed("Code Mode")?.isConnected ?? false,
      githubConnected: nativeAppNamed("GitHub")?.isConnected ?? false,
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
    settingsScrollDelta > 2 ||
    !after.codeModeConnected ||
    !after.githubConnected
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
  const googleApp = page
    .locator(".settings-apps-content article")
    .filter({ hasText: "Google Workspace" })
  await googleApp.getByRole("button", { name: "Manage" }).click()
  const googleDialog = page.locator('[data-slot="dialog-content"]').filter({
    has: page.getByRole("heading", {
      name: "Google Workspace",
      exact: true,
    }),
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
    const settingsScroll = document.querySelector(
      ".settings-surface-scroll"
    ) as HTMLElement | null
    const gmailControl = document.querySelector(
      '[role="group"][aria-label="Toggle Gmail"] [id$="-control"]'
    ) as HTMLElement | null
    const chatFeed = document.querySelector(
      ".chat-feed-container"
    ) as HTMLElement | null
    if (!settingsScroll || !gmailControl || !chatFeed) return

    const scrollRect = settingsScroll.getBoundingClientRect()
    const controlRect = gmailControl.getBoundingClientRect()
    settingsScroll.scrollTop +=
      controlRect.top - scrollRect.top - settingsScroll.clientHeight / 2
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
  await page.getByText("1 active", { exact: true }).waitFor({
    state: "visible",
    timeout: 10_000,
  })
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
  const gmail = content.locator("article").filter({ hasText: "Gmail" })
  await gmail.waitFor()
  await gmail.getByRole("button", { name: "Manage" }).click()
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
    const gmail = [...apps.querySelectorAll("article")].find((article) =>
      article.textContent?.includes("Gmail")
    )!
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
  const panel = page.locator(".settings-surface-scroll")
  await panel.waitFor({ state: "visible", timeout: 30_000 })
  const accountCard = panel.locator("[data-slot='card']").first()
  await accountCard.getByText("Account", { exact: true }).waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await accountCard.getByRole("button", { name: "Edit profile" }).click()
  const firstName = accountCard.getByRole("textbox", { name: "First name" })
  await firstName.fill("Unsaved account draft")
  await firstName.focus()

  const before = await panel.evaluate((element) => {
    const card = element.querySelector("[data-slot='card']")
    const input = card?.querySelector<HTMLInputElement>(
      "input[name='firstName']"
    )
    if (!card || !input)
      throw new Error("Account probe targets are not mounted")
    element.scrollTop = Math.max(
      80,
      Math.floor((element.scrollHeight - element.clientHeight) * 0.65)
    )
    element.dispatchEvent(new Event("scroll", { bubbles: true }))
    const scrollEvents = [element.scrollTop]
    const removals = { panel: 0, card: 0, input: 0 }
    const removedTarget = (node: Node, target: Element) =>
      node === target ||
      (node.nodeType === Node.ELEMENT_NODE &&
        (node as Element).contains(target))
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.removedNodes) {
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
    subcases.push({ source, pending, settled })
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

async function runSettingsUsageQueryStability(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("usage"))
  const panel = page.locator(".settings-surface-scroll")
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
    name: "Tokens to transfer to Omni Aura",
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
      "input[aria-label='Tokens to transfer to Omni Aura']"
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
  await verify.focus()
  await page.waitForTimeout(500)
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
  })
  const before = await panel.evaluate((element) => {
    const link = Array.from(
      element.querySelectorAll<HTMLAnchorElement>("a")
    ).find((item) =>
      item.textContent?.includes("Verify a passport without signing in")
    )!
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

async function runSettingsConnectionsProjectionStability(page: Page) {
  await page.evaluate(async () => {
    window.__dittoSimulator!.setEndpointOverride("/api/v5/features", {
      method: "GET",
      status: 200,
      body: { features: { chat_connectors: true } },
    })
    await window.__dittoSimulator!.refetchFeatures()
    const base = "/api/v5/users/sim-user-001"
    window.__dittoSimulator!.setEndpointOverride(`${base}/connectors`, {
      method: "GET",
      status: 200,
      body: {
        connectors: [
          {
            id: "telegram",
            name: "Telegram",
            authKind: "phone",
            enabled: true,
          },
          { id: "slack", name: "Slack", authKind: "oauth", enabled: true },
        ],
      },
    })
    window.__dittoSimulator!.setEndpointOverride(`${base}/connections`, {
      method: "GET",
      status: 200,
      body: {
        connections: Array.from({ length: 10 }, (_, index) => ({
          id: `other-${index}`,
          provider: "slack",
          name: index === 0 ? "QA Other" : `QA Other ${index}`,
          status: "active",
          messageCount: 4,
        })),
      },
      delayMs: 700,
    })
    window.__dittoSimulator!.openSettingsTab("connections")
  })
  const panel = page.locator("#settings-surface-panel")
  await panel.getByText("QA Other", { exact: true }).waitFor()
  await panel.getByRole("button", { name: "Connect", exact: true }).click()
  const input = panel.locator("input[type='tel']")
  await input.fill("+15551234567")
  await input.focus()
  await page.waitForTimeout(500)
  const before = await panel.evaluate((element) => {
    const input = element.querySelector<HTMLInputElement>("input[type='tel']")!,
      row = Array.from(element.querySelectorAll<HTMLElement>("div")).find(
        (item) =>
          item.textContent?.includes("QA Other") &&
          item.textContent!.length < 300
      )!
    element.scrollTop = Math.min(
      900,
      element.scrollHeight - element.clientHeight
    )
    const roots = [element, input, row],
      removals: number[] = [],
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
    element.addEventListener("scroll", () => scrolls.push(element.scrollTop))
    ;(window as Window & { __connectionsProbe?: unknown }).__connectionsProbe =
      {
        snapshot: () => ({
          top: element.scrollTop,
          connected: roots.every((r) => r.isConnected),
          focused: document.activeElement === input,
          value: input.value,
          removals: [...removals],
          scrolls: [...scrolls],
        }),
        dispose: () => observer.disconnect(),
      }
    return (
      window as typeof window & {
        __connectionsProbe: { snapshot: () => { top: number; value: string } }
      }
    ).__connectionsProbe.snapshot()
  })
  if (before.top < 100)
    throw new Error(`Connections fixture did not scroll: ${before.top}`)
  await page.evaluate(() => {
    window.__dittoSimulator!.setEndpointOverride(
      "/api/v5/users/sim-user-001/connections",
      {
        method: "GET",
        status: 200,
        delayMs: 700,
        body: {
          connections: Array.from({ length: 10 }, (_, index) => ({
            id: `other-${index}`,
            provider: "slack",
            name: index === 0 ? "QA Other refreshed" : `QA Other ${index}`,
            status: "active",
            messageCount: 5,
          })),
        },
      }
    )
    window.__dittoSimulator!.refreshConnectorProjection()
  })
  await page.waitForTimeout(120)
  const checks = []
  for (const phase of ["pending", "settled"]) {
    if (phase === "settled") {
      await panel.getByText("QA Other refreshed", { exact: true }).waitFor()
      await page.waitForTimeout(50)
    } else if (
      await panel.getByText("QA Other refreshed", { exact: true }).count()
    )
      throw new Error("Connections delay did not remain pending")
    const state = await panel.evaluate(() =>
      (
        window as typeof window & {
          __connectionsProbe: {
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
      ).__connectionsProbe.snapshot()
    )
    if (
      !state.connected ||
      !state.focused ||
      state.value !== before.value ||
      state.removals.length ||
      state.scrolls.some((top) => Math.abs(top - before.top) > 2)
    )
      throw new Error(
        `Connections refresh lost draft: ${JSON.stringify(state)}`
      )
    checks.push({ phase, ...state })
  }
  await page.evaluate(async () => {
    ;(
      window as typeof window & { __connectionsProbe: { dispose: () => void } }
    ).__connectionsProbe.dispose()
    window.__dittoSimulator!.clearEndpointOverrides()
    await window.__dittoSimulator!.refetchFeatures()
  })
  return { before, checks }
}

async function runSettingsMCPInteractionStability(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("mcp"))
  const panel = page.locator(".settings-surface-scroll")
  await panel.waitFor({ state: "visible", timeout: 30_000 })
  await page.getByText("MCP Servers", { exact: true }).waitFor({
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
    return { scrollTop: element.scrollTop }
  })
  if (before.scrollTop < 100) {
    throw new Error(
      `MCP form did not establish a meaningful scroll position: ${before.scrollTop}`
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
  await page.getByText("MCP Servers", { exact: true }).waitFor({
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

  const oauthButton = panel.getByRole("button", { name: "OAuth", exact: true })
  await oauthButton.click()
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
  if (positions.some((scrollTop) => scrollTop < 100)) {
    throw new Error(
      `MCP settings jumped toward the top: before=${before.scrollTop.toFixed(1)} positions=${positions.map((value) => value.toFixed(1)).join(",")}`
    )
  }
  if (minimumObservedScrollTop < 100) {
    throw new Error(
      `MCP settings visibly hit the top during query refresh: before=${before.scrollTop.toFixed(1)} min=${minimumObservedScrollTop.toFixed(1)} events=${probe.scrollEvents.map((value) => value.toFixed(1)).join(",")}`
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
  const textarea = page.getByPlaceholder("Message Ditto")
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
      `repo mention picker remounted UI: mainContentRemovals=${snapshot.mainContentRemovals}, composerRemovals=${snapshot.composerRemovals}, events=${JSON.stringify(snapshot.composerRemovalEvents)}`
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

async function runNewChatSettingsReturnFocusStability(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openNewChat())
  const textarea = page.getByPlaceholder("Message Ditto")
  await textarea.waitFor({ state: "visible", timeout: 30_000 })
  await page.waitForTimeout(1_100)
  await textarea.focus()
  await page.evaluate(() => {
    window.__dittoStabilityProbe!.resetFocusCount()
    window.__dittoStabilityProbe!.resetComposerMutationCount()
    window.__dittoStabilityProbe!.resetMainContentRemovalCount()
  })

  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("general"))
  await page.getByRole("heading", { name: /Account|Settings/i }).waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await page.evaluate(() => {
    window.__dittoStabilityProbe!.resetFocusCount()
    window.__dittoStabilityProbe!.resetComposerMutationCount()
    window.__dittoStabilityProbe!.resetMainContentRemovalCount()
  })
  await page.keyboard.press("Escape")
  await page.locator(".new-chat-surface").waitFor({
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

async function runNewChatAgentPickerLayoutStability(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openNewChat())

  const chooseAgent = page.getByRole("button", { name: "Choose an agent" })
  await chooseAgent.waitFor({ state: "visible", timeout: 30_000 })

  const bounds = await page.evaluate(() => {
    const picker = document.querySelector(
      ".new-chat-send-to-pill"
    ) as HTMLElement | null
    const composer = document.querySelector(
      ".home-compose-shell"
    ) as HTMLElement | null
    if (!picker || !composer) {
      throw new Error("New Chat picker or floating composer is not mounted")
    }

    const pickerRect = picker.getBoundingClientRect()
    const composerRect = composer.getBoundingClientRect()
    return {
      pickerBottom: pickerRect.bottom,
      composerTop: composerRect.top,
      gap: composerRect.top - pickerRect.bottom,
    }
  })

  if (bounds.gap < 31 || bounds.gap > 33) {
    throw new Error(
      `New Chat agent picker lost its intended 32px composer gap: ${JSON.stringify(bounds)}`
    )
  }

  await chooseAgent.click()
  await page
    .getByPlaceholder("Search agents and settings…")
    .waitFor({ state: "visible", timeout: 10_000 })
  await page.getByRole("button", { name: /Automation Proposal QA/ }).click()
  await page.getByPlaceholder("Search agents and settings…").waitFor({
    state: "hidden",
    timeout: 10_000,
  })

  const selectedAgent = (await chooseAgent.textContent())?.trim() ?? ""
  if (!selectedAgent.includes("Automation Proposal QA")) {
    throw new Error(`Agent picker did not select a target: ${selectedAgent}`)
  }

  return { ...bounds, selectedAgent }
}

async function newChatLayoutSnapshot(page: Page, label: string) {
  return page.evaluate((snapshotLabel) => {
    const shell = document.querySelector(
      ".home-compose-shell, .chat-compose-boundary"
    ) as HTMLElement | null
    const textarea = document.querySelector(
      "textarea[placeholder='Message Ditto'], textarea[aria-label='Message Ditto']"
    ) as HTMLElement | null
    const messagesList = document.querySelector(
      ".messages-list"
    ) as HTMLElement | null
    const textareaRect = textarea?.getBoundingClientRect()

    return {
      label: snapshotLabel,
      href: location.href,
      hasNewChatSurface: !!document.querySelector(".new-chat-surface"),
      hasHomeComposer: !!document.querySelector(".home-compose-shell"),
      hasStickyChatComposer: !!document.querySelector(".chat-compose-boundary"),
      hasConversationSkeleton: !!messagesList,
      composerShellClass: shell?.className ?? null,
      textareaTop: textareaRect?.top ?? null,
      viewportHeight: window.innerHeight,
      pendingQueries:
        window.__dittoSimulator
          ?.queryStates?.()
          .filter(
            (query) =>
              query.status === "pending" &&
              !query.hasData &&
              query.observerCount > 0
          )
          .map((query) => query.queryKey) ?? [],
    }
  }, label)
}

async function runNewChatCompanyGraphRefreshLayoutStability(page: Page) {
  await clearPersistedQueryCache(page)
  await page.evaluate((body) => {
    localStorage.setItem(
      "ditto-simulator-endpoint-overrides",
      JSON.stringify([
        {
          matcher: "/api/v5/knowledge-graphs",
          override: {
            status: 200,
            method: "GET",
            body,
            delayMs: 1_200,
            times: 1,
          },
        },
        {
          matcher: "/conversations?",
          override: {
            status: 200,
            method: "GET",
            body: {
              items: [],
              nextCursor: "",
            },
            delayMs: 1_500,
            times: 1,
          },
        },
      ])
    )
  }, COMPANY_GRAPH_KNOWLEDGE_GRAPHS_RESPONSE)

  await page.goto(simulatorUrlWithSearch({ graph: "omniaura" }), {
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

  const snapshots = [await newChatLayoutSnapshot(page, "after-main-content")]
  await page.waitForTimeout(250)
  snapshots.push(await newChatLayoutSnapshot(page, "after-250ms"))
  await page.waitForTimeout(1_000)
  snapshots.push(await newChatLayoutSnapshot(page, "after-1250ms"))
  await page.waitForTimeout(1_000)
  snapshots.push(await newChatLayoutSnapshot(page, "after-2250ms"))

  const badSnapshots = snapshots.filter(
    (snapshot) =>
      !snapshot.hasNewChatSurface ||
      !snapshot.hasHomeComposer ||
      snapshot.hasStickyChatComposer ||
      snapshot.hasConversationSkeleton
  )

  if (badSnapshots.length > 0) {
    throw new Error(
      `New Chat company graph refresh entered chat-loading layout: ${JSON.stringify(badSnapshots)}`
    )
  }

  const snapshot = await stabilitySnapshot(page)
  if (snapshot.mainContentRemovals > 0) {
    throw new Error(
      `#main-content was removed ${snapshot.mainContentRemovals} time(s); pending queries=${JSON.stringify(snapshot.mainContentRemovalPendingQueries)}; events=${JSON.stringify(snapshot.mainContentRemovalEvents)}`
    )
  }

  return {
    layoutSnapshots: snapshots,
    mainContentRemovals: snapshot.mainContentRemovals,
    composerRemovals: snapshot.composerRemovals,
  }
}

/**
 * Mobile drawer + cold cache + Settings — the residual post-#2078 trigger
 * found in iOS testing: ThreadDrawer's always-mounted MenuPanelContent lacked
 * an inner Suspense, so a cold-cache Settings session suspending inside it
 * reached the app-wide AppSkeleton boundary and remounted #main-content.
 * Runs on a mobile-sized page (LayoutSelector mounts MobileLayout/ThreadDrawer
 * below the 1280px widescreen breakpoint), clears the persisted query cache,
 * hard-reloads so every query mounts cold, then drives: hamburger -> drawer ->
 * Settings -> two settings tabs (via the drawer nav) -> back to chat, asserting
 * #main-content is never removed.
 */
async function runMobileDrawerColdSettingsStability(page: Page) {
  // Simulate a cold cache: wipe the persisted query cache, then hard-reload so
  // every query mounts in status:"pending" with no data.
  await clearPersistedQueryCache(page)
  await page.goto(SIMULATOR_URL, { waitUntil: "commit", timeout: 20_000 })
  await page.waitForFunction(
    () =>
      !!window.__dittoSimulator && !!document.querySelector("#main-content"),
    undefined,
    { timeout: 30_000 }
  )
  await dismissBlockingOverlays(page)
  await installStabilityProbe(page)

  const isMobileLayout = await page.evaluate(
    () => !matchMedia("(min-width: 1280px)").matches
  )
  if (!isMobileLayout) {
    throw new Error(
      "expected mobile layout (viewport must be narrower than 1280px so ThreadDrawer mounts)"
    )
  }

  // The tooltip trigger wrapper also exposes the "Open menu" name, so target
  // the real button by its aria-label attribute.
  const menuButton = page.locator("button[aria-label='Open menu']")
  const drawer = page.locator("[data-thread-drawer-panel='true']")

  // Open the drawer via the hamburger while everything is still cold.
  await menuButton.waitFor({ state: "visible", timeout: 30_000 })
  await menuButton.click()
  await drawer.waitFor({ state: "visible", timeout: 30_000 })
  await page.waitForTimeout(700)

  // Open Settings from the drawer footer — cold Settings queries fire here and
  // the drawer switches to the settings nav.
  await drawer.getByRole("button", { name: "Settings" }).click()
  const interfaceNavItem = drawer.getByRole("button", { name: "Interface" })
  await interfaceNavItem.waitFor({ state: "visible", timeout: 30_000 })
  await page.waitForTimeout(900)

  // Navigate a first settings tab from the drawer (closes the drawer).
  await interfaceNavItem.click()
  await page.locator(".settings-surface-scroll").waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await page.waitForTimeout(700)

  // Reopen the drawer and navigate a second settings tab.
  await menuButton.click()
  const modelsNavItem = drawer.getByRole("button", { name: "Models" })
  await modelsNavItem.waitFor({ state: "visible", timeout: 30_000 })
  await modelsNavItem.click()
  await page.locator(".settings-surface-scroll").waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await page.waitForTimeout(700)

  // Return to chat via the drawer's Back action.
  await menuButton.click()
  const backButton = drawer.getByRole("button", {
    name: "Back to previous screen",
  })
  await backButton.waitFor({ state: "visible", timeout: 30_000 })
  await backButton.click()
  await page.getByPlaceholder("Message Ditto").waitFor({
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

/**
 * Settings > Models on a compact iPhone viewport. Mobile controls stay in
 * touch-sized horizontal rows so the independently scrolling catalog keeps
 * enough height to show several model families at once.
 */
async function runMobileModelsSettingsLayout(page: Page) {
  const menuButton = page.locator("button[aria-label='Open menu']")
  const drawer = page.locator("[data-thread-drawer-panel='true']")

  await menuButton.waitFor({ state: "visible", timeout: 30_000 })
  await menuButton.click()
  await drawer.waitFor({ state: "visible", timeout: 30_000 })
  await drawer.getByRole("button", { name: "Settings" }).click()

  const modelsNavItem = drawer.getByRole("button", { name: "Models" })
  await modelsNavItem.waitFor({ state: "visible", timeout: 30_000 })
  await modelsNavItem.click()

  const surface = page.locator(".settings-surface-scroll")
  const modelRoot = surface.locator("[data-model-preferences='true']")
  const list = modelRoot.locator("[data-model-list-scroll='true']")
  await modelRoot.waitFor({ state: "visible", timeout: 30_000 })
  await list.waitFor({ state: "visible", timeout: 30_000 })
  await page.waitForFunction(
    () =>
      document.querySelectorAll(
        "[data-model-list-scroll='true'] button[aria-label^='Select ']"
      ).length >= 3,
    undefined,
    { timeout: 30_000 }
  )
  await page.waitForTimeout(250)

  const layout = await modelRoot.evaluate((root) => {
    const surfaceElement = root.closest<HTMLElement>(".settings-surface-scroll")
    const listElement = root.querySelector<HTMLElement>(
      "[data-model-list-scroll='true']"
    )
    const catalogScroller = root.querySelector<HTMLElement>(
      "[data-provider-catalog-scroll='true']"
    )
    const quickFilters = root.querySelector<HTMLElement>(
      "[data-model-quick-filters='true']"
    )
    if (!surfaceElement || !listElement || !catalogScroller || !quickFilters) {
      throw new Error("Settings Models layout targets are not mounted")
    }

    const surfaceRect = surfaceElement.getBoundingClientRect()
    const rootRect = root.getBoundingClientRect()
    const listRect = listElement.getBoundingClientRect()
    const rowButtons = Array.from(
      listElement.querySelectorAll<HTMLElement>("button[aria-label^='Select ']")
    )
    const visibleRows = rowButtons.filter((button) => {
      const rowRect = button.getBoundingClientRect()
      return rowRect.bottom > listRect.top && rowRect.top < listRect.bottom
    }).length

    return {
      surfaceHeight: surfaceRect.height,
      rootTop: rootRect.top,
      rootBottom: rootRect.bottom,
      listHeight: listRect.height,
      listOverflowY: getComputedStyle(listElement).overflowY,
      visibleRows,
      catalogScrollerHeight: catalogScroller.getBoundingClientRect().height,
      catalogScrollWidth: catalogScroller.scrollWidth,
      catalogClientWidth: catalogScroller.clientWidth,
      quickFiltersHeight: quickFilters.getBoundingClientRect().height,
      quickFiltersScrollWidth: quickFilters.scrollWidth,
      quickFiltersClientWidth: quickFilters.clientWidth,
    }
  })

  if (layout.listHeight < layout.surfaceHeight * 0.4) {
    throw new Error(
      `model list received too little viewport height: ${JSON.stringify(layout)}`
    )
  }
  if (layout.visibleRows < 3) {
    throw new Error(
      `expected at least 3 visible model rows: ${JSON.stringify(layout)}`
    )
  }
  if (layout.listOverflowY !== "auto" && layout.listOverflowY !== "scroll") {
    throw new Error(
      `model list is not independently scrollable: ${JSON.stringify(layout)}`
    )
  }
  if (layout.catalogScrollerHeight > 52 || layout.quickFiltersHeight > 52) {
    throw new Error(
      `mobile model controls wrapped onto multiple rows: ${JSON.stringify(layout)}`
    )
  }
  if (
    layout.catalogScrollWidth <= layout.catalogClientWidth ||
    layout.quickFiltersScrollWidth <= layout.quickFiltersClientWidth
  ) {
    throw new Error(
      `mobile model controls are not horizontally scrollable: ${JSON.stringify(layout)}`
    )
  }

  return layout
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
  const draft = panel.getByPlaceholder("Ditto name (e.g. engineering)")
  const visibility = panel.getByRole("radio", { name: "Specific friends" })
  const subscriber = panel
    .getByRole("list", { name: "Workspace subscribers" })
    .locator("li")
    .first()
  const subscription = panel
    .getByRole("list", { name: "Subscribed workspaces" })
    .locator("li")
    .first()
  const dedicated = panel
    .getByText("Research", { exact: true })
    .locator("xpath=ancestor::li[1]")
  const incoming = panel
    .getByRole("list", { name: "Workspaces shared with you" })
    .locator("li")
    .first()
  const appGraph = panel
    .getByRole("list", { name: "App workspaces" })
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
  await draft.fill("Unsaved Ditto name")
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
      input: element.querySelector(
        'input[placeholder="Ditto name (e.g. engineering)"]'
      )!,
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
      pending.draft !== "Unsaved Ditto name" ||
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
  const slug = groupPanel.getByRole("textbox", { name: "Workspace slug" })
  const groupVisibility = groupPanel.getByRole("radio", { name: "Restricted" })
  const groupSubscriber = groupPanel
    .getByRole("list", { name: "Workspace subscribers" })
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
    await page.waitForTimeout(100)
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
    const prefix = source === "threads" ? "agentThreads" : "sessions"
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
    pickerChecks.push(pending)
  }
  return { before, checks, pickerChecks }
}

async function runSettingsArchivedResetPreservesRows(page: Page) {
  await page.evaluate(() =>
    window.__dittoSimulator!.openSettingsTab("archived")
  )
  const panel = page.locator(".settings-surface-scroll")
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
      marked: element.querySelectorAll("[data-companies-probe]").length,
      connected: targets.every((target) => target.isConnected),
      focused: document.activeElement === input,
      draft: input.value,
      removals: [...removals],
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
                top: number
                marked: number
                connected: boolean
                focused: boolean
                draft: string
                removals: number[]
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
          `Companies lost its expanded form during ${source} ${phase}: ${JSON.stringify({ before, snapshot })}`
        )
      checks.push({ source, phase, ...snapshot })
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
  const summary = dialog.getByText(/^\d+ workspaces.*apps.*API keys/)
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
  const panel = page.locator(
    '[data-main-surface="workflows"] .native-bottom-reachability-scroll'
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

async function runSettingsCodeModeResetPreservesCatalog(page: Page) {
  await page.evaluate(() =>
    window.__dittoSimulator!.openSettingsTab("code-mode")
  )
  const surface = page.locator('[data-main-surface="code-mode"]')
  const scroller = surface.locator(".native-bottom-reachability-scroll")
  await scroller.waitFor({ state: "visible", timeout: 30_000 })
  const signature = surface.getByText("tools.simulator_tool_70({ … })", {
    exact: true,
  })
  await signature.waitFor()
  const filter = surface.getByPlaceholder("Filter tools…")
  await filter.fill("simulator")
  await page.waitForTimeout(650)
  const before = await scroller.evaluate(async (element) => {
    await document.fonts.ready
    const input = document.querySelector<HTMLInputElement>(
      '[data-main-surface="code-mode"] input[placeholder="Filter tools…"]'
    )!
    const code = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-main-surface="code-mode"] code'
      ),
    ].find((node) => node.textContent?.includes("simulator_tool_70"))!
    const card = code.closest<HTMLElement>(".rounded-md.border")!
    card.setAttribute("data-code-mode-probe", "tool")
    input.focus({ preventScroll: true })
    element.scrollTop = Math.min(
      5000,
      element.scrollHeight - element.clientHeight
    )
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
    const targets = [
      document.querySelector("#main-content")!,
      element,
      card,
      input,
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
    const snapshot = () => {
      const query = window
        .__dittoSimulator!.queryStates()
        .find((candidate) => candidate.queryKey[0] === "automation-tools")
      return {
        top: element.scrollTop,
        scrollHeight: element.scrollHeight,
        connected: targets.every((target) => target.isConnected),
        focused: document.activeElement === input,
        draft: input.value,
        toolCount: document.querySelectorAll(
          '[data-main-surface="code-mode"] code'
        ).length,
        removals: [...removals],
        scrolls: [...scrolls],
        query: query
          ? { status: query.status, fetchStatus: query.fetchStatus }
          : null,
      }
    }
    ;(window as Window & { __codeModeProbe?: unknown }).__codeModeProbe = {
      snapshot,
      dispose: () => {
        observer.disconnect()
        element.removeEventListener("scroll", onScroll)
      },
    }
    return snapshot()
  })
  if (before.top < 100 || before.toolCount < 80)
    throw new Error(
      `Code Mode fixture was not populated and scrollable: ${JSON.stringify(before)}`
    )

  const reset = page
    .evaluate(() => window.__dittoSimulator!.resetWorkflowsQuery("tools", 600))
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
          __codeModeProbe: {
            snapshot: () => {
              top: number
              connected: boolean
              focused: boolean
              draft: string
              toolCount: number
              removals: number[]
              scrolls: number[]
              query: { status: string; fetchStatus: string } | null
            }
          }
        }
      ).__codeModeProbe.snapshot()
    )
    if (
      !snapshot.connected ||
      !snapshot.focused ||
      snapshot.draft !== "simulator" ||
      snapshot.toolCount !== before.toolCount ||
      snapshot.removals.length ||
      Math.abs(snapshot.top - before.top) > 2 ||
      snapshot.scrolls.some((top) => Math.abs(top - before.top) > 2) ||
      (phase === "pending" &&
        (snapshot.query?.status !== "pending" ||
          snapshot.query.fetchStatus !== "fetching")) ||
      (phase === "settled" &&
        (snapshot.query?.status !== "success" ||
          snapshot.query.fetchStatus !== "idle"))
    )
      throw new Error(
        `Code Mode catalog changed during ${phase}: ${JSON.stringify({ before, snapshot })}`
      )
    checks.push({ phase, ...snapshot })
  }
  await page.evaluate(() =>
    (
      window as typeof window & { __codeModeProbe: { dispose: () => void } }
    ).__codeModeProbe.dispose()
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
  await panel.getByText("Manage API Keys", { exact: true }).click()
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
  options: { allowLocalNetworkFailures?: boolean } = {}
): Promise<ScenarioResult> {
  const started = Date.now()
  resetPageIssues(page)
  try {
    await waitForSimulator(page)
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
  const compactIOSPage = await browser.newPage({
    viewport: { width: 375, height: 667 },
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
    page,
    accountPage,
    friendsPage,
    mobilePage,
    compactIOSPage,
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
    // Opt-out for intentionally-offline scenarios only: skips the failed
    // localhost-request assertion (page errors still fail the scenario).
    allowLocalNetworkFailures?: boolean
    run: () => Promise<Record<string, unknown> | void>
  }> = [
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
      run: () => runSettingsUsageQueryStability(friendsPage),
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
      id: "settings-connections-projection-preserves-phone-draft-scroll",
      run: () => runSettingsConnectionsProjectionStability(page),
    },
    {
      id: "settings-mcp-interactions-preserve-scroll-and-draft",
      run: () => runSettingsMCPInteractionStability(page),
    },
    {
      id: "settings-models-reset-preserves-nested-scroll",
      run: () => runSettingsModelsResetPreservesScroll(page),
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
      id: "settings-code-mode-reset-preserves-catalog-focus-scroll",
      page: friendsPage,
      run: () => runSettingsCodeModeResetPreservesCatalog(friendsPage),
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
      id: "new-chat-settings-return-keeps-composer-focus-stable",
      run: () => runNewChatSettingsReturnFocusStability(page),
    },
    {
      id: "new-chat-company-graph-refresh-keeps-home-layout",
      run: () => runNewChatCompanyGraphRefreshLayoutStability(page),
    },
    {
      id: "new-chat-agent-picker-clears-composer",
      page: compactPage,
      run: () => runNewChatAgentPickerLayoutStability(compactPage),
    },
    {
      id: "mobile-drawer-cold-settings-keeps-main-content",
      page: mobilePage,
      run: () => runMobileDrawerColdSettingsStability(mobilePage),
    },
    {
      id: "mobile-models-settings-preserves-list-height",
      page: compactIOSPage,
      run: () => runMobileModelsSettingsLayout(compactIOSPage),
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
  ].filter((scenario) => selected(scenario.id))

  if (scenarios.length === 0) {
    throw new Error(
      `No matching scenarios for STABILITY_HARNESS_SCENARIOS=${process.env.STABILITY_HARNESS_SCENARIOS}`
    )
  }

  // A page's scenarios intentionally share state and must stay ordered (the
  // memory-map cases, for example, run last). Distinct browser.newPage()
  // contexts are independent, so run those sequences concurrently. Keep the
  // report in declaration order to make failures comparable across runs.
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
        results[index] = await runScenario(target, scenario.id, scenario.run, {
          allowLocalNetworkFailures: scenario.allowLocalNetworkFailures,
        })
      }
    })
  )

  await Promise.all(
    [
      page,
      accountPage,
      friendsPage,
      mobilePage,
      compactIOSPage,
      compactPage,
      oauthConsentPage,
    ].map((target) => target.close().catch(() => undefined))
  )
  await browser.close()

  const passed = results.filter((result) => result.pass).length
  console.log("\nDitto Stability Harness Report")
  console.log("==============================")
  console.log(`URL: ${SIMULATOR_URL}`)
  console.log(`Result: ${passed}/${results.length} passed\n`)
  for (const result of results) {
    console.log(
      `${result.pass ? "PASS" : "FAIL"} ${result.id} (${result.durationMs}ms)`
    )
    if (result.error) console.log(`     ${result.error}`)
    if (result.metrics) console.log(`     ${JSON.stringify(result.metrics)}`)
  }
  console.log("")

  if (passed !== results.length) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
