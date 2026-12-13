#!/usr/bin/env bun
/**
 * The phone action sheet for Ditto's replies (DITTO-2635), against the
 * simulator, with REAL touch input: CDP `Input.dispatchTouchEvent` produces
 * trusted touches, so the browser derives the pointer events itself
 * (pointerType "touch", pointercancel when it pans). A synthetic
 * dispatchEvent would skip exactly the parts this checks.
 *
 *   bun run build:simulator && node --experimental-strip-types scripts/tests/start-simulator-preview.ts
 *   SIMULATOR_URL=<url> bun scripts/tests/simulator-action-sheet.ts
 *
 * Screenshots land in artifacts/action-sheet/.
 */
import { strict as assert } from "node:assert"
import { mkdirSync } from "node:fs"
import {
  chromium,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
const OUT = "artifacts/action-sheet"
mkdirSync(OUT, { recursive: true })

const results: Record<string, unknown> = {}

async function open(
  browser: Browser,
  options: { phone: boolean; dark: boolean; query?: string; path?: string }
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    viewport: options.phone
      ? { width: 390, height: 844 }
      : { width: 1280, height: 860 },
    deviceScaleFactor: 2,
    hasTouch: options.phone,
    isMobile: options.phone,
    colorScheme: options.dark ? "dark" : "light",
  })
  const page = await context.newPage()
  await page.goto(`${BASE}${options.path ?? "/"}?${options.query ?? ""}`, {
    timeout: 300_000,
  })
  await page.waitForFunction(() => !!window.__dittoSimulator, null, {
    timeout: 300_000,
  })
  // Terms / what's-new overlays from a fresh profile.
  for (let i = 0; i < 4; i++) {
    if (!(await page.locator('[data-slot="dialog-overlay"]').count())) break
    await page.keyboard.press("Escape")
    await page.waitForTimeout(250)
  }
  return { context, page }
}

async function openMain(page: Page) {
  await page.evaluate(() => window.__dittoSimulator!.openThread("main"))
  await page
    .locator(".chat-message-row.is-assistant-bubble")
    .first()
    .waitFor({ timeout: 60_000 })
  await page.waitForTimeout(600)
}

/**
 * A point inside the newest visible reply bubble that is plain content (not a
 * link or button, which keep their own tap) and clear of the header and
 * composer.
 */
async function replyPoint(page: Page) {
  // An earlier scroll check may have carried every reply off screen.
  await page.evaluate(() => {
    const cards = document.querySelectorAll(
      ".chat-message-row.is-assistant-bubble .chat-message-card"
    )
    cards[cards.length - 1]?.scrollIntoView({ block: "center" })
  })
  await page.waitForTimeout(900)
  const found = await page.evaluate(() => {
    const view = document.querySelector(".messages-scroll-view")
    const bounds = view?.getBoundingClientRect()
    const top = Math.max(bounds?.top ?? 0, 0) + 8
    const bottom =
      Math.min(bounds?.bottom ?? window.innerHeight, window.innerHeight) - 8
    const cards = [
      ...document.querySelectorAll<HTMLElement>(
        ".chat-message-row.is-assistant-bubble .chat-message-card"
      ),
    ].reverse()
    const ignore =
      'a[href], button, input, textarea, select, summary, label, [role="button"], [role="link"]'
    for (const card of cards) {
      const r = card.getBoundingClientRect()
      for (
        let y = Math.max(r.top + 12, top);
        y < Math.min(r.bottom - 12, bottom);
        y += 12
      ) {
        for (const x of [r.left + 24, r.left + r.width / 2]) {
          const hit = document.elementFromPoint(x, y)
          if (hit && card.contains(hit) && !hit.closest(ignore)) return { x, y }
        }
      }
    }
    return {
      diagnostics: {
        cards: cards.length,
        top,
        bottom,
        rects: cards.slice(0, 4).map((c) => {
          const r = c.getBoundingClientRect()
          return [Math.round(r.top), Math.round(r.bottom)]
        }),
      },
    }
  })
  assert.ok(
    "x" in found,
    `no plain point inside a visible reply bubble: ${JSON.stringify(found)}`
  )
  return found as { x: number; y: number }
}

async function touch(
  cdp: CDPSession,
  type: "touchStart" | "touchMove" | "touchEnd",
  x: number,
  y: number
) {
  await cdp.send("Input.dispatchTouchEvent", {
    type,
    touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }],
  })
}

const sheet = (page: Page) => page.getByTestId("message-action-sheet")

async function scrollTop(page: Page) {
  return page.evaluate(
    () => document.querySelector(".messages-scroll-view")?.scrollTop ?? NaN
  )
}

async function phoneRun(browser: Browser, dark: boolean) {
  const tag = dark ? "dark" : "light"
  const { context, page } = await open(browser, { phone: true, dark })
  await openMain(page)
  const cdp = await context.newCDPSession(page)

  // The bubble holds only content: no footer action row inside it.
  const layout = await page.evaluate(() => {
    const rows = [
      ...document.querySelectorAll(".chat-message-row.is-assistant-bubble"),
    ]
    const answer = rows[0]?.querySelector<HTMLElement>(".chat-answer-bubble")
    const answerStyle = answer ? getComputedStyle(answer) : null
    return {
      bubbles: rows.length,
      withSheet: rows.filter((r) => r.classList.contains("has-action-sheet"))
        .length,
      footerRows: rows.filter((r) => r.querySelector(".chat-message-meta"))
        .length,
      callout: rows[0]
        ? getComputedStyle(
            rows[0].querySelector(".chat-message-card")!
          ).getPropertyValue("-webkit-touch-callout")
        : null,
      answerBubble: answerStyle
        ? {
            backgroundColor: answerStyle.backgroundColor,
            borderTopWidth: parseFloat(answerStyle.borderTopWidth),
            borderTopLeftRadius: parseFloat(answerStyle.borderTopLeftRadius),
            borderBottomLeftRadius: parseFloat(
              answerStyle.borderBottomLeftRadius
            ),
            paddingLeft: parseFloat(answerStyle.paddingLeft),
          }
        : null,
    }
  })
  assert.ok(layout.bubbles > 0, "bubbles render")
  assert.equal(
    layout.withSheet,
    layout.bubbles,
    "every reply bubble has a sheet"
  )
  assert.equal(layout.footerRows, 0, "no action row inside phone bubbles")
  assert.ok(layout.answerBubble, "phone assistant reply renders answer bubble")
  assert.ok(
    !/rgba\(0, 0, 0, 0\)|transparent/.test(
      layout.answerBubble!.backgroundColor
    ),
    `phone ${tag} answer bubble has filled background (${layout.answerBubble!.backgroundColor})`
  )
  assert.ok(
    layout.answerBubble!.borderTopWidth >= 0.5 &&
      layout.answerBubble!.borderTopLeftRadius >= 18 &&
      layout.answerBubble!.borderBottomLeftRadius > 0 &&
      layout.answerBubble!.borderBottomLeftRadius <= 8 &&
      layout.answerBubble!.paddingLeft >= 12,
    `phone ${tag} answer bubble keeps SMS bubble styling (${JSON.stringify(layout.answerBubble)})`
  )
  results[`${tag}.layout`] = layout
  await page.screenshot({ path: `${OUT}/phone-${tag}-chat.png` })

  // A short tap does nothing.
  let p = await replyPoint(page)
  await touch(cdp, "touchStart", p.x, p.y)
  await page.waitForTimeout(150)
  await touch(cdp, "touchEnd", p.x, p.y)
  await page.waitForTimeout(700)
  assert.equal(await sheet(page).count(), 0, "a tap does not open the sheet")

  // A drag that starts on a bubble scrolls the feed and opens nothing.
  const before = await scrollTop(page)
  await touch(cdp, "touchStart", p.x, p.y)
  for (let i = 1; i <= 8; i++) {
    await touch(cdp, "touchMove", p.x, p.y + i * 30)
    await page.waitForTimeout(16)
  }
  await touch(cdp, "touchEnd", p.x, p.y + 240)
  await page.waitForTimeout(900)
  const after = await scrollTop(page)
  const scrollable = await page.evaluate(() => {
    const el = document.querySelector(".messages-scroll-view")
    return !!el && el.scrollHeight > el.clientHeight + 1
  })
  if (scrollable)
    assert.notEqual(
      after,
      before,
      "the feed scrolled under a drag from a bubble"
    )
  assert.equal(await sheet(page).count(), 0, "a scroll does not open the sheet")
  results[`${tag}.scroll`] = { before, after }

  // A real hold opens it.
  p = await replyPoint(page)
  await touch(cdp, "touchStart", p.x, p.y)
  await page.waitForTimeout(650)
  await sheet(page).waitFor({ timeout: 2_000 })
  await touch(cdp, "touchEnd", p.x, p.y)
  await page.waitForTimeout(400)
  assert.equal(await sheet(page).count(), 1, "lifting the finger keeps it open")
  // Kobalte moves focus once the sheet has presented.
  await page
    .waitForFunction(
      () =>
        !!document
          .querySelector('[data-testid="message-action-sheet"]')
          ?.contains(document.activeElement),
      null,
      { timeout: 2_000 }
    )
    .catch(() => {})
  const geometry = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(
      '[data-testid="message-action-sheet"]'
    )!
    const r = el.getBoundingClientRect()
    return {
      role: el.getAttribute("role"),
      left: r.left,
      right: r.right,
      bottom: Math.round(r.bottom),
      viewportW: window.innerWidth,
      viewportH: window.innerHeight,
      radius: getComputedStyle(el).borderTopLeftRadius,
      focusInside: el.contains(document.activeElement),
      ariaModal: el.getAttribute("aria-modal"),
      items: [...el.querySelectorAll("button")]
        .map((b) => b.getAttribute("aria-label") || b.textContent?.trim())
        .filter(Boolean),
    }
  })
  assert.equal(geometry.role, "dialog")
  assert.equal(geometry.bottom, geometry.viewportH, "flush to the bottom")
  assert.ok(geometry.left <= 0 && geometry.right >= geometry.viewportW)
  assert.ok(geometry.focusInside, "a touch-opened sheet takes focus")
  results[`${tag}.activeElement`] = await page.evaluate(() => {
    const a = document.activeElement
    return a
      ? `${a.tagName}${a.id ? "#" + a.id : ""}.${[...a.classList].slice(0, 3).join(".")} ${(a.textContent ?? "").trim().slice(0, 20)}`
      : null
  })
  results[`${tag}.sheet`] = geometry
  await page.screenshot({ path: `${OUT}/phone-${tag}-sheet.png` })

  // More actions inside the sheet must open above the sheet and respond on the
  // first tap (FB-132), with a visible pressed/expanded state on the row.
  const moreButton = sheet(page).locator('button[aria-label="More actions"]')
  if ((await moreButton.count()) > 0) {
    const restBg = await moreButton.evaluate(
      (el) => getComputedStyle(el).backgroundColor
    )
    await moreButton.tap()
    await page.waitForTimeout(250)
    const moreState = await page.evaluate(() => {
      const sheetEl = document.querySelector<HTMLElement>(
        '[data-testid="message-action-sheet"]'
      )
      const trigger = sheetEl?.querySelector<HTMLElement>(
        'button[aria-label="More actions"]'
      )
      const menu = document.querySelector<HTMLElement>(
        '[data-slot="dropdown-menu-content"]'
      )
      const rect = menu?.getBoundingClientRect()
      const hit = rect
        ? document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + Math.min(24, rect.height / 2)
          )
        : null
      return {
        expanded: trigger?.getAttribute("aria-expanded"),
        activeBg: trigger ? getComputedStyle(trigger).backgroundColor : null,
        menuOpen: !!menu,
        samePortalRoot:
          !!menu &&
          !!sheetEl &&
          menu.closest("#v2-top-drawer-root") ===
            sheetEl.closest("#v2-top-drawer-root"),
        hitInMenu: !!(menu && hit && menu.contains(hit)),
      }
    })
    assert.equal(
      moreState.expanded,
      "true",
      "More actions sets aria-expanded=true on first tap"
    )
    assert.equal(
      moreState.menuOpen,
      true,
      "More actions opens its menu on first tap"
    )
    assert.equal(
      moreState.samePortalRoot,
      true,
      "More actions menu portals into #v2-top-drawer-root above the sheet"
    )
    assert.equal(
      moreState.hitInMenu,
      true,
      "More actions menu paints above the sheet and receives taps"
    )
    assert.notEqual(
      moreState.activeBg,
      restBg,
      "More actions row shows a visible expanded/pressed background"
    )
    results[`${tag}.moreActions`] = { restBg, ...moreState }
    await page.keyboard.press("Escape")
    await page.waitForTimeout(200)
  }

  // Select text: the reply in a selectable view.
  await page.getByTestId("message-action-sheet-select").tap()
  const body = page.getByTestId("message-action-sheet-select-body")
  await body.waitFor()
  const selectable = await body.evaluate((el) => ({
    userSelect: getComputedStyle(el).userSelect,
    textLength: el.textContent?.length ?? 0,
  }))
  assert.equal(selectable.userSelect, "text")
  assert.ok(selectable.textLength > 0)
  results[`${tag}.select`] = selectable
  await page.screenshot({ path: `${OUT}/phone-${tag}-select-text.png` })
  await page.keyboard.press("Escape")
  await page.waitForTimeout(400)
  assert.equal(await sheet(page).count(), 0, "Escape closes it")

  // Swipe the grip down to close.
  p = await replyPoint(page)
  await touch(cdp, "touchStart", p.x, p.y)
  await page.waitForTimeout(650)
  await touch(cdp, "touchEnd", p.x, p.y)
  await sheet(page).waitFor()
  // Measure the grip only once the entrance animation has finished.
  await page.waitForFunction(
    () =>
      (document
        .querySelector('[data-testid="message-action-sheet"]')
        ?.getAnimations().length ?? 1) === 0,
    null,
    { timeout: 5_000 }
  )
  const grip = await page.getByTestId("message-action-sheet-grip").boundingBox()
  assert.ok(grip)
  const gx = grip!.x + grip!.width / 2
  const gy = grip!.y + grip!.height / 2
  await touch(cdp, "touchStart", gx, gy)
  for (let i = 1; i <= 6; i++) {
    await touch(cdp, "touchMove", gx, gy + i * 30)
    await page.waitForTimeout(16)
  }
  await touch(cdp, "touchEnd", gx, gy + 180)
  await page.waitForTimeout(500)
  assert.equal(await sheet(page).count(), 0, "a swipe down closes it")

  // A reply with tool activity keeps its Details row in the bubble: every
  // phone bubble that has an activity group shows its trigger. (The seeded
  // main thread may have none; the preview QA covers a real one.)
  const details = await page.evaluate(() => {
    const rows = [
      ...document.querySelectorAll(".chat-message-row.has-action-sheet"),
    ]
    const withActivity = rows.filter((r) =>
      r.querySelector(".chat-activity-group")
    )
    return {
      withActivity: withActivity.length,
      withTrigger: withActivity.filter((r) =>
        r.querySelector(".chat-activity-group-trigger")
      ).length,
    }
  })
  assert.equal(
    details.withTrigger,
    details.withActivity,
    "every phone reply with tool activity keeps its Details row"
  )
  results[`${tag}.detailsRows`] = details
  await context.close()
}

async function desktopRun(browser: Browser, dark: boolean) {
  const tag = dark ? "dark" : "light"
  const { context, page } = await open(browser, { phone: false, dark })
  await openMain(page)
  const layout = await page.evaluate(() => {
    const rows = [
      ...document.querySelectorAll(".chat-message-row.is-assistant-bubble"),
    ]
    const answer = rows[0]?.querySelector<HTMLElement>(".chat-answer-bubble")
    const answerStyle = answer ? getComputedStyle(answer) : null
    return {
      bubbles: rows.length,
      withSheet: rows.filter((r) => r.classList.contains("has-action-sheet"))
        .length,
      footerRows: rows.filter((r) => r.querySelector(".chat-message-meta"))
        .length,
      answerBubble: answerStyle
        ? {
            backgroundColor: answerStyle.backgroundColor,
            borderTopWidth: parseFloat(answerStyle.borderTopWidth),
            borderTopLeftRadius: parseFloat(answerStyle.borderTopLeftRadius),
            borderBottomLeftRadius: parseFloat(
              answerStyle.borderBottomLeftRadius
            ),
            paddingLeft: parseFloat(answerStyle.paddingLeft),
          }
        : null,
    }
  })
  assert.ok(layout.bubbles > 0)
  assert.equal(layout.withSheet, 0, "desktop keeps inline actions")
  assert.ok(layout.footerRows > 0, "desktop bubbles keep their action row")
  assert.ok(
    layout.answerBubble,
    "desktop assistant reply renders answer bubble"
  )
  assert.ok(
    !/rgba\(0, 0, 0, 0\)|transparent/.test(
      layout.answerBubble!.backgroundColor
    ),
    `desktop ${tag} answer bubble has filled background (${layout.answerBubble!.backgroundColor})`
  )
  assert.ok(
    layout.answerBubble!.borderTopWidth >= 0.5 &&
      layout.answerBubble!.borderTopLeftRadius >= 18 &&
      layout.answerBubble!.borderBottomLeftRadius > 0 &&
      layout.answerBubble!.borderBottomLeftRadius <= 8 &&
      layout.answerBubble!.paddingLeft >= 16,
    `desktop ${tag} answer bubble keeps SMS bubble styling (${JSON.stringify(layout.answerBubble)})`
  )
  results[`desktop.${tag}`] = layout
  await page.screenshot({ path: `${OUT}/desktop-${tag}-chat.png` })
  await context.close()
}

async function codeRun(browser: Browser) {
  const { context, page } = await open(browser, {
    phone: false,
    dark: false,
    path: "/code",
    query: "simGitHub=ready&simCodeTasks=1",
  })
  await page.evaluate(() => window.__dittoSimulator!.openCode())
  const task = page.locator("[data-code-task-id]").first()
  await task.waitFor({ timeout: 60_000 })
  await task.click()
  await page.waitForTimeout(2_000)
  const code = await page.evaluate(() => ({
    bubbles: document.querySelectorAll(".chat-message-row.is-assistant-bubble")
      .length,
    answerBubbles: document.querySelectorAll(".chat-answer-bubble").length,
    replies: document.querySelectorAll(
      ".chat-message-row.is-assistant, [data-testid='inference-trace-turn']"
    ).length,
  }))
  assert.equal(code.bubbles, 0, "Ditto Code stays flat")
  assert.equal(code.answerBubbles, 0, "Ditto Code renders no answer bubbles")
  results.code = code
  await page.screenshot({ path: `${OUT}/desktop-code-flat.png` })
  await context.close()
}

const browser = await chromium.launch({ headless: true })
try {
  await phoneRun(browser, false)
  await phoneRun(browser, true)
  await desktopRun(browser, false)
  await desktopRun(browser, true)
  await codeRun(browser)
  console.log(`ACTION_SHEET_RESULTS ${JSON.stringify(results)}`)
  console.log("action sheet: all checks passed")
} finally {
  await browser.close()
}
