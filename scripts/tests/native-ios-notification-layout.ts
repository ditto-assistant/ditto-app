#!/usr/bin/env bun
/** WebKit geometry regression with shipped CSS and the alert's DOM structure.
 * Does not emulate Apple's physical cutout; hardware QA remains required.
 * NOTIFICATION_BASELINE=1 runs against HEAD's CSS to reproduce the overflow.
 */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import { webkit } from "playwright"

const path = "src/components/v2/v2.css"
const css = (
  process.env.NOTIFICATION_BASELINE
    ? execFileSync("git", ["show", `HEAD:${path}`], { encoding: "utf8" })
    : await readFile(path, "utf8")
).replace(/@import\s+[^;]+;/g, "")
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
