#!/usr/bin/env bun
/**
 * Run against `bun run simulator --host 127.0.0.1 --port 3001`.
 * WebKit geometry regression: the visual viewport changes while the layout
 * viewport stays fixed, as in the native WKWebView. UIKit animation
 * timing still requires native QA; no synthetic keyboard sends a message.
 */
import assert from "node:assert/strict"
import { devices, webkit } from "playwright"

const simulatorURL = new URL(
  process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
)
const inputSelector = ".composer-message-box-row textarea"
type MotionProbe = {
  CapacitorCustomPlatform: { name: string }
  keyboardHeight: number
  keyboardOffsetTop: number
}
const browser = await webkit.launch({ headless: true })
const failures: string[] = []

try {
  for (const mode of ["empty", "bottom", "reader"] as const) {
    const page = await browser.newPage({
      ...devices["iPhone 13"],
      viewport: { width: 390, height: 844 },
    })
    try {
      await page.routeWebSocket(
        (url) =>
          url.host === simulatorURL.host && url.searchParams.has("token"),
        () => {}
      )
      await page.addInitScript(() => {
        const probe = window as unknown as MotionProbe
        probe.CapacitorCustomPlatform = { name: "ios" }
        probe.keyboardHeight = 844
        probe.keyboardOffsetTop = 0
        Object.defineProperty(window.visualViewport, "height", {
          configurable: true,
          get: () => probe.keyboardHeight,
        })
        Object.defineProperty(window.visualViewport, "offsetTop", {
          configurable: true,
          get: () => probe.keyboardOffsetTop,
        })
      })
      await page.goto(simulatorURL.href)
      await page.waitForFunction(() => !!window.__dittoSimulator)
      await page.locator(inputSelector).waitFor({ state: "visible" })
      await page.waitForTimeout(2500)
      if (mode !== "empty") {
        await page.evaluate(() =>
          window.__dittoSimulator!.openThread("sim-history-long")
        )
        await page
          .locator('[data-message-id="sim-long-40"]')
          .waitFor({ state: "attached" })
      }
      // Retire initial history repinning and startup focus before measuring
      // ordinary user keyboard opening in an already mounted conversation.
      await page.waitForTimeout(2500)
      await page
        .locator(inputSelector)
        .evaluate((node) => (node as HTMLTextAreaElement).blur())
      await page.waitForTimeout(300)
      if (mode !== "empty") {
        await page.evaluate((mode) => {
          const feed = document.querySelector<HTMLElement>(
            ".messages-scroll-view"
          )!
          feed.scrollTop =
            (feed.scrollHeight - feed.clientHeight) *
            (mode === "bottom" ? 1 : 0.45)
          feed.dispatchEvent(new Event("scroll"))
        }, mode)
      }
      await page.waitForTimeout(100)
      const result = await page.evaluate(
        async ({ mode, inputSelector }) => {
          const probe = window as unknown as MotionProbe
          const input =
            document.querySelector<HTMLTextAreaElement>(inputSelector)!
          const main = document.querySelector("#main-content")!
          const header = document.querySelector(".v2-shell-header")!
          const footer = document.querySelector(".v2-mobile-command-region")!
          const feed = document.querySelector<HTMLElement>(
            ".messages-scroll-view"
          )!
          const rows = Array.from(
            feed.querySelectorAll<HTMLElement>(".message-pair[data-message-id]")
          )
          const anchor = rows.find(
            (row) =>
              row.getBoundingClientRect().bottom >
              feed.getBoundingClientRect().top
          )
          const latest = rows.at(-1)
          const removals: string[] = []
          const observer = new MutationObserver((records) => {
            for (const record of records)
              for (const removed of record.removedNodes) {
                for (const [name, element] of [
                  ["input", input],
                  ["main", main],
                  ["header", header],
                  ["feed", feed],
                ] as const) {
                  if (removed === element || removed.contains(element))
                    removals.push(name)
                }
              }
          })
          observer.observe(document, { subtree: true, childList: true })
          const read = (phase: string) => {
            const vv = window.visualViewport!
            const headerBox = header.getBoundingClientRect()
            const feedBox = feed.getBoundingClientRect()
            const footerBox = footer.getBoundingClientRect()
            const inputBox = input.getBoundingClientRect()
            const clips: string[] = []
            for (
              let parent = input.parentElement;
              parent;
              parent = parent.parentElement
            ) {
              const style = getComputedStyle(parent)
              const box = parent.getBoundingClientRect()
              const clipX = ["hidden", "clip", "scroll", "auto"].includes(
                style.overflowX
              )
              const clipY = ["hidden", "clip", "scroll", "auto"].includes(
                style.overflowY
              )
              if (
                (clipX &&
                  (inputBox.left < box.left - 1 ||
                    inputBox.right > box.right + 1)) ||
                (clipY &&
                  (inputBox.top < box.top - 1 ||
                    inputBox.bottom > box.bottom + 1)) ||
                style.visibility === "hidden" ||
                style.display === "none" ||
                Number(style.opacity) === 0
              )
                clips.push(`${parent.tagName}.${parent.className}`)
            }
            const hit = document.elementFromPoint(
              inputBox.left + inputBox.width / 2,
              inputBox.top + inputBox.height / 2
            )
            return {
              phase,
              viewport: vv.height,
              headerTop: headerBox.top - vv.offsetTop,
              headerHeight: headerBox.height,
              footerTop: footerBox.top - vv.offsetTop,
              footerBottom: footerBox.bottom - vv.offsetTop,
              inputTop: inputBox.top - vv.offsetTop,
              inputBottom: inputBox.bottom - vv.offsetTop,
              inputLeft: inputBox.left - vv.offsetLeft,
              inputRight: inputBox.right - vv.offsetLeft,
              viewportWidth: vv.width,
              inputWidth: inputBox.width,
              inputHeight: inputBox.height,
              inputClips: clips,
              inputHit: hit === input || input.contains(hit),
              hitElement: hit ? `${hit.tagName}.${hit.className}` : null,
              feedBottom: feedBox.bottom - vv.offsetTop,
              distanceFromBottom:
                feed.scrollHeight - feed.clientHeight - feed.scrollTop,
              latestOffset: latest
                ? latest.getBoundingClientRect().bottom - feedBox.bottom
                : null,
              anchorOffset: anchor
                ? anchor.getBoundingClientRect().top - feedBox.top
                : null,
              focused: document.activeElement === input,
              sameInput: document.querySelector(inputSelector) === input,
              connected:
                input.isConnected &&
                main.isConnected &&
                feed.isConnected &&
                header.isConnected,
            }
          }
          const frames = [read("initial")]
          const initialMaxScroll = feed.scrollHeight - feed.clientHeight
          const frame = () =>
            new Promise<void>((resolve) =>
              // Read after ResizeObserver's before-paint delivery, not inside
              // the earlier RAF phase with deliberately unfinished layout.
              requestAnimationFrame(() => setTimeout(resolve, 0))
            )
          const resize = (height: number) => {
            probe.keyboardHeight = height
            window.visualViewport!.dispatchEvent(new Event("resize"))
          }
          input.focus({ preventScroll: true })
          for (let i = 0; i < 18; i++) {
            await frame()
            frames.push(read("focus-before-keyboard"))
          }
          // Continuous event delivery and the single final-height event observed
          // on real WKWebView must both preserve the same scroll intent.
          for (const [phase, heights] of [
            [
              "opening",
              Array.from({ length: 24 }, (_, i) => 844 - (i + 1) * 14),
            ],
            [
              "closing",
              Array.from({ length: 24 }, (_, i) => 508 + (i + 1) * 14),
            ],
            ["jump-open", [508]],
            ["jump-close", [844]],
          ] as const) {
            for (const height of heights) {
              resize(height)
              await frame()
              frames.push(read(phase))
            }
            for (let i = 0; i < 20; i++) {
              await frame()
              frames.push(read(`${phase}-settled`))
            }
          }
          probe.keyboardOffsetTop = 24
          resize(508)
          window.visualViewport!.dispatchEvent(new Event("scroll"))
          for (let i = 0; i < 16; i++) {
            await frame()
            frames.push(read("offset-open"))
          }
          probe.keyboardOffsetTop = 0
          // A deliberate dismissal must not be undone by a late viewport event
          // or the initial launch-focus mechanism.
          resize(508)
          await frame()
          window.dispatchEvent(new Event("ditto:mobile-keyboard-dismissed"))
          input.blur()
          resize(844)
          for (let i = 0; i < 12; i++) await frame()
          const dismissed = document.activeElement !== input
          observer.disconnect()
          return {
            mode,
            frames,
            removals,
            dismissed,
            rowCount: rows.length,
            initialMaxScroll,
            anchorId: anchor?.dataset.messageId,
          }
        },
        { mode, inputSelector }
      )

      assert.ok(
        mode === "empty" ||
          (result.rowCount > 0 && result.initialMaxScroll > 300),
        `${mode}: populated scrollable fixture (${result.rowCount} rows, ${result.initialMaxScroll}px)`
      )
      const initial = result.frames[0]!
      const errors: string[] = []
      const focused = result.frames
        .filter((frame) => frame.phase === "focus-before-keyboard")
        .at(-1)!
      const opened = result.frames
        .filter((frame) => frame.phase === "jump-open-settled")
        .at(-1)!
      const closed = result.frames
        .filter((frame) => frame.phase === "jump-close-settled")
        .at(-1)!
      assert.ok(
        focused.footerTop - opened.footerTop > 250,
        `${mode}: keyboard actually raises the composer`
      )
      assert.ok(
        focused.feedBottom - opened.feedBottom > 250,
        `${mode}: keyboard actually reduces the feed viewport`
      )
      assert.ok(
        Math.abs(closed.footerTop - focused.footerTop) <= 2,
        `${mode}: closing restores composer position`
      )
      for (const frame of result.frames) {
        const prefix = `${mode}/${frame.phase} vv=${frame.viewport}`
        if (frame.footerBottom > frame.viewport + 1)
          errors.push(
            `${prefix}: footer bottom ${frame.footerBottom.toFixed(2)} exceeds visible viewport`
          )
        if (
          frame.inputTop < -1 ||
          frame.inputBottom > frame.viewport + 1 ||
          frame.inputLeft < -1 ||
          frame.inputRight > frame.viewportWidth + 1 ||
          frame.inputWidth <= 0 ||
          frame.inputHeight <= 0
        )
          errors.push(
            `${prefix}: textarea outside visible viewport (${frame.inputTop.toFixed(2)}..${frame.inputBottom.toFixed(2)})`
          )
        if (frame.inputClips.length)
          errors.push(
            `${prefix}: textarea clipped by ${frame.inputClips.join(", ")}`
          )
        if (!frame.inputHit)
          errors.push(
            `${prefix}: textarea center hits ${frame.hitElement ?? "nothing"}`
          )
        if (
          Math.abs(frame.headerTop - initial.headerTop) > 1 ||
          Math.abs(frame.headerHeight - initial.headerHeight) > 1
        )
          errors.push(`${prefix}: header moved`)
        if (
          (frame.phase !== "initial" && !frame.focused) ||
          !frame.sameInput ||
          !frame.connected
        )
          errors.push(`${prefix}: focus or DOM identity lost`)
        if (mode === "bottom" && Math.abs(frame.distanceFromBottom) > 3)
          errors.push(
            `${prefix}: bottom gap ${frame.distanceFromBottom.toFixed(2)}px`
          )
        if (
          mode === "bottom" &&
          frame.latestOffset !== null &&
          initial.latestOffset !== null &&
          Math.abs(frame.latestOffset - initial.latestOffset) > 3
        )
          errors.push(`${prefix}: last row no longer follows feed bottom`)
        if (
          mode === "reader" &&
          frame.anchorOffset !== null &&
          initial.anchorOffset !== null &&
          Math.abs(frame.anchorOffset - initial.anchorOffset) > 3
        )
          errors.push(
            `${prefix}: reading anchor moved ${(frame.anchorOffset - initial.anchorOffset).toFixed(2)}px`
          )
      }
      assert.deepEqual(result.removals, [], `${mode}: shell/feed stay attached`)
      assert.ok(
        result.dismissed,
        `${mode}: deliberate dismissal stays dismissed`
      )
      console.log(
        JSON.stringify({
          mode,
          frames: result.frames.length,
          maxBottomGap: Math.max(
            ...result.frames.map((frame) => frame.distanceFromBottom)
          ),
          failures: errors.slice(0, 6),
        })
      )
      assert.deepEqual(
        errors,
        [],
        `${mode}: all animation frames preserve layout and reading intent`
      )
    } catch (error) {
      failures.push(
        `${mode}: ${error instanceof Error ? error.message : String(error)}`
      )
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
assert.deepEqual(failures, [], "iOS keyboard motion regression")
