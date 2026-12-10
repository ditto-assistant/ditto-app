#!/usr/bin/env bun
/**
 * Synthetic WhatsApp, Slack, Gmail and Outlook approval card review
 * (DITTO-2469), at a phone and a desktop width in both themes. It drives the
 * real ToolApprovalCard and ComposioActionApprovalCard through the
 * simulator's sample rows (src/simulator/connectedSendReviewRequests.ts):
 * nothing reaches a provider or any backend.
 *
 *   SIMULATOR_URL=http://127.0.0.1:3001/ bun scripts/tests/simulator-connected-send-approval.ts
 *
 * Asserts: no internal id, raw argument or alarm framing on any card; the
 * recipient field adds a typed address, a keyboard-chosen suggestion and
 * refuses a pasted header line; only the newest suggestion answer shows;
 * the edited email is what the sample server records as sent, from the
 * shown sender; an HTML body is edited in place; drafts survive a reload;
 * Outlook's acceptance and an unconfirmed Gmail send never read as
 * delivered; and the card fits a phone width. Screenshots land in
 * CONNECTED_SEND_SCREENSHOT_DIR.
 */
import { strict as assert } from "node:assert"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { chromium, type Page } from "playwright"
import type { FeedbackReviewState } from "../../src/simulator/feedbackReview"

const origin = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const output =
  process.env.CONNECTED_SEND_SCREENSHOT_DIR ??
  "/tmp/ditto-connected-send-review"
await mkdir(output, { recursive: true })

const FORBIDDEN = [
  "00000000-0000-4000",
  "sample:session",
  "0".repeat(16),
  "ca_sample_pinned",
  "Connection Id",
  "Account Binding",
  "Operation Id",
  "Session Id",
  "Review exact arguments",
  "Approval required",
  "Confirmation required",
  "Nothing happens unless you tap Approve",
]

const card = (page: Page) => page.locator("[data-tool-approval]").first()

async function show(page: Page, state: FeedbackReviewState): Promise<void> {
  await page.evaluate(() => window.__dittoFeedbackReview!.clear())
  await page.waitForTimeout(250)
  await page.evaluate(
    (name) => window.__dittoFeedbackReview!.show(name, { duration: 600_000 }),
    state
  )
  await card(page).waitFor({ state: "visible" })
  await card(page)
    .locator("[data-tool-approval-title]")
    .waitFor({ state: "visible" })
  await page.waitForTimeout(300)
}

async function assertCalm(page: Page, label: string): Promise<void> {
  const text = await card(page).innerText()
  for (const needle of FORBIDDEN)
    assert(!text.includes(needle), `${label}: shows "${needle}"`)
  const destructive = await card(page).evaluate(
    (el) =>
      [...el.querySelectorAll("*")].filter((node) =>
        [...node.classList].some((token) =>
          /^(text|bg|border)-destructive/.test(token)
        )
      ).length
  )
  assert.equal(destructive, 0, `${label}: destructive styling on a draft`)
  const overflow = await card(page).evaluate(
    (el) => el.scrollWidth - el.clientWidth
  )
  assert(overflow <= 1, `${label}: card overflows its width by ${overflow}px`)
}

const evidence: Record<string, unknown>[] = []
const browser = await chromium.launch({ headless: true })
try {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    for (const theme of ["light", "dark"] as const) {
      const device = viewport.width < 500 ? "phone" : "desktop"
      const page = await browser.newPage({
        viewport,
        hasTouch: device === "phone",
        reducedMotion: "reduce",
        // A real paste (R2.1) goes through the system clipboard.
        permissions: ["clipboard-read", "clipboard-write"],
      })
      const errors: string[] = []
      page.on("pageerror", (error) => errors.push(error.message))
      await page.addInitScript(() => {
        localStorage.clear()
        localStorage.setItem(
          "ditto-simulator-email",
          "connected-send-review@omniaura.ai"
        )
      })
      const url = new URL(origin)
      url.search = new URLSearchParams({
        snapshot: "chat",
        snapshotTheme: theme,
      }).toString()
      const ready = async () => {
        await page.waitForFunction(
          () =>
            !!window.__dittoFeedbackReview &&
            !!document.getElementById("main-content")
        )
        await page.evaluate(() => {
          const pulse = window.__SOLID_PULSE__
          for (const feature of ["dom", "flash", "queryOverlay"] as const)
            pulse?.controller.setFeature(feature, false)
          pulse?.overlay?.unmount()
          ;(
            window as typeof window & {
              __SOLID_GRAB__?: { destroy: () => void }
            }
          ).__SOLID_GRAB__?.destroy()
        })
        await page.waitForTimeout(700)
      }
      await page.goto(url.href, { waitUntil: "domcontentloaded" })
      await ready()
      const tag = `${device}/${theme}`
      const shot = (name: string) =>
        card(page).screenshot({
          path: join(output, `${device}-${theme}-${name}.png`),
        })

      // Every sample is calm and fits.
      for (const state of [
        "send-whatsapp",
        "send-slack-self",
        "send-slack-channel",
        "send-slack-blocks",
        "send-gmail-html",
        "send-gmail-html-images",
        "send-gmail-sender-unknown",
        "send-gmail-reply",
        "send-outlook",
        "send-outlook-reply",
        "send-outlook-draft",
        "send-outlook-reply-unknown",
        "send-gmail-compose",
        "send-gmail-alias",
        "send-gmail-cc-only",
        "send-gmail-head-style",
        "send-gmail-remote-style",
      ] as const) {
        await show(page, state)
        await assertCalm(page, `${tag}/${state}`)
        await shot(`${state}-pending`)
      }

      // Native QA R1.1, the exact sequence: on connected Gmail compose,
      // edit subject and body, fill Cc "ana", wait for Ana, fill "bo l"
      // and press Enter at once. The previous query's contact must never
      // be added, and Send must stay off for the unresolved text.
      await show(page, "send-gmail-compose")
      // The fixture's frame fits the viewport, scrolling inside if needed.
      const frame = await page
        .getByRole("region", { name: "Connected send approval review" })
        .evaluate((el) => {
          const box = el.getBoundingClientRect()
          return {
            bottom: box.bottom,
            viewport: window.innerHeight,
            scrolls:
              el.scrollHeight <= el.clientHeight ||
              getComputedStyle(el).overflowY !== "visible",
          }
        })
      assert(
        frame.bottom <= frame.viewport + 1 && frame.scrolls,
        `${tag}: fixture frame overflows the viewport ${JSON.stringify(frame)}`
      )
      await card(page)
        .locator("[data-email-subject]")
        .fill("Updated Thursday plan")
      await card(page)
        .locator("[data-email-body]")
        .fill("A harmless edited message.")
      const quick = card(page).getByRole("combobox", { name: /add to cc/i })
      await quick.fill("ana")
      await card(page)
        .locator('[data-contact-suggestion="ana.ruiz@example.com"]')
        .waitFor({ state: "visible", timeout: 5000 })
      // The change and the Enter in ONE task, as a fast native fill then
      // Enter can land: Playwright's fill() and press() are separate tasks,
      // which let Solid flush between them and hid this race before.
      await quick.evaluate((el: HTMLInputElement) => {
        const setValue = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value"
        )!.set!
        setValue.call(el, "bo l")
        el.dispatchEvent(new InputEvent("input", { bubbles: true }))
        el.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
          })
        )
      })
      await page.waitForTimeout(100)
      assert.equal(
        await card(page).locator('[data-recipient^="ana."]').count(),
        0,
        `${tag}: Enter right after the query changed added the previous contact`
      )
      assert(
        await card(page).locator("[data-email-send]").isDisabled(),
        `${tag}: Send must stay off for unresolved typed text`
      )
      // Native QA R2.1: a real clipboard paste over the selected query
      // replaces it, and a pasted name searches rather than committing
      // fragments.
      await quick.press("ControlOrMeta+A")
      await page.evaluate(() => navigator.clipboard.writeText("bo l"))
      await quick.press("ControlOrMeta+V")
      assert.equal(
        await quick.inputValue(),
        "bo l",
        `${tag}: paste replaced the selection`
      )
      assert(
        !/isn't an email address/.test(await card(page).innerText()),
        `${tag}: a pasted name was committed as addresses`
      )

      await card(page)
        .locator('[data-contact-suggestion="bo@example.net"]')
        .waitFor({ state: "visible", timeout: 5000 })
      await quick.press("Enter")
      await card(page)
        .locator('[data-recipient="bo@example.net"]')
        .waitFor({ state: "visible" })
      // R1.3: while Sending, the card shows what was submitted.
      await card(page).locator("[data-email-send]").click()
      await card(page)
        .locator("[data-email-status]", { hasText: "Sending" })
        .waitFor({ state: "visible", timeout: 2000 })
      const sending = await card(page).innerText()
      assert(
        sending.includes("Updated Thursday plan") &&
          sending.includes("A harmless edited message.") &&
          sending.includes("bo@example.net") &&
          !sending.includes("Meet at 6 by the north entrance"),
        `${tag}: Sending showed a different email than the one sent`
      )
      await card(page)
        .locator('[data-email-outcome="applied"]')
        .waitFor({ state: "visible", timeout: 5000 })
      assert.equal(
        await card(page).getAttribute("data-approval-collapsed"),
        "true",
        `${tag}: sent email card collapses automatically`
      )
      await card(page).locator("[data-approval-toggle]").click()
      const sentCompose = await card(page).innerText()
      assert(
        sentCompose.includes("Updated Thursday plan") &&
          sentCompose.includes("bo@example.net"),
        `${tag}: the outcome lost the sent edits`
      )
      await shot("gmail-compose-sent")

      // UI1.1: the suggestions list fits the card, with and without chips.
      for (const emptyTo of [false, true]) {
        await show(page, "send-gmail-compose")
        const to = card(page).getByRole("combobox", { name: /add to to/i })
        if (emptyTo)
          await card(page)
            .getByRole("button", { name: "Remove sam@example.com" })
            .click()
        await to.fill("ana")
        await card(page)
          .locator('[data-contact-suggestion="ana.ruiz@example.com"]')
          .waitFor({ state: "visible", timeout: 5000 })
        const geometry = await card(page).evaluate((root) => {
          const cardBox = root.getBoundingClientRect()
          const list = root.querySelector('[role="listbox"]:not(.hidden)')!
          const boxes = [list, ...list.querySelectorAll('[role="option"]')].map(
            (el) => el.getBoundingClientRect()
          )
          return {
            overflow: root.scrollWidth - root.clientWidth,
            options: boxes.length - 1,
            minHeight: Math.min(...boxes.slice(1).map((b) => b.height)),
            outside: boxes.filter(
              (b) => b.left < cardBox.left - 1 || b.right > cardBox.right + 1
            ).length,
          }
        })
        assert(
          geometry.options >= 1 &&
            geometry.outside === 0 &&
            geometry.overflow <= 1 &&
            (device !== "phone" || geometry.minHeight >= 44),
          `${tag}: suggestions don't fit (emptyTo=${emptyTo}) ${JSON.stringify(geometry)}`
        )
        await shot(`suggestions-${emptyTo ? "empty-to" : "with-chips"}`)
      }

      // Gmail: chips, keyboard suggestion, typed address, refused header.
      await show(page, "send-gmail")
      await assertCalm(page, `${tag}/send-gmail`)
      await shot("send-gmail-pending")
      const cc = card(page).getByRole("combobox", { name: /add to cc/i })
      await cc.click()
      // "an" answers slowly (900 ms); "bo l" is asked once "an" is already
      // in flight and answers first. Only the newer answer may show.
      await cc.pressSequentially("an", { delay: 30 })
      await page.waitForTimeout(400)
      await cc.fill("bo l")
      await card(page)
        .locator('[data-contact-suggestion="bo@example.net"]')
        .waitFor({ state: "visible", timeout: 5000 })
      await page.waitForTimeout(1200)
      assert.equal(
        await card(page)
          .locator('[data-contact-suggestion="ana.ruiz@example.com"]')
          .count(),
        0,
        `${tag}: an older suggestion answer replaced a newer one`
      )
      await shot("gmail-suggestions")
      await cc.press("ArrowDown")
      await cc.press("Enter")
      await card(page)
        .locator('[data-recipient="bo@example.net"]')
        .waitFor({ state: "visible" })
      const bcc = card(page).getByRole("combobox", { name: /add to bcc/i })
      await bcc.fill("me@example.com")
      await bcc.press("Enter")
      await bcc.evaluate((el, text) => {
        const data = new DataTransfer()
        data.setData("text", text)
        el.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: data, bubbles: true })
        )
      }, "x@example.com\r\nBcc: y@evil.example")
      await page.waitForTimeout(200)
      assert.equal(
        await card(page).locator('[data-recipient*="evil"]').count(),
        0,
        `${tag}: a pasted header line became a recipient`
      )
      // The refused paste stays as typed text and blocks Send until it is
      // fixed; clear it.
      assert(
        await card(page).locator("[data-email-send]").isDisabled(),
        `${tag}: unresolved typed text must block Send`
      )
      await bcc.fill("")
      await card(page).locator("[data-email-subject]").fill("Thursday, 6pm")
      await shot("gmail-edited")
      // The changes survive a reload of the tab.
      const id = await card(page).getAttribute("data-tool-approval")
      await page.reload({ waitUntil: "domcontentloaded" })
      await ready()
      await show(page, "send-gmail")
      assert.equal(await card(page).getAttribute("data-tool-approval"), id)
      assert.equal(
        await card(page).locator("[data-email-subject]").inputValue(),
        "Thursday, 6pm",
        `${tag}: the subject edit survives a reload`
      )
      assert.equal(
        await card(page).locator('[data-recipient="bo@example.net"]').count(),
        1
      )
      await card(page).locator("[data-email-send]").click()
      await card(page)
        .locator('[data-email-outcome="applied"]')
        .waitFor({ state: "visible", timeout: 5000 })
      assert(
        (await card(page).innerText()).includes("Sent from you@example.com"),
        `${tag}: confirmed send names the sender`
      )
      await shot("gmail-sent")

      // HTML: edited in place, formatting kept.
      await show(page, "send-gmail-html")
      const body = card(page).locator('[data-email-body-format="html"]')
      await body.click()
      await page.keyboard.press("End")
      await page.keyboard.type(" Edited.")
      assert.equal(await body.locator("strong").count(), 1)
      assert.equal(await body.locator("li").count(), 2)
      // UI1.2: lists keep their markers, editable and read-only alike.
      const listStyle = (scope: ReturnType<typeof card>) =>
        scope
          .locator("[data-email-body] ul")
          .first()
          .evaluate((el) => {
            const style = getComputedStyle(el)
            return {
              type: style.listStyleType,
              pad: parseFloat(style.paddingLeft),
            }
          })
      const editableList = await listStyle(card(page))
      assert(
        editableList.type === "disc" && editableList.pad > 0,
        `${tag}: editable list lost its markers ${JSON.stringify(editableList)}`
      )
      await show(page, "send-gmail-html-images")
      const previewList = await listStyle(card(page))
      assert(
        previewList.type === "disc" && previewList.pad > 0,
        `${tag}: preview list lost its markers ${JSON.stringify(previewList)}`
      )
      await show(page, "send-gmail-html")
      await shot("gmail-html-edited")

      // Safeguards: an unknown sender or reply recipient never sends.
      for (const state of [
        "send-gmail-sender-unknown",
        "send-outlook-reply-unknown",
      ] as const) {
        await show(page, state)
        assert(
          await card(page).locator("[data-email-send]").isDisabled(),
          `${tag}/${state}: Send must stay off`
        )
      }

      // Remote and positioning styles never reach the preview.
      await show(page, "send-gmail-remote-style")
      const escaped = await card(page)
        .locator("[data-email-body] *")
        .evaluateAll(
          (nodes) =>
            nodes.filter((node) => {
              const style = getComputedStyle(node)
              return (
                style.position === "fixed" || style.backgroundImage !== "none"
              )
            }).length
        )
      assert.equal(escaped, 0, `${tag}: a styled element escaped the preview`)

      // Phone floors: 44px remove targets, 16px field text (no iOS zoom).
      if (device === "phone") {
        await show(page, "send-gmail")
        const removeBox = await card(page)
          .getByRole("button", { name: /^Remove / })
          .first()
          .boundingBox()
        assert(
          removeBox && removeBox.width >= 44 && removeBox.height >= 44,
          `${tag}: chip remove target ${JSON.stringify(removeBox)}`
        )
        const fontSizes = await card(page)
          .locator("input, textarea, [contenteditable]")
          .evaluateAll((nodes) =>
            nodes.map((node) => parseFloat(getComputedStyle(node).fontSize))
          )
        assert(
          fontSizes.every((size) => size >= 16),
          `${tag}: field text below 16px: ${fontSizes.join(",")}`
        )
      }

      // Contacts off or failing: typing an address still works.
      for (const state of [
        "send-gmail-contacts-off",
        "send-gmail-contacts-failing",
      ] as const) {
        await show(page, state)
        const field = card(page).getByRole("combobox", { name: /add to cc/i })
        await field.fill("ana")
        await page.waitForTimeout(700)
        assert(
          /Type the address/.test(await card(page).innerText()),
          `${tag}/${state}: says to type the address`
        )
        await field.fill("ana@example.com")
        await field.press("Enter")
        await card(page)
          .locator('[data-recipient="ana@example.com"]')
          .waitFor({ state: "visible" })
      }

      // Outlook: accepted is not delivered; an uncertain Gmail send is not sent.
      await show(page, "send-outlook")
      await card(page).locator("[data-email-send]").click()
      await card(page)
        .locator('[data-email-outcome="applied"]')
        .waitFor({ state: "visible", timeout: 5000 })
      const accepted = await card(page).innerText()
      assert(accepted.includes("Outlook accepted this email"), `${tag}: 202`)
      assert(!accepted.includes("Sent from"), `${tag}: 202 is not delivery`)
      await show(page, "send-gmail-uncertain")
      await card(page).locator("[data-email-send]").click()
      await card(page)
        .locator('[data-email-outcome="applied"]')
        .waitFor({ state: "visible", timeout: 5000 })
      assert(
        (await card(page).innerText()).includes("didn't confirm this email"),
        `${tag}: uncertain`
      )

      // A refused sender keeps the changes and sends nothing.
      await show(page, "send-gmail-sender-changed")
      await card(page).locator("[data-email-subject]").fill("Mine")
      await card(page).locator("[data-email-send]").click()
      await card(page)
        .getByText(/account this email sends from changed/)
        .waitFor({ state: "visible", timeout: 5000 })
      assert.equal(
        await card(page).locator("[data-email-subject]").inputValue(),
        "Mine"
      )
      // UI1.3: a refusal that needs a new draft turns Send off.
      assert(
        await card(page).locator("[data-email-send]").isDisabled(),
        `${tag}: Send still enabled after a new-draft-required refusal`
      )

      // Slack channel: Send, not Approve; the edited text is what was sent.
      await show(page, "send-slack-channel")
      assert.equal(
        await card(page)
          .getByRole("button", { name: /approve/i })
          .count(),
        0
      )
      await card(page).locator("textarea").fill("Launch moved to 11am.")
      await card(page).locator("[data-telegram-send]").click()
      await card(page)
        .locator('[data-telegram-outcome="applied"]')
        .waitFor({ state: "visible", timeout: 5000 })
      assert.equal(
        await card(page).getAttribute("data-approval-collapsed"),
        "true",
        `${tag}: sent Slack card collapses automatically`
      )
      await card(page).locator("[data-approval-toggle]").click()
      const slack = await card(page).innerText()
      assert(slack.includes("Sent to #launch-room") && slack.includes("11am"))

      assert.deepEqual(errors, [], `${tag}: page errors`)
      evidence.push({ device, theme, viewport, ok: true })
      await page.close()
    }
  }
} finally {
  await browser.close()
}

await writeFile(
  join(output, "evidence.json"),
  JSON.stringify({ origin, evidence }, null, 2)
)
console.log(
  `connected send approval review: ${evidence.length} passes, screenshots in ${output}`
)
