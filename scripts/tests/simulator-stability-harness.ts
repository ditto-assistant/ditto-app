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
  composerFocusCalls: number
}

declare global {
  interface Window {
    __dittoStabilityProbe?: {
      observer: MutationObserver
      resetFocusCount: () => void
      resetMainContentRemovalCount: () => void
      restoreFocus: () => void
      snapshot: () => StabilitySnapshot
    }
  }
}

const { version: APP_VERSION } = await import("../../package.json")

const SIMULATOR_URL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const SCENARIO_FILTER = new Set(
  (process.env.STABILITY_HARNESS_SCENARIOS ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
)

const selected = (id: string) =>
  SCENARIO_FILTER.size === 0 || SCENARIO_FILTER.has(id)

async function prepareSimulatorContext(page: Page) {
  await page.addInitScript((dismissedVersion: string) => {
    localStorage.setItem("ditto-simulator-email", "stability@omniaura.ai")
    localStorage.setItem(
      "whats-new-dismissed-versions",
      JSON.stringify([dismissedVersion])
    )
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
    let composerFocusCalls = 0
    const originalFocus = HTMLTextAreaElement.prototype.focus

    HTMLTextAreaElement.prototype.focus = function focusWithProbe(...args) {
      if (
        this.matches("textarea[placeholder='Message Ditto']") ||
        this.getAttribute("aria-label") === "Message Ditto"
      ) {
        composerFocusCalls += 1
      }
      return originalFocus.apply(this, args as Parameters<typeof originalFocus>)
    }

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.removedNodes) {
          if (
            node.nodeType === Node.ELEMENT_NODE &&
            ((node as Element).id === "main-content" ||
              !!(node as Element).querySelector?.("#main-content"))
          ) {
            mainContentRemovals += 1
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
      },
      resetMainContentRemovalCount: () => {
        mainContentRemovals = 0
      },
      restoreFocus: () => {
        HTMLTextAreaElement.prototype.focus = originalFocus
      },
      snapshot: () => ({
        mainContentRemovals,
        composerFocusCalls,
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
      `#main-content was removed ${snapshot.mainContentRemovals} time(s)`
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
      id: "composer-window-focus-does-not-double-refocus",
      run: () => runComposerRefocusStability(page),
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
