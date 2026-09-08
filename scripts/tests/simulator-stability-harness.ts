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

async function runMemoryMapLegendCollapse(page: Page, initiallyOpen: boolean) {
  await page.goto(simulatorUrlWithSearch({ snapshot: "memories:map" }), {
    waitUntil: "commit",
    timeout: 20_000,
  })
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
  await openSettingsDeveloper(page)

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

  return { beforeTop: before.top, minimumObservedScrollTop, ...probe, subcases }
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
  const coldState = await panel.evaluate((element) => ({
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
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
  for (const target of [page, mobilePage, compactIOSPage, compactPage]) {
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
      id: "settings-developer-refetch-preserves-shell-scroll-focus",
      run: () => runSettingsDeveloperStability(page),
    },
    {
      id: "settings-developer-expanded-endpoint-reset-preserves-scroll-draft-picker",
      run: () => runExpandedEndpointResetStability(page),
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

  const results: ScenarioResult[] = []
  for (const scenario of scenarios) {
    results.push(
      await runScenario(scenario.page ?? page, scenario.id, scenario.run, {
        allowLocalNetworkFailures: scenario.allowLocalNetworkFailures,
      })
    )
  }

  await page.close().catch(() => undefined)
  await mobilePage.close().catch(() => undefined)
  await compactIOSPage.close().catch(() => undefined)
  await compactPage.close().catch(() => undefined)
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
