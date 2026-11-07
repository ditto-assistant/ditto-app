#!/usr/bin/env bun
/** DITTO-1937: authoritative catalog completion retires the connect review.
 * This is a simulated provider boundary, never live OAuth proof.
 */
import { strict as assert } from "node:assert"
import { mkdir } from "node:fs/promises"
import { chromium } from "playwright"

const base = process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173"
const artifacts = process.env.QA_ARTIFACTS ?? ".tmp/composio-review"
await mkdir(artifacts, { recursive: true })
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH,
})
let failures = 0
try {
  for (const width of [1280, 560]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
    })
    const page = await context.newPage()
    // Block real third parties. Only the locally served simulator executes.
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url())
      return url.origin === new URL(base).origin
        ? route.continue()
        : route.abort()
    })
    await page.goto(`${base}/connections/apps`)
    await page.waitForFunction(() => !!window.__dittoSimulator)
    await page
      .getByRole("button", { name: "Connect Notion", exact: true })
      .click()
    const review = page.getByRole("region", {
      name: "Review Notion connection",
    })
    await review.waitFor()
    assert.equal(
      await review.getByRole("button", { name: "Continue to Notion" }).count(),
      1
    )
    console.log(`PASS width=${width} unavailable app opens access review`)

    // Supply provider input to the real query/retention/rendering path.
    // A callback or popup closure alone must not dismiss an unfinished grant.
    await page.evaluate(() => {
      window.__dittoSimulator!.setEndpointOverride(
        /\/composio\/apps(?:\?.*)?$/,
        {
          method: "GET",
          status: 200,
          body: {
            apps: [
              {
                slug: "notion",
                name: "Notion",
                description: "Scoped QA fixture",
                categories: ["Productivity"],
                toolCount: 53,
                triggerCount: 0,
                authSchemes: ["OAUTH2"],
                noAuth: false,
                iconUrl: "",
                source: "composio",
                maxConnections: 10,
                connectionStatus: "connecting",
                connections: [
                  {
                    id: "qa-notion",
                    status: "INITIATED",
                    alias: "QA workspace",
                  },
                ],
              },
            ],
            total: 1,
            categories: ["Productivity"],
          },
        }
      )
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "apps:composio-connection-complete",
          newValue: JSON.stringify({
            connectionId: "qa-notion",
            completedAt: Date.now(),
          }),
        })
      )
    })
    await page.getByRole("button", { name: "Open Notion" }).waitFor()
    // Simulator fetches are handled in-page, so Playwright response events
    // cannot observe them. Require the new result in the DOM and all observed
    // catalog queries settled before sampling the review after paint.
    await page.getByText("QA workspace", { exact: true }).waitFor()
    await page.waitForFunction(() => {
      const queries = window
        .__dittoSimulator!.queryStates()
        .filter(
          (query) =>
            query.queryKey[0] === "composio-apps" && query.observerCount > 0
        )
      return (
        queries.length > 0 &&
        queries.every((query) => query.fetchStatus === "idle")
      )
    })
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            const channel = new MessageChannel()
            channel.port1.onmessage = () => {
              channel.port1.close()
              channel.port2.close()
              resolve()
            }
            channel.port2.postMessage(null)
          })
        })
    )
    assert.equal(await review.count(), 1)
    console.log(
      `PASS width=${width} callback plus INITIATED catalog preserves access review`
    )

    await page.evaluate(() => {
      window.__dittoSimulator!.setEndpointOverride(
        /\/composio\/apps(?:\?.*)?$/,
        {
          method: "GET",
          status: 200,
          body: {
            apps: [
              {
                slug: "notion",
                name: "Notion",
                description: "Scoped QA fixture",
                categories: ["Productivity"],
                toolCount: 53,
                triggerCount: 0,
                authSchemes: ["OAUTH2"],
                noAuth: false,
                iconUrl: "",
                source: "composio",
                maxConnections: 10,
                connectionStatus: "connected",
                connections: [
                  { id: "qa-notion", status: "ACTIVE", alias: "QA workspace" },
                ],
              },
            ],
            total: 1,
            categories: ["Productivity"],
          },
        }
      )
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "apps:composio-connection-complete",
        })
      )
    })
    await page.getByRole("button", { name: "Open Notion" }).waitFor()
    try {
      await review.waitFor({ state: "detached", timeout: 5000 })
      assert.equal(new URL(page.url()).searchParams.has("connect"), false)
      console.log(
        `PASS width=${width} ACTIVE catalog closes review and clears deep link without reload`
      )
    } catch {
      failures++
      console.log(
        `FAIL width=${width} ACTIVE catalog leaves stale Continue to Notion review`
      )
    }
    await page.screenshot({
      path: `${artifacts}/review-${width}.png`,
      fullPage: true,
    })
    await context.close()
  }
} finally {
  await browser.close()
}
assert.equal(
  failures,
  0,
  `${failures} stale review(s); provider boundary is simulated`
)
