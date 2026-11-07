#!/usr/bin/env bun
/**
 * ditto-app#2109: an image attached to a follow-up on a Ditto Router code task
 * must stay on the user's bubble while the reply streams.
 *
 *   bun run build:simulator && bun scripts/tests/start-simulator-preview.ts
 *   SIMULATOR_URL=<url> bun scripts/tests/simulator-router-attachment.ts
 *
 * The follow-up is a queued command answered by a Router turn, whose
 * stream.start carries only the harness prompt text. Sampled after every paint
 * (rAF, then a MessageChannel task) from the send until the stream ends: every
 * frame that draws the Router turn's live row must also show the image.
 */
import { strict as assert } from "node:assert"
import { chromium } from "playwright"

const BASE = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
// 1x1 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
)

type Frame = {
  t: number
  ids: string[]
  images: number
  srcs: string[]
}

const browser = await chromium.launch({ headless: true })
const page = await (
  await browser.newContext({ viewport: { width: 1440, height: 900 } })
).newPage()
await page.goto(
  `${BASE}/code?simGitHub=ready&simCodeTasks=1&simCodeRouter=1&simCodeFollowups=1&simWs=1`,
  { timeout: 300_000 }
)
await page.waitForFunction(() => !!window.__dittoSimulator, null, {
  timeout: 300_000,
})
await page.evaluate(() => window.__dittoSimulator!.openCode())
await page.locator('[data-main-surface="code"]').waitFor({ timeout: 60_000 })
const composer = page.getByTestId("chat-composer-textarea")
await composer.fill("Add a smoke test for the router")
await composer.press("Enter")
await page.getByTestId("code-task-bar").waitFor({ timeout: 30_000 })
const feed = page.locator(".messages-scroll-view")
await feed.getByText(/opened a pull request/).waitFor({ timeout: 30_000 })
await page.waitForTimeout(800)

const typed = "Match the spacing in this screenshot"
await page.locator("#image-upload").setInputFiles({
  name: "screenshot.png",
  mimeType: "image/png",
  buffer: PNG,
})
// The attachment uploads while composing: send only once its chip says the
// upload finished ("ready"), or that it is held for Send ("deferred").
await page
  .locator(
    '[data-upload-status="ready"], [data-upload-status="deferred"]'
  )
  .first()
  .waitFor({ timeout: 30_000 })
await page.evaluate((prompt) => {
  ;(
    window as unknown as { __dittoSimRouterStartMs: number }
  ).__dittoSimRouterStartMs = 2_000
  const view = document.querySelector<HTMLElement>(".messages-scroll-view")!
  const frames: Frame[] = []
  ;(window as unknown as { __attachFrames: Frame[] }).__attachFrames = frames
  const channel = new MessageChannel()
  channel.port1.onmessage = () => {
    const rows = [
      ...view.querySelectorAll<HTMLElement>(".message-pair"),
    ].filter((row) => (row.textContent ?? "").includes(prompt))
    const imgs = rows.flatMap((row) => [
      ...row.querySelectorAll<HTMLImageElement>("img"),
    ])
    frames.push({
      t: performance.now(),
      ids: rows.map((row) => row.getAttribute("data-message-id") ?? ""),
      images: imgs.length,
      srcs: imgs.map((img) => img.currentSrc || img.src).slice(0, 4),
    })
  }
  const loop = () => {
    if (frames.length > 40_000) return
    channel.port2.postMessage(0)
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}, typed)

await composer.fill(typed)
await composer.press("Enter")
await feed
  .locator('[data-message-id^="remote-router-stream"]')
  .waitFor({ timeout: 30_000 })
await page.waitForFunction(
  () =>
    document.querySelectorAll(
      '.messages-scroll-view [data-message-id^="remote-router-stream"]'
    ).length === 0 &&
    document.querySelectorAll('.messages-scroll-view [data-streaming="true"]')
      .length === 0,
  null,
  { timeout: 60_000 }
)
await page.waitForTimeout(500)
const frames = await page.evaluate(
  () => (window as unknown as { __attachFrames: Frame[] }).__attachFrames
)
if (process.env.SCREENSHOT)
  await page.screenshot({ path: process.env.SCREENSHOT })
await browser.close()

const shown = frames.filter((frame) => frame.ids.length > 0)
const streamingFrames = shown.filter((frame) =>
  frame.ids.some((id) => id.startsWith("remote-router-stream"))
)
const missing = streamingFrames.filter((frame) => frame.images === 0)
const beforeStream = shown.find(
  (frame) => !frame.ids.some((id) => id.startsWith("remote-router-stream"))
)
const phases: {
  ids: string
  images: number
  frames: number
  srcs: string[]
}[] = []
for (const frame of shown) {
  const ids = frame.ids.join(",")
  const last = phases[phases.length - 1]
  if (last && last.ids === ids && last.images === frame.images) last.frames++
  else phases.push({ ids, images: frame.images, frames: 1, srcs: frame.srcs })
}
console.log(
  JSON.stringify(
    {
      framesSampled: frames.length,
      framesWithBubble: shown.length,
      routerStreamFrames: streamingFrames.length,
      routerStreamFramesWithoutImage: missing.length,
      imagesBeforeStream: beforeStream?.images ?? null,
      phases,
    },
    null,
    2
  )
)
assert.ok(
  (beforeStream?.images ?? 0) > 0,
  "the follow-up never showed its image before its run started; the probe measured nothing"
)
assert.ok(
  streamingFrames.length > 0,
  "no frame drew the Router turn's live row; the probe measured nothing"
)
assert.equal(
  missing.length,
  0,
  `${missing.length}/${streamingFrames.length} frames of the streaming Router turn drew the follow-up without its image`
)
console.log("PASS: the image stayed on the follow-up bubble while it streamed")
