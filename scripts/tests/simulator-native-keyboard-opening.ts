#!/usr/bin/env bun
/** Real shell + native geometry signals. Native timing is covered separately
 * by KeyboardMotionRenderingTest and the iOS simulator probe. */
import assert from "node:assert/strict"
import { type Browser, chromium, devices, webkit } from "playwright"

// page.evaluate and browser.close do not inherit Playwright action timeouts.
// A stalled renderer must fail this probe instead of consuming the CI job.
let activeBrowser: Browser | undefined
const deadline = setTimeout(() => {
  console.error("Native keyboard probe exceeded its 180 second deadline")
  setTimeout(() => process.exit(1), 5000)
  void activeBrowser?.close().finally(() => process.exit(1))
}, 180_000)
deadline.unref()

const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
const selector = ".composer-message-box-row textarea"
for (const platform of ["android", "ios"] as const) {
  if (
    process.env.KEYBOARD_HARNESS_PLATFORM &&
    process.env.KEYBOARD_HARNESS_PLATFORM !== platform
  )
    continue
  const browser = await (platform === "ios" ? webkit : chromium).launch()
  activeBrowser = browser
  try {
    for (const mode of ["empty", "bottom", "reader"] as const) {
      const page = await browser.newPage({
        ...devices[platform === "ios" ? "iPhone 13" : "Pixel 7"],
        viewport: { width: 390, height: 844 },
      })
      await page.routeWebSocket(
        (socket) =>
          socket.host === new URL(url).host && socket.searchParams.has("token"),
        () => {}
      )
      await page.addInitScript((platform) => {
        Object.assign(window, {
          CapacitorCustomPlatform: { name: platform },
          keyboardProbeHeight: 844,
        })
        if (platform === "ios") {
          // The native controller publishes its closed geometry before focus.
          window.__dittoKeyboardMotion = {
            width: 390,
            height: 844,
            heights: [844],
            duration: 0,
            startedAt: Date.now(),
          }
        }
        Object.defineProperty(window.visualViewport, "height", {
          configurable: true,
          get: () =>
            (window as unknown as { keyboardProbeHeight: number })
              .keyboardProbeHeight,
        })
      }, platform)
      await page.goto(url)
      await page.locator(selector).waitFor()
      if (platform === "ios") {
        // Desktop WebKit has no device home-indicator inset. Supply the real
        // phone padding so a top-edge snap cannot pass as smooth bottom motion.
        await page.addStyleTag({
          content: `
            body.platform-native.platform-ios .v2-product-shell .v2-mobile-command-region { padding-bottom: 34px; }
            body.platform-native.platform-ios.ios-keyboard-open .v2-product-shell .v2-mobile-command-region { padding-bottom: 12px; }
          `,
        })
      }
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
      // Scrolling a reader away from the latest message reveals "Jump to
      // latest", which grows the composer shelf over about 200ms. Let it
      // settle: a baseline height taken mid-growth reads as the top edge
      // drifting from the keyboard for the whole first opening.
      await page.evaluate(async () => {
        const footer = document.querySelector<HTMLElement>(
          ".v2-mobile-command-region"
        )!
        const settleMs = 150
        const deadline = performance.now() + 2000
        let height = footer.getBoundingClientRect().height
        let stableSince = performance.now()
        while (
          performance.now() - stableSince < settleMs &&
          performance.now() < deadline
        ) {
          await new Promise((resolve) => requestAnimationFrame(resolve))
          const next = footer.getBoundingClientRect().height
          if (next !== height) {
            height = next
            stableSince = performance.now()
          }
        }
      })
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
      for (const [from, to] of [
        [844, 508],
        [508, 844],
        [844, 508],
        [508, 844],
      ]) {
        const { frames, timeline } = await page.evaluate(
          async ({ from, to, selector, initial, platform }) => {
            const input = document.querySelector(selector)
            const footer = document.querySelector<HTMLElement>(
              ".v2-mobile-command-region"
            )!
            const shell =
              document.querySelector<HTMLElement>(".v2-product-shell")!
            const feed = document.querySelector<HTMLElement>(
              ".messages-scroll-view"
            )!
            const fromHeight = footer.getBoundingClientRect().height
            Object.assign(window, { keyboardProbeHeight: to })
            window.visualViewport!.dispatchEvent(new Event("resize"))
            const duration = 600
            window.__dittoKeyboardMotion = {
              width: 390,
              height: 844,
              heights: [from, to],
              duration,
              startedAt: Date.now(),
            }
            window.dispatchEvent(new Event("ditto:native-keyboard-motion"))
            // Assert the committed browser timeline directly. Counting sampled
            // frames in a short window measures runner load, not synchronization.
            const layout = shell.getAnimations()[0]
            const moving = footer
              .getAnimations()
              .find((animation) =>
                (animation.effect as KeyframeEffect)
                  .getKeyframes()
                  .some((frame) => frame.transform !== undefined)
              )
            const timeline = {
              duration,
              layoutDuration: layout?.effect?.getTiming().duration,
              movingDuration: moving?.effect?.getTiming().duration,
              startDelta:
                layout && moving
                  ? Number(moving.startTime) - Number(layout.startTime)
                  : null,
              layoutHeights: (layout?.effect as KeyframeEffect | undefined)
                ?.getKeyframes()
                .map((frame) => frame.height),
              transforms: (moving?.effect as KeyframeEffect | undefined)
                ?.getKeyframes()
                .map((frame) => frame.transform),
            }
            const frames: {
              bottom: number
              heightError: number
              shell: number
              focused: boolean
              sameInput: boolean
              gap: number
              anchorOffset: number
            }[] = []
            // Timer layout reads can advance the animation before the app's
            // ResizeObserver restores scroll intent. Sample its pre-paint phase
            // after the already-registered app observer, preserving the same
            // strict geometry, bottom-following and reader-anchor assertions.
            let sampledFrameTime: number | undefined
            const sample = () => {
              const anchor = initial.id
                ? feed.querySelector<HTMLElement>(
                    `[data-message-id="${initial.id}"]`
                  )
                : null
              const rect = footer.getBoundingClientRect()
              const expectedHeight =
                fromHeight +
                (platform === "ios" ? (to === 844 ? 22 : -22) : 0) *
                  ((rect.bottom - from) / (to - from))
              const frame = {
                bottom: rect.bottom,
                heightError: Math.abs(rect.height - expectedHeight),
                shell: shell.getBoundingClientRect().bottom,
                focused: document.activeElement === input,
                sameInput: input === document.querySelector(selector),
                gap: feed.scrollHeight - feed.clientHeight - feed.scrollTop,
                anchorOffset: anchor
                  ? anchor.getBoundingClientRect().top -
                    feed.getBoundingClientRect().top
                  : 0,
              }
              const frameTime = Number(document.timeline.currentTime)
              // Footer padding can cause another layout/observer round before
              // this frame paints. Its final delivery is the visible state.
              if (frameTime === sampledFrameTime)
                frames[frames.length - 1] = frame
              else frames.push(frame)
              sampledFrameTime = frameTime
            }
            const observer = new ResizeObserver(sample)
            observer.observe(feed)
            await new Promise((resolve) => setTimeout(resolve, duration + 200))
            observer.disconnect()
            // Verify the settled endpoint after temporary positioning releases,
            // including the case where no resize notification remains pending.
            sample()
            return { frames, timeline }
          },
          { from, to, selector, initial, platform }
        )
        assert.equal(
          timeline.layoutDuration,
          timeline.duration,
          "Shell follows native duration"
        )
        assert.equal(
          timeline.movingDuration,
          timeline.duration,
          "Composer follows native duration"
        )
        assert.equal(
          timeline.startDelta,
          0,
          "Shell and composer share the native start time"
        )
        assert.deepEqual(
          timeline.layoutHeights,
          [`${from}px`, `${to}px`],
          "Shell animates native endpoints"
        )
        assert.equal(
          timeline.transforms?.length,
          2,
          "Composer animates both endpoints"
        )
        assert.notEqual(
          timeline.transforms?.[0],
          timeline.transforms?.[1],
          "Composer has actual motion"
        )
        for (const [index, frame] of frames.entries()) {
          if (platform === "ios")
            assert.ok(
              frame.heightError <= 5,
              `iOS/${mode}: top edge follows keyboard; height error ${frame.heightError}`
            )
          // WebKit samples compositor transforms and main-thread layout on
          // adjacent ticks. They must remain within one rendered frame.
          const before = frames[Math.max(0, index - 1)].shell
          const after = frames[Math.min(frames.length - 1, index + 1)].shell
          assert.ok(
            frame.bottom >= Math.min(before, after) - 2 &&
              frame.bottom <= Math.max(before, after) + 2,
            `${platform}/${mode}: composer stays with transcript (${frame.bottom}, ${frame.shell})`
          )
          assert.ok(
            frame.focused && frame.sameInput,
            `${platform}/${mode}: focus and DOM survive`
          )
          if (mode === "bottom")
            assert.ok(
              Math.abs(frame.gap) <= 3,
              `${platform}: latest message follows composer; gap ${frame.gap}`
            )
          if (mode === "reader")
            assert.ok(
              Math.abs(frame.anchorOffset - initial.offset) <= 3,
              `${platform}: reading anchor survives`
            )
        }
        assert.ok(
          Math.abs(frames.at(-1)!.bottom - to) <= 1,
          `${platform}: final position`
        )
        assert.equal(
          await page.locator("[data-native-keyboard-animating]").count(),
          0,
          "Temporary positioning restored"
        )
      }
      // A reversal cancels the old timeline without replacing the focused input.
      await page.evaluate(async () => {
        const send = (
          from: number,
          to: number,
          duration: number,
          delay = 0
        ) => {
          window.__dittoKeyboardMotion = {
            width: 390,
            height: 844,
            heights: [from, to],
            duration,
            startedAt: Date.now() - delay,
          }
          window.dispatchEvent(new Event("ditto:native-keyboard-motion"))
        }
        send(844, 508, 240)
        await new Promise((resolve) => setTimeout(resolve, 100))
        const current = document
          .querySelector(".v2-mobile-command-region")!
          .getBoundingClientRect().bottom
        send(current, 844, 150)
        await new Promise((resolve) => setTimeout(resolve, 200))
        send(844, 508, 240, 120)
      })
      const delayed = await page
        .locator(".v2-mobile-command-region")
        .evaluate((el) => el.getBoundingClientRect().bottom)
      assert.ok(
        delayed < 720,
        `${platform}: delayed bridge delivery catches up to native clock`
      )
      await page.waitForTimeout(300)
      assert.ok(
        await page
          .locator(selector)
          .evaluate((el) => el === document.activeElement),
        "Reversal retains focus"
      )
      if (platform === "ios") {
        const { paddingErrors, bottomErrors } = await page.evaluate(
          async () => {
            const footer = document.querySelector<HTMLElement>(
              ".v2-mobile-command-region"
            )!
            const paddingErrors: number[] = []
            const bottomErrors: number[] = []
            // UIKit sends current geometry, without a timeline, during a swipe.
            for (const height of [540, 600, 680, 720, 780, 844]) {
              window.__dittoKeyboardMotion = {
                width: 390,
                height: 844,
                heights: [height],
                duration: 0,
                startedAt: Date.now(),
              }
              window.dispatchEvent(new Event("ditto:native-keyboard-motion"))
              await new Promise((resolve) => requestAnimationFrame(resolve))
              // Context and Jump to latest have different content heights and
              // can switch during resize. Measure the safe-area padding itself,
              // rather than treating a content change as a padding discontinuity.
              const expectedPadding = 12 + (22 * (height - 508)) / (844 - 508)
              paddingErrors.push(
                Math.abs(
                  parseFloat(getComputedStyle(footer).paddingBottom) -
                    expectedPadding
                )
              )
              bottomErrors.push(
                Math.abs(footer.getBoundingClientRect().bottom - height)
              )
            }
            return { paddingErrors, bottomErrors }
          }
        )
        assert.ok(
          paddingErrors.every((error) => error <= 2),
          `iOS/${mode}: interactive dismissal padding follows position: ${paddingErrors}`
        )
        assert.ok(
          bottomErrors.every((error) => error <= 2),
          `iOS/${mode}: interactive dismissal bottom follows position: ${bottomErrors}`
        )
      }
      console.log(
        `${platform}/${mode}: repeated opening, closing, reversal and scroll intent PASS`
      )
      await page.close()
    }
  } finally {
    await browser.close()
    activeBrowser = undefined
  }
}

clearTimeout(deadline)
