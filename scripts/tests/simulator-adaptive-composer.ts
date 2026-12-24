#!/usr/bin/env bun
/**
 * Real-browser geometry & visual QA probe for the adaptive SMS-pill <-> expanded
 * chat composer across desktop and mobile viewports, dark and light themes.
 *
 * SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-adaptive-composer.ts
 */
import { mkdir } from "node:fs/promises"
import { resolve } from "node:path"
import { chromium, type Page } from "playwright"
import { version } from "../../package.json"

const baseURL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173"
const artifactDir = resolve(
  process.env.COMPOSER_QA_OUTPUT ?? ".tmp/adaptive-composer-qa"
)
await mkdir(artifactDir, { recursive: true })

interface Rect {
  x: number
  y: number
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
  centerY: number
}

interface ComposerSample {
  expanded: string | null
  shape: string | null
  form: Rect
  textarea: Rect
  plus: Rect
  plusIcon: string | null
  plusBg: string
  plusBorderWidth: string
  mic: Rect | null
  micBg: string | null
  micBorderWidth: string | null
  primary: Rect | null
  primaryLabel: string | null
  primaryBg: string | null
  primaryBorderWidth: string | null
  attachments: Rect | null
  attachmentRemoveBg: string | null
  borderRadius: string
  feedClientHeight: number | null
}

async function sampleComposer(page: Page): Promise<ComposerSample> {
  return page.evaluate(() => {
    const toRect = (el: Element | null): Rect | null => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) return null
      return {
        x: r.x,
        y: r.y,
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        centerY: r.top + r.height / 2,
      }
    }
    const formEl = document.querySelector<HTMLElement>(".composer-form-body")
    const taEl = document.querySelector<HTMLTextAreaElement>(
      '[data-testid="chat-composer-textarea"]'
    )
    const plusBtn = formEl?.querySelector<HTMLElement>(
      ".composer-plus-slot button"
    )
    const micBtn = formEl?.querySelector<HTMLElement>(
      ".composer-dictation-button"
    )
    const primaryBtn = formEl?.querySelector<HTMLElement>(
      ".composer-send-slot button.composer-primary-action-button"
    )
    const attachEl = formEl?.querySelector<HTMLElement>(
      '[data-testid="composer-attachments"]'
    )
    const feedEl = document.querySelector<HTMLElement>(".messages-scroll-view")
    if (!formEl || !taEl || !plusBtn) {
      throw new Error("composer structure missing required elements")
    }
    const form = toRect(formEl)
    const textarea = toRect(taEl)
    const plus = toRect(plusBtn)
    if (!form || !textarea || !plus) {
      throw new Error("composer required elements have zero rect")
    }
    return {
      expanded: formEl.getAttribute("data-composer-expanded"),
      shape: formEl.getAttribute("data-composer-shape"),
      form,
      textarea,
      plus,
      plusIcon:
        plusBtn.querySelector("svg")?.getAttribute("data-v2-icon") ?? null,
      plusBg: getComputedStyle(plusBtn).backgroundColor,
      plusBorderWidth: getComputedStyle(plusBtn).borderTopWidth,
      mic: toRect(micBtn ?? null),
      micBg: micBtn ? getComputedStyle(micBtn).backgroundColor : null,
      micBorderWidth: micBtn ? getComputedStyle(micBtn).borderTopWidth : null,
      primary: toRect(primaryBtn ?? null),
      primaryLabel: primaryBtn?.getAttribute("aria-label") ?? null,
      primaryBg: primaryBtn
        ? getComputedStyle(primaryBtn).backgroundColor
        : null,
      primaryBorderWidth: primaryBtn
        ? getComputedStyle(primaryBtn).borderTopWidth
        : null,
      attachments: toRect(attachEl ?? null),
      attachmentRemoveBg: attachEl?.querySelector<HTMLElement>(
        "button.composer-attachment-remove"
      )
        ? getComputedStyle(
            attachEl.querySelector<HTMLElement>(
              "button.composer-attachment-remove"
            )!
          ).backgroundColor
        : null,
      borderRadius: getComputedStyle(formEl).borderRadius,
      feedClientHeight: feedEl?.clientHeight ?? null,
    }
  })
}

async function waitForComposerAnimations(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const form = document.querySelector(".composer-form-body")
    if (!form) return false
    return !form
      .getAnimations({ subtree: true })
      .some(
        (a) =>
          a.playState === "running" &&
          Number.isFinite(Number(a.effect?.getComputedTiming().endTime))
      )
  })
}

const failures: string[] = []
const assert = (cond: boolean, label: string, detail: unknown) => {
  if (!cond) failures.push(`${label}: ${JSON.stringify(detail)}`)
}

const cases = [
  { id: "mobile-390-dark", width: 390, height: 844, theme: "dark" as const },
  { id: "mobile-390-light", width: 390, height: 844, theme: "light" as const },
  { id: "mobile-320-dark", width: 320, height: 667, theme: "dark" as const },
  { id: "desktop-1440-dark", width: 1440, height: 900, theme: "dark" as const },
  {
    id: "desktop-1440-light",
    width: 1440,
    height: 900,
    theme: "light" as const,
  },
]

const browser = await chromium.launch({
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
  ],
})

const summary: Record<string, unknown>[] = []

try {
  for (const c of cases) {
    const isMobile = c.width < 1024
    const context = await browser.newContext({
      viewport: { width: c.width, height: c.height },
      deviceScaleFactor: 2,
      hasTouch: isMobile,
      isMobile,
      colorScheme: c.theme,
      permissions: ["microphone"],
    })
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    await page.addInitScript(
      ({ theme, dismissed }) => {
        localStorage.setItem("ditto-appearance", JSON.stringify({ theme }))
        localStorage.setItem(
          "whats-new-dismissed-versions",
          JSON.stringify([dismissed])
        )
      },
      { theme: c.theme, dismissed: version }
    )
    await page.goto(baseURL, { waitUntil: "domcontentloaded" })
    await page.waitForFunction(() => !!window.__dittoSimulator)
    await page.evaluate(() =>
      window.__dittoSimulator!.openThread("sim-agent-research-main")
    )
    const field = page.getByTestId("chat-composer-textarea")
    await field.waitFor({ state: "visible" })
    await page.waitForTimeout(350)

    const originalField = await field.elementHandle()

    // 1. Empty compact SMS pill
    const empty = await sampleComposer(page)
    assert(empty.expanded === "false", `${c.id}:empty-compact`, empty)
    assert(empty.form.height <= 58, `${c.id}:empty-height`, empty.form)
    assert(empty.plusIcon === "plus", `${c.id}:plain-plus`, empty.plusIcon)
    assert(!!empty.mic, `${c.id}:mic-visible`, empty)
    assert(
      !!empty.micBg && empty.micBg !== "rgba(0, 0, 0, 0)",
      `${c.id}:mic-gray-circle`,
      empty.micBg
    )
    assert(
      empty.primaryLabel === "Start live mode",
      `${c.id}:empty-is-live`,
      empty.primaryLabel
    )
    assert(
      !!empty.primaryBg &&
        empty.primaryBg !== "rgba(0, 0, 0, 0)" &&
        empty.primaryBg !== empty.micBg,
      `${c.id}:live-agent-colored`,
      { primaryBg: empty.primaryBg, micBg: empty.micBg }
    )
    // Inline single-row geometry checks
    if (empty.mic && empty.primary) {
      assert(
        Math.abs(empty.plus.centerY - empty.mic.centerY) <= 3 &&
          Math.abs(empty.mic.centerY - empty.primary.centerY) <= 3,
        `${c.id}:compact-inline-centerline`,
        empty
      )
      assert(
        empty.plus.right <= empty.textarea.left + 2 &&
          empty.textarea.right <= empty.mic.left + 2 &&
          empty.mic.right <= empty.primary.left + 2,
        `${c.id}:compact-inline-order`,
        empty
      )
      for (const [name, box] of [
        ["plus", empty.plus],
        ["mic", empty.mic],
        ["primary", empty.primary],
      ] as const) {
        assert(
          box.width >= 44 && box.height >= 44,
          `${c.id}:touch-target-${name}`,
          box
        )
        assert(
          box.left >= empty.form.left - 1 && box.right <= empty.form.right + 1,
          `${c.id}:inside-form-${name}`,
          { box, form: empty.form }
        )
      }
    }
    assert(
      empty.plusBorderWidth === "4px" &&
        empty.micBorderWidth === "4px" &&
        empty.primaryBorderWidth === "4px",
      `${c.id}:concentric-36px-circles`,
      {
        plus: empty.plusBorderWidth,
        mic: empty.micBorderWidth,
        primary: empty.primaryBorderWidth,
      }
    )
    if (
      c.id === "mobile-390-dark" ||
      c.id === "mobile-390-light" ||
      c.id === "mobile-320-dark" ||
      c.id === "desktop-1440-dark"
    ) {
      await page.screenshot({ path: `${artifactDir}/${c.id}-1-empty.png` })
    }

    // 2. Short single-line text: stays compact pill, Live morphs -> Send
    await field.click()
    await field.fill("Short hello")
    await waitForComposerAnimations(page)
    const shortText = await sampleComposer(page)
    assert(
      shortText.expanded === "false",
      `${c.id}:short-stays-compact`,
      shortText
    )
    assert(
      shortText.primaryLabel === "Send message",
      `${c.id}:short-is-send`,
      shortText.primaryLabel
    )
    assert(
      shortText.primaryBg === empty.primaryBg,
      `${c.id}:send-keeps-agent-color`,
      { before: empty.primaryBg, after: shortText.primaryBg }
    )
    if (c.id === "mobile-390-dark" || c.id === "desktop-1440-dark") {
      await page.screenshot({ path: `${artifactDir}/${c.id}-2-short.png` })
    }

    // 3. Longer text: morphs to expanded 2-row card, buttons move under input
    const longSingleLine = isMobile
      ? "Djfiodjfbdjdofjfjdkdidjddheiodjdfkdkdodjd"
      : "This is a much longer single-line prompt that naturally outgrows the compact inline slot width on desktop and smoothly expands the composer box into its two-row shape"
    await field.fill(longSingleLine)
    await waitForComposerAnimations(page)
    const expanded = await sampleComposer(page)
    assert(expanded.expanded === "true", `${c.id}:long-expands`, expanded)
    assert(
      expanded.textarea.width > empty.textarea.width + 60,
      `${c.id}:expanded-textarea-wider`,
      { emptyW: empty.textarea.width, expandedW: expanded.textarea.width }
    )
    if (expanded.mic && expanded.primary) {
      assert(
        expanded.plus.top >= expanded.textarea.bottom - 2 &&
          expanded.mic.top >= expanded.textarea.bottom - 2 &&
          expanded.primary.top >= expanded.textarea.bottom - 2,
        `${c.id}:buttons-below-textarea`,
        expanded
      )
      assert(
        Math.abs(expanded.plus.centerY - expanded.mic.centerY) <= 3 &&
          Math.abs(expanded.mic.centerY - expanded.primary.centerY) <= 3,
        `${c.id}:expanded-bottom-row-aligned`,
        expanded
      )
    }
    if (isMobile && empty.feedClientHeight && expanded.feedClientHeight) {
      assert(
        Math.abs(expanded.feedClientHeight - empty.feedClientHeight) <= 1,
        `${c.id}:mobile-feed-height-stable`,
        { before: empty.feedClientHeight, after: expanded.feedClientHeight }
      )
    }
    if (
      c.id === "mobile-390-dark" ||
      c.id === "mobile-390-light" ||
      c.id === "desktop-1440-dark"
    ) {
      await page.screenshot({ path: `${artifactDir}/${c.id}-3-expanded.png` })
    }

    // 4. Multiline text
    await field.fill(
      "Line one of a longer thought\nLine two keeps growing cleanly\nLine three with plenty of room\nLine four stays anchored above controls\nLine five still comfortable"
    )
    await waitForComposerAnimations(page)
    const multi = await sampleComposer(page)
    assert(multi.expanded === "true", `${c.id}:multiline-expanded`, multi)
    assert(
      multi.textarea.height > expanded.textarea.height + 20,
      `${c.id}:multiline-grows`,
      { expandedH: expanded.textarea.height, multiH: multi.textarea.height }
    )
    if (c.id === "mobile-390-dark") {
      await page.screenshot({ path: `${artifactDir}/${c.id}-4-multiline.png` })
    }

    // 5. Clear back to empty -> collapses cleanly to compact SMS pill + Live
    await field.fill("")
    await waitForComposerAnimations(page)
    const cleared = await sampleComposer(page)
    assert(cleared.expanded === "false", `${c.id}:cleared-collapses`, cleared)
    assert(
      cleared.primaryLabel === "Start live mode",
      `${c.id}:cleared-restores-live`,
      cleared.primaryLabel
    )
    const sameTextarea = await field.evaluate(
      (node, orig) => node === orig,
      originalField
    )
    assert(sameTextarea, `${c.id}:textarea-never-remounted`, { sameTextarea })

    // 5b. Pasting an image expands the card with an in-card thumbnail above
    // the input and switches primary action to Send; dismissing restores pill.
    const pasted = await page.evaluate(() => {
      const ta = document.querySelector<HTMLTextAreaElement>(
        '[data-testid="chat-composer-textarea"]'
      )
      if (!ta) return false
      const pngBase64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAIElEQVQoU2NkYGD4z0AEYBxVSFcwCkYNGDUA3QAGhgMA3J4EAf4J/qIAAAAASUVORK5CYII="
      const bin = atob(pngBase64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const file = new File([bytes], "screenshot.png", { type: "image/png" })
      const dt = new DataTransfer()
      dt.items.add(file)
      const ev = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      })
      ta.dispatchEvent(ev)
      return true
    })
    assert(pasted, `${c.id}:paste-dispatched`, { pasted })
    await page
      .locator('[data-testid="composer-attachments"]')
      .waitFor({ state: "visible" })
    await waitForComposerAnimations(page)
    const withAttachment = await sampleComposer(page)
    assert(
      withAttachment.expanded === "true",
      `${c.id}:attachment-expands`,
      withAttachment
    )
    assert(
      !!withAttachment.attachments &&
        withAttachment.attachments.top >= withAttachment.form.top - 1 &&
        withAttachment.attachments.bottom <= withAttachment.textarea.top + 4,
      `${c.id}:attachment-inside-top-of-card`,
      withAttachment
    )
    assert(
      withAttachment.primaryLabel === "Send message",
      `${c.id}:attachment-switches-to-send`,
      withAttachment.primaryLabel
    )
    assert(
      !!withAttachment.attachmentRemoveBg &&
        withAttachment.attachmentRemoveBg !== "rgba(0, 0, 0, 0)",
      `${c.id}:attachment-remove-high-contrast-badge`,
      withAttachment.attachmentRemoveBg
    )
    if (c.id === "mobile-390-dark" || c.id === "desktop-1440-dark") {
      await page.screenshot({
        path: `${artifactDir}/${c.id}-5-attachment.png`,
      })
    }
    await page
      .locator(
        '[data-testid="composer-attachments"] button[aria-label*="Remove"]'
      )
      .first()
      .click()
    await page
      .locator('[data-testid="composer-attachments"]')
      .waitFor({ state: "hidden" })
    await waitForComposerAnimations(page)
    const afterRemoveAttachment = await sampleComposer(page)
    assert(
      afterRemoveAttachment.expanded === "false",
      `${c.id}:remove-attachment-collapses`,
      afterRemoveAttachment
    )
    assert(
      afterRemoveAttachment.primaryLabel === "Start live mode",
      `${c.id}:remove-attachment-restores-live`,
      afterRemoveAttachment.primaryLabel
    )

    // 6. Switch to Planning agent (sky blue) to verify primary action hue
    // tracks distinct agents dynamically.
    await page.evaluate(() =>
      window.__dittoSimulator!.openThread("sim-agent-planning-main")
    )
    await page.waitForTimeout(250)
    const planningAgent = await sampleComposer(page)
    assert(
      planningAgent.primaryBg !== empty.primaryBg,
      `${c.id}:agent-color-tracks-planning-agent`,
      { researchBg: empty.primaryBg, planningBg: planningAgent.primaryBg }
    )
    if (c.id === "mobile-390-dark") {
      await page.screenshot({
        path: `${artifactDir}/${c.id}-6-planning-agent.png`,
      })
    }

    summary.push({
      id: c.id,
      emptyHeight: Math.round(empty.form.height),
      expandedHeight: Math.round(expanded.form.height),
      emptyTextareaWidth: Math.round(empty.textarea.width),
      expandedTextareaWidth: Math.round(expanded.textarea.width),
      researchAgentBg: empty.primaryBg,
      planningAgentBg: planningAgent.primaryBg,
    })

    await context.close()
  }
} finally {
  await browser.close()
}

console.log(
  JSON.stringify(
    {
      ok: failures.length === 0,
      cases: summary.length,
      failureCount: failures.length,
      failures,
      summary,
    },
    null,
    2
  )
)

if (failures.length > 0) process.exit(1)
