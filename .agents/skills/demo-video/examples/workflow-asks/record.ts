/**
 * "Workflows that stop and ask you": a workflow pauses mid-run on a short
 * form, you answer on its chat card or in a notification, and it carries on.
 * Ditto only: the real simulator build on SIM_URL (default 127.0.0.1:3011) with
 * ?scenario=workflow-questions (src/simulator/scenarios/workflowQuestions.ts).
 *
 * usage: bun record.ts <work-dir>
 */
import { resolve } from "node:path"
import { launch, newPage, openDittoChat, Scene, scrollTo, setCursor, SIM_URL, sleep } from "../../../../../packages/video-engine/src/record-lib"
import { planQuestionNotificationFrame } from "../../../../../src/simulator/scenarios/workflowQuestions"
import { SIMULATOR_USER_ID } from "../../../../../src/simulator/simulatorConfig"

const W = resolve(process.argv[2] ?? ".tmp/demo-video/workflow-asks")
const SIM = `${SIM_URL}/?demo&scenario=workflow-questions`

const { browser, ctx, errors } = await launch()
const ditto = await newPage(ctx, errors, "ditto")
await openDittoChat(ditto, SIM)
await setCursor(ditto, 1180, 640)
const composer = ditto.getByTestId("chat-composer-textarea")
const card = ditto.locator("div.rounded-lg.border", { has: ditto.getByText("Weekly review, with a few questions", { exact: true }) }).last()
const status = (text: string | RegExp) => card.getByText(text).first()

// S1: Friday, run the weekly review from chat with @
{
  const s = new Scene(W, "s1_pick", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(900)
  await s.click(composer, 800)
  await s.hold(250)
  await s.type("@week", 70, 120)
  const option = ditto.getByRole("option", { name: /Weekly review, with a few questions/ })
  await option.waitFor()
  await s.hold(1300)
  await s.click(option, 600)
  await s.hold(700)
  s.ev("send")
  await ditto.keyboard.press("Enter")
  await status("Waiting for your answer").waitFor()
  s.ev("card")
  await s.hold(900)
  await s.stop()
}

// S2: it stops and asks, on the card
{
  const s = new Scene(W, "s2_waiting", ditto)
  await s.start("app.heyditto.ai")
  await scrollTo(card, "start")
  await s.hold(2600)
  await scrollTo(card.getByText("How was your energy?"), "center")
  await s.hold(4800)
  await s.stop()
}

// S3: answer right on the card
{
  const s = new Scene(W, "s3_answer", ditto)
  await s.start("app.heyditto.ai")
  await scrollTo(card.getByText("What went well this week?"), "start")
  await s.hold(300)
  await s.click(card.getByLabel("What went well this week?"), 650)
  await s.type("Finished the kitchen shelves. Ran three times.", 28, 55)
  await s.hold(250)
  await s.click(card.getByLabel("What got in the way?"), 550)
  await s.type("Two late nights at work.", 28, 55)
  await s.hold(250)
  await s.click(card.getByText("Good", { exact: true }), 600)
  await s.hold(300)
  await s.click(card.getByLabel(/What matters most next week/), 600)
  await s.type("Book the dentist and plan Sam's birthday", 28, 55)
  await s.hold(500)
  await s.stop()
}

// S4: send, and the run picks up where it paused
{
  const s = new Scene(W, "s4_resume", ditto)
  await s.start("app.heyditto.ai")
  await s.click(card.getByRole("button", { name: "Send answer" }), 600)
  s.ev("send")
  await sleep(500)
  await scrollTo(card, "start")
  await s.hold(300)
  // The card polls the run every 4 s: it shows the step it is on, then Done.
  await status("Done").waitFor({ timeout: 25_000 })
  s.ev("success")
  await s.hold(800)
  await s.stop()
}

// S5: the review, built from the answers, and the saved copy
{
  const s = new Scene(W, "s5_result", ditto)
  await s.start("app.heyditto.ai")
  await scrollTo(status("Done"), "start")
  await s.moveTo(card.getByText("What went well", { exact: true }), 900)
  await s.hold(1500)
  // The card shows the review in a short scroll box: scroll it to the goals.
  await card.getByText("Goals for next week").evaluate((el) => {
    const box = el.closest(".overflow-y-auto") as HTMLElement | null
    box?.scrollTo({ top: box.scrollHeight, behavior: "smooth" })
  })
  await s.moveTo(card.getByText("Goals for next week"), 900)
  await s.hold(1900)
  await s.moveTo(card.getByText(/weekly-review-.*\.md/), 700)
  await s.hold(1500)
  await s.stop()
}

// S6: a scheduled run asks too, in the notifications
await ditto.evaluate(() => (window as any).__cur.set(1460, 420))
{
  const s = new Scene(W, "s6_notify", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(900)
  s.ev("message")
  await ditto.evaluate((f) => (window as any).__dittoSimulator.emitChatFrame(f), planQuestionNotificationFrame(SIMULATOR_USER_ID))
  await s.hold(1400)
  await s.click(ditto.getByRole("button", { name: /notification/i }).first(), 800)
  await ditto.locator(".notification-question").waitFor()
  await s.hold(3200)
  await s.stop()
}

// S7: answer inside the notification
{
  const s = new Scene(W, "s7_answer", ditto)
  await s.start("app.heyditto.ai")
  const q = ditto.locator(".notification-question")
  await s.hold(400)
  await s.click(q.getByText("Yes", { exact: true }), 650)
  await s.hold(600)
  await s.click(q.getByRole("button", { name: "Send answer" }), 600)
  await q.waitFor({ state: "detached", timeout: 10_000 })
  s.ev("success")
  await s.hold(1800)
  await s.stop()
}

// S8: the row opens the run: every step, with the answer, and the saved plan
{
  const s = new Scene(W, "s8_run", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(300)
  await s.click(ditto.getByText("Workflow has a question for you").first(), 650)
  await ditto.getByText("Remember the plan").first().waitFor({ timeout: 15_000 })
  await s.hold(900)
  await s.moveTo(ditto.getByText("Keep: Yes").first(), 900)
  await s.hold(2400)
  await s.moveTo(ditto.getByText(/day-plan-.*\.md/).first(), 800)
  await s.hold(2200)
  await s.stop()
}

await browser.close()
if (errors.length) {
  console.error("page errors:\n" + errors.join("\n"))
  process.exit(1)
}
