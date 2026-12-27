/**
 * Lifts the real UI for the "Say it once" launch film: the composer, the
 * recalled memory, the reply, the send approval and the finished page, from
 * the `oaxaca-trip` scenario, plus Theo's phone from that example's local
 * Google Messages render. All people, addresses and links are fictional.
 *
 * Serve a simulator build on SIM_URL and `bun ../oaxaca-trip/serve.ts`, then:
 *   packages/video-engine/bin/video-engine record <this dir> --work <work>
 */
import { chromium } from "playwright"
import { lift, LIFT_SCALE, liftTyping } from "../../../../../packages/video-engine/src/lift"

const work = process.argv[2]
if (!work) throw new Error("usage: record.ts <work-dir>")
const SIM = process.env.SIM_URL ?? "http://127.0.0.1:3011"
const PHONE = process.env.PHONE_URL ?? "http://127.0.0.1:3051"
const PROMPT = "Make a page about the Oaxaca trip and send it to my friend."

const browser = await chromium.launch()
try {
  const local = (url: string) => /^(data|blob):/.test(url) || ["127.0.0.1", "localhost"].includes(new URL(url).hostname)
  const context = async (width: number, height: number) => {
    const c = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: LIFT_SCALE })
    c.setDefaultTimeout(30_000)
    await c.route("**/*", (r) => (local(r.request().url()) ? r.continue() : r.abort()))
    return c
  }

  const page = await (await context(1180, 1000)).newPage()
  await page.goto(`${SIM}/?demo&scenario=oaxaca-trip&snapshotTheme=light`)
  const field = page.getByTestId("chat-composer-textarea")
  await field.waitFor()
  // The companion and the jump pill float over the cards.
  await page.addStyleTag({
    content: '[data-testid="pixel-companion"], .chat-jump-latest { display: none !important }',
  })
  await page.waitForTimeout(2500)
  await field.click()
  // The composer is drawn as a context row (54 px) on top of the field's frame.
  await liftTyping(work, "composer", page.locator(".composer-frame"), PROMPT, {
    parts: { send: page.getByRole("button", { name: "Send message" }) },
    growTop: 54,
    radius: 26,
  })
  await page.keyboard.press("Enter")

  await page.getByRole("button", { name: "Create link" }).waitFor()
  await page.waitForTimeout(1000)
  await lift(work, "memory", page.getByTestId("recalled-memories").last(), { cropWidth: 410 })
  // The phone layout wraps tighter, so its text stays readable in a small card.
  const reply = page.getByText("The latest email from the cooking school").last()
  await page.setViewportSize({ width: 340, height: 1000 })
  await page.waitForTimeout(800)
  await lift(work, "reply", reply)
  await page.setViewportSize({ width: 480, height: 1000 })
  await page.waitForTimeout(800)
  await page.getByRole("button", { name: "Create link" }).click()
  const card = page.locator('[data-tool-approval="oaxaca-send-theo"]')
  const send = card.getByRole("button", { name: "Send", exact: true })
  await send.waitFor()
  await page.waitForTimeout(1200)
  await lift(work, "approval", card, { parts: { send, message: card.getByRole("textbox").or(card.getByText("Made us a page")).first() } })

  const site = await (await context(1000, 900)).newPage()
  await site.goto(`${PHONE}/s/OAXACATRIPSATURDAYCHOCOLAT`)
  await site.waitForTimeout(1500)
  await lift(work, "page", site.locator("body"))

  const phone = await (await context(390, 844)).newPage()
  await phone.goto(PHONE)
  await phone.waitForTimeout(800)
  const cue = await fetch(`${PHONE}/cue?n=1`, { method: "POST" })
  if (!cue.ok) throw new Error(`the phone did not take the cue: ${cue.status}`)
  await phone.waitForTimeout(3000)
  await lift(work, "phone", phone.locator("#app"))
} finally {
  await browser.close()
}
