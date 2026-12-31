// Run against the simulator preview with SIMULATOR_URL set to its origin.
// No live GitHub access. Measure from click dispatch through row visibility.
import assert from "node:assert/strict"
import { chromium } from "playwright"
import { assertLatestMessageClearsComposer } from "./transcriptClearance"

const origin = process.env.SIMULATOR_URL
if (!origin || !["localhost", "127.0.0.1"].includes(new URL(origin).hostname))
  throw new Error("Set SIMULATOR_URL to the local preview")
const browser = await chromium.launch()
try {
  for (const width of [390, 607]) {
    const page = await browser.newPage({
      viewport: { width, height: 809 },
      isMobile: true,
      hasTouch: true,
    })
    const renderFailures: string[] = []
    page.on("console", (msg) => {
      if (/\[ChatFeedErrorBoundary\]|Stale read from/.test(msg.text()))
        renderFailures.push(msg.text())
    })
    page.on("pageerror", (error) => renderFailures.push(error.message))
    const rows = page.locator(".personal-prs-row")
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true })
    page.setDefaultTimeout(10000)
    await page.goto(
      new URL("/code?simGitHub=ready&simRouting=url&simWire=1", origin).href
    )
    await rows.first().waitFor()
    // Exercise the normal inbox with its task composer still mounted.
    // Resize between populated visits to cover mobile and desktop owners.
    for (const size of [width, 1280, width]) {
      await page.setViewportSize({ width: size, height: 809 })
      await rows.filter({ hasText: "Clear the active reminder" }).click()
      await page.getByText(/selected time zone is passed/).waitFor()
      await page.locator(".pr-code").first().waitFor()
      // Short enough that the conversation has to scroll.
      await page.setViewportSize({ width: size, height: 600 })
      await assertLatestMessageClearsComposer(page, `PR chat ${size}px`)
      await page.setViewportSize({ width: size, height: 809 })
      await button("Back to Code").click()
      await rows.first().waitFor()
    }
    await button("Expand inbox").click()
    await page.locator(".composer-shell-root").waitFor({ state: "hidden" })
    await button("Hide bots").click()
    await rows.first().click()
    await button("Files").click()
    await page.locator(".pr-code").first().waitFor()
    const title = page.locator(".personal-pr-bar .code-task-bar-title")
    assert.ok(
      (await title.boundingBox())!.width > 150,
      "PR title squeezed by actions"
    )
    await button("Reviews").click()
    await page.getByText("src/calendar/format.ts:2").click()
    await page.locator('[data-focus="true"]').first().waitFor()
    await button("Checks").click()
    await page
      .getByText(/Open PR checks/)
      .first()
      .waitFor()
    await page
      .getByText(/Next PR/)
      .first()
      .click()
    await page
      .getByText(/Keep reminders/)
      .first()
      .waitFor()
    await page.goBack()
    await rows.first().waitFor()
    await button("Show bots").waitFor()
    // Exercise hydrated messages, day markers and an inline card, not
    // just empty threads. A silent boundary retry is a regression too.
    for (let pass = 0; pass < 3; pass++) {
      await rows.filter({ hasText: "Clear the active reminder" }).click()
      await page.getByText(/selected time zone is passed/).waitFor()
      await page.locator(".pr-code").first().waitFor()
      assert.equal(await page.locator(".pr-code").count(), 1)
      await button("Back to Code").click()
      await rows.first().waitFor()
    }
    const times: number[] = []
    for (let i = 0; i < 10; i++) {
      await rows.nth(i).click()
      await button("Files").waitFor()
      const start = performance.now()
      await button("Back to Code").click()
      await rows.nth(i).waitFor()
      times.push(Math.round(performance.now() - start))
      assert.equal(await button("Show bots").count(), 1)
    }
    await button("Show tasks").click()
    await page.locator(".composer-shell-root").waitFor({ state: "visible" })
    const sorted = times.toSorted((a, b) => a - b)
    console.log(
      JSON.stringify({ width, times, medianMs: (sorted[4]! + sorted[5]!) / 2 })
    )
    // Age cached data as if the review took a minute. Back must expose
    // the original inbox before unrelated slow revalidations finish.
    const row = rows.filter({ hasText: "Clear the active reminder" })
    await row.click()
    await page.locator(".pr-code").first().waitFor()
    await page.clock.setFixedTime(new Date(Date.now() + 60_000))
    const firstRequest = await page.evaluate(() => {
      const sim = window as unknown as {
        __dittoSimulator: { latency(ms: number): void }
        __dittoSimRequests: { seq: number }[]
      }
      sim.__dittoSimulator.latency(4000)
      return sim.__dittoSimRequests.at(-1)!.seq
    })
    const start = performance.now()
    await button("Back to Code").click()
    await page
      .getByRole("searchbox", { name: "Filter pull requests" })
      .waitFor()
    await row.waitFor()
    const elapsed = Math.round(performance.now() - start)
    const pending = await page.evaluate((seq) => {
      const sim = window as unknown as {
        __dittoSimRequests: { seq: number; end?: number; path: string }[]
      }
      return sim.__dittoSimRequests
        .filter((r) => r.seq > seq && !r.end)
        .map((r) => r.path.split("?")[0])
    }, firstRequest)
    for (const path of ["/projects", "/agent/jobs", "/sessions/active"]) {
      assert.ok(
        pending.some((p) => p?.endsWith(path)),
        "Expected pending " +
          path +
          " on return at " +
          width +
          "px after " +
          elapsed +
          "ms"
      )
    }
    console.log(JSON.stringify({ width, staleReturnMs: elapsed }))
    assert.deepEqual(renderFailures, [])
    await page.close()
  }
} finally {
  await browser.close()
}
