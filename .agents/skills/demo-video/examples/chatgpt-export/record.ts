/**
 * Lifts the real UI for "What color is this wall?": the ChatGPT import card
 * (picker, preview), the question, the answer and the original chat, from the
 * `chatgpt-import` scenario. The text thread and the ChatGPT history are local
 * renders (local.html). Every person, chat and paint name is made up.
 *
 * usage: bun record.ts <work-dir>
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import JSZip from "jszip"
import { chromium } from "playwright"
import {
  lift,
  LIFT_SCALE,
  liftTyping,
} from "../../../../../packages/video-engine/src/lift"
import { CHATS, HOME_TITLES } from "./chats"

const workArg = process.argv[2]
if (!workArg) throw new Error("usage: record.ts <work-dir>")
const work = resolve(workArg)
mkdirSync(work, { recursive: true })
const SIM = process.env.SIM_URL ?? "http://127.0.0.1:3011"
const QUESTION = "What color did we paint the hallway?"

// Switched off for customers in production when this was made, so never shown.
const OFF = [
  "prompt_autocomplete",
  "chat_link_previews",
  "chat_placement",
  "memory_facts",
  "workflow_from_chat",
  "agent_direct_messaging",
  "todo_boards",
]

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 430, height: 1000 },
    deviceScaleFactor: LIFT_SCALE,
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "America/Chicago",
  })
  context.setDefaultTimeout(8_000)
  await context.addInitScript(
    (off) =>
      sessionStorage.setItem(
        "ditto-simulator-flags",
        JSON.stringify(Object.fromEntries(off.map((k) => [k, false])))
      ),
    OFF
  )
  const page = await context.newPage()
  try {
    await page.goto(`${SIM}/?demo&scenario=chatgpt-import&snapshotTheme=light`)
    const field = page.getByTestId("chat-composer-textarea")
    // Phone width: the real layout wraps tighter, so its text reads bigger.
    await page.getByText("Ditto", { exact: true }).first().click()
    await field.waitFor()
    await page.addStyleTag({
      content:
        '[data-testid="pixel-companion"], .chat-jump-latest { display: none !important }',
    })
    await page.waitForTimeout(2000)

    // Import: the real card reads a real ZIP, built here from made-up chats.
    await field.click()
    await page.keyboard.type("Import my ChatGPT history")
    await page.keyboard.press("Enter")
    const card = page.getByTestId("history-import-card")
    await card.waitFor()
    const zip = new JSZip()
    zip.file("conversations.json", JSON.stringify(CHATS))
    await card
      .locator('input[type="file"]')
      .first()
      .setInputFiles({
        name: "chatgpt-export.zip",
        mimeType: "application/zip",
        buffer: await zip.generateAsync({ type: "nodebuffer" }),
      })
    await card.getByRole("button", { name: "Preview import" }).click()
    const first = card.locator("label", { hasText: HOME_TITLES[0] })
    for (let i = 0; i < 8 && !(await first.count()); i++)
      await card.getByRole("button", { name: "Show more" }).click()
    await first.evaluate((row) => {
      const list = row.parentElement!
      list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top - 1
    })
    await page.waitForTimeout(500)
    const upload = card.getByRole("button", { name: /^Upload \d+ for preview$/ })
    for (let i = 0; i <= HOME_TITLES.length; i++) {
      if (i)
        await card
          .locator("label", { hasText: HOME_TITLES[i - 1] })
          .getByRole("checkbox")
          .check()
      await page.waitForTimeout(250)
      await lift(work, `pick.${i}`, card, { parts: { upload } })
    }
    const lifts = resolve(work, "lifts")
    const last = JSON.parse(
      readFileSync(resolve(lifts, `pick.${HOME_TITLES.length}.json`), "utf8")
    )
    writeFileSync(
      resolve(lifts, "pick.json"),
      JSON.stringify({ ...last, states: HOME_TITLES.length + 1 }, null, 1)
    )
    copyFileSync(
      resolve(lifts, `pick.${HOME_TITLES.length}.png`),
      resolve(lifts, "pick.png")
    )

    await upload.click()
    const commit = card.getByRole("button", { name: /^Import \d+ memories$/ })
    await commit.waitFor()
    await page.waitForTimeout(600)
    await lift(work, "review", card, { parts: { commit } })
    await commit.click()
    await card.getByText("Import complete").waitFor()
    await card.getByRole("button", { name: "Try a new chat" }).click()
    await page.waitForTimeout(1500)

    // Ask.
    await page.setViewportSize({ width: 620, height: 1000 })
    await page.waitForTimeout(1500)
    await field.click()
    await field.fill("")
    await liftTyping(
      work,
      "composer",
      page.locator(".composer-frame"),
      QUESTION,
      {
        parts: { send: page.getByRole("button", { name: "Send message" }) },
        radius: 26,
      }
    )
    await page.keyboard.press("Enter")
    const answer = page.getByText("You settled on it").last()
    await answer.waitFor()
    await page.setViewportSize({ width: 360, height: 1000 })
    await page.waitForTimeout(1500)
    await lift(work, "answer", answer)
    const pill = page.getByTestId("recalled-memory-pill").last()
    await lift(work, "memory", page.getByTestId("recalled-memories").last(), {
      parts: { pill },
    })

    // The original question and answer, behind the pill.
    await pill.click()
    await page.getByText("Two gallons covers").waitFor()
    await page.setViewportSize({ width: 430, height: 1000 })
    await page.waitForTimeout(1200)
    const source = page
      .getByText("Two gallons covers")
      .locator("xpath=ancestor::div[contains(@class, 'pb-8')][1]")
    await lift(work, "source", source, { radius: 18 })
  } catch (error) {
    await page.screenshot({ path: resolve(work, "failure.png") })
    throw error
  }

  const local = await (
    await browser.newContext({
      viewport: { width: 520, height: 1000 },
      deviceScaleFactor: LIFT_SCALE,
    })
  ).newPage()
  await local.goto(`file://${resolve(import.meta.dirname, "local.html")}`)
  await local.evaluate((titles) => {
    const list = document.querySelector("#history")!
    for (const title of titles) {
      const row = document.createElement("p")
      row.textContent = title
      list.append(row)
    }
  }, CHATS.slice(0, 43).map((c) => c.title))
  const texts = local.locator("#texts")
  const reply = texts.locator("[data-part=me]")
  await lift(work, "texts-asked", texts)
  await reply.evaluate((el) => (el.style.visibility = "hidden"))
  await lift(work, "texts", texts)
  await lift(work, "history", local.locator("#history"))
} finally {
  await browser.close()
}
