#!/usr/bin/env bun
// Synthetic OAuth receipts only: no provider grants, production or API writes.
import { chromium } from "playwright"
import { expect } from "playwright/test"
import assert from "node:assert/strict"

const browser = await chromium.launch()
async function open(mode = "write-available") {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(
    `${process.env.SIMULATOR_URL ?? "http://127.0.0.1:3840/"}?nativeState=${mode}`
  )
  await page.waitForFunction(
    () => !!window.__dittoSimulator,
    {},
    { timeout: 120000 }
  )
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("apps"))
  await page.getByRole("button", { name: "All apps", exact: true }).click()
  const row = page.locator(".v2-settings-row").filter({
    has: page.getByRole("button", {
      name: "Open TeamSnap Classic",
      exact: true,
    }),
  })
  await row.getByRole("button", { name: "Connect", exact: true }).click()
  const dialog = page.getByRole("dialog", {
    name: "TeamSnap Classic",
    exact: true,
  })
  await dialog.getByRole("checkbox", { name: /Write access/ }).waitFor()
  return { page, dialog }
}
try {
  for (const write of [true, false]) {
    const { page, dialog } = await open()
    const choice = dialog.getByRole("checkbox", { name: /Write access/ })
    assert.equal(await choice.isChecked(), true)
    if (!write) await choice.uncheck()
    let popupCount = 0
    page.on("popup", () => popupCount++)
    await page.waitForTimeout(350) // Let the existing drawer entrance settle before capture.
    await page.screenshot({
      path: `.tmp/initial-access-${write ? "write" : "read"}-desktop.png`,
    })
    await page.setViewportSize({ width: 393, height: 852 })
    const label = choice.locator("..")
    const bounds = await label.boundingBox()
    assert.ok(
      bounds &&
        bounds.height >= 44 &&
        bounds.x >= 0 &&
        bounds.x + bounds.width <= 393
    )
    assert.equal(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
      true
    )
    await page.waitForTimeout(350) // Let the existing drawer entrance settle before capture.
    await page.screenshot({
      path: `.tmp/initial-access-${write ? "write" : "read"}-mobile.png`,
    })
    const popupPromise = page.waitForEvent("popup")
    await dialog
      .getByRole("button", { name: "Connect TeamSnap Classic", exact: true })
      .click()
    const popup = await popupPromise
    await popup.waitForURL(/native_access=/)
    assert.equal(
      new URL(popup.url()).searchParams.get("native_access"),
      write ? "read_write" : "read"
    )
    assert.equal(await choice.isDisabled(), true)
    assert.equal(await choice.isChecked(), write)
    // No second app-side confirmation; a single submitted provider flow.
    assert.equal(
      await page
        .getByRole("dialog", { name: /Enable editing|Allow read and write/ })
        .count(),
      0
    )
    await popup.waitForEvent("close", { timeout: 15000 })
    await dialog
      .getByText(write ? "Read and write access" : "Read only", { exact: true })
      .waitFor()
    assert.equal(popupCount, 1)
    assert.equal(
      await dialog
        .getByRole("button", { name: "Enable editing", exact: true })
        .count(),
      write ? 0 : 1
    )
    console.log(
      `PASS initial ${write ? "write" : "read-only"} choice: one POST, one popup, canonical grant, desktop/mobile`
    )
    await page.close()
  }
  const { page, dialog } = await open("write-initial-denied")
  const choice = dialog.getByRole("checkbox", { name: /Write access/ })
  await choice.uncheck()
  // An enabled background checkbox must not satisfy recovery of this drawer.
  await page.evaluate(() => {
    const decoy = document.createElement("input")
    decoy.type = "checkbox"
    decoy.id = "unrelated-settings-checkbox"
    document.body.prepend(decoy)
  })
  const deniedScopes: string[] = []
  for (let attempt = 0; attempt < 2; attempt++) {
    const popupPromise = page.waitForEvent("popup")
    await dialog
      .getByRole("button", { name: "Connect TeamSnap Classic", exact: true })
      .click()
    const popup = await popupPromise
    await popup.waitForURL(/native_access=/)
    deniedScopes.push(new URL(popup.url()).searchParams.get("native_access")!)
    await choice.waitFor({ state: "visible" })
    assert.equal(
      await page.locator("#unrelated-settings-checkbox").isEnabled(),
      true
    )
    assert.equal(await choice.isDisabled(), true)
    await expect(choice).toBeEnabled({ timeout: 15000 })
    assert.equal(await choice.isEnabled(), true)
    assert.equal(await choice.isChecked(), false)
    await popup.close()
  }
  assert.deepEqual(deniedScopes, ["read", "read"])
  assert.equal(
    await dialog.getByText("Read and write access", { exact: true }).count(),
    0
  )
  console.log(
    "PASS denial and explicit retry preserve unchecked read-only permission"
  )
  await page.close()
} finally {
  await browser.close()
}
