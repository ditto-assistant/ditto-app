#!/usr/bin/env bun
// Synthetic permission upgrades only. No provider grants or write API calls.
import { chromium } from "playwright"
import assert from "node:assert/strict"
const browser = await chromium.launch()
async function open(mode: string, clock = false) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.context().addInitScript(() => {
    window.opener = null
  })
  if (clock) await page.clock.install()
  await page.goto(
    `${process.env.SIMULATOR_URL ?? "http://127.0.0.1:3840/"}?nativeState=${mode}`
  )
  await page.waitForFunction(
    () => !!window.__dittoSimulator,
    {},
    { timeout: 120000 }
  )
  await page.evaluate(() => window.__dittoSimulator!.openSettingsTab("apps"))
  await page
    .getByRole("button", {
      name: mode.includes("paused") ? /^Needs attention/ : "Connected",
      exact: !mode.includes("paused"),
    })
    .first()
    .click()
  await page
    .getByRole("button", {
      name: mode.includes("paused")
        ? "Manage TeamSnap Classic"
        : "Open TeamSnap Classic",
      exact: true,
    })
    .click()
  return page
}
try {
  let page = await open("write-upgrade")
  let dialog = page.getByRole("dialog")
  assert.equal(await dialog.getByText("Read only", { exact: true }).count(), 2)
  const popupPromise = page.waitForEvent("popup")
  await dialog
    .getByRole("button", { name: "Enable editing", exact: true })
    .first()
    .click()
  let confirmation = page.getByRole("dialog", {
    name: "Enable editing for Pilot account?",
  })
  await confirmation
    .getByText(/create events, create and edit locations/)
    .waitFor()
  await confirmation
    .getByRole("button", { name: "Enable editing", exact: true })
    .click()
  const popup = await popupPromise
  await popup.waitForEvent("close", { timeout: 15000 })
  await dialog.getByText("Read and write access", { exact: true }).waitFor()
  assert.equal(await dialog.getByText("Read only", { exact: true }).count(), 1)
  await dialog
    .locator("section")
    .filter({ has: page.getByText("Pilot account", { exact: true }) })
    .getByText("Default account", { exact: true })
    .waitFor()
  await page.screenshot({ path: ".tmp/native-editing-desktop.png" })
  await page.setViewportSize({ width: 393, height: 852 })
  for (const button of await dialog.getByRole("button").all()) {
    const box = await button.boundingBox()
    if (box)
      assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= 394)
  }
  await page.screenshot({ path: ".tmp/native-editing-mobile.png" })
  console.log(
    "PASS explicit confirmation upgrades only the same account; default unchanged; server write badge; desktop/mobile controls fit"
  )
  await page.close()

  page = await open("write-denied")
  dialog = page.getByRole("dialog")
  const deniedPopup = page.waitForEvent("popup")
  await dialog
    .getByRole("button", { name: "Enable editing", exact: true })
    .first()
    .click()
  await page
    .getByRole("dialog", { name: "Enable editing for Pilot account?" })
    .getByRole("button", { name: "Enable editing", exact: true })
    .click()
  const denied = await deniedPopup
  await dialog
    .getByRole("button", { name: "Enable editing", exact: true })
    .first()
    .waitFor({ state: "visible" })
  await page.waitForTimeout(3000)
  assert.equal(await dialog.getByText("Read only", { exact: true }).count(), 2)
  assert.equal(
    await dialog.getByText("Read and write access", { exact: true }).count(),
    0
  )
  assert.equal(await dialog.getByText("Connected", { exact: true }).count(), 2)
  await denied.close()
  console.log(
    "PASS denied/mismatched grant preserves both connected read-only accounts"
  )
  await page.close()

  page = await open("write-waiting", true)
  dialog = page.getByRole("dialog")
  const pendingPopup = page.waitForEvent("popup")
  await dialog
    .getByRole("button", { name: "Enable editing", exact: true })
    .first()
    .click()
  await page
    .getByRole("dialog", { name: "Enable editing for Pilot account?" })
    .getByRole("button", { name: "Enable editing", exact: true })
    .click()
  await pendingPopup
  await page.clock.runFor(120001)
  assert.equal(
    await dialog
      .getByRole("button", { name: "Check connection", exact: true })
      .count(),
    1
  )
  assert.equal(
    await dialog
      .getByRole("button", { name: "Enable editing", exact: true })
      .count(),
    1
  )
  assert.equal(await dialog.getByText("Read only", { exact: true }).count(), 2)
  const windows = page.context().pages().length
  await dialog
    .getByRole("button", { name: "Check connection", exact: true })
    .click()
  assert.equal(page.context().pages().length, windows)
  await page.clock.runFor(61000)
  await dialog.getByText("Read and write access", { exact: true }).waitFor()
  console.log(
    "PASS timeout resumes only the target account and same receipt, without another provider window"
  )
  await page.close()

  for (const mode of ["write-paused", "write-unknown"]) {
    page = await open(mode)
    dialog = page.getByRole("dialog")
    assert.equal(
      await dialog
        .getByRole("button", { name: "Enable editing", exact: true })
        .count(),
      0
    )
    assert.equal(
      await dialog.getByText("Read and write access", { exact: true }).count(),
      0
    )
    if (mode === "write-paused")
      assert.equal(
        await dialog
          .getByRole("button", { name: "Disconnect", exact: true })
          .count(),
        2
      )
    await page.close()
  }
  console.log(
    "PASS paused integrations remain cleanup-only; unknown grants never imply editing access"
  )
} finally {
  await browser.close()
}
