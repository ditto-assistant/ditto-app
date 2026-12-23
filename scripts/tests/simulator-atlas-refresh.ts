#!/usr/bin/env bun
/**
 * Regression for a saved-memory Atlas with no generated subjects yet.
 * Start `bun run simulator --host 127.0.0.1 --port 3001` first, then run
 * `bun run test:simulator-atlas-refresh`.
 */
import { chromium, type Page } from "playwright"

const baseURL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const browser = await chromium.launch({ headless: true })

async function openEmptyAtlas(): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  })
  page.on("pageerror", (error) =>
    console.error("Atlas page error:", error.message)
  )
  await page.addInitScript(() => {
    localStorage.setItem(
      "ditto-simulator-endpoint-overrides",
      JSON.stringify([
        {
          matcher: "/conversation-count",
          override: { status: 200, body: { count: 704 } },
        },
        {
          matcher: "/kg/atlas/status",
          override: {
            status: 200,
            body: {
              totalSubjects: 0,
              pendingCount: 0,
              edgeCount: 0,
              graphStale: true,
              lastBuiltAt: null,
              pendingSubjects: [],
            },
          },
        },
        {
          matcher: "/kg/graph",
          override: { status: 200, body: { nodes: [], edges: [] } },
        },
      ])
    )
  })

  const url = new URL(baseURL)
  url.searchParams.set("skipTos", "1")
  url.searchParams.set("snapshot", "memories:map")
  await page.goto(url.toString(), { waitUntil: "networkidle" })
  await page.getByText("Your memories are saved.").waitFor({ timeout: 20_000 })
  if (await page.getByRole("button", { name: "Start a chat" }).isVisible()) {
    throw new Error("saved memories were presented as an empty account")
  }
  return page
}

try {
  const page = await openEmptyAtlas()
  // Simulate completion of the first background KG sync while the Atlas stays
  // mounted. The initial status remains at zero to prove the graph polling path
  // can recover independently of the existing pending-subject status poll.
  await page.evaluate(() =>
    window.__dittoSimulator?.clearEndpointOverride("/kg/graph")
  )
  try {
    // The graph polls every 30 seconds. Under the preceding three viewport
    // browser shards, the first scheduled poll can miss a cycle, so allow two
    // intervals while still requiring recovery without navigation or retry.
    await page
      .getByText("Daily Life & Planning")
      .first()
      .waitFor({ timeout: 75_000 })
  } catch (error) {
    await page.screenshot({
      path: ".tmp/atlas-refresh-failure.png",
      fullPage: true,
    })
    console.error("Atlas after background sync:", {
      url: page.url(),
      mainContent: await page.locator("#main-content").count(),
      tabpanels: await page.getByRole("tabpanel").count(),
      body: (await page.locator("body").innerText()).slice(-500),
    })
    throw error
  }
  if (await page.getByText("Your memories are saved.").isVisible()) {
    throw new Error("empty Atlas persisted after the first subjects appeared")
  }

  const failurePage = await openEmptyAtlas()
  await failurePage.evaluate(() => {
    window.__dittoSimulator?.setEndpointOverride("/kg/graph", {
      status: 500,
      body: { error: "simulated graph failure" },
      delayMs: 3000,
    })
    // Returning to a visible tab uses the same refetch path without another
    // 30-second wait, so this checks the failed-poll behavior promptly.
    document.dispatchEvent(new Event("visibilitychange"))
  })
  await failurePage.waitForTimeout(250)
  if (!(await failurePage.getByText("Your memories are saved.").isVisible())) {
    console.error(
      "Atlas during poll:",
      (await failurePage.getByRole("tabpanel").innerText()).slice(0, 300)
    )
    throw new Error("background poll replaced the saved-memory state")
  }
  await failurePage
    .getByText("Couldn't load your memory atlas.")
    .waitFor({ timeout: 10_000 })
  if (
    await failurePage
      .getByText("Something went wrong loading this panel.")
      .isVisible()
  ) {
    throw new Error("failed poll escaped to the panel error boundary")
  }
  await failurePage.evaluate(() =>
    window.__dittoSimulator?.clearEndpointOverride("/kg/graph")
  )
  await failurePage.getByRole("button", { name: "Try again" }).click()
  await failurePage
    .getByText("Daily Life & Planning")
    .first()
    .waitFor({ timeout: 10_000 })

  console.log("✓ saved memories show a truthful empty state")
  console.log("✓ mounted Atlas populates after KG sync without navigation")
  console.log(
    "✓ failed poll stays in the Atlas error state and recovers on retry"
  )
} finally {
  await browser.close()
}
