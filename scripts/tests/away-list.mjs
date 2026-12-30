// Run after bun run build:simulator with node scripts/tests/away-list.mjs
import assert from "node:assert/strict"
import { chromium } from "playwright"
import { preview } from "vite"

const server = await preview({
  configFile: false,
  build: { outDir: "build" },
  preview: { host: "127.0.0.1", port: 0 },
})
const origin = "http://127.0.0.1:" + server.httpServer.address().port
const failures = []
let browser

async function walk(width) {
  const page = await browser.newPage({
    viewport: { width, height: 844 },
    serviceWorkers: "block",
  })
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort()
  )
  await page.routeWebSocket(/.*/, (socket) => socket.close())
  await page.goto(origin + "/chat?awayDigest=actions")
  if (width < 500) {
    await page
      .getByText("Ditto", { exact: true })
      .filter({ visible: true })
      .first()
      .click()
  }
  const list = page.locator("[data-away-list]")
  const headline = (count) =>
    list.getByRole("heading", { name: new RegExp(`^${count} `) }).waitFor()
  // An opened row has to stay on screen: the feed is pinned to its bottom, so
  // a growing row pushes what is above it up.
  const onScreen = async (what, target) => {
    // The feed follows the row while it grows; wait for it to come to rest.
    const box = await target.evaluate(
      (el) =>
        new Promise((resolve) => {
          let last = NaN
          let still = 0
          const check = () => {
            const { top, bottom } = el.getBoundingClientRect()
            still = top === last ? still + 1 : 0
            last = top
            if (still > 20) resolve({ top, bottom })
            else requestAnimationFrame(check)
          }
          check()
        })
    )
    if (box.top < 0 || box.bottom > 844)
      failures.push(`${width}: ${what} is at ${box.top} to ${box.bottom}`)
  }

  await list.waitFor()
  await headline("Four")

  // A long draft is read before it is sent, so none of it may be cut off.
  await list.getByRole("button", { name: "Reply: Theo Marsh" }).click()
  const long = list.getByRole("textbox")
  await page.waitForFunction(
    () => document.querySelector("[data-away-list] textarea")?.value
  )
  await onScreen("the long draft", long)
  const size = await long.evaluate((el) => [el.scrollHeight, el.clientHeight])
  if (size[1] < 100 || size[0] > size[1] + 1)
    failures.push(`${width}: a ${size[0]}px draft is in a ${size[1]}px box`)

  const reply = list.getByRole("button", { name: "Reply: Dana Ellis" })
  await reply.click()
  const box = list.getByRole("textbox")
  await box.waitFor()
  await onScreen("the reply box", box)
  await box.fill("See you at 10")
  // A pasted screenshot waits in the box and goes with the words.
  await box.evaluate(async (el) => {
    const canvas = Object.assign(document.createElement("canvas"), {
      width: 320,
      height: 200,
    })
    const paint = canvas.getContext("2d")
    paint.fillStyle = "#3aa6b9"
    paint.fillRect(0, 0, 320, 200)
    const blob = await new Promise((done) => canvas.toBlob(done))
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([blob], "image.png", { type: blob.type }))
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      })
    )
  })
  await list.getByRole("img", { name: /^pasted-/ }).waitFor()
  await onScreen("the box with an image", box)
  if (process.env.SHOTS)
    await page.screenshot({ path: `${process.env.SHOTS}/image-${width}.png` })
  await list.getByRole("button", { name: "Send", exact: true }).click()
  await headline("Three")

  await list
    .getByRole("button", { name: /^Review:/ })
    .first()
    .click()
  const approve = list.getByRole("button", { name: /^(Approve|Run)/ }).first()
  await approve.waitFor()
  await onScreen("the approval", approve)
  await approve.click()
  await headline("Two")
  await page.close()
}

try {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROME_PATH || undefined,
  })
  await Promise.all([walk(1210), walk(390)])
  assert.deepEqual(failures, [])
} finally {
  await browser?.close()
  await server.close()
}
