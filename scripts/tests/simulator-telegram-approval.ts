#!/usr/bin/env bun
/**
 * Synthetic Telegram approval card review (DITTO-2469), at a phone and a
 * desktop width in both themes. It drives the real ToolApprovalCard through
 * the simulator's sample rows (src/simulator/telegramApprovalReviewRequests.ts):
 * nothing reaches Telegram or any backend.
 *
 *   SIMULATOR_URL=http://127.0.0.1:3001/ bun scripts/tests/simulator-telegram-approval.ts
 *
 * Asserts: the recipient is named (Saved Messages for self), no internal id
 * or raw-argument disclosure is on screen, one click puts the caret in the
 * message, the edited text is what the sample server echoes back as sent, the
 * draft survives a refetch, an uncertain receipt never reads as sent, and the
 * card carries no destructive styling. Screenshots land in
 * TELEGRAM_APPROVAL_SCREENSHOT_DIR.
 */
import { strict as assert } from "node:assert"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { chromium, type Page } from "playwright"
import type { FeedbackReviewState } from "../../src/simulator/feedbackReview"

const origin = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const output =
  process.env.TELEGRAM_APPROVAL_SCREENSHOT_DIR ??
  "/tmp/ditto-telegram-approval-review"
await mkdir(output, { recursive: true })

const FORBIDDEN = [
  "00000000-0000-4000",
  "tg:sample",
  "0".repeat(16),
  "Account Binding",
  "Connection Id",
  "Operation Id",
  "Session Id",
  "Review exact arguments",
  "Approval required",
  "Nothing happens unless you tap Approve",
]

const card = (page: Page) =>
  page.locator('[data-tool-approval-kind="telegram"]')

async function show(page: Page, state: FeedbackReviewState): Promise<void> {
  await page.evaluate(() => window.__dittoFeedbackReview!.clear())
  await page.waitForTimeout(250)
  await page.evaluate(
    (name) => window.__dittoFeedbackReview!.show(name, { duration: 600_000 }),
    state
  )
  await card(page).waitFor({ state: "visible" })
  await card(page).locator("textarea").waitFor({ state: "visible" })
}

async function assertCalm(page: Page, label: string): Promise<void> {
  const text = await card(page).innerText()
  for (const needle of FORBIDDEN)
    assert(!text.includes(needle), `${label}: shows "${needle}"`)
  // Red text, fill or border; Button's aria-invalid ring is not alarm styling.
  const destructive = await card(page).evaluate(
    (el) =>
      [...el.querySelectorAll("*")].filter((node) =>
        [...node.classList].some((token) =>
          /^(text|bg|border)-destructive/.test(token)
        )
      ).length
  )
  assert.equal(
    destructive,
    0,
    `${label}: destructive styling on a normal draft`
  )
}

const evidence: Record<string, unknown>[] = []
const browser = await chromium.launch({ headless: true })
try {
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ]) {
    for (const theme of ["light", "dark"] as const) {
      const device = viewport.width < 500 ? "phone" : "desktop"
      const page = await browser.newPage({
        viewport,
        hasTouch: device === "phone",
        reducedMotion: "reduce",
      })
      const errors: string[] = []
      page.on("pageerror", (error) => errors.push(error.message))
      await page.addInitScript(() => {
        localStorage.clear()
        localStorage.setItem(
          "ditto-simulator-email",
          "telegram-review@omniaura.ai"
        )
      })
      const url = new URL(origin)
      url.search = new URLSearchParams({
        snapshot: "chat",
        snapshotTheme: theme,
      }).toString()
      await page.goto(url.href, { waitUntil: "domcontentloaded" })
      await page.waitForFunction(
        () =>
          !!window.__dittoFeedbackReview &&
          !!document.getElementById("main-content")
      )
      // Screenshots show the app, not the simulator's devtools overlays
      // (same teardown as simulator-notifications.ts).
      await page.evaluate(() => {
        const pulse = window.__SOLID_PULSE__
        for (const feature of ["dom", "flash", "queryOverlay"] as const)
          pulse?.controller.setFeature(feature, false)
        pulse?.overlay?.unmount()
        ;(
          window as typeof window & { __SOLID_GRAB__?: { destroy: () => void } }
        ).__SOLID_GRAB__?.destroy()
      })
      await page.waitForTimeout(700)
      const shot = (name: string) =>
        card(page).screenshot({
          path: join(output, `${device}-${theme}-${name}.png`),
        })

      // Saved Messages: name, calm, one click to edit, edited text is sent.
      await show(page, "telegram-approval")
      await assertCalm(page, `${device}/${theme}/self`)
      assert.equal(
        (
          await card(page).locator("[data-tool-approval-title]").innerText()
        ).trim(),
        "Saved Messages"
      )
      await shot("self-pending")
      const box = card(page).locator("textarea")
      await box.click()
      assert(
        await box.evaluate((el) => document.activeElement === el),
        "one click puts the caret in the message"
      )
      const edited = "Edited in the simulator — exact text, sent once."
      await box.fill(edited)
      // A background refetch must not throw the person's words away.
      await page.evaluate(() => window.dispatchEvent(new Event("focus")))
      await page.waitForTimeout(300)
      assert.equal(await box.inputValue(), edited, "draft survives a refetch")
      await shot("self-edited")
      await card(page).locator("[data-telegram-send]").click()
      await card(page)
        .locator('[data-telegram-outcome="applied"]')
        .waitFor({ state: "visible", timeout: 5000 })
      const sent = await card(page).innerText()
      assert(sent.includes("Sent to Saved Messages"), "confirmed receipt")
      assert(sent.includes(edited), "the sent text is the edited text")
      assert.equal(await card(page).locator("textarea").count(), 0)
      await shot("self-sent")

      // A named contact, and a reply that carries a file.
      await show(page, "telegram-contact")
      await assertCalm(page, `${device}/${theme}/contact`)
      assert((await card(page).innerText()).includes("Sample Contact"))
      await shot("contact-pending")
      await show(page, "telegram-reply")
      await assertCalm(page, `${device}/${theme}/reply`)
      const reply = await card(page).innerText()
      assert(
        reply.includes("Reply to an earlier message") &&
          reply.includes("1 file attached")
      )
      await shot("reply-pending")

      // Empty text cannot be sent; an uncertain receipt never reads as sent.
      await show(page, "telegram-uncertain")
      await card(page).locator("textarea").fill("   ")
      assert(
        await card(page).locator("[data-telegram-send]").isDisabled(),
        "blank cannot send"
      )
      await card(page).locator("textarea").press("Escape")
      await card(page).locator("[data-telegram-send]").click()
      await card(page)
        .locator('[data-telegram-outcome="applied"]')
        .waitFor({ state: "visible", timeout: 5000 })
      const uncertain = await card(page).innerText()
      assert(!uncertain.includes("Sent to"), "uncertain is not sent")
      assert(uncertain.includes("didn't confirm delivery"))
      await shot("uncertain-applied")

      assert.deepEqual(errors, [], `${device}/${theme}: page errors`)
      evidence.push({ device, theme, viewport, ok: true })
      await page.close()
    }
  }
} finally {
  await browser.close()
  await writeFile(
    join(output, "evidence.json"),
    JSON.stringify(evidence, null, 2)
  )
}
console.log(
  `Telegram approval review passed: ${evidence.length} runs; screenshots in ${output}`
)
