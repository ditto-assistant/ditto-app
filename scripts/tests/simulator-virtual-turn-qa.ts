/**
 * window.find and cross-row selection controls for the experimental virtual
 * turns. Run against the same simulator with and without ?virtualTurns=1.
 * The test intentionally fails while an unmounted turn cannot be found or
 * selected: a fast window that drops either behavior is not ready to ship.
 */
import { chromium } from "playwright"
import { pair } from "./feedRenderFixtures"

const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROME_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH }
    : {}),
  args: ["--no-sandbox"],
})
try {
  const mobile = process.env.VIRTUAL_QA_MOBILE === "1"
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 412, height: 915 }
      : { width: 1280, height: 800 },
    isMobile: mobile,
    hasTouch: mobile,
  })
  if (mobile) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 })
  }
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
  await page.goto(url, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => !!window.__dittoSimulator?.seedFeedFixture)
  const items = Array.from({ length: 80 }, (_, index) => ({
    ...pair(
      `virtual-qa-${index}`,
      `Virtual probe question ${index}`,
      `Virtual probe answer ${index}`
    ),
    timestamp: new Date(
      Date.UTC(2026, 9, 30, 12) - index * 60_000
    ).toISOString(),
  }))
  const id = await page.evaluate(
    (rows) => window.__dittoSimulator!.seedFeedFixture("Virtual QA", rows),
    items
  )
  await page.evaluate(
    (thread) => window.__dittoSimulator!.openThread(thread),
    id
  )
  const selector = ".message-pair[data-message-id]"
  await page.waitForSelector(selector)
  for (let index = 0; index < 10; index++) {
    const before = await page.locator(selector).count()
    const box = await page.locator(".messages-scroll-view").boundingBox()
    if (!box) throw new Error("missing chat scroller")
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, -5_000_000)
    await page.waitForFunction(
      ({ selector, before }) =>
        document.querySelectorAll(selector).length > before,
      { selector, before },
      { timeout: 30_000 }
    )
  }
  const initial = await page.evaluate(() => {
    const rows = [
      ...document.querySelectorAll<HTMLElement>(
        ".message-pair[data-message-id]"
      ),
    ]
    const placeholders = rows.filter(
      (row) => row.dataset.virtualTurn === "placeholder"
    )
    const question = (row: HTMLElement) => {
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.textContent?.includes("Virtual probe question ")) return node
      }
      return undefined
    }
    const rendered = rows.filter(
      (row) => row.dataset.virtualTurn !== "placeholder"
    )
    const first = rendered.map(question).find(Boolean)
    const last = rendered.map(question).findLast(Boolean)
    if (!first || !last) throw new Error("Missing rendered selection endpoints")
    const selection = document.getSelection()!
    selection.removeAllRanges()
    const range = document.createRange()
    range.setStart(first, 0)
    range.setEnd(last, last.textContent?.length ?? 0)
    selection.addRange(range)
    return {
      rows: rows.length,
      placeholders: placeholders.length,
      eligible: rows.filter((row) => row.dataset.virtualEligible === "true")
        .length,
      mediaOrFields: rows.filter((row) =>
        row.querySelector(
          'img:not([data-slot="avatar-image"]), video, audio, canvas, iframe, input, textarea, select, [contenteditable="true"], [aria-expanded="true"], details[open]'
        )
      ).length,
    }
  })
  // Selectionchange and Solid's update queue run after this task. Inspect the
  // retained selection, not only the value immediately after constructing it.
  await page.waitForTimeout(300)
  const selected = await page.evaluate(() => {
    const selection = document.getSelection()!
    const text = selection.toString()
    const retained = text.includes("Virtual probe question 25")
    const questions = (text.match(/Virtual probe question \d+/g) ?? []).length
    selection.removeAllRanges()
    return { retained, questions }
  })
  await page.waitForTimeout(300)
  const find = await page.evaluate(() => {
    const target = document.querySelector<HTMLElement>(
      '[data-message-id="virtual-qa-25"]'
    )
    const wasPlaceholder = target?.dataset.virtualTurn === "placeholder"
    const found = (
      window as unknown as { find: (text: string) => boolean }
    ).find("Virtual probe question 25")
    return { found, wasPlaceholder }
  })
  await page.waitForTimeout(500)
  const findAfter = await page.evaluate(() => {
    const target = document.querySelector<HTMLElement>(
      '[data-message-id="virtual-qa-25"]'
    )
    const scroller = document.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    if (!target || !scroller) return { visible: false, retained: false }
    const row = target.getBoundingClientRect()
    const view = scroller.getBoundingClientRect()
    return {
      visible: row.bottom > view.top && row.top < view.bottom,
      retained:
        document
          .getSelection()
          ?.toString()
          .includes("Virtual probe question 25") ?? false,
      rowTop: row.top,
      rowBottom: row.bottom,
      viewTop: view.top,
      viewBottom: view.bottom,
      selectionRow: document
        .getSelection()
        ?.anchorNode?.parentElement?.closest<HTMLElement>(".message-pair")
        ?.dataset.messageId,
    }
  })
  const report = { ...initial, selected, ...find, findAfter }
  console.log(JSON.stringify(report))
  if (
    url.includes("virtualTurns=1") &&
    (!report.placeholders || !report.wasPlaceholder)
  )
    throw new Error("Inconclusive: find target was not an unmounted turn")
  if (
    report.rows < 50 ||
    !report.selected.retained ||
    report.selected.questions !== report.rows ||
    !report.found ||
    !report.findAfter.retained ||
    (url.includes("virtualTurns=1") && !report.findAfter.visible)
  )
    throw new Error("Find or selection did not cover all loaded turns")

  // A background refetch can replace an old turn while it is offscreen.
  // Search text must follow the new authoritative pair, not its old snapshot.
  await page.evaluate(() => document.getSelection()?.removeAllRanges())
  const scroller = page.locator(".messages-scroll-view")
  const box = await scroller.boundingBox()
  if (!box) throw new Error("missing chat scroller")
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 5_000_000)
  await page.waitForTimeout(500)
  const targetRow = page.locator('[data-message-id="virtual-qa-25"]')
  const beforeKeyboard = await targetRow.getAttribute("data-virtual-turn")
  if (url.includes("virtualTurns=1")) {
    if (beforeKeyboard !== "placeholder")
      throw new Error("Inconclusive: keyboard target was not offscreen")
    await targetRow.locator("[data-virtual-find-proxy]").focus()
    await page
      .waitForFunction(
        () => {
          const active = document.activeElement as HTMLElement | null
          return (
            active?.tagName === "BUTTON" &&
            active.closest<HTMLElement>(".message-pair")?.dataset.messageId ===
              "virtual-qa-25"
          )
        },
        undefined,
        { timeout: 5_000 }
      )
      .catch(async (error) => {
        console.log(
          JSON.stringify({
            keyboardFailure: await page.evaluate(() => {
              const active = document.activeElement as HTMLElement | null
              const row = document.querySelector<HTMLElement>(
                '[data-message-id="virtual-qa-25"]'
              )
              return {
                activeTag: active?.tagName,
                activeText: active?.textContent?.slice(0, 100),
                activeRow:
                  active?.closest<HTMLElement>(".message-pair")?.dataset
                    .messageId,
                rowState: row?.dataset.virtualTurn,
                rowButtons: row?.querySelectorAll("button").length,
              }
            }),
          })
        )
        throw error
      })
  }
  const composer = page.getByTestId("chat-composer-textarea")
  await composer.fill("synthetic unsent draft")
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 5_000_000)
  await page.waitForTimeout(500)
  if ((await composer.inputValue()) !== "synthetic unsent draft")
    throw new Error("Composer draft changed while scrolling")
  const beforeUpdate = await targetRow.getAttribute("data-virtual-turn")
  if (url.includes("virtualTurns=1") && beforeUpdate !== "placeholder")
    throw new Error("Inconclusive: updated turn was not offscreen")
  const updated = {
    ...items[25],
    output: [
      {
        type: "text",
        content: `Virtual updated answer 25\n\n${"A longer synthetic paragraph. ".repeat(80)}`,
      },
    ],
  }
  const selectedBeforeUpdate = await page.evaluate((partial) => {
    const a = document.querySelector<HTMLElement>(
      '[data-message-id="virtual-qa-24"]'
    )
    const b = document.querySelector<HTMLElement>(
      '[data-message-id="virtual-qa-26"]'
    )
    if (!a || !b) throw new Error("Missing selection endpoints")
    const [first, last] =
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
        ? [a, b]
        : [b, a]
    const selection = document.getSelection()!
    selection.removeAllRanges()
    if (partial) {
      const start = first.querySelector("[data-virtual-find-proxy]")?.firstChild
      const end = last.querySelector("[data-virtual-find-proxy]")?.firstChild
      if (!(start instanceof Text) || !(end instanceof Text))
        throw new Error("Inconclusive: partial selection requires two proxies")
      // A backwards range also exercises the browser's anchor/focus direction.
      selection.setBaseAndExtent(end, end.length - 8, start, 8)
    } else {
      const range = document.createRange()
      range.setStart(first, 0)
      range.setEnd(last, last.childNodes.length)
      selection.addRange(range)
    }
    return selection.toString()
  }, mobile)
  if (!selectedBeforeUpdate.includes("Virtual probe answer 25"))
    throw new Error("Inconclusive: selected range missed the updated turn")
  await page.keyboard.press("Control+C")
  if (
    (await page.evaluate(() => navigator.clipboard.readText())) !==
    selectedBeforeUpdate
  )
    throw new Error("Initial native copy did not match the selected text")
  console.log(JSON.stringify({ selectedBeforeUpdate }))
  const replaced = await page.evaluate(
    async ({ thread, updated }) => {
      const sim = window.__dittoSimulator!
      const ok = sim.replaceFeedFixture(thread, "virtual-qa-25", updated)
      await sim.refetchConversations()
      return ok
    },
    { thread: id, updated }
  )
  if (!replaced) throw new Error("Synthetic pair was not replaced")
  await page.waitForTimeout(500)
  const selectedAfterUpdate = await page.evaluate(() =>
    document.getSelection()?.toString()
  )
  const selectionRetainedDuringUpdate =
    selectedAfterUpdate === selectedBeforeUpdate
  if (url.includes("virtualTurns=1") && !selectionRetainedDuringUpdate)
    throw new Error("Background refetch changed the active cross-row selection")
  // A selected proxy must not remain clipped when the reader scrolls it into
  // view; preserving text selection alone is not enough to preserve the UI.
  let selectedRowVisible = false
  for (let attempt = 0; attempt < 30; attempt++) {
    selectedRowVisible = await targetRow.evaluate((row) => {
      const viewport = row
        .closest(".messages-scroll-view")!
        .getBoundingClientRect()
      const rect = row.getBoundingClientRect()
      return rect.bottom > viewport.top && rect.top < viewport.bottom
    })
    if (selectedRowVisible) break
    await page.mouse.wheel(0, -700)
    await page.waitForTimeout(100)
  }
  if (!selectedRowVisible)
    throw new Error("Inconclusive: selected turn did not scroll into view")
  const visibleRowIsPlaceholder =
    (await targetRow.getAttribute("data-virtual-turn")) === "placeholder"
  if (visibleRowIsPlaceholder)
    throw new Error("A selected turn is blank when scrolled into view")
  const selectionAfterScroll = await page.evaluate(() =>
    document.getSelection()?.toString()
  )
  if (
    url.includes("virtualTurns=1") &&
    selectionAfterScroll !== selectedBeforeUpdate
  ) {
    console.log(
      JSON.stringify({
        selectionBeforeScroll: selectedBeforeUpdate,
        selectionAfterScroll,
      })
    )
    throw new Error("Scrolling a selected turn into view changed copied text")
  }
  if (url.includes("virtualTurns=1")) {
    const overlay = page.locator(
      '[data-virtual-selection-overlay="memory:virtual-qa-25"]'
    )
    await overlay
      .getByText("Virtual updated answer 25", { exact: false })
      .waitFor()
    await page.waitForFunction(() => {
      const row = document.querySelector<HTMLElement>(
        '[data-message-id="virtual-qa-25"]'
      )!
      const overlay = document.querySelector<HTMLElement>(
        '[data-virtual-selection-overlay="memory:virtual-qa-25"]'
      )!
      const a = row.getBoundingClientRect()
      const b = overlay.getBoundingClientRect()
      return (
        Math.abs(a.top - b.top) < 1 &&
        Math.abs(a.left - b.left) < 1 &&
        Math.abs(a.width - b.width) < 1 &&
        Math.abs(a.height - b.height) < 1
      )
    })
    const anchoredTop = (await targetRow.boundingBox())!.y
    await page.waitForTimeout(300)
    const settledTop = (await targetRow.boundingBox())!.y
    if (Math.abs(settledTop - anchoredTop) > 2)
      throw new Error("The restored selected turn moved after settling")
    await page.mouse.wheel(0, -100)
    await page.waitForTimeout(150)
    const alignedWhileScrolling = await overlay.evaluate((element) => {
      const row = document.querySelector<HTMLElement>(
        '[data-message-id="virtual-qa-25"]'
      )!
      const a = row.getBoundingClientRect()
      const b = element.getBoundingClientRect()
      return Math.abs(a.top - b.top) < 1 && Math.abs(a.left - b.left) < 1
    })
    if (!alignedWhileScrolling)
      throw new Error("Selected turn overlay moved away from its scroll anchor")
    if (
      (await page.evaluate(() => document.getSelection()?.toString())) !==
      selectedBeforeUpdate
    )
      throw new Error("Scrolling again changed the retained selection")
  }
  await page.keyboard.press("Control+C")
  const clipboard = await page.evaluate(() => navigator.clipboard.readText())
  if (clipboard !== selectedBeforeUpdate)
    throw new Error("Native copy changed the selected text")
  if ((await composer.inputValue()) !== "synthetic unsent draft")
    throw new Error("Composer draft changed during selected-row restoration")
  if (url.includes("virtualTurns=1")) {
    const overlay = page.locator(
      '[data-virtual-selection-overlay="memory:virtual-qa-25"]'
    )
    await overlay.getByRole("button", { name: "More actions" }).first().click()
    await page.getByRole("menu").waitFor({ state: "visible" })
    await page.mouse.wheel(0, 100)
    await page.waitForTimeout(150)
    if (!(await page.getByRole("menu").isVisible()))
      throw new Error("Scrolling closed the restored turn's action menu")
    await page.keyboard.press("Escape")
    await overlay.getByRole("button", { name: "More actions" }).first().focus()
  }
  await page.evaluate(() => document.getSelection()?.removeAllRanges())
  if (url.includes("virtualTurns=1")) {
    await page.waitForTimeout(150)
    if (
      !(await page
        .locator('[data-virtual-selection-overlay="memory:virtual-qa-25"]')
        .count())
    )
      throw new Error(
        "Releasing selection removed the focused restored control"
      )
    await composer.focus()
  }
  await page.waitForFunction(
    () => !document.querySelector("[data-virtual-selection-overlay]")
  )
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-message-id="virtual-qa-25"]')
        ?.textContent?.includes("Virtual updated answer 25"),
    undefined,
    { timeout: 15_000 }
  )
  if (url.includes("virtualTurns=1")) {
    await page.mouse.wheel(0, 5_000_000)
    // This row was interacted with: the prototype intentionally keeps it
    // mounted to avoid losing interactive state until that policy is refined.
    await page.waitForTimeout(250)
    const text = await targetRow.textContent()
    if (
      (text?.match(/Virtual updated answer 25/g) ?? []).length !== 1 ||
      text?.includes("Virtual probe answer 25")
    )
      throw new Error("The refreshed offscreen row has stale or duplicate text")
  }
  console.log(
    JSON.stringify({
      updateReflected: true,
      selectionRetainedDuringUpdate,
      beforeUpdate,
    })
  )
} finally {
  await browser.close()
}
