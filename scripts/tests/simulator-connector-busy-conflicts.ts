#!/usr/bin/env bun
import assert from "node:assert/strict"
import { chromium, type Page } from "playwright"
import type {} from "../../src/simulator/simulatorControls"

/**
 * DITTO-1228: a connected-chat send refused with an expected 409 (the
 * connection is reconnecting) explains the wait and shows its reference; an
 * unexpected 500 keeps the generic copy. Real composer and send mutation, with
 * only the send response overridden. No account is connected and nothing is
 * posted anywhere.
 */
export async function runConnectorBusyConflicts(page: Page) {
  const sessionID = "external:telegram-sim-1"
  const path = `/connector-threads/${encodeURIComponent(sessionID)}/messages`
  await page.evaluate((id) => {
    window.__dittoSimulator!.clearComposerDrafts()
    window.__dittoSimulator!.openThread(id)
  }, sessionID)
  const surface = page.getByTestId("connector-chat")
  const field = surface.locator("textarea")
  await field.waitFor({ state: "visible" })

  const send = async (
    text: string,
    status: number,
    body: Record<string, unknown>
  ) => {
    await page.evaluate(
      ({ matcher, status, body }) =>
        window.__dittoSimulator!.setEndpointOverride(matcher, {
          method: "POST",
          status,
          body,
          times: 1,
        }),
      { matcher: path, status, body }
    )
    await field.fill(text)
    await field.press("Enter")
  }

  try {
    const busyRef = "dbcfo9nrfp5k9lmrcjhg"
    await send("busy-conflict-fixture", 409, {
      message:
        "chatconnect: this connection is reconnecting or disconnecting; try again in a moment",
      code: "connection_busy",
      action: "wait",
      status: 409,
      ref: busyRef,
    })
    // A send whose draft is kept is explained by the recovery banner, not a
    // toast: that banner is what a person sees.
    const banner = surface.getByTestId("connector-send-recovery")
    await page.waitForFunction(
      (ref) =>
        document
          .querySelector('[data-testid="connector-send-recovery"]')
          ?.textContent?.includes(ref),
      busyRef,
      { timeout: 10_000 }
    )
    const busyText = (await banner.textContent()) ?? ""
    assert.match(busyText, /reconnecting or disconnecting/)
    assert.match(busyText, /try again in a moment/)
    assert.match(busyText, new RegExp(`Reference: ${busyRef}`))
    assert.doesNotMatch(busyText, /chatconnect|Send not confirmed/)
    assert.equal(
      await page.getByText("That changed while you were working").count(),
      0,
      "an expected conflict must not show the generic 409 copy"
    )
    if (process.env.CONNECTOR_BUSY_SCREENSHOT) {
      await page.screenshot({
        path: process.env.CONNECTOR_BUSY_SCREENSHOT,
        fullPage: false,
      })
    }

    // Control: an unexpected failure keeps the generic banner (with its ref).
    const faultRef = "dbfaultrfp5k9lmrcjhx"
    await send("fault-control-fixture", 500, {
      message: "chat connector error",
      status: 500,
      ref: faultRef,
    })
    await page.waitForFunction(
      (ref) =>
        document
          .querySelector('[data-testid="connector-send-recovery"]')
          ?.textContent?.includes(ref),
      faultRef,
      { timeout: 10_000 }
    )
    const faultText = (await banner.textContent()) ?? ""
    assert.match(faultText, /Send not confirmed/)
    assert.doesNotMatch(faultText, /reconnecting|try again in a moment/)
    return { busyRef, busyText, faultRef, faultText }
  } finally {
    await page.evaluate(
      (matcher) => window.__dittoSimulator!.clearEndpointOverride(matcher),
      path
    )
  }
}

if (import.meta.main) {
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  try {
    const { version } = await import("../../package.json")
    await page.addInitScript((v) => {
      localStorage.setItem("whats-new-dismissed-versions", JSON.stringify([v]))
    }, version)
    await page.goto(process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/", {
      waitUntil: "domcontentloaded",
    })
    await page.waitForFunction(
      () =>
        !!window.__dittoSimulator && !!document.querySelector("#main-content")
    )
    const result = await runConnectorBusyConflicts(page)
    assert.deepEqual(errors, [], "browser page errors")
    console.log(JSON.stringify(result))
  } catch (error) {
    await page.screenshot({
      path: ".tmp/connector-busy-conflicts-failure.png",
      fullPage: true,
    })
    throw error
  } finally {
    await browser.close()
  }
}
