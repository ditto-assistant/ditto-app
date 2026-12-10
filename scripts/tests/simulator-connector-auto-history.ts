import { chromium } from "playwright"
import { readComposerValue } from "./composerLocator"

const address =
  process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/?scenario=large-account"
if (!["127.0.0.1", "localhost"].includes(new URL(address).hostname))
  throw new Error("Simulator only")
const id = "external:discord-sim-general"
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROME_PATH,
  args: ["--no-sandbox"],
  ignoreDefaultArgs:
    process.env.SCROLL_INPUT === "scrollbar" ? ["--hide-scrollbars"] : [],
})
try {
  const scrollbar = process.env.SCROLL_INPUT === "scrollbar"
  const page = await browser.newPage({
    viewport: { width: scrollbar ? 1200 : 412, height: 915 },
    isMobile: !scrollbar,
    hasTouch: !scrollbar,
  })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 })
  await page.goto(address, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(
    () => !!window.__dittoSimulator?.seedConnectorThread
  )
  await page.evaluate(async (session) => {
    await window.__dittoSimulator!.seedConnectorThread(session, 120)
    await window.__dittoSimulator!.openThread(session)
  }, id)
  const scroll = page.locator(".connector-chat-scroll")
  await scroll.waitFor({ state: "visible" })
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".connector-chat-stream [data-message-id]")
        .length >= 50
  )
  const composer = page.locator("textarea.connector-composer-field")
  await composer.fill("synthetic draft survives")
  await page.evaluate((session) => {
    window.__dittoSimulator!.setEndpointOverride(
      new RegExp(
        `connector-threads/${encodeURIComponent(session)}/messages\\?.*cursor=`
      ),
      {
        method: "GET",
        status: 200,
        delayMs: 1000,
        times: 1,
        body: {
          messages: [
            {
              id: "auto-older",
              messageId: "auto-older",
              senderId: "synthetic",
              senderName: "Synthetic",
              text: "Older synthetic message",
              sentAt: "2020-01-01T12:00:00Z",
            },
          ],
          hasMore: false,
          nextCursor: "",
        },
      }
    )
  }, id)
  await scroll.evaluate((el) => {
    el.scrollTop = Math.min(
      el.scrollHeight - el.clientHeight,
      el.clientHeight * 2 + 250
    )
  })
  await page.waitForTimeout(150)
  await scroll.hover()
  if (scrollbar) {
    const geometry = await scroll.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      const thumbHeight = Math.max(20, el.clientHeight ** 2 / el.scrollHeight)
      return {
        x: rect.right - 4,
        y:
          rect.top +
          (el.scrollTop / (el.scrollHeight - el.clientHeight)) *
            (el.clientHeight - thumbHeight) +
          thumbHeight / 2,
        delta:
          (350 / (el.scrollHeight - el.clientHeight)) *
          (el.clientHeight - thumbHeight),
      }
    })
    await page.mouse.move(geometry.x, geometry.y)
    await page.mouse.down()
    await page.mouse.move(geometry.x, geometry.y - geometry.delta, { steps: 5 })
    await page.mouse.up()
  } else if (process.env.SCROLL_INPUT === "touch") {
    const box = await scroll.boundingBox()
    if (!box) throw new Error("Missing connector scroller")
    const x = box.x + box.width / 2
    const y = box.y + 150
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    })
    for (let offset = 50; offset <= 350; offset += 50) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y: y + offset }],
      })
      await page.waitForTimeout(75)
    }
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    })
  } else await page.mouse.wheel(0, -350)
  await page.waitForTimeout(180)
  const before = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".connector-chat-scroll")!
    const y = el.getBoundingClientRect().top
    const row = [...el.querySelectorAll<HTMLElement>("[data-message-id]")].find(
      (item) => item.getBoundingClientRect().bottom > y + 1
    )!
    return {
      id: row.dataset.messageId!,
      top: row.getBoundingClientRect().top,
      fromTop: el.scrollTop,
      height: el.clientHeight,
      rows: el.querySelectorAll("[data-message-id]").length,
    }
  })
  if (before.fromTop <= 0 || before.fromTop > before.height * 2)
    throw new Error(
      `Gesture missed the prefetch window: ${JSON.stringify(before)}`
    )
  await page
    .locator('[data-message-id="auto-older"]')
    .waitFor({ state: "attached", timeout: 15000 })
  const after = await page
    .locator(`[data-message-id="${before.id}"]`)
    .evaluate((row) => row.getBoundingClientRect().top)
  if (Math.abs(after - before.top) > 2)
    throw new Error(`Reading anchor moved ${after - before.top}px`)
  if ((await readComposerValue(composer)) !== "synthetic draft survives")
    throw new Error("Composer draft changed")
  if (await page.getByRole("button", { name: "Load older messages" }).count())
    throw new Error("Obsolete history button is present")
  console.log(
    JSON.stringify({
      input: process.env.SCROLL_INPUT ?? "wheel",
      before,
      drift: after - before.top,
      draftPreserved: true,
      delayedPage: true,
    })
  )
} finally {
  await browser.close()
}
