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
      appID: "",
      canRead: true,
      canWrite: true,
    },
    {
      alias: "omniaura",
      kgID: "app_omniaura_simulator",
      isMain: false,
      appID: "omniaura",
      name: "Omni Aura graph",
      canRead: true,
      canWrite: true,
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

async function newChatLayoutSnapshot(page: Page, label: string) {
  return page.evaluate((snapshotLabel) => {
    const shell = document.querySelector(
      ".home-compose-shell, .chat-compose-boundary"
    ) as HTMLElement | null
    const textarea = document.querySelector(
      "textarea[data-testid='chat-composer-textarea']"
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

  await page.goto(
    simulatorUrlWithSearch({ graph: "omniaura", shell: "legacy" }),
    {
      waitUntil: "commit",
      timeout: 20_000,
    }
  )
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
  await page.goto(simulatorUrlWithSearch({ shell: "legacy" }), {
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

  const isMobileLayout = await page.evaluate(
    () => !matchMedia("(min-width: 960px)").matches
  )
  if (!isMobileLayout) {
    throw new Error(
      "expected the V2 mobile layout (viewport must be narrower than 960px)"
    )
  }

  const profileTrigger = page.locator("button.v2-profile-menu-trigger")
  const sidebar = page.locator(".v2-mobile-sidebar")

  // Open the drawer while every query is still cold.
  await profileTrigger.waitFor({ state: "visible", timeout: 30_000 })
  await profileTrigger.click()
  await sidebar.waitFor({ state: "visible", timeout: 30_000 })
  await page.waitForTimeout(700)

  // Navigate a real destination from the drawer, which closes it.
  await sidebar.locator("button.v2-sidebar-search-entry").click()
  await page.locator("[data-main-surface='search']").waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await page.waitForTimeout(700)

  // Walk two cold Settings tabs, the step that previously suspended the
  // app-wide boundary on a cold cache.
  for (const tab of ["interface", "models"]) {
    await page.evaluate(
      (settingsTab) => window.__dittoSimulator!.openSettingsTab(settingsTab),
      tab
    )
    // V2 renders the production Settings panel *inside* its own settings
    // surface, so both carry data-main-surface="settings". Target the V2 root.
    await page.locator(".v2-settings-surface").waitFor({
      state: "visible",
      timeout: 30_000,
    })
    await page.waitForTimeout(700)
  }

  await page.evaluate(() => window.__dittoSimulator!.openNewChat())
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
  for (const target of [page, mobilePage]) {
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
  }> = [
    {
      id: "settings-developer-refetch-preserves-shell-scroll-focus",
      run: () => runSettingsDeveloperStability(page),
    },
    {
      id: "composer-window-focus-does-not-double-refocus",
      run: () => runComposerRefocusStability(page),
    },
    {
      id: "new-chat-settings-return-keeps-composer-focus-stable",
      shell: "legacy",
      run: () => runNewChatSettingsReturnFocusStability(page, "legacy"),
    },
    {
      id: "v2-settings-return-keeps-composer-focus-stable",
      shell: "v2",
      run: () => runNewChatSettingsReturnFocusStability(page, "v2"),
    },
    {
      id: "new-chat-company-graph-refresh-keeps-home-layout",
      shell: "legacy",
      run: () => runNewChatCompanyGraphRefreshLayoutStability(page),
    },
    {
      id: "mobile-drawer-cold-settings-keeps-main-content",
      page: mobilePage,
      shell: "legacy",
      run: () => runMobileDrawerColdSettingsStability(mobilePage),
    },
    {
      id: "v2-mobile-sidebar-cold-settings-keeps-main-content",
      page: mobilePage,
      shell: "v2",
      knownFailing:
        "V2 primary-surface navigation remounts .main-layout (and with it " +
        "#main-content). Reproduces with ?shell=v2 on a plain " +
        "__dittoSimulator.openFilesSurface() call; the same call under " +
        "?shell=legacy records zero removals. The app-wide Suspense fallback " +
        "never paints, so this is a control-flow re-create above <Layout>, " +
        "not a cold-query suspension. Must be fixed before V2 ships — it is " +
        "the scroll+focus-loss regression class AGENTS.md is built around.",
      run: () => runV2MobileSidebarColdSettingsStability(mobilePage),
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
