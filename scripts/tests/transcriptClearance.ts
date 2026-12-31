import assert from "node:assert/strict"
import type { Page } from "playwright"

/**
 * DITTO-5120: a header above the transcript (pull request, code task) must take
 * its height from the transcript, not push the transcript's end below the
 * visible pane. Focus the composer so its Memory/Auto row shows, scroll to the
 * latest message, and require that message to end above both.
 */
export async function assertLatestMessageClearsComposer(
  page: Page,
  label: string
): Promise<void> {
  await page.getByTestId("chat-composer-textarea").focus()
  await page.waitForTimeout(600)
  const at = await page.evaluate(() => {
    const visible = (selector: string) =>
      Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(
        (element) =>
          element.offsetHeight > 0 &&
          getComputedStyle(element).visibility === "visible"
      )
    const feed = visible(".messages-scroll-view")[0]
    const stage = feed?.closest<HTMLElement>(".chat-card-stage")
    const form = visible(".composer-form-body")[0]
    const last = visible(".messages-scroll-view .message-pair").at(-1)
    if (!feed || !stage || !form || !last) return null
    // column-reverse: 0 is the latest message.
    feed.scrollTop = 0
    const deck = visible(".composer-context-deck")[0]
    return {
      feedBottom: Math.round(feed.getBoundingClientRect().bottom),
      stageBottom: Math.round(stage.getBoundingClientRect().bottom),
      lastBottom: Math.round(last.getBoundingClientRect().bottom),
      composerTop: Math.round(
        Math.min(
          form.getBoundingClientRect().top,
          deck?.getBoundingClientRect().top ?? Infinity
        )
      ),
    }
  })
  assert.ok(at, `${label}: transcript or composer missing`)
  assert.ok(
    at.feedBottom <= at.stageBottom + 1,
    `${label}: transcript runs past the pane ${JSON.stringify(at)}`
  )
  assert.ok(
    at.lastBottom <= at.composerTop,
    `${label}: composer covers the latest message ${JSON.stringify(at)}`
  )
}
