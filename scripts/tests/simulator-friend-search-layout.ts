#!/usr/bin/env bun
/**
 * Run against `bun run simulator --host 127.0.0.1 --port 3001`.
 * BROWSER=webkit also checks the Safari engine when installed.
 */
import { strict as assert } from "node:assert"
import { chromium, webkit } from "playwright"

const browserType = process.env.BROWSER === "webkit" ? webkit : chromium
const browser = await browserType.launch({ headless: true })

try {
  for (const viewport of [
    { width: 393, height: 852 },
    { width: 393, height: 500 },
    { width: 1280, height: 900 },
  ]) {
    const page = await browser.newPage({ viewport, hasTouch: true })
    try {
      // This layout check should not depend on which base-branch connector
      // avatar mock lands. Keep unrelated avatar fetch failures from invoking
      // the simulator's lazy-load recovery while the Friends surface is open.
      await page.route(
        /\/api\/v5\/users\/[^/]+\/connectors\/[^/]+\/avatars\/[^/]+/,
        (route) =>
          route.fulfill({ status: 404, contentType: "application/json" })
      )
      await page.goto(process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001")
      await page.waitForFunction(() => !!window.__dittoSimulator)
      await page.evaluate(() =>
        window.__dittoSimulator!.openSettingsTab("friends")
      )
      const search = page.getByRole("combobox", { name: "Add a friend" })
      await search.fill("river")
      const result = page.getByRole("option", { name: /rivertan/ })
      await result.waitFor()
      const reachable = await result.evaluate((element) => {
        const rect = element.getBoundingClientRect()
        return [0.25, 0.5, 0.75].every((fraction) =>
          element.contains(
            document.elementFromPoint(
              rect.x + rect.width / 2,
              rect.y + rect.height * fraction
            )
          )
        )
      })
      assert(
        reachable,
        `Search result is clipped at ${viewport.width}x${viewport.height}`
      )
      // A real touch must select the local fixture, not the section behind it.
      await result.tap()
      await page.waitForFunction(() => {
        const input = document.getElementById("friend-search-input")
        return input instanceof HTMLInputElement && input.value === ""
      })
      await page.getByText("@rivertan", { exact: true }).waitFor()
      console.log(
        `PASS ${browserType.name()} ${viewport.width}x${viewport.height}`
      )
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
