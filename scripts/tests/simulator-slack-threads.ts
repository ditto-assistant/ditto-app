/** DITTO-5204: Slack replies live in a thread beside the conversation. */
import { chromium } from "playwright"

const base = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) {
  throw new Error("Simulator only")
}
const shots = process.env.QA_SCREENSHOT_DIR
const session = "external:slack-sim-frontend"
const row = (
  id: string,
  minute: number,
  text: string,
  replyTo = "",
  mine = false
) => ({
  id,
  messageId: `C1:${id}`,
  senderId: mine ? "UME" : "UMAYA",
  senderName: mine ? "You" : "Maya Chen",
  isFromSelf: mine,
  sentAt: new Date(Date.UTC(2026, 10, 6, 19, minute)).toISOString(),
  text,
  replyToMessageId: replyTo ? `C1:${replyTo}` : "",
})
const rows = [
  row("old", 0, "Which venue did we pick for the offsite?"),
  ...Array.from({ length: 14 }, (_, index) =>
    row(`filler-${index}`, 1 + index, `Planning note ${index + 1}`)
  ),
  row("lunch", 20, "Lunch options for Friday: tacos, ramen or pizza?"),
  row("lunch-1", 21, "Ramen gets my vote.", "lunch"),
  row("lunch-2", 22, "Ramen for me too.", "lunch", true),
  row("draft", 30, "The newsletter draft is ready for a look."),
  row("old-1", 31, "We picked the lake house.", "old"),
]

const sent = row("sent", 40, "Booked ramen for noon.", "lunch", true)

const check = (condition: unknown, what: string) => {
  if (!condition) throw new Error(what)
}
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROME_PATH,
  args: ["--no-sandbox"],
})
try {
  for (const view of [
    { name: "wide", viewport: { width: 1440, height: 900 }, beside: true },
    { name: "phone", viewport: { width: 390, height: 844 }, beside: false },
  ]) {
    const page = await browser.newPage({
      viewport: view.viewport,
      deviceScaleFactor: 2,
    })
    page.setDefaultTimeout(8_000)
    // The simulator's own Slack connection is a broken, read-only one. The app
    // reads it once at startup, so replace it as soon as the simulator exists.
    await page.addInitScript(() => {
      let simulator: typeof window.__dittoSimulator
      Object.defineProperty(window, "__dittoSimulator", {
        configurable: true,
        get: () => simulator,
        set: (value: typeof window.__dittoSimulator) => {
          simulator = value
          value?.setEndpointOverride(/\/connections$/, {
            method: "GET",
            status: 200,
            body: {
              connections: [
                {
                  id: "sim-connection-slack",
                  provider: "slack",
                  name: "riverastudio",
                  status: "active",
                  capabilities: {
                    canSend: true,
                    sendMode: "user",
                    sendHint: "",
                  },
                },
              ],
            },
          })
        },
      })
    })
    await page.goto(`${base}/?scenario=large-account`, {
      waitUntil: "domcontentloaded",
    })
    await page.waitForFunction(() => !!window.__dittoSimulator?.openThread)
    await page.evaluate(
      async ({ session, messages, sent }) => {
        const simulator = window.__dittoSimulator!
        const path = `connector-threads/${encodeURIComponent(session)}/messages`
        simulator.setEndpointOverride(new RegExp(`${path}\\?`), {
          method: "GET",
          status: 200,
          body: { messages, hasMore: false },
        })
        simulator.setEndpointOverride(new RegExp(`${path}$`), {
          method: "POST",
          status: 200,
          body: { message: sent },
        })
        await simulator.openThread(session)
      },
      { session, messages: [...rows].reverse(), sent }
    )
    const main = page.getByTestId("connector-chat")
    const thread = page.getByTestId("connector-thread")
    const lunch = main.locator('[data-message-id="C1:lunch"]')
    const link = lunch.getByTestId("reply-thread-link")
    await link.waitFor({ state: "visible" })
    check((await link.innerText()).includes("2 replies"), "reply count missing")
    check(
      (await main.getByText("Ramen gets my vote.").count()) === 0,
      "a reply is still in the conversation"
    )
    if (shots)
      await page.screenshot({ path: `${shots}/${view.name}-conversation.png` })

    await link.click()
    await thread.getByText("Ramen gets my vote.").waitFor({ state: "visible" })
    check(
      (await thread.getByText("The newsletter draft").count()) === 0,
      "the thread shows a message from outside it"
    )
    check((await lunch.isVisible()) === view.beside, "wrong layout for width")
    const box = (await thread.boundingBox())!
    const chat = (await page.locator(".connector-threads").boundingBox())!
    check(
      view.beside
        ? box.width < chat.width / 2
        : Math.abs(box.width - chat.width) < 1,
      `thread is ${box.width}px of ${chat.width}px`
    )
    const composer = thread.getByRole("textbox")
    await composer.fill("Booked ramen for noon.")
    const composerBox = (await composer.boundingBox())!
    check(
      composerBox.y + composerBox.height <= view.viewport.height,
      "the thread's composer is off screen"
    )
    await composer.press("Enter")
    await thread
      .locator(".connector-message", { hasText: "Booked ramen for noon." })
      .waitFor({ state: "visible" })
    check(
      (await main
        .locator(".connector-message", { hasText: "Booked ramen" })
        .count()) === 0,
      "a thread reply was added to the conversation"
    )
    if (shots)
      await page.screenshot({ path: `${shots}/${view.name}-thread.png` })

    await thread.getByRole("button", { name: "Close thread" }).click()
    await thread.waitFor({ state: "detached" })
    check(await lunch.isVisible(), "closing lost the reader's place")
    await page.close()
  }
  console.log("PASS: Slack replies open in a thread, wide and phone")
} finally {
  await browser.close()
}
