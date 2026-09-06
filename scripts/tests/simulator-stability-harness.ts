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

async function waitForSimulator(page: Page, shell: ShellVariant = "v2") {
  await prepareSimulatorContext(page)
  await page.goto(simulatorUrlWithSearch({ shell }), {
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
      // GitHub is a row in the consolidated Apps list rather than its own card
      // since the Connections tab folded in here; the invariant is the same,
      // that node must survive a Google toggle.
      githubConnected:
        appsContent.querySelector<HTMLButtonElement>(
          'button[aria-label="Open GitHub"]'
        )?.isConnected ?? false,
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
  await page.getByText("maya@omniaura.ai", { exact: true }).waitFor({
    state: "visible",
    timeout: 30_000,
  })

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

  return {
    ...appsSnapshot,
    chatFeedScrollTop: afterDisableLayout.chatFeedScrollTop,
    settingsScrollTop: afterDisableLayout.settingsScrollTop,
    mainContentRemovals: shellSnapshot.mainContentRemovals,
    gmailEnabledAfterSecondToggle: await gmailToggle.isChecked(),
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
 * but they do not share text state. Narrow Chats home intentionally hides that
 * composer so the directory can own the available height; reopening a thread
 * must reveal the same chat draft and DOM node. Drive the exact 390x844 dock
 * path from #2384 and keep the shell / DOM identity assertions beside the value
 * assertions so the fix cannot trade the leak for a focus- or scroll-destroying
 * remount.
 */
async function runV2MobileTemporaryChatDraftIsolation(page: Page) {
  const threadId = "sim-long"
  await page.evaluate((id) => window.__dittoSimulator!.openThread(id), threadId)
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

  await page.locator(".v2-tab-bar button.is-detached-temporary").click()
  await page.locator("[data-main-surface='temporary']").waitFor({
    state: "visible",
    timeout: 30_000,
  })
  if ((await textarea.inputValue()) !== "") {
    throw new Error("Temporary Chats inherited the private chat draft")
  }

  await textarea.fill("ux-leak-test")
  await page
    .locator(".v2-tab-bar button.v2-tab-button", { hasText: "Chats" })
    .click()
  await textarea.waitFor({ state: "visible", timeout: 30_000 })
  const restoredChatDraft = await textarea.inputValue()
  if (restoredChatDraft !== "private chat draft") {
    throw new Error(
      `Chats restored ${JSON.stringify(restoredChatDraft)} instead of the existing draft`
    )
  }

  await page.locator(".v2-header-back").click()
  await page.locator(".v2-home-surface").waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await textarea.waitFor({ state: "hidden", timeout: 30_000 })
  await page.evaluate((id) => window.__dittoSimulator!.openThread(id), threadId)
  await textarea.waitFor({ state: "visible", timeout: 30_000 })
  const restoredAfterDirectory = await textarea.inputValue()
  if (restoredAfterDirectory !== "private chat draft") {
    throw new Error(
      `Reopened chat restored ${JSON.stringify(restoredAfterDirectory)} instead of the existing draft`
    )
  }

  await page.locator(".v2-tab-bar button.is-detached-temporary").click()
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
 * hamburger + ThreadDrawer with a profile trigger and `.v2-mobile-sidebar`, but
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
      label: "Personalization",
      section: "Personalization",
    },
    { id: "models", label: "Models", section: "Personalization" },
  ] as const) {
    await openMobileSettingsLayoutTab(page, tab)
    await page.waitForTimeout(700)
  }

  // Navigate real primary destinations from the dock — the surface-navigation
  // path that used to remount .main-layout under ?shell=v2.
  await page
    .locator(".v2-tab-bar button.v2-tab-button", { hasText: "Folders" })
    .click()
  await page.locator("[data-main-surface='files']").waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await page.waitForTimeout(700)
  await page.locator(".v2-tab-bar button.is-detached-temporary").click()
  await page.locator("[data-main-surface='temporary']").waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await page.waitForTimeout(700)

  // Narrow Chats home is the scrollable directory and intentionally has no
  // composer. Return to the main conversation before checking the composer
  // stability invariant.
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
  label: "Apps" | "Companies" | "Models" | "Personalization"
  section: "Account" | "Connections" | "Personalization"
}

const MOBILE_SETTINGS_LAYOUT_TABS: MobileSettingsTab[] = [
  { id: "companies", label: "Companies", section: "Account" },
  { id: "models", label: "Models", section: "Personalization" },
  { id: "apps", label: "Apps", section: "Connections" },
]

async function openMobileSettingsLayoutTab(page: Page, tab: MobileSettingsTab) {
  const profileTrigger = page.locator("button.v2-profile-menu-trigger")
  await profileTrigger.waitFor({ state: "visible", timeout: 30_000 })
  await profileTrigger.click()

  const sidebar = page.locator(".v2-mobile-sidebar")
  await sidebar.waitFor({ state: "visible", timeout: 30_000 })
  const settingsEntry = sidebar.locator(
    "button.v2-mobile-sidebar-settings-entry"
  )
  if (await settingsEntry.isVisible()) await settingsEntry.click()

  const group = sidebar.locator(".v2-sidebar-settings-group", {
    hasText: tab.section,
  })
  const trigger = group.locator("button.v2-sidebar-settings-group-trigger")
  if ((await trigger.getAttribute("aria-expanded")) !== "true") {
    await trigger.click()
  }
  await group
    .locator("button.v2-sidebar-settings-link", { hasText: tab.label })
    .click()
  await page.locator(".v2-sidebar-overlay").waitFor({
    state: "detached",
    timeout: 30_000,
  })
  await page
    .locator(`.settings-surface-scroll[data-settings-tab="${tab.id}"]`)
    .waitFor({ state: "visible", timeout: 30_000 })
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
    if (Math.abs(snapshot.surface.width - expectedViewport.width) > 1) {
      throw new Error(
        `${tab.label} Settings must use the full viewport, got ${snapshot.surface.width.toFixed(1)}px of ${expectedViewport.width}px`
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
 * reads in always-mounted gate positions (useV2Access on the features query)
 * register with the Suspense boundary that wraps the entire shell. Any later
 * observer emission on that query — the 30s staleTime timer during real usage
 * (the "#main-content remounted ~20s after a cold boot" report), or the
 * explicit refetch used here for determinism — re-runs the resource fetcher,
 * whose promise is unresolved for one microtask: long enough to flip that
 * boundary to its fallback and back, detaching and re-attaching #main-content
 * and losing scroll + focus everywhere. Guarded at the source by UNTRACKING
 * the gate-level `.data` reads (useV2Access, useRegionStatus); this scenario
 * pins that fix.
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
  await page.keyboard.press("Enter")
  await page.waitForTimeout(2_500)

  const state = await page.evaluate(() => {
    const scroller = document.querySelector(
      ".v2-connector-chat-scroll"
    ) as HTMLElement | null
    const images = [
      ...document.querySelectorAll(".v2-connector-attachment-image"),
    ] as HTMLImageElement[]
    const sent = images.at(-1)
    return {
      fromBottom: scroller
        ? Math.round(
            scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
          )
        : -1,
      sentImageHeight: sent
        ? Math.round(sent.getBoundingClientRect().height)
        : 0,
      sentImageIsLocalPreview: !!sent?.src.startsWith("blob:"),
      trayCleared: !document.querySelector(
        "[data-testid=composer-attachments]"
      ),
    }
  })

  if (state.sentImageHeight <= 0) {
    throw new Error("the sent image did not render in the thread")
  }
  if (!state.sentImageIsLocalPreview) {
    throw new Error(
      "the sent image is not rendering the sender's own local preview"
    )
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
  const thread = page.getByText("Aurora Launch Crew", { exact: false }).first()
  if (!(await thread.isVisible().catch(() => false))) {
    await page.getByText("Telegram", { exact: false }).first().click()
    await thread.waitFor({ state: "visible", timeout: 30_000 })
  }
  await thread.click()
  await composer.waitFor({ state: "visible", timeout: 30_000 })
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
  const mine = pills.locator("button[aria-pressed=true]").first()
  const mineBefore = await mine.textContent()
  await mine.click()
  await page.waitForTimeout(600)
  const afterRemove = await page.evaluate(() => {
    const row = document.querySelector("[data-testid=message-reactions]")
    return row?.querySelector("button[aria-pressed=true]") ? "kept" : "removed"
  })
  if (afterRemove !== "removed") {
    throw new Error("removing my own reaction did not update the pill")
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
  return { ...state, reactionRemoved: mineBefore?.trim() }
}

/**
 * Typing indicators, both directions, against the simulator.
 *
 * Inbound is driven through the simulator control rather than a real socket:
 * the point is that a notice pushed for THIS thread renders, times out, and
 * never leaks into another thread. Outbound is the composer's own pings, which
 * the simulator counts because it answers them before they become requests.
 */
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
  for (const name of ["Ditto tokens", "BYOK OpenRouter"]) {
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
  for (const name of ["Ditto tokens", "BYOK OpenRouter"]) {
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
    footerBox.top < dialogBox.top - 0.5 ||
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

async function runScenario(
  page: Page,
  id: string,
  fn: () => Promise<Record<string, unknown> | void>,
  options: { allowLocalNetworkFailures?: boolean; shell?: ShellVariant } = {}
): Promise<ScenarioResult> {
  const started = Date.now()
  resetPageIssues(page)
  try {
    await waitForSimulator(page, options.shell)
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
  for (const target of [
    page,
    mobilePage,
    narrowPhonePage,
    compactIOSPage,
    touchPortraitPage,
    touchLandscapePage,
    compactPage,
  ]) {
    target.on("console", (message) => {
      if (message.type() === "error") console.error(message.text())
    })
    trackPageIssues(target)
  }

  const scenarios: Array<{
    id: string
    page?: Page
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
      id: "settings-mcp-interactions-preserve-scroll-and-draft",
      run: () => runSettingsMCPInteractionStability(page),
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
      shell: "v2",
      run: () => runNewChatSettingsReturnFocusStability(page, "v2"),
    },
    {
      id: "v2-persisted-reload-features-refetch-keeps-main-content",
      shell: "v2",
      run: () => runV2PersistedReloadFeaturesRefetchStability(page),
    },
    {
      id: "v2-mobile-sidebar-cold-settings-keeps-main-content",
      page: mobilePage,
      shell: "v2",
      run: () => runV2MobileSidebarColdSettingsStability(mobilePage),
    },
    {
      id: "v2-connector-media-send-stays-pinned",
      shell: "v2",
      run: () => runV2ConnectorMediaSendStaysPinned(page),
    },
    {
      id: "v2-connector-typing-indicators",
      shell: "v2",
      run: () => runV2ConnectorTypingIndicators(page),
    },
    {
      id: "v2-connector-message-parity",
      shell: "v2",
      run: () => runV2ConnectorMessageParity(page),
    },
    {
      id: "v2-mobile-temporary-chat-drafts-are-isolated",
      page: mobilePage,
      shell: "v2",
      run: () => runV2MobileTemporaryChatDraftIsolation(mobilePage),
    },
    {
      id: "v2-mobile-settings-layout-320",
      page: narrowPhonePage,
      shell: "v2",
      run: () =>
        runV2MobileSettingsResponsiveLayout(narrowPhonePage, {
          width: 320,
          height: 568,
        }),
    },
    {
      id: "v2-mobile-settings-layout-390",
      page: mobilePage,
      shell: "v2",
      run: () =>
        runV2MobileSettingsResponsiveLayout(mobilePage, {
          width: 390,
          height: 844,
        }),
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
      shell: "v2",
      run: () => runV2NewTaskTouchTargets(touchPortraitPage),
    },
    {
      id: "v2-mobile-landscape-new-task-controls-reachable",
      page: touchLandscapePage,
      shell: "v2",
      run: () => runV2NewTaskTouchTargets(touchLandscapePage),
    },
  ].filter((scenario) => selected(scenario.id))

  if (scenarios.length === 0) {
    throw new Error(
      `No matching scenarios for STABILITY_HARNESS_SCENARIOS=${process.env.STABILITY_HARNESS_SCENARIOS}`
    )
  }

  const results: ScenarioResult[] = []
  for (const scenario of scenarios) {
    results.push({
      ...(await runScenario(scenario.page ?? page, scenario.id, scenario.run, {
        allowLocalNetworkFailures: scenario.allowLocalNetworkFailures,
        shell: scenario.shell,
      })),
      knownFailing: scenario.knownFailing,
    })
  }

  await page.close().catch(() => undefined)
  await mobilePage.close().catch(() => undefined)
  await narrowPhonePage.close().catch(() => undefined)
  await compactIOSPage.close().catch(() => undefined)
  await touchPortraitPage.close().catch(() => undefined)
  await touchLandscapePage.close().catch(() => undefined)
  await compactPage.close().catch(() => undefined)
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
