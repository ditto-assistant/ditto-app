#!/usr/bin/env bun
// Product-discovery fixtures, never provider compatibility or OAuth proof.
import { chromium } from "playwright"
import assert from "node:assert/strict"
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(
    `${process.env.SIMULATOR_URL ?? "http://127.0.0.1:3840/"}?nativeState=write-upgrade`
  )
  await page.waitForFunction(
    () => !!window.__dittoSimulator,
    {},
    { timeout: 120000 }
  )
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("apps"))
  await page.getByRole("button", { name: "Connected", exact: true }).click()
  assert.equal(await page.getByText("TeamSnap ONE", { exact: true }).count(), 0)
  await page.getByRole("button", { name: "All apps", exact: true }).click()
  await page
    .getByRole("searchbox", { name: "Search connections", exact: true })
    .fill("TeamSnap")
  // Search is debounced. Existing off-screen rows being attached does not
  // prove the filtered result has landed or is visible in the capture.
  const catalog = page.getByRole("region", {
    name: "Connection directory",
    exact: true,
  })
  await catalog.getByText("Slack", { exact: true }).waitFor({ state: "hidden" })
  const classic = catalog.locator(".v2-settings-row").filter({
    has: page.getByRole("button", {
      name: "Open TeamSnap Classic",
      exact: true,
    }),
  })
  const one = catalog
    .locator(".v2-settings-row")
    .filter({ has: page.getByText("TeamSnap ONE", { exact: true }) })
  await classic.waitFor()
  await one.getByText("Coming soon", { exact: true }).waitFor()
  await classic.scrollIntoViewIfNeeded()
  assert.equal(await one.getByRole("button").count(), 0)
  assert.equal(await one.getByRole("link").count(), 0)
  assert.equal(await one.locator('[role="button"]').count(), 0)
  for (const row of [classic, one]) {
    const logo = row.locator("img").first()
    assert.equal(
      await logo.getAttribute("src"),
      "/assets/integrations/teamsnap-icon.png"
    )
    await logo.evaluate((img: HTMLImageElement) => img.decode())
    assert.equal(
      await logo.evaluate((img: HTMLImageElement) => img.naturalWidth),
      843
    )
  }
  await page.screenshot({ path: ".tmp/teamsnap-versions-desktop.png" })
  await page.setViewportSize({ width: 393, height: 852 })
  for (const row of [classic, one]) {
    const box = await row.boundingBox()
    assert.ok(box && box.x >= 0 && box.x + box.width <= 394)
  }
  await page.screenshot({ path: ".tmp/teamsnap-versions-mobile.png" })
  await classic
    .getByRole("button", { name: "Open TeamSnap Classic", exact: true })
    .click()
  await page
    .getByRole("dialog")
    .getByRole("heading", { name: "TeamSnap Classic", exact: true })
    .waitFor()
  await page
    .getByRole("dialog")
    .getByText("Read only", { exact: true })
    .first()
    .waitFor()
  console.log(
    "PASS Classic and ONE are distinct searchable products with official loaded icon; ONE has no action; Classic opens real account management; desktop/mobile rows fit"
  )
  await page.close()

  const control = await browser.newPage()
  await control.goto(`${process.env.SIMULATOR_URL ?? "http://127.0.0.1:3840/"}`)
  await control.waitForFunction(() => !!window.__dittoSimulator)
  await control.evaluate(() => window.__dittoSimulator!.openSettingsTab("apps"))
  await control.getByRole("button", { name: "All apps", exact: true }).click()
  await control
    .getByRole("searchbox", { name: "Search connections", exact: true })
    .fill("TeamSnap")
  await control.waitForTimeout(500)
  assert.equal(
    await control.getByText("TeamSnap ONE", { exact: true }).count(),
    0
  )
  console.log(
    "PASS ONE discovery is absent without an enabled Classic catalog entry; no extra connector or entitlement"
  )
  await control.close()
} finally {
  await browser.close()
}
