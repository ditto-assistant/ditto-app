#!/usr/bin/env bun
/** WebKit geometry regression with shipped CSS and the alert's DOM structure.
 * Does not emulate Apple's physical cutout; hardware QA remains required.
 * NOTIFICATION_BASELINE=1 uses the pinned pre-fix CSS to reproduce the overflow.
 * NOTIFICATION_BASELINE_REF=<git ref> checks any explicit historical revision.
 */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import { type Page, webkit } from "playwright"

const path = "src/components/v2/v2.css"
const baselineRef =
  process.env.NOTIFICATION_BASELINE_REF ||
  (process.env.NOTIFICATION_BASELINE
    ? "3379d69f4e74b5a9ada23388317f21308e879a0f"
    : undefined)
const css = (
  baselineRef
    ? execFileSync("git", ["show", `${baselineRef}:${path}`], {
        encoding: "utf8",
      })
    : await readFile(path, "utf8")
).replace(/@import\s+[^;]+;/g, "")

const settleLayout = async (page: Page) => {
  await page.evaluate(async () => {
    // Shipped reduced-motion CSS still gives every descendant a 1ms transition
    // (including width). Flush style, then await those real transitions before
    // comparing drawer states; otherwise an expanded alert can measure at its
    // preview width in the first sample and its final width in the second.
    void document.body.getBoundingClientRect()
    await Promise.all(
      document
        .getAnimations()
        .map((animation) => animation.finished.catch(() => {}))
    )
  })
}

const browser = await webkit.launch({ headless: true })
try {
  for (const width of [320, 390, 768]) {
    for (const physical of [false, true]) {
      const page = await browser.newPage({
        viewport: { width, height: 844 },
        hasTouch: true,
      })
      await page.emulateMedia({ reducedMotion: "reduce" })
      await page.setContent(`
        <style>* {box-sizing:border-box} body {margin:0} button {font:inherit}</style>
        <div class="v2-product-shell">
          <header class="v2-shell-header">
            <span>Menu</span><span>Main Memory</span>
            <div class="v2-card-indicator-anchor v2-island-anchor has-notification-control has-liquid-notification ${physical ? "is-physical" : "is-software"}">
              <button class="v2-card-indicator-toggle has-count">Bell 2</button>
              <section class="v2-island-notification" data-island-presentation="${physical ? "physical" : "software"}" data-island-phase="preview">
                <button class="v2-island-notification-preview"><span class="v2-island-mark">●</span><span class="v2-island-summary">Reply ready</span></button>
                ${physical ? "" : '<button class="v2-island-notification-close v2-island-notification-preview-close" aria-label="Dismiss notification">×</button>'}
              </section>
            </div>
          </header>
        </div>`)
      await page.addStyleTag({ content: css })
      for (const phase of ["preview", "expanded"]) {
        if (phase === "expanded") {
          await page.locator(".v2-island-notification").evaluate((node) => {
            node.setAttribute("data-island-phase", "expanded")
            node.innerHTML =
              '<div class="v2-island-notification-detail"><div class="v2-island-notification-heading"><span><strong>Ditto replied in another chat</strong></span><button class="v2-island-notification-close" aria-label="Dismiss notification">×</button></div><p>Your reply is ready. Open the conversation to read it.</p><button class="v2-island-notification-action">Open chat</button></div>'
          })
        }
        await settleLayout(page)
        const geometry = await page
          .locator(".v2-island-notification")
          .evaluate((node) => {
            const rect = node.getBoundingClientRect()
            const bell = document
              .querySelector(".v2-card-indicator-toggle")!
              .getBoundingClientRect()
            const close = node
              .querySelector(".v2-island-notification-close")
              ?.getBoundingClientRect()
            return {
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bellBottom: bell.bottom,
              bellRight: bell.right,
              close: close && {
                left: close.left,
                right: close.right,
                width: close.width,
                height: close.height,
              },
            }
          })
        assert(
          geometry.left >= 0 && geometry.right <= width,
          `${width} ${physical ? "physical" : "software"} ${phase} must fit: ${JSON.stringify(geometry)}`
        )
        if (physical) {
          assert.equal(
            geometry.right - geometry.left,
            phase === "expanded" ? Math.min(348, width - 28) : 176,
            "Physical alert reaches the requested phase width before comparison"
          )
          assert(
            Math.abs((geometry.left + geometry.right) / 2 - width / 2) < 1,
            "Physical island stays viewport-centered"
          )
        } else {
          assert(
            geometry.top >= geometry.bellBottom + 7,
            "Software alert must not connect to/overlap the bell"
          )
          assert(
            Math.abs(geometry.right - geometry.bellRight) < 1,
            "Software alert must align inward from the bell"
          )
          assert(
            geometry.close &&
              geometry.close.width >= 44 &&
              geometry.close.height >= 44 &&
              geometry.close.right <= width,
            "Dismiss is reachable and at least 44x44"
          )
        }
        // Opening the inbox changes the bell anchor to position:static. A
        // software banner must yield to that drawer instead of jumping to a
        // different containing block (and covering the inbox).
        await page.locator(".v2-island-anchor").evaluate((node) => {
          node.classList.add("has-notification-drawer")
        })
        await settleLayout(page)
        const drawerGeometry = await page
          .locator(".v2-island-notification")
          .evaluate((node) => {
            const rect = node.getBoundingClientRect()
            const bell = document
              .querySelector(".v2-card-indicator-toggle")!
              .getBoundingClientRect()
            return {
              top: rect.top,
              right: rect.right,
              bellBottom: bell.bottom,
              bellRight: bell.right,
            }
          })
        assert.equal(
          await page.locator(".v2-island-notification").isVisible(),
          physical,
          `Software banners yield to the open drawer; physical alerts remain visible: ${JSON.stringify(drawerGeometry)}`
        )
        if (physical) {
          assert.equal(drawerGeometry.top, geometry.top)
          assert.equal(drawerGeometry.right, geometry.right)
        }
        await page.locator(".v2-island-anchor").evaluate((node) => {
          node.classList.remove("has-notification-drawer")
        })
        await settleLayout(page)
        assert(
          await page.locator(".v2-island-notification").isVisible(),
          "Closing the drawer restores any unexpired banner"
        )
      }
      await page.close()
      console.log(
        `PASS ${width}px ${physical ? "physical" : "software"}: preview and expanded bounds`
      )
    }
  }
} finally {
  await browser.close()
}
