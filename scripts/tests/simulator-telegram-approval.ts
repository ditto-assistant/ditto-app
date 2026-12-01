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

// WCAG contrast of the message hint against the card's own background.
function contrastOfHint(cardEl: Element): number {
  const hint = cardEl.querySelector<HTMLElement>(
    '[id^="telegram-message-hint-"]'
  )
  if (!hint) return 0
  const parse = (value: string) => {
    const probe = document.createElement("canvas").getContext("2d")!
    probe.fillStyle = value
    probe.fillRect(0, 0, 1, 1)
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data
    return [r, g, b].map((channel) => {
      const c = channel / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
  }
  const luminance = ([r, g, b]: number[]) =>
    0.2126 * r + 0.7152 * g + 0.0722 * b
  const fg = luminance(parse(getComputedStyle(hint).color))
  const bg = luminance(parse(getComputedStyle(cardEl).backgroundColor))
  return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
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
      const ready = async () => {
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
            window as typeof window & {
              __SOLID_GRAB__?: { destroy: () => void }
            }
          ).__SOLID_GRAB__?.destroy()
        })
        await page.waitForTimeout(700)
      }
      await page.goto(url.href, { waitUntil: "domcontentloaded" })
      await ready()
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
      await shot("self-edited")
      // The hint under the message is muted text; measure it, don't eyeball it.
      const contrast = await card(page).evaluate(contrastOfHint)
      assert(
        contrast >= 4.5,
        `${device}/${theme}: hint contrast ${contrast.toFixed(2)} < 4.5`
      )
      // A reload brings the same approval back with the person's words: the
      // sample id restarts at -1 on a fresh page, exactly like the real card
      // re-reading one approval id.
      const idBefore = await card(page).getAttribute("data-tool-approval")
      await page.reload({ waitUntil: "domcontentloaded" })
      await ready()
      await show(page, "telegram-approval")
      assert.equal(
        await card(page).getAttribute("data-tool-approval"),
        idBefore,
        "same approval after reload"
      )
      assert.equal(
        await card(page).locator("textarea").inputValue(),
        edited,
        "the edit survives a reload"
      )
      await card(page).locator("[data-telegram-send]").click()
      await card(page)
        .locator('[data-telegram-outcome="applied"]')
        .waitFor({ state: "visible", timeout: 5000 })
      const sent = await card(page).innerText()
      assert(sent.includes("Sent to Saved Messages"), "confirmed receipt")
      assert.equal(
        await card(page).getAttribute("data-approval-collapsed"),
        "true",
        "sent card collapses automatically"
      )
      assert.equal(await card(page).locator("textarea").count(), 0)
      await card(page).locator("[data-approval-toggle]").click()
      assert.equal(
        await card(page).getAttribute("data-approval-collapsed"),
        "false",
        "sent card expands on click"
      )
      assert(
        (await card(page).innerText()).includes(edited),
        "the sent text is the edited text"
      )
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

      // An unnamed destination is never send-ready. Check again really reads
      // the row again, and the person's words survive that refetch.
      await show(page, "telegram-unknown")
      await assertCalm(page, `${device}/${theme}/unknown`)
      assert(
        await card(page).locator("[data-telegram-send]").isDisabled(),
        "no Send without a named recipient"
      )
      assert(
        (await card(page).innerText()).includes(
          "couldn't confirm which Telegram chat"
        )
      )
      await card(page).locator("textarea").fill("Kept across a refetch")
      const readsBefore = await page.evaluate(
        () => window.__dittoTelegramReviewReads?.() ?? -1
      )
      await card(page).getByRole("button", { name: "Check again" }).click()
      await page.waitForFunction(
        (before) => (window.__dittoTelegramReviewReads?.() ?? -1) > before,
        readsBefore
      )
      assert.equal(
        await card(page).locator("textarea").inputValue(),
        "Kept across a refetch",
        "draft survives a real refetch"
      )
      assert(await card(page).locator("[data-telegram-send]").isDisabled())
      await shot("unknown-pending")

      // A long chat name wraps in full instead of truncating.
      await show(page, "telegram-long-name")
      const title = card(page).locator("[data-tool-approval-title]")
      assert(
        (await title.innerText()).includes("Saturday Morning Watering Rota"),
        "the whole name is readable"
      )
      assert(
        await title.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        "the name is not clipped"
      )
      await shot("long-name-pending")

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

  // One mounted card across a window resize (desktop → phone → desktop):
  // the message field must re-measure for its new width, never clip a line
  // or scroll a short note, and still cap a long message at 60vh.
  {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 },
      reducedMotion: "reduce",
    })
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    await page.addInitScript(() => {
      localStorage.clear()
      sessionStorage.clear()
      localStorage.setItem(
        "ditto-simulator-email",
        "telegram-review@omniaura.ai"
      )
    })
    const url = new URL(origin)
    url.search = new URLSearchParams({
      snapshot: "chat",
      snapshotTheme: "light",
    }).toString()
    await page.goto(url.href, { waitUntil: "domcontentloaded" })
    await page.waitForFunction(
      () =>
        !!window.__dittoFeedbackReview &&
        !!document.getElementById("main-content")
    )
    await page.waitForTimeout(700)
    await show(page, "telegram-approval")
    const box = card(page).locator("textarea")
    const original = await box.inputValue()
    // Mark this exact element: a remount would lose the mark.
    await box.evaluate((el) => (el.dataset.widthProbe = "mounted"))
    const measure = () =>
      box.evaluate((el) => ({
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        height: el.getBoundingClientRect().height,
        probe: el.dataset.widthProbe,
        cap: window.innerHeight * 0.6,
      }))
    const assertFits = async (label: string) => {
      await page.waitForTimeout(400)
      const m = await measure()
      assert.equal(m.probe, "mounted", `${label}: same mounted field`)
      assert(
        m.scrollHeight <= m.clientHeight + 1,
        `${label}: short message clipped or scrolling (scrollHeight ${m.scrollHeight} > clientHeight ${m.clientHeight})`
      )
      assert.equal(await box.inputValue(), original, `${label}: text unchanged`)
      return m
    }
    const desktop = await assertFits("desktop")
    await page.setViewportSize({ width: 390, height: 844 })
    const phone = await assertFits("phone after narrowing")
    assert(
      phone.height > desktop.height,
      "the field grew for the narrower width"
    )
    await card(page).screenshot({ path: join(output, "resize-phone.png") })
    await page.setViewportSize({ width: 1280, height: 720 })
    const back = await assertFits("desktop after widening")
    assert(
      back.height < phone.height,
      "the field shrank back for the wider width"
    )

    // A long message (well within 4096) caps at 60vh and scrolls inside.
    await box.fill(
      Array.from(
        { length: 60 },
        (_, i) => `Line ${i + 1} of a long note.`
      ).join("\n")
    )
    await page.waitForTimeout(400)
    const long = await measure()
    assert(
      long.height <= long.cap + 2,
      `long message exceeds 60vh (${long.height} > ${long.cap})`
    )
    assert(
      long.scrollHeight > long.clientHeight,
      "long message scrolls inside the field"
    )
    assert.deepEqual(errors, [], "resize: page errors")
    evidence.push({ resize: { desktop, phone, back, long }, ok: true })
    await page.close()
  }

  // A refused edit (409 approval_edit_review_changed) leaves the row pending:
  // the card says nothing was sent and to ask for a new draft, keeps the
  // person's words, and never shows a sent receipt or "already decided".
  {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
      reducedMotion: "reduce",
    })
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    await page.addInitScript(() => {
      localStorage.clear()
      sessionStorage.clear()
      localStorage.setItem(
        "ditto-simulator-email",
        "telegram-review@omniaura.ai"
      )
    })
    const url = new URL(origin)
    url.search = new URLSearchParams({
      snapshot: "chat",
      snapshotTheme: "light",
    }).toString()
    await page.goto(url.href, { waitUntil: "domcontentloaded" })
    await page.waitForFunction(
      () =>
        !!window.__dittoFeedbackReview &&
        !!document.getElementById("main-content")
    )
    await page.waitForTimeout(700)
    await show(page, "telegram-review-changed")
    const edit = "My own wording that the server refuses."
    await card(page).locator("textarea").fill(edit)
    await card(page).locator("[data-telegram-send]").click()
    const alert = card(page).getByRole("alert")
    await alert.waitFor({ state: "visible", timeout: 5000 })
    const alertText = await alert.innerText()
    assert(
      alertText.includes("Nothing was sent. Ask Ditto for a new draft"),
      `refused edit copy: ${alertText}`
    )
    assert(
      !alertText.includes("already decided"),
      "a pending refusal is not 'already decided'"
    )
    assert.equal(
      await card(page).locator("textarea").inputValue(),
      edit,
      "the edit is kept"
    )
    assert.equal(
      await card(page).locator("[data-telegram-outcome]").count(),
      0,
      "no outcome: still pending"
    )
    assert(
      !(await card(page).innerText()).includes("Sent to"),
      "no sent receipt"
    )
    await card(page).screenshot({
      path: join(output, "review-changed-refused.png"),
    })
    assert.deepEqual(errors, [], "review-changed: page errors")
    evidence.push({ reviewChanged: { alert: alertText }, ok: true })
    await page.close()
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
