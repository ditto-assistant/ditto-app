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
    hasTouch: width < 500,
    deviceScaleFactor: process.env.SHOTS ? 2 : 1,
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
  // The feed follows a row while it grows; wait for it to come to rest.
  const atRest = (target) =>
    target.evaluate(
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
  // An opened row has to stay on screen: the feed is pinned to its bottom, so
  // a growing row pushes what is above it up.
  const onScreen = async (what, target) => {
    const box = await atRest(target)
    if (box.top < 0 || box.bottom > 844)
      failures.push(`${width}: ${what} is at ${box.top} to ${box.bottom}`)
  }

  await list.waitFor()
  await headline("Five")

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
  await headline("Four")

  // An email: its answer names where it goes, and a draft is shown whole.
  await list.getByRole("button", { name: "Reply: Priya Raman" }).click()
  await list.getByText("To: priya@northwind.example").waitFor()
  const answer = list.getByRole("textbox")
  await answer.fill("Thursday at 2 works")
  await onScreen("the email reply box", answer)
  await list.getByRole("button", { name: "Send", exact: true }).click()
  await list.getByText("Replied to Priya Raman").waitFor()
  await headline("Three")
  await list.getByRole("button", { name: "Review: Sam Okafor" }).click()
  const sendDraft = list.getByRole("button", { name: "Send", exact: true })
  await onScreen("the unsent draft", sendDraft)
  await sendDraft.click()
  await list.getByText("Sent to Sam Okafor").waitFor()

  await list
    .getByRole("button", { name: /^Review:/ })
    .first()
    .click()
  const approve = list.getByRole("button", { name: /^(Approve|Run)/ }).first()
  await approve.waitFor()
  await onScreen("the approval", approve)
  await approve.click()
  await headline("Two")
  if (width < 500) {
    // A real touch, so the browser decides what is a scroll.
    const client = await page.context().newCDPSession(page)
    const touch = (type, x, y) =>
      client.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y }],
      })
    const swipe = async (target, dx, dy = 0, shot) => {
      await target.scrollIntoViewIfNeeded()
      await atRest(target)
      const box = await target.boundingBox()
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      await touch("touchStart", x, y)
      for (let i = 1; i <= 8; i++)
        await touch("touchMove", x + (dx * i) / 8, y + (dy * i) / 8)
      if (shot && process.env.SHOTS)
        await page.screenshot({ path: `${process.env.SHOTS}/${shot}.png` })
      await touch("touchEnd")
    }
    const row = (name) =>
      list.locator("[data-away-swipe]").filter({ hasText: name })
    const job = row("Agent task updates")
    await swipe(job, -30)
    await swipe(job, 20, 120)
    await headline("Two")
    await swipe(row("GitHub digest"), 170, 0, "snooze-swipe")
    const picker = list.getByRole("group", { name: /^Snooze until:/ })
    await picker.waitFor()
    await page.waitForFunction(
      () => !document.querySelector(".overflow-x-clip[data-away-swipe]")
    )
    if (process.env.SHOTS)
      await page.screenshot({ path: `${process.env.SHOTS}/snooze-picker.png` })
    await picker.getByRole("button", { name: /^Tomorrow/ }).click()
    await list.getByText(/^Snoozed until .+: GitHub digest$/).waitFor()
    await swipe(job, -170, 0, "dismiss-swipe")
    await list.getByText("Dismissed: Agent task updates").waitFor()
    // Two at once: the second does not wait for the first to be saved.
    await swipe(row("Theo Marsh"), -170, 0, "dismiss-reply")
    await swipe(row("Prepare the weekly report"), -170)
    await list.getByText("Dismissed: Theo Marsh").waitFor()
    await list.getByText("Dismissed: Approval").waitFor()
    // One draft is left, and nobody waits for that.
    await headline("Nobody")
    if (process.env.SHOTS)
      await page.screenshot({ path: `${process.env.SHOTS}/put-away.png` })
  } else {
    await list
      .getByRole("button", { name: "Dismiss: Agent task updates" })
      .click()
    await list.getByText("Dismissed: Agent task updates").waitFor()
    await list.getByText("GitHub digest").hover()
    if (process.env.SHOTS)
      await page.screenshot({ path: `${process.env.SHOTS}/desktop.png` })
    await list.getByRole("button", { name: "Snooze: GitHub digest" }).click()
    await list.getByRole("button", { name: "In 3 hours" }).click()
    await list.getByText(/^Snoozed until .+: GitHub digest$/).waitFor()
    await headline("Two")
  }
  const wide = await list.evaluate((el) => el.scrollWidth - el.clientWidth)
  if (wide > 0) failures.push(`${width}: the list is ${wide}px too wide`)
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
