#!/usr/bin/env bun
/** Real Library -> document flow; replace only browser-provided env() values.
 * Desktop WebKit has no status bar, so it otherwise reports a zero safe area.
 */
import { strict as assert } from "node:assert"
import { chromium, webkit } from "playwright"
import { openReadySimulator } from "./simulator-mobile-ready"

const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
for (const scenario of [
  { name: "ios-notched", engine: webkit, width: 390, inset: 59 },
  { name: "ios-status-bar", engine: webkit, width: 414, inset: 20 },
  { name: "ios-tablet-inline", engine: webkit, width: 1280, inset: 24 },
  { name: "android", engine: chromium, width: 390, inset: 0 },
  { name: "desktop", engine: chromium, width: 1280, inset: 0 },
]) {
  const browser = await scenario.engine.launch({ headless: true })
  try {
    const page = await browser.newPage({
      viewport: { width: scenario.width, height: 844 },
      hasTouch: scenario.width < 768,
    })
    page.setDefaultTimeout(15_000)
    // Works with both built CSS and Vite's CSS-as-JS development responses.
    // Preserve the actual styles, specificity, and lazy document stylesheet.
    await page.route(/\.css(?:\?|$)/, async (route) => {
      const response = await route.fetch()
      await route.fulfill({
        response,
        body: (await response.text()).replace(
          /env\(safe-area-inset-top(?:,\s*0px)?\)/g,
          `${scenario.inset}px`
        ),
      })
    })
    await openReadySimulator(page, url)
    await page.evaluate(() => window.__dittoSimulator!.openFilesSurface())
    // Finish the Library's cold hydration before opening its transient menu.
    // Shell readiness is established before this lazy surface mounts.
    await page.locator(".v2-library").waitFor({ state: "visible" })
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
    await page.getByRole("button", { name: "New", exact: true }).click()
    await page.getByRole("menuitem", { name: "Document", exact: true }).click()
    const preview = page.locator(".v2-file-preview.is-document")
    await preview.waitFor()
    await preview.locator(".v2-doc-page").waitFor()

    if (scenario.width >= 768) {
      assert.equal(
        await preview.evaluate((el) => el.classList.contains("is-fullscreen")),
        false
      )
    } else {
      await page.locator(".v2-file-preview.is-fullscreen").waitFor()
    }
    const measure = () =>
      preview.evaluate((root) => {
        const bar = root.querySelector<HTMLElement>(".v2-preview-bar")!
        const controls = Array.from(
          bar.querySelectorAll<HTMLElement>("button, input")
        ).filter((el) => el.getBoundingClientRect().height > 0)
        return {
          rootTop: root.getBoundingClientRect().top,
          rootBottom: root.getBoundingClientRect().bottom,
          barTop: bar.getBoundingClientRect().top,
          controlTops: controls.map((el) => el.getBoundingClientRect().top),
          viewport: innerHeight,
        }
      })
    const check = async (phase: string) => {
      const layout = await measure()
      const fullscreen = scenario.width < 768
      if (fullscreen) {
        assert.equal(layout.rootTop, 0, `${phase}: preview covers viewport`)
        assert.ok(
          Math.abs(layout.rootBottom - layout.viewport) <= 1,
          `${phase}: safe area fits inside viewport`
        )
      }
      assert.equal(
        layout.barTop - layout.rootTop,
        fullscreen ? scenario.inset : 0,
        `${phase}: header clears status bar exactly once`
      )
      assert.ok(
        layout.controlTops.length >= 3,
        `${phase}: real header controls are present`
      )
      assert.ok(
        layout.controlTops.every((top) => top >= scenario.inset),
        `${phase}: all header controls clear status bar`
      )
    }
    await check(`${scenario.name} editing`)
    await preview
      .getByRole("button", { name: "Switch to reading mode", exact: true })
      .click()
    await check(`${scenario.name} viewing`)
    if (process.env.SAFE_AREA_SCREENSHOT_DIR) {
      await page.screenshot({
        path: `${process.env.SAFE_AREA_SCREENSHOT_DIR}/${scenario.name}.png`,
      })
    }
    console.log(
      `PASS ${scenario.name}: document header clears status bar in editing and viewing`
    )
  } finally {
    await browser.close()
  }
}
