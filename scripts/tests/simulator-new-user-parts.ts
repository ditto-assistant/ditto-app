#!/usr/bin/env bun
/**
 * DITTO-2320: a scripted socket reply must survive a history reset for a
 * fresh account, just as it does for the established-account control.
 * Run against a simulator server with SIMULATOR_URL (default port 3001).
 * This exercises in-page refetches, not cross-reload storage persistence.
 */
import { strict as assert } from "node:assert"
import { mkdir } from "node:fs/promises"
import { chromium } from "playwright"

const base = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
const out = process.env.PARTS_ARTIFACTS ?? "artifacts/new-user-parts"
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROME_PATH,
})
const failures: string[] = []
try {
  for (const scenario of ["new-user", "default"]) {
    for (const width of [1280, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 860 },
      })
      const page = await context.newPage()
      const issues: string[] = []
      page.on("pageerror", (error) => issues.push(error.message))
      // No request from this fixture may reach an actual backend/provider.
      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url())
        if (url.origin === new URL(base).origin) return route.continue()
        if (/^https?:$/.test(url.protocol)) return route.abort()
        return route.continue()
      })
      const answer = `Structured history receipt ${scenario} ${width}`
      const prompt = `Keep this test turn ${scenario} ${width}`
      try {
        await page.goto(`${base}/?scenario=${scenario}&simWs=1`, {
          waitUntil: "domcontentloaded",
          timeout: 120_000,
        })
        await page.waitForFunction(() => !!window.__dittoSimulator, null, {
          timeout: 60_000,
        })
        const welcome = page.getByTestId("welcome-modal")
        const shown = await welcome
          .waitFor({ state: "visible", timeout: 15_000 })
          .then(() => true)
          .catch(() => false)
        if (shown) {
          const consent = page.locator("#welcome-consent")
          if (await consent.count()) await consent.check()
          const start = page.getByTestId("welcome-start-chatting")
          await (
            (await start.count()) ? start : page.getByTestId("welcome-continue")
          ).click()
          await welcome.waitFor({ state: "detached" })
        }
        await page.evaluate((text) => {
          ;(
            window as unknown as { __dittoSimReplyMarkdown: string }
          ).__dittoSimReplyMarkdown = text
          window.__dittoSimulator!.openMainThread()
        }, answer)
        const composer = page.getByTestId("chat-composer-textarea")
        await composer.fill(prompt)
        await composer.press("Enter")
        const feed = page.locator(".messages-scroll-view")
        await feed.getByText(answer, { exact: true }).waitFor({
          timeout: 30_000,
        })
        // Wait for the simulator store, independently of the optimistic view.
        await page.waitForFunction(
          ({ prompt, answer }) =>
            window.__dittoSimulator?.hasStoredExchange(prompt, answer) === true,
          { prompt, answer },
          { timeout: 30_000 }
        )
        await page.evaluate(() => window.__dittoSimulator!.resetConversations())
        await feed.getByText(answer, { exact: true }).waitFor({
          timeout: 10_000,
        })
        assert.equal(await feed.getByText(answer, { exact: true }).count(), 1)
        await page.evaluate(() =>
          window.__dittoSimulator!.refetchConversations()
        )
        await feed.getByText(answer, { exact: true }).waitFor({
          timeout: 10_000,
        })
        assert.equal(await feed.getByText(prompt, { exact: true }).count(), 1)
        await page.screenshot({ path: `${out}/${scenario}-${width}.png` })
        assert.deepEqual(issues, [], `${scenario}/${width}: browser errors`)
        console.log(`PASS parts-history ${scenario} ${width}: reset + refetch`)
      } catch (error) {
        await page
          .screenshot({ path: `${out}/${scenario}-${width}-failure.png` })
          .catch(() => undefined)
        failures.push(`${scenario}/${width}: ${String(error)}`)
        console.error(
          `FAIL parts-history ${scenario} ${width}: ${String(error)}`
        )
      } finally {
        await context.close()
      }
    }
  }
} finally {
  await browser.close()
}
assert.deepEqual(
  failures,
  [],
  "Structured conversation history browser failures"
)
