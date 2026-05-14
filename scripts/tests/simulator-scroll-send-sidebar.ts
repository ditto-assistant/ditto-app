#!/usr/bin/env bun
/**
 * Smoke test: simulator + send message + open Files sidebar, assert chat scroll
 * does not snap to the top of the thread. Requires `bun run simulator` on :3001.
 */
import { chromium } from "playwright"

type ScrollMetrics =
  | {
      scrollTop: number
      maxScroll: number
      distanceFromBottom: number
      fractionFromTop: number
    }
  | { error: "no_scroll_view" }

function scrollScript(): ScrollMetrics {
  const el = document.querySelector(
    ".messages-scroll-view"
  ) as HTMLElement | null
  if (!el) return { error: "no_scroll_view" }
  const max = el.scrollHeight - el.clientHeight
  const scrollTop = el.scrollTop
  return {
    scrollTop,
    maxScroll: max,
    distanceFromBottom: max - scrollTop,
    fractionFromTop: max > 0 ? scrollTop / max : 0,
  }
}

async function main() {
  const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({
    viewport: { width: 1600, height: 900 },
  })

  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 })
  await page.getByRole("button", { name: "Long Scroll Fixture" }).click()
  await page.waitForTimeout(500)

  await page.evaluate(() => {
    const el = document.querySelector(
      ".messages-scroll-view"
    ) as HTMLElement | null
    if (el) el.scrollTop = el.scrollHeight - el.clientHeight
  })

  const atBottomBeforeSend = await page.evaluate(scrollScript)
  await page
    .getByRole("textbox", { name: "Message Ditto" })
    .fill("Simulator scroll smoke: send then open Files sidebar.")
  await page.getByRole("button", { name: "Send message" }).last().click()

  // Simulator streams over several seconds — wait until content is visibly growing
  await page.getByText(/Simulator streamed response paragraph 2/).waitFor({
    state: "visible",
    timeout: 120_000,
  })

  const beforeSidebarOpen = await page.evaluate(scrollScript)
  await page.getByRole("button", { name: "Open files preview" }).last().click()
  await page.waitForTimeout(1200)

  const afterOpen = await page.evaluate(scrollScript)

  const fromProbe = await page.evaluate(() => {
    const fn = (
      window as unknown as {
        __dittoReadChatScroll?: () => Record<string, unknown>
      }
    ).__dittoReadChatScroll
    return typeof fn === "function" ? fn() : null
  })

  console.log(
    JSON.stringify(
      {
        atBottomBeforeSend,
        beforeSidebarOpen,
        afterOpen,
        window__dittoReadChatScroll: fromProbe,
      },
      null,
      2
    )
  )

  if ("error" in afterOpen) {
    console.error("FAIL: messages scroll view missing after opening Files")
    process.exitCode = 1
    await browser.close()
    return
  }

  if (afterOpen.maxScroll > 300 && afterOpen.fractionFromTop < 0.15) {
    console.error(
      "FAIL: scroll looks pinned to top of thread (fractionFromTop < 0.15 with long content)."
    )
    process.exitCode = 1
    await browser.close()
    return
  }

  console.log("PASS: send → open Files did not snap scroll to top.")
  await browser.close()
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
