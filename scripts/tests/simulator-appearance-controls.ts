#!/usr/bin/env bun
/** Real Appearance UI + WebKit layout. Run with the app simulator on port 3001.
 * Native CSS is enabled; this does not exercise the Capacitor bridge or hardware.
 */
import assert from "node:assert/strict"
import { mkdir } from "node:fs/promises"
import { webkit } from "playwright"

const baseURL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
const output = process.env.APPEARANCE_QA_OUTPUT ?? "/tmp/ditto-appearance-qa"
await mkdir(output, { recursive: true })
const browser = await webkit.launch({ headless: true })
try {
  for (const theme of ["signal-light", "dark"]) {
    const page = await browser.newPage({
      viewport: { width: 393, height: 852 },
      hasTouch: true,
    })
    try {
      await page.addInitScript((theme) => {
        localStorage.setItem("ditto-ui-theme", theme)
      }, theme)
      await page.goto(baseURL, { waitUntil: "domcontentloaded" })
      await page.waitForFunction(() => !!window.__dittoSimulator)
      await page.evaluate(() => {
        document.body.classList.add("platform-native", "platform-ios")
        window.__dittoSimulator!.openSettingsTab("preferences")
      })
      await page.addStyleTag({
        content: "[data-solid-pulse] { display: none !important; }",
      })
      const slider = page.getByRole("slider", {
        name: "Text size",
        exact: true,
      })
      await slider.waitFor({ state: "attached" })
      await page.evaluate(() => document.fonts.ready)
      const gap = await page.evaluate(() => {
        const intro = document.querySelector(".v2-personalization-intro")!
        const copy = intro.querySelector("div > p")!.getBoundingClientRect()
        const separator = intro.nextElementSibling!.getBoundingClientRect()
        return separator.top - copy.bottom
      })
      assert(gap <= 20, `Intro gap must be compact, got ${gap}px`)
      await page.screenshot({ path: `${output}/${theme}-intro.png` })
      const motion = page.getByRole("switch", { name: "Interface motion" })
      await motion.scrollIntoViewIfNeeded()
      for (const checked of [true, false]) {
        assert.equal(await motion.getAttribute("aria-checked"), String(checked))
        const shape = await motion.evaluate((node) => {
          const rect = node.getBoundingClientRect()
          const track = getComputedStyle(node, "::before")
          return {
            width: parseFloat(track.width),
            height: parseFloat(track.height),
            radius: parseFloat(track.borderRadius),
            hitHeight: rect.height,
            background: getComputedStyle(node).backgroundColor,
          }
        })
        assert(
          shape.width > shape.height * 1.5,
          `Switch track must be oval: ${JSON.stringify(shape)}`
        )
        assert(shape.radius >= shape.height / 2 && shape.hitHeight >= 44)
        assert.equal(
          shape.background,
          "rgba(0, 0, 0, 0)",
          "Only the oval track is painted"
        )
        await page.screenshot({
          path: `${output}/${theme}-motion-${checked}.png`,
        })
        await motion.click()
      }
      await slider.scrollIntoViewIfNeeded()
      await page.waitForTimeout(250)
      const original = (await slider.boundingBox())!
      const centerY = original.y + original.height / 2
      // Grab the 100% thumb, then sweep both extremes using real range input.
      await page.mouse.move(
        original.x + 12 + (original.width - 24) * (0.15 / 1.15),
        centerY
      )
      await page.mouse.down()
      let maxDrift = 0
      for (const fraction of [0.35, 0.6, 0.9, 1, 0.7, 0.25, 0, 0.15 / 1.15]) {
        await page.mouse.move(
          original.x + 12 + (original.width - 24) * fraction,
          centerY
        )
        await page.waitForTimeout(80)
        const current = (await slider.boundingBox())!
        const drift = Math.abs(current.y + current.height / 2 - centerY)
        maxDrift = Math.max(maxDrift, drift)
        assert(drift <= 2, `Range moved vertically during drag: ${drift}px`)
        assert(
          Math.abs(current.x - original.x) <= 2,
          "Range moved horizontally during drag"
        )
        assert(
          Math.abs(current.width - original.width) <= 2,
          "Range width changed during drag"
        )
        if (fraction === 1) {
          assert.equal(await slider.inputValue(), "2", "Drag must reach 200%")
          assert.equal(
            await page.locator("html").evaluate((n) => n.style.fontSize),
            "200%",
            "Font size previews during drag"
          )
          await page.screenshot({ path: `${output}/${theme}-200-percent.png` })
        }
        if (fraction === 0) assert.equal(await slider.inputValue(), "0.85")
      }
      // Release outside the range to verify the gesture cleans up.
      await page.mouse.move(original.x - 20, centerY + 60)
      await page.mouse.up()
      await page.waitForTimeout(600)
      assert(
        Math.abs((await slider.boundingBox())!.y - original.y) <= 2,
        "Release must retain the anchor"
      )
      // Keyboard has no pointerdown; it must still preserve the viewport anchor.
      await slider.focus()
      for (const key of ["End", "Home", "ArrowRight"]) {
        const before = (await slider.boundingBox())!
        await slider.press(key)
        await page.waitForTimeout(600)
        assert(
          Math.abs((await slider.boundingBox())!.y - before.y) <= 2,
          `${key} moved the range`
        )
      }
      assert.equal(await slider.inputValue(), "0.9")
      await page.screenshot({ path: `${output}/${theme}-slider.png` })
      assert.equal(
        await slider.evaluate((n) => n.style.width),
        "",
        "Gesture geometry is released"
      )
      assert.equal(
        await page
          .locator('.settings-surface-scroll[data-settings-tab="preferences"]')
          .evaluate((n) => n.style.overflowAnchor),
        "",
        "Browser anchoring is restored"
      )
      console.log(
        `${theme}: spacing, switch states, 85–200% drag, keyboard, release PASS; max drift ${maxDrift.toFixed(2)}px`
      )
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
