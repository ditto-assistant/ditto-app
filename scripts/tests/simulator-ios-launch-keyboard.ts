#!/usr/bin/env bun
/** Run against `bun run simulator --host 127.0.0.1 --port 3001`.
 * Exercises real composer focus and CSS in WebKit. The native bridge, device
 * safe area and visual viewport are simulated; UIKit animation still needs QA.
 */
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { devices, webkit } from "playwright"

const css = (await readFile("src/components/v2/v2.css", "utf8"))
  .replace(/@import\s+[^;]+;/g, "")
  // Desktop WebKit has no home indicator. Retain a real phone's inset even
  // with the keyboard up, to catch accidental reliance on env() becoming zero.
  .replace(/env\(safe-area-inset-bottom(?:,\s*0px)?\)/g, "34px")

const browser = await webkit.launch({ headless: true })
try {
  for (const width of [390, 414, 768]) {
    for (const theme of ["light", "dark"]) {
      const page = await browser.newPage({
        ...devices["iPhone 13"],
        viewport: { width, height: 844 },
      })
      await page.addInitScript(
        ({ theme, slowStartup }) => {
          const testWindow = window as unknown as {
            CapacitorCustomPlatform: { name: string }
            composerFocusCalls: number
            keyboardViewportHeight: number
          }
          testWindow.CapacitorCustomPlatform = { name: "ios" }
          testWindow.composerFocusCalls = 0
          testWindow.keyboardViewportHeight = 844
          const originalFocus = HTMLTextAreaElement.prototype.focus
          HTMLTextAreaElement.prototype.focus = function (options) {
            testWindow.composerFocusCalls++
            originalFocus.call(this, options)
          }
          Object.defineProperty(window.visualViewport, "height", {
            get: () => testWindow.keyboardViewportHeight,
          })
          localStorage.setItem("ditto-ui-theme", theme)
          if (slowStartup) {
            // Reproduce a real native cold shell that cannot expose the composer
            // within the old 1.5-second launch-request deadline.
            const observer = new MutationObserver(() => {
              const textarea = document.querySelector<HTMLTextAreaElement>(
                ".composer-message-box-row textarea"
              )
              if (!textarea) return
              observer.disconnect()
              textarea.hidden = true
              setTimeout(() => {
                textarea.hidden = false
              }, 2500)
            })
            observer.observe(document, { childList: true, subtree: true })
          }
        },
        { theme, slowStartup: width === 390 }
      )
      await page.goto(process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001")
      const textarea = page.locator(".composer-message-box-row textarea")
      await textarea.waitFor({ state: "visible" })
      await page.waitForFunction(() =>
        document.activeElement?.matches(".composer-message-box-row textarea")
      )
      await page.addStyleTag({ content: css })
      const footer = page.locator(".v2-mobile-command-region")
      assert.equal(
        await footer.evaluate((node) => getComputedStyle(node).paddingBottom),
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
        await footer.evaluate((node) => getComputedStyle(node).paddingBottom),
        "12px",
        "open keyboard replaces the device inset with control clearance"
      )
      const innerPadding = await page
        .locator(".composer-form-body")
        .evaluate((node) => getComputedStyle(node.parentElement!).paddingBottom)
      assert.equal(innerPadding, "0px", "composer must not add another inset")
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
        await footer.evaluate((node) => getComputedStyle(node).paddingBottom),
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
        `PASS WebKit ${width}px ${theme}: ${width === 390 ? "slow" : "normal"} launch, spacing, dismissal`
      )
      await page.close()
    }
  }
} finally {
  await browser.close()
}
