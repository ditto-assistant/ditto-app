import type { Page } from "playwright"
import { SIMULATOR_USER_ID } from "../../src/simulator/simulatorConfig"

export async function runMobileCompactionDrawer(
  page: Page,
  viewportId: string
) {
  if (viewportId === "desktop")
    return { skipped: "desktop keeps timeline summaries" }
  page.setDefaultTimeout(15_000)
  const fixtures = [903, 902, 901].map((id, index) => ({
    id,
    createdAt: `2026-10-13T12:0${3 - index}:00Z`,
    foldedPairs: 10,
    anchorPairID: `sim-long-${30 - index * 10}`,
    anchorTimestamp: `2025-01-01T12:${30 - index * 10}:00Z`,
    compactedState: {
      currentObjective: `Summary ${3 - index}: keep the conversation usable`,
      knowledgeDiff: "Earlier decisions stay available in the bottom drawer.",
      activeConstraints:
        "Keep the composer attached to the screen or keyboard.",
      summary: "A long summary stays scrollable inside its drawer. ".repeat(50),
    },
  }))
  const composer = page.getByTestId("chat-composer-textarea")
  const draft = "My draft survives opening and closing conversation summaries"
  await composer.fill(draft)
  const input = await composer.elementHandle()
  await page.evaluate(
    ({ items, userID }) => {
      window.__dittoSimulator!.setEndpointOverride(
        "/api/v5/threads/sim-history-long/compactions",
        {
          status: 200,
          method: "GET",
          body: { threadID: "sim-history-long", items },
        }
      )
      const latest = items[0]!
      window.__dittoSimulator!.emitChatFrame({
        type: "compaction.status",
        topic: `user:${userID}`,
        graphID: "",
        eventID: "mobile-drawer-compaction",
        threadID: "sim-history-long",
        agentID: "sim-history-long",
        status: "completed",
        createdAt: latest.createdAt,
        data: {
          sessionID: "sim-history-long",
          status: "completed",
          compactionID: latest.id,
          foldedPairs: latest.foldedPairs,
          anchorPairID: latest.anchorPairID,
          anchorTimestamp: latest.anchorTimestamp,
          lastCompactedAt: latest.createdAt,
          compactedState: latest.compactedState,
        },
      })
    },
    { items: fixtures, userID: SIMULATOR_USER_ID }
  )
  const trigger = page.locator(
    '[data-testid="compaction-drawer-trigger"]:visible'
  )
  await trigger.waitFor({ state: "visible" })
  // The whole compacted notice belongs to the footer, including live progress.
  if (
    await page
      .locator(
        '.messages-scroll-view [data-testid="compaction-marker"], .messages-scroll-view [data-testid="compaction-live"]'
      )
      .count()
  )
    throw new Error("Mobile compaction notice remains inside the chat")
  await trigger.tap()
  const drawer = page.getByTestId("compaction-summary-drawer")
  const index = page.getByTestId("compaction-index")
  await drawer.waitFor({ state: "visible" })
  await page.waitForFunction(() =>
    document
      .querySelector('[data-testid="compaction-index"]')
      ?.textContent?.includes("Compaction 3 of 3")
  )
  const indexCount = await index.count()
  if (await page.locator('[data-slot="dialog-overlay"]').count())
    throw new Error("Mobile summary opened a modal over the chat")
  if (
    !(await drawer.evaluate((node) => !!node.closest(".mobile-command-region")))
  )
    throw new Error("Summary is not in the attached composer drawer")
  await drawer.getByRole("button", { name: "Older compaction" }).tap()
  await page.waitForFunction(() =>
    document
      .querySelector('[data-testid="compaction-index"]')
      ?.textContent?.includes("Compaction 2 of 3")
  )
  if (!(await drawer.innerText()).includes("Summary 2:"))
    throw new Error("Older summary is missing")
  await drawer.getByRole("button", { name: "Newer compaction" }).tap()
  const layout = await drawer.evaluate((node) => {
    const footer = node
      .closest(".mobile-command-region")!
      .getBoundingClientRect()
    const body = node.querySelector<HTMLElement>(
      '[data-testid="compaction-summary-body"]'
    )!
    return {
      drawerTop: node.getBoundingClientRect().top,
      footerBottom: footer.bottom,
      viewportHeight: window.visualViewport!.height,
      scrollHeight: body.scrollHeight,
      clientHeight: body.clientHeight,
      horizontalOverflow:
        document.documentElement.scrollWidth > window.innerWidth,
    }
  })
  if (
    layout.drawerTop < -1 ||
    Math.abs(layout.footerBottom - layout.viewportHeight) > 1 ||
    layout.horizontalOverflow
  )
    throw new Error(
      `Summary drawer geometry is wrong: ${JSON.stringify(layout)}`
    )
  if (layout.scrollHeight <= layout.clientHeight)
    throw new Error("Long summary is not scrollable")
  await page.screenshot({
    path: `/private/tmp/ditto-compaction-drawer-${viewportId}.png`,
  })
  await drawer.getByRole("button", { name: "Close", exact: true }).tap()
  await drawer.waitFor({ state: "detached" })
  await composer.focus()
  // The keyboard, as Android Chrome delivers it with
  // interactive-widget=resizes-content (index.html): the layout viewport
  // shrinks by the keyboard's height and nothing pans. The old fixture faked a
  // visual-viewport pan (offsetTop 60) over a full-height layout, the
  // resizes-visual model the shell deliberately stopped following, so it
  // measured a keyboard Android no longer produces for this app.
  const fullSize = page.viewportSize()!
  await page.setViewportSize({
    width: fullSize.width,
    height: fullSize.height - 350,
  })
  await page.waitForTimeout(350)
  await trigger.tap()
  await drawer.waitFor({ state: "visible" })
  await page.waitForTimeout(350)
  const keyboardLayout = await drawer.evaluate((node) => {
    const vv = window.visualViewport!
    const footer = node
      .closest(".mobile-command-region")!
      .getBoundingClientRect()
    const header = document
      .querySelector(".shell-header")!
      .getBoundingClientRect()
    const input = document.querySelector<HTMLTextAreaElement>(
      '[data-testid="chat-composer-textarea"]'
    )!
    return {
      top: node.getBoundingClientRect().top,
      headerBottom: header.bottom,
      bottom: footer.bottom,
      visibleBottom: vv.offsetTop + vv.height,
      layoutHeight: window.innerHeight,
      keyboardOpen: document.body.classList.contains("kb-open"),
      focused: document.activeElement === input,
    }
  })
  if (
    !keyboardLayout.keyboardOpen ||
    keyboardLayout.top < keyboardLayout.headerBottom - 1 ||
    Math.abs(keyboardLayout.bottom - keyboardLayout.visibleBottom) > 1 ||
    !keyboardLayout.focused
  )
    throw new Error(
      `Keyboard-open summary drawer does not fit or lost focus: ${JSON.stringify(keyboardLayout)}`
    )
  await page.screenshot({
    path: `/private/tmp/ditto-compaction-keyboard-${viewportId}.png`,
  })
  await drawer.getByRole("button", { name: "Close", exact: true }).tap()
  await drawer.waitFor({ state: "detached" })
  // A keyboard or assistive-tech user can move focus into the drawer.
  await trigger.tap()
  await drawer.waitFor({ state: "visible" })
  await drawer.getByRole("button", { name: "Close", exact: true }).focus()
  await page.keyboard.press("Escape")
  await drawer.waitFor({ state: "detached" })
  await page.waitForFunction(() => {
    const active = document.activeElement as HTMLElement | null
    return (
      !!active?.isConnected &&
      !!active.closest(".mobile-command-region") &&
      (active.matches('[data-testid="chat-composer-textarea"]') ||
        active.matches('[data-testid="compaction-drawer-trigger"]'))
    )
  })
  const retained = await composer.evaluate(
    (node, original) => ({
      sameInput: node === original,
      draft: (node as HTMLTextAreaElement).value,
    }),
    input
  )
  if (!retained.sameInput || retained.draft !== draft)
    throw new Error(
      "Summary navigation replaced the composer or lost its draft"
    )
  await page.evaluate((userID) => {
    window.__dittoSimulator!.emitChatFrame({
      type: "compaction.status",
      topic: `user:${userID}`,
      graphID: "",
      threadID: "sim-history-long",
      agentID: "sim-history-long",
      status: "running",
      data: {
        sessionID: "sim-history-long",
        status: "running",
        rawBufferCount: 12,
      },
    })
  }, SIMULATOR_USER_ID)
  await page.waitForFunction(
    () =>
      !!document.querySelector(
        '.mobile-command-region button[title="Compacting conversation…"]'
      )
  )
  if (
    await page
      .locator('.messages-scroll-view [data-testid="compaction-live"]')
      .count()
  )
    throw new Error("Compaction progress still covers the chat")
  return {
    layout,
    keyboardLayout,
    summariesNavigable: true,
    draftRetained: true,
    mobileNoticesInDrawer: true,
    index: indexCount,
  }
}
