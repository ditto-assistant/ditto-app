#!/usr/bin/env bun
/**
 * Showing a reply with links and an outside image makes no outside connections.
 *
 * SIMULATOR_URL=http://127.0.0.1:5173/ node --experimental-strip-types \
 *   scripts/tests/simulator-link-requests.ts
 *
 * Every outside host resolves to a local listener, and any connection to it
 * while the "show me link previews" reply streams and settles is a failure.
 * The listener counts, not Playwright: Playwright hides /favicon.ico requests,
 * and aborts them itself while a route is set.
 */
import { createServer } from "node:net"
import { chromium } from "playwright"

const base = process.env.SIMULATOR_URL ?? "http://127.0.0.1:5173/"
let connections = 0
const listener = createServer((socket) => {
  connections++
  socket.on("error", () => {})
  socket.destroy()
})
await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve))
const address = listener.address()
if (!address || typeof address === "string") throw new Error("no port")

const browser = await chromium.launch({
  args: [
    `--host-resolver-rules=MAP * 127.0.0.1:${address.port}, EXCLUDE 127.0.0.1, EXCLUDE localhost`,
  ],
})
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 900 },
  })
  await page.goto(base, { waitUntil: "domcontentloaded" })
  // A plain text box comes first and the editor takes its place.
  const composer = page.locator('[contenteditable="true"]').first()
  await composer.waitFor({ state: "visible", timeout: 60_000 })
  await page.waitForTimeout(1500)
  const before = connections

  await composer.fill("show me link previews")
  await page.keyboard.press("Enter")
  await page.getByTestId("link-preview-card").waitFor({ timeout: 30_000 })
  const image = page.locator("button.markdown-load-external-image")
  await image.waitFor({ timeout: 30_000 })
  await image.scrollIntoViewIfNeeded()
  await page.waitForTimeout(3000)
  const links = await page.locator("a.chat-inline-link").count()
  const whileShown = connections - before
  if (links < 5) throw new Error(`the reply has ${links} links, expected 5`)
  if (whileShown > 0)
    throw new Error(`showing the reply made ${whileShown} connections`)

  // The listener does see the image once the person asks for it.
  await image.click()
  await page.waitForTimeout(1500)
  if (connections === before + whileShown)
    throw new Error("a click on the image did not load it")
  console.log(
    `ok: ${links} links and an image shown, no connections until a click`
  )
} finally {
  await browser.close()
  listener.close()
}
