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

const SIMULATOR_URL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const SIMULATOR_TIMESTAMP = "2026-01-01T00:00:00.000Z"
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
const SETTINGS_APPS_GOOGLE_STATUS_RESPONSE = {
  isConnected: true,
  gmailEnabled: true,
  calendarEnabled: true,
  docsEnabled: false,
  sheetsEnabled: false,
  gcpProjectId: null,
  accounts: [
    {
      id: "sim-google-work",
      email: "maya@omniaura.ai",
      givenName: "Maya",
      familyName: "Rivera",
      nickname: "Work",
      isPrimary: true,
      connectedAt: SIMULATOR_TIMESTAMP,
    },
  ],
}
const SETTINGS_APPS_STORE_RESPONSE = {
  apps: [
    {
      appId: "launch-notes",
      name: "Launch Notes",
      tagline: "Keep launch decisions close",
      description: "A simulator app for Apps-tab stability checks.",
      iconUrl: "",
      approvedAt: SIMULATOR_TIMESTAMP,
    },
    {
      appId: "research-briefs",
      name: "Research Briefs",
      tagline: "Summarize customer research",
      description: "A second simulator app for cross-app controls.",
      iconUrl: "",
      approvedAt: SIMULATOR_TIMESTAMP,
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

async function openSettingsAdmin(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("admin"))
  await page.getByText("Feature flags").waitFor({
    state: "visible",
    timeout: 30_000,
  })
  await page.locator(".settings-surface-scroll").waitFor({
    state: "visible",
    timeout: 30_000,
  })
}

async function runSettingsAdminStability(page: Page) {
  await openSettingsAdmin(page)

  const panel = page.locator(".settings-surface-scroll")
  const rolloutInput = panel.locator('input[type="number"]').nth(10)
  await rolloutInput.waitFor({ state: "visible", timeout: 30_000 })

  await rolloutInput.scrollIntoViewIfNeeded()
  await panel.evaluate((element) => {
    element.dispatchEvent(new Event("scroll", { bubbles: true }))
  })
  await rolloutInput.fill("37")
  await rolloutInput.focus()
  const beforeTop = await panel.evaluate((element) => element.scrollTop)
  await page.evaluate(() => window.__dittoSimulator!.refetchAdminFeatureFlags())
  await page.waitForTimeout(900)

  const afterTop = await panel.evaluate((element) => element.scrollTop)
  const value = await rolloutInput.inputValue()
  const activeElementStable = await rolloutInput.evaluate(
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
    throw new Error("focused feature flag input lost focus during refetch")
  }
  if (value !== "37") {
    throw new Error(`feature flag draft value changed to ${value}`)
  }

  return {
    beforeTop,
    afterTop,
    scrollDelta: delta,
    mainContentRemovals: snapshot.mainContentRemovals,
  }
}

async function runSettingsAppsStability(page: Page) {
  await page.evaluate(
    ({ googleStatus, storeApps }) => {
      window.__dittoSimulator!.setEndpointOverride("/google/status", {
        status: 200,
        method: "GET",
        body: googleStatus,
        delayMs: 600,
      })
      window.__dittoSimulator!.setEndpointOverride("/api/v5/apps", {
        status: 200,
        method: "GET",
        body: storeApps,
        delayMs: 600,
      })
      window.__dittoSimulator!.setEndpointOverride("/api/v5/app-grants", {
        status: 200,
        method: "GET",
        body: { grants: [], pending: [], apps: [] },
        delayMs: 600,
      })
      window.__dittoSimulator!.setEndpointOverride("/api/v5/cross-app-grants", {
        status: 200,
        method: "GET",
        body: { grants: [] },
        delayMs: 600,
      })
    },
    {
      googleStatus: SETTINGS_APPS_GOOGLE_STATUS_RESPONSE,
      storeApps: SETTINGS_APPS_STORE_RESPONSE,
    }
  )

  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("apps"))
  await page.getByText("App data sharing").waitFor({
    state: "visible",
    timeout: 30_000,
  })

  const panel = page.locator(".settings-surface-scroll")
  const nicknameInput = page.getByLabel("Nickname for maya@omniaura.ai")
  await nicknameInput.waitFor({ state: "visible", timeout: 30_000 })
  await nicknameInput.scrollIntoViewIfNeeded()
  await panel.evaluate((element) => {
    element.dispatchEvent(new Event("scroll", { bubbles: true }))
  })
  await nicknameInput.fill("Work notes")
  await nicknameInput.focus()
  await page.evaluate(() => {
    const events: Array<Record<string, unknown>> = []
    let nicknameInputRemovals = 0
    const describe = (target: EventTarget | null) =>
      target instanceof HTMLElement
        ? {
            tag: target.tagName,
            id: target.id,
            className: target.className,
            ariaLabel: target.getAttribute("aria-label"),
            isConnected: target.isConnected,
          }
        : null
    const record = (event: FocusEvent) => {
      events.push({
        type: event.type,
        target: describe(event.target),
        relatedTarget: describe(event.relatedTarget),
        activeElement: describe(document.activeElement),
      })
    }
    document.addEventListener("focusin", record, true)
    document.addEventListener("focusout", record, true)
    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.removedNodes) {
          if (
            node.nodeType === Node.ELEMENT_NODE &&
            ((node as Element).getAttribute?.("aria-label") ===
              "Nickname for maya@omniaura.ai" ||
              !!(node as Element).querySelector?.(
                'input[aria-label="Nickname for maya@omniaura.ai"]'
              ))
          ) {
            nicknameInputRemovals += 1
          }
        }
      }
    }).observe(document.getElementById("root")!, {
      childList: true,
      subtree: true,
    })
    ;(
      window as typeof window & { __settingsAppsFocusEvents?: unknown }
    ).__settingsAppsFocusEvents = events
    ;(
      window as typeof window & {
        __settingsAppsNicknameInputRemovals?: () => number
      }
    ).__settingsAppsNicknameInputRemovals = () => nicknameInputRemovals
  })
  await page.evaluate(() => {
    window.__dittoStabilityProbe!.resetFocusCount()
    window.__dittoStabilityProbe!.resetComposerMutationCount()
    window.__dittoStabilityProbe!.resetMainContentRemovalCount()
  })

  const beforeTop = await panel.evaluate((element) => element.scrollTop)

  await page.evaluate(
    ({ googleStatus, storeApps }) => {
      window.__dittoSimulator!.setEndpointOverride("/google/status", {
        status: 200,
        method: "GET",
        body: googleStatus,
        delayMs: 700,
        times: 1,
      })
      window.__dittoSimulator!.setEndpointOverride("/api/v5/apps", {
        status: 200,
        method: "GET",
        body: storeApps,
        delayMs: 700,
        times: 1,
      })
      window.__dittoSimulator!.setEndpointOverride("/api/v5/app-grants", {
        status: 200,
        method: "GET",
        body: { grants: [], pending: [], apps: [] },
        delayMs: 700,
        times: 1,
      })
      window.__dittoSimulator!.setEndpointOverride("/api/v5/cross-app-grants", {
        status: 200,
        method: "GET",
        body: { grants: [] },
        delayMs: 700,
        times: 1,
      })
    },
    {
      googleStatus: SETTINGS_APPS_GOOGLE_STATUS_RESPONSE,
      storeApps: SETTINGS_APPS_STORE_RESPONSE,
    }
  )
  await page.evaluate(() => window.__dittoSimulator!.refetchSettingsApps())
  await page.waitForTimeout(900)

  const afterTop = await panel.evaluate((element) => element.scrollTop)
  const value = await nicknameInput.inputValue()
  const activeElementStable = await nicknameInput.evaluate(
    (element) => document.activeElement === element
  )
  const activeElement = await page.evaluate(() =>
    document.activeElement instanceof HTMLElement
      ? {
          tag: document.activeElement.tagName,
          id: document.activeElement.id,
          className: document.activeElement.className,
          ariaLabel: document.activeElement.getAttribute("aria-label"),
          text: document.activeElement.textContent?.slice(0, 80) ?? "",
        }
      : null
  )
  const focusEvents = await page.evaluate(
    () =>
      (window as typeof window & { __settingsAppsFocusEvents?: unknown })
        .__settingsAppsFocusEvents ?? []
  )
  const nicknameInputRemovals = await page.evaluate(
    () =>
      (
        window as typeof window & {
          __settingsAppsNicknameInputRemovals?: () => number
        }
      ).__settingsAppsNicknameInputRemovals?.() ?? 0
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
      `settings apps scroll moved ${delta.toFixed(1)}px (${beforeTop.toFixed(1)} -> ${afterTop.toFixed(1)})`
    )
  }
  if (!activeElementStable) {
    throw new Error(
      `focused Google account nickname input lost focus; activeElement=${JSON.stringify(activeElement)}; value=${JSON.stringify(value)}; nicknameInputRemovals=${nicknameInputRemovals}; focusEvents=${JSON.stringify(focusEvents)}`
    )
  }
  if (value !== "Work notes") {
    throw new Error(`Google account nickname draft changed to ${value}`)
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

async function runScenario(
  page: Page,
  id: string,
  fn: () => Promise<Record<string, unknown> | void>
): Promise<ScenarioResult> {
  const started = Date.now()
  try {
    await waitForSimulator(page)
    await installStabilityProbe(page)
    const metrics = (await fn()) ?? {}
    return { id, pass: true, durationMs: Date.now() - started, metrics }
  } catch (error) {
    return {
      id,
      pass: false,
      durationMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on("console", (message) => {
    if (message.type() === "error") console.error(message.text())
  })
  page.on("pageerror", (error) => console.error(`page error ${error.message}`))

  const scenarios: Array<{
    id: string
    run: () => Promise<Record<string, unknown> | void>
  }> = [
    {
      id: "settings-admin-refetch-preserves-shell-scroll-focus",
      run: () => runSettingsAdminStability(page),
    },
    {
      id: "settings-apps-refetch-preserves-shell-scroll-focus",
      run: () => runSettingsAppsStability(page),
    },
    {
      id: "composer-window-focus-does-not-double-refocus",
      run: () => runComposerRefocusStability(page),
    },
    {
      id: "new-chat-settings-return-keeps-composer-focus-stable",
      run: () => runNewChatSettingsReturnFocusStability(page),
    },
    {
      id: "new-chat-company-graph-refresh-keeps-home-layout",
      run: () => runNewChatCompanyGraphRefreshLayoutStability(page),
    },
  ].filter((scenario) => selected(scenario.id))

  if (scenarios.length === 0) {
    throw new Error(
      `No matching scenarios for STABILITY_HARNESS_SCENARIOS=${process.env.STABILITY_HARNESS_SCENARIOS}`
    )
  }

  const results: ScenarioResult[] = []
  for (const scenario of scenarios) {
    results.push(await runScenario(page, scenario.id, scenario.run))
  }

  await page.close().catch(() => undefined)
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
