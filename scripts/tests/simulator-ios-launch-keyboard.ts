#!/usr/bin/env bun
/** Run against `bun run simulator --host 127.0.0.1 --port 3001`.
 * Exercises real composer focus and CSS in WebKit. The native bridge, device
 * safe area and visual viewport are simulated; UIKit animation still needs QA.
 */
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { devices, type Page, webkit } from "playwright"

const composerSelector = ".composer-message-box-row textarea"
const simulatorURL = new URL(
  process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
)
type StartupProbe = {
  CapacitorCustomPlatform: { name: string }
  composerFocusCalls: number
  keyboardViewportHeight: number
  focusedComposer: HTMLTextAreaElement | null
  focusedMain: Element | null
  startupRemovals: string[]
  startupFocusLosses: number
  startupRequests: Array<{ path: string; done: boolean }>
  startupRestoredQueries: number
  startupPersistedQueries: number
}

// Delay the simulator's real query responses, preserving their normal data and
// persistence behavior. A cached reload used to focus the composer and then
// detach it as these responses settled. Hiding the input until startup ended
// masked that failure instead of exercising it.
async function delayStartupQueries(page: Page) {
  await page.route("**/src/simulator/mockFetchDittoAPI.ts*", async (route) => {
    const response = await route.fetch()
    const source = await response.text()
    const anchor = "const requestPath = requestPathFor(url);"
    assert.ok(source.includes(anchor), "simulator query delay anchor exists")
    await route.fulfill({
      response,
      body: source.replace(
        anchor,
        `${anchor}
        const startupRequest = { path: requestPath, done: false };
        window.startupRequests.push(startupRequest);
        await new Promise(resolve => setTimeout(resolve,
          requestPath.includes("knowledge-graphs") ? 1200 :
          requestPath.includes("terms-of-service") ? 800 :
          requestPath.includes("tos-status") ? 2000 : 400));
        startupRequest.done = true;`
      ),
    })
  })
}

async function assertStartupStable(page: Page, phase: string) {
  await page.waitForFunction(() => {
    const probe = window as unknown as StartupProbe
    return (
      probe.startupRequests.length > 0 &&
      probe.startupRequests.every((request) => request.done)
    )
  })
  // Query success can expose another lazy surface/query. Cover those follow-on
  // effects and persisted cache writes before declaring the launch settled.
  await page.waitForTimeout(2500)
  const state = await page.evaluate((selector) => {
    const probe = window as unknown as StartupProbe
    const textarea = document.querySelector(selector)
    return {
      focusCalls: probe.composerFocusCalls,
      focused: document.activeElement === textarea,
      sameComposer: textarea === probe.focusedComposer,
      sameMain:
        probe.focusedMain !== null &&
        document.querySelector("#main-content") === probe.focusedMain,
      removals: probe.startupRemovals,
      focusLosses: probe.startupFocusLosses,
      requests: probe.startupRequests,
      restoredQueries: probe.startupRestoredQueries,
    }
  }, composerSelector)
  assert.ok(
    state.requests.every((request) => request.done),
    `${phase}: queries settled`
  )
  assert.equal(state.focusCalls, 1, `${phase}: exactly one launch focus call`)
  assert.equal(state.focused, true, `${phase}: keyboard focus survives startup`)
  assert.equal(
    state.sameComposer,
    true,
    `${phase}: composer identity survives startup`
  )
  assert.equal(
    state.sameMain,
    true,
    `${phase}: main-content identity survives startup`
  )
  assert.deepEqual(
    state.removals,
    [],
    `${phase}: focused composer and main stay attached`
  )
  assert.equal(state.focusLosses, 0, `${phase}: no startup focus loss`)
  if (phase.endsWith("cached")) {
    assert.ok(
      state.restoredQueries > 0,
      `${phase}: real persisted queries restored`
    )
  }
}

const css = (await readFile("src/components/shell/app.css", "utf8"))
  .replace(/@import\s+[^;]+;/g, "")
  // Desktop WebKit has no home indicator. Retain a real phone's inset even
  // with the keyboard up, to catch accidental reliance on env() becoming zero.
  .replace(/env\(safe-area-inset-bottom(?:,\s*0px)?\)/g, "34px")

const browser = await webkit.launch({ headless: true })
try {
  for (const width of [390, 414, 768, 1024, 1366]) {
    for (const theme of ["light", "dark"]) {
      const page = await browser.newPage({
        ...devices["iPhone 13"],
        viewport: { width, height: 844 },
      })
      // Editor saves must not reset the probe midway through a launch. Keep
      // Vite's token-authenticated HMR socket local to this test; application
      // sockets and all query responses retain their normal behavior.
      await page.routeWebSocket(
        (url) =>
          url.host === simulatorURL.host && url.searchParams.has("token"),
        () => {}
      )
      await page.addInitScript(
        ({ theme, composerSelector }) => {
          const testWindow = window as unknown as StartupProbe
          testWindow.CapacitorCustomPlatform = { name: "ios" }
          testWindow.composerFocusCalls = 0
          testWindow.keyboardViewportHeight = 844
          testWindow.focusedComposer = null
          testWindow.focusedMain = null
          testWindow.startupRemovals = []
          testWindow.startupFocusLosses = 0
          testWindow.startupRequests = []
          testWindow.startupRestoredQueries = 0
          testWindow.startupPersistedQueries = 0
          const persistedQueryCount = (value: unknown): number => {
            if (typeof value !== "string") return 0
            try {
              const cache = JSON.parse(value) as {
                clientState?: { queries?: unknown[] }
              }
              return cache.clientState?.queries?.length ?? 0
            } catch {
              return 0
            }
          }
          const originalGet = IDBObjectStore.prototype.get
          IDBObjectStore.prototype.get = function (key) {
            const request = originalGet.call(this, key)
            if (this.name === "query-cache") {
              request.addEventListener("success", () => {
                testWindow.startupRestoredQueries = persistedQueryCount(
                  request.result
                )
              })
            }
            return request
          }
          const originalPut = IDBObjectStore.prototype.put
          IDBObjectStore.prototype.put = function (value, key) {
            const request = originalPut.call(this, value, key)
            if (this.name === "query-cache") {
              request.addEventListener("success", () => {
                testWindow.startupPersistedQueries = persistedQueryCount(value)
              })
            }
            return request
          }
          const originalFocus = HTMLTextAreaElement.prototype.focus
          HTMLTextAreaElement.prototype.focus = function (options) {
            if (this.matches(composerSelector)) {
              testWindow.composerFocusCalls++
              testWindow.focusedComposer ??= this
              testWindow.focusedMain ??= document.querySelector("#main-content")
            }
            originalFocus.call(this, options)
          }
          window.addEventListener("focusout", (event) => {
            if (event.target === testWindow.focusedComposer) {
              testWindow.startupFocusLosses++
            }
          })
          new MutationObserver((records) => {
            for (const record of records) {
              for (const removed of record.removedNodes) {
                for (const [label, target] of [
                  ["composer", testWindow.focusedComposer],
                  ["main-content", testWindow.focusedMain],
                ] as const) {
                  if (
                    target &&
                    (removed === target || removed.contains(target))
                  ) {
                    testWindow.startupRemovals.push(label)
                  }
                }
              }
            }
          }).observe(document, { childList: true, subtree: true })
          Object.defineProperty(window.visualViewport, "height", {
            get: () => testWindow.keyboardViewportHeight,
          })
          localStorage.setItem("ditto-ui-theme", theme)
        },
        { theme, composerSelector }
      )
      // Simulate the device inset before platform detection caches it. The
      // CSS substitution below covers stylesheet env(), while wide iPads use
      // the composer's measured platform inset because the footer is contents.
      await page.route("**/src/lib/platform.ts*", async (route) => {
        const response = await route.fetch()
        const source = await response.text()
        const anchor =
          'testEl.style.paddingBottom = "env(safe-area-inset-bottom)";'
        assert.ok(source.includes(anchor), "platform safe-area probe exists")
        await route.fulfill({
          response,
          body: source.replace(anchor, 'testEl.style.paddingBottom = "34px";'),
        })
      })
      await delayStartupQueries(page)
      await page.goto(simulatorURL.href)
      const textarea = page.locator(composerSelector)
      await textarea.waitFor({ state: "visible" })
      await page.waitForFunction(() =>
        document.activeElement?.matches(".composer-message-box-row textarea")
      )
      await assertStartupStable(page, `${width}px ${theme} cold`)
      // Preserve the browser's actual persisted TanStack cache across reload.
      // Empty-cache launch alone did not reproduce the reported focus loss.
      await page.waitForFunction(
        () => (window as unknown as StartupProbe).startupPersistedQueries > 0
      )
      await page.reload()
      await textarea.waitFor({ state: "visible" })
      await page.waitForFunction(() =>
        document.activeElement?.matches(".composer-message-box-row textarea")
      )
      await assertStartupStable(page, `${width}px ${theme} cached`)
      await page.addStyleTag({ content: css })
      const footer = page.locator(".mobile-command-region")
      const mobileFooter = width < 1024
      const insetOwner = mobileFooter
        ? footer
        : page.locator(".composer-form-body").locator("..")
      assert.equal(
        await footer.evaluate((node) => getComputedStyle(node).display),
        mobileFooter ? "grid" : "contents"
      )
      assert.equal(
        await insetOwner.evaluate(
          (node) => getComputedStyle(node).paddingBottom
        ),
        "34px",
        "closed keyboard keeps the home-indicator inset"
      )
      await page.evaluate(() => {
        ;(
          window as unknown as { keyboardViewportHeight: number }
        ).keyboardViewportHeight = 520
        window.visualViewport!.dispatchEvent(new Event("resize"))
      })
      await page.waitForFunction(() =>
        document.body.classList.contains("ios-keyboard-open")
      )
      assert.equal(
        await insetOwner.evaluate(
          (node) => getComputedStyle(node).paddingBottom
        ),
        mobileFooter ? "12px" : "34px",
        "open keyboard replaces the device inset with control clearance"
      )
      const innerPadding = await page
        .locator(".composer-form-body")
        .evaluate((node) => getComputedStyle(node.parentElement!).paddingBottom)
      assert.equal(
        innerPadding,
        mobileFooter ? "0px" : "34px",
        "only the active spacing owner adds the device inset"
      )
      // Let the old startup recovery window expire while the keyboard is open.
      await page.waitForTimeout(1700)
      assert.equal(
        await page.evaluate(
          () =>
            (window as unknown as { composerFocusCalls: number })
              .composerFocusCalls
        ),
        1,
        "launch must issue one focus call"
      )
      await textarea.evaluate((node) => node.blur())
      await page.evaluate(() => {
        ;(
          window as unknown as { keyboardViewportHeight: number }
        ).keyboardViewportHeight = 844
        window.visualViewport!.dispatchEvent(new Event("resize"))
        window.dispatchEvent(new Event("pageshow"))
        window.dispatchEvent(new Event("focus"))
      })
      await page.waitForFunction(
        () => !document.body.classList.contains("ios-keyboard-open")
      )
      assert.equal(
        await insetOwner.evaluate(
          (node) => getComputedStyle(node).paddingBottom
        ),
        "34px",
        "dismissal restores safe-area clearance"
      )
      await page.waitForTimeout(1100)
      assert.equal(
        await page.evaluate(
          () =>
            (window as unknown as { composerFocusCalls: number })
              .composerFocusCalls
        ),
        1,
        "returning to the app must not reopen a dismissed keyboard"
      )
      console.log(
        `PASS WebKit ${width}px ${theme}: delayed cold/cached launch, stable focus and DOM, spacing, dismissal`
      )
      await page.close()
    }
  }
} finally {
  await browser.close()
}
