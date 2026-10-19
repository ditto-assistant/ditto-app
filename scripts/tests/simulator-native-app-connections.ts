#!/usr/bin/env bun
// Explicit synthetic connection fixtures; this does not prove provider OAuth.
import { chromium } from "playwright"
import assert from "node:assert/strict"
const b = await chromium.launch()
async function open(mode: string) {
  const p = await b.newPage()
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
await p.getByRole("button", { name: "Browse", exact: true }).click()
const app = p.locator(".v2-settings-row").filter({
  has: p.getByRole("button", { name: "Open TeamSnap", exact: true }),
})
await app.waitFor({ timeout: 60000 })
await app.getByRole("button", { name: "Connect", exact: true }).click()
await p.getByRole("button", { name: "Connected", exact: true }).click()
await p.getByRole("button", { name: "Open TeamSnap", exact: true }).click()
await p
  .getByRole("dialog")
  .getByText("Connected pilot account", { exact: true })
  .waitFor({ timeout: 20000 })
console.log("PASS one-click connect reloads authenticated simulator state")
await p.close()
p = await open("paused")
await p
  .getByRole("button", { name: /^Needs attention/ })
  .first()
  .click()
await p.getByRole("button", { name: "Manage TeamSnap", exact: true }).click()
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
  .getByRole("dialog", { name: "Disconnect TeamSnap?" })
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
await b.close()
