#!/usr/bin/env bun
// Explicit synthetic connection fixtures; this does not prove provider OAuth.
import { chromium } from "playwright"
import assert from "node:assert/strict"
const b = await chromium.launch()
async function open(mode: string) {
  const p = await b.newPage()
  // Native/embedded browser popups can have no usable opener or postMessage.
  // Exercise that path with a real second browser window, not a fake success event.
  await p.context().addInitScript(() => {
    window.opener = null
  })
  await p.goto(
    `${process.env.SIMULATOR_URL ?? "http://127.0.0.1:3828/"}?nativeState=${mode}`
  )
  await p.waitForFunction(
    () => !!window.__dittoSimulator,
    {},
    { timeout: 120000 }
  )
  await p.evaluate(() => window.__dittoSimulator!.openSettingsTab("apps"))
  return p
}
let p = await open("available")
await p.getByRole("button", { name: "All apps", exact: true }).click()
const app = p.locator(".v2-settings-row").filter({
  has: p.getByRole("button", { name: "Open TeamSnap Classic", exact: true }),
})
await app.waitFor({ timeout: 60000 })
const externalWindow = p.waitForEvent("popup")
await app.getByRole("button", { name: "Connect", exact: true }).click()
const authorization = await externalWindow
await authorization.waitForLoadState("domcontentloaded")
assert.equal(await authorization.evaluate(() => window.opener), null)
await authorization.waitForEvent("close", { timeout: 15000 })
await p.getByRole("button", { name: "Connected", exact: true }).click()
await p
  .getByRole("button", { name: "Open TeamSnap Classic", exact: true })
  .click()
await p
  .getByRole("dialog")
  .getByText("Connected pilot account", { exact: true })
  .waitFor({ timeout: 20000 })
console.log(
  "PASS no-opener popup closes only after server receipt and reloads simulator account state"
)
await p.close()
p = await open("paused")
await p
  .getByRole("button", { name: /^Needs attention/ })
  .first()
  .click()
await p
  .getByRole("button", { name: "Manage TeamSnap Classic", exact: true })
  .click()
let d = p.getByRole("dialog")
await d
  .getByText(
    "This integration is paused. You can still disconnect your accounts."
  )
  .waitFor()
assert.equal(
  await d.getByRole("button", { name: "Use by default", exact: true }).count(),
  0
)
assert.equal(
  await d
    .getByRole("button", { name: "Connect another account", exact: true })
    .count(),
  0
)
await d.getByText("Pilot account", { exact: true }).waitFor()
await d.getByRole("button", { name: "Disconnect", exact: true }).first().click()
await p
  .getByRole("dialog", { name: "Disconnect TeamSnap Classic?" })
  .getByRole("button", { name: "Disconnect", exact: true })
  .click()
await d
  .getByText("Pilot account", { exact: true })
  .waitFor({ state: "detached", timeout: 10000 })
assert.equal(await d.getByText("Pilot account", { exact: true }).count(), 0)
await d.getByText("Second pilot account", { exact: true }).waitFor()
console.log(
  "PASS paused integration allows owned disconnect, no connect/default"
)
await p.close()
p = await open("error")
await p
  .getByRole("alert")
  .filter({ hasText: "Some app connections" })
  .waitFor({ timeout: 10000 })
console.log("PASS connection fetch error renders retry state")
await p.close()
p = await open("waiting")
await p.clock.install()
await p.getByRole("button", { name: "All apps", exact: true }).click()
await p
  .getByRole("button", { name: "Open TeamSnap Classic", exact: true })
  .click()
d = p.getByRole("dialog")
await d
  .getByRole("button", { name: "Connect TeamSnap Classic", exact: true })
  .click()
await p.clock.runFor(120_000)
await d.getByRole("button", { name: "Check connection", exact: true }).waitFor()
assert.equal(
  await d.getByText("Connected pilot account", { exact: true }).count(),
  0
)
for (const [width, height] of [
  [1280, 900],
  [393, 852],
]) {
  await p.setViewportSize({ width, height })
  const button = d.getByRole("button", {
    name: "Check connection",
    exact: true,
  })
  await button.scrollIntoViewIfNeeded()
  const box = await button.boundingBox()
  assert.ok(box && box.height >= 44 && box.x >= 0 && box.x + box.width <= width)
  await p.screenshot({ path: `.tmp/native-completion-${width}.png` })
}
await d.getByRole("button", { name: "Check connection", exact: true }).click()
await p.clock.runFor(60_000)
await d.getByText("Connected pilot account", { exact: true }).waitFor()
console.log(
  "PASS timeout offers Check connection and resumes same receipt; desktop/mobile controls fit"
)
await p.close()
await b.close()
