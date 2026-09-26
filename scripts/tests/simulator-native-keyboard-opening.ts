#!/usr/bin/env bun
/** Real shell + native geometry signals. Native timing is covered separately
 * by KeyboardOpeningTest and the iOS simulator opening probe. */
import assert from "node:assert/strict"
import { chromium, devices, webkit } from "playwright"

const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
const selector = ".composer-message-box-row textarea"
for (const platform of ["android", "ios"] as const) {
  const browser = await (platform === "ios" ? webkit : chromium).launch()
  try {
    for (const mode of ["empty", "bottom", "reader"] as const) {
      const page = await browser.newPage({
        ...devices[platform === "ios" ? "iPhone 13" : "Pixel 7"],
        viewport: { width: 390, height: 844 },
      })
      await page.addInitScript((platform) => {
        Object.assign(window, {
          CapacitorCustomPlatform: { name: platform },
          keyboardProbeHeight: 844,
        })
        Object.defineProperty(window.visualViewport, "height", {
          configurable: true,
          get: () =>
            (window as unknown as { keyboardProbeHeight: number })
              .keyboardProbeHeight,
        })
      }, platform)
      await page.goto(url)
      await page.locator(selector).waitFor()
      await page.waitForFunction(() => !!window.__dittoSimulator)
      if (mode !== "empty") {
        await page.evaluate(() =>
          window.__dittoSimulator!.openThread("sim-history-long")
        )
        await page
          .locator('[data-message-id="sim-long-40"]')
          .waitFor({ state: "attached" })
      }
      await page.waitForTimeout(3000)
      await page.locator(selector).focus()
      await page.waitForTimeout(400)
      await page.evaluate((mode) => {
        const feed = document.querySelector<HTMLElement>(
          ".messages-scroll-view"
        )!
        feed.scrollTop =
          (feed.scrollHeight - feed.clientHeight) *
          (mode === "reader" ? 0.45 : 1)
        feed.dispatchEvent(new Event("scroll"))
      }, mode)
      await page.waitForTimeout(100)
      const initial = await page.evaluate(() => {
        const feed = document.querySelector<HTMLElement>(
          ".messages-scroll-view"
        )!
        const anchor = Array.from(
          feed.querySelectorAll<HTMLElement>(".message-pair[data-message-id]")
        ).find(
          (row) =>
            row.getBoundingClientRect().bottom >
            feed.getBoundingClientRect().top
        )
        return {
          id: anchor?.dataset.messageId,
          offset: anchor
            ? anchor.getBoundingClientRect().top -
              feed.getBoundingClientRect().top
            : 0,
        }
      })
      for (const height of [844, 828, 796, 748, 684, 620, 572, 540, 516, 508]) {
        // Android's native window shrinks, then visualViewport briefly removes
        // the IME again. iOS reports the final viewport before UIKit has moved
        // there, so the native opening height owns geometry until completion.
        await page.evaluate(
          ({ platform, height }) => {
            Object.assign(window, {
              keyboardProbeHeight:
                platform === "ios"
                  ? 508
                  : Math.max(150, height - (844 - height)),
            })
            if (platform === "ios")
              document.documentElement.style.setProperty(
                "--ios-keyboard-opening-height",
                `${height}px`
              )
            window.visualViewport!.dispatchEvent(new Event("resize"))
          },
          { platform, height }
        )
        if (platform === "android")
          await page.setViewportSize({ width: 390, height })
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => setTimeout(resolve, 0))
            )
        )
        const frame = await page.evaluate(
          ({ selector, initial }) => {
            const footer = document
              .querySelector(".v2-mobile-command-region")!
              .getBoundingClientRect()
            const feed = document.querySelector<HTMLElement>(
              ".messages-scroll-view"
            )!
            const anchor = initial.id
              ? feed.querySelector<HTMLElement>(
                  `[data-message-id="${initial.id}"]`
                )
              : null
            return {
              bottom: footer.bottom,
              focused:
                document.activeElement === document.querySelector(selector),
              bottomGap: feed.scrollHeight - feed.clientHeight - feed.scrollTop,
              anchorOffset: anchor
                ? anchor.getBoundingClientRect().top -
                  feed.getBoundingClientRect().top
                : 0,
            }
          },
          { selector, initial }
        )
        assert.ok(
          Math.abs(frame.bottom - height) <= 1,
          `${platform}/${mode}: composer ${frame.bottom} must follow native keyboard ${height}`
        )
        assert.ok(frame.focused, `${platform}/${mode}: focus survives`)
        if (mode === "bottom")
          assert.ok(
            Math.abs(frame.bottomGap) <= 3,
            `${platform}: latest message follows composer; gap ${frame.bottomGap}`
          )
        if (mode === "reader")
          assert.ok(
            Math.abs(frame.anchorOffset - initial.offset) <= 3,
            `${platform}: reading anchor survives`
          )
      }
      // Hand geometry back to the settled visual viewport without a jump.
      await page.evaluate(() => {
        Object.assign(window, { keyboardProbeHeight: 508 })
        window.visualViewport!.dispatchEvent(new Event("resize"))
        document.documentElement.style.removeProperty(
          "--ios-keyboard-opening-height"
        )
      })
      assert.ok(
        Math.abs(
          (await page
            .locator(".v2-mobile-command-region")
            .evaluate((el) => el.getBoundingClientRect().bottom)) - 508
        ) <= 1
      )
      console.log(
        `${platform}/${mode}: native opening geometry and reading intent PASS`
      )
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
