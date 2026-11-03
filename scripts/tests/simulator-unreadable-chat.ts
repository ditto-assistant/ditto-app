#!/usr/bin/env bun
/**
 * Browser probe for DITTO-2150: selecting a chat id the user cannot read (a
 * link to a deleted chat, an id from another space or account) must not leave
 * the app sitting on that id.
 *
 *   SIMULATOR_URL=http://127.0.0.1:3018 bun scripts/tests/simulator-unreadable-chat.ts
 *
 * The simulator answers its own fetches in-page, so requests are read from
 * `window.__dittoSimRequests`, not Playwright's network log.
 *
 * Opening the id fires one burst of reads for it on both builds (six on
 * 2026-11-03); that burst is how the app learns the id is unreadable, so it is
 * reported, not asserted. What discriminates is what happens after the lookup
 * answers 404. On the unfixed build the selection stays on the dead id, the
 * feed shows an empty chat with no notice, and a send still writes to it. The
 * fixed build falls back to Main with a "Couldn't open that chat" notice and
 * sends nothing more for that id.
 */
import { chromium } from "playwright"

const url = process.env.SIMULATOR_URL
if (!url) throw new Error("SIMULATOR_URL is required")
const UNREADABLE = "sim-deleted-2150"

const browser = await chromium.launch()
const failures: string[] = []
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
  const pageErrors: string[] = []
  page.on("pageerror", (error) => pageErrors.push(String(error)))
  await page.goto(url)
  await page.locator("#main-content").waitFor()
  await page.waitForFunction(() => !!window.__dittoSimulator)
  await page.waitForTimeout(1500)

  const requestsForId = () =>
    page.evaluate(
      (id) =>
        (window.__dittoSimRequests ?? [])
          .filter((r) => decodeURIComponent(r.path).includes(id))
          .map((r) => `${r.method} ${r.path}`),
      UNREADABLE
    )

  await page.evaluate(() => {
    window.__dittoSimRequests = []
  })
  await page.evaluate(
    (id) => window.__dittoSimulator?.openThread(id),
    UNREADABLE
  )
  await page.waitForTimeout(1500)
  const noticeShown =
    (await page.getByText("Couldn't open that chat").count()) > 0
  const burst = await requestsForId()
  console.log(`opening the id: ${burst.length} requests`)
  for (const request of burst) console.log(`  ${request}`)

  const composer = page.locator("textarea").first()
  await composer.click()
  await composer.fill("hello from the DITTO-2150 probe")
  await composer.press("Enter")
  await page.waitForTimeout(3000)
  const afterSend = (await requestsForId()).slice(burst.length)
  console.log(`after a send: ${afterSend.length} more`)
  for (const request of afterSend) console.log(`  ${request}`)

  if (!noticeShown) failures.push('no "Couldn\'t open that chat" notice')
  if (afterSend.length > 0)
    failures.push(`a send still requested the unreadable id`)
  if (pageErrors.length > 0) failures.push(`page errors: ${pageErrors}`)
} finally {
  await browser.close()
}

if (failures.length > 0) {
  console.log(`Result: FAIL\n${failures.map((f) => `  - ${f}`).join("\n")}`)
  process.exit(1)
}
console.log("Result: PASS")
