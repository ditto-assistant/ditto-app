#!/usr/bin/env bun
import assert from "node:assert/strict"
import { chromium, type Page } from "playwright"
import type {} from "../../src/simulator/simulatorControls"

/** Real composer + mutation + send API, with only the provider response stalled.
 * No Telegram account is connected and no real message can be posted. */
export async function runConnectorSendRecovery(page: Page) {
  const sessionID = "external:telegram-sim-1"
  const text = "send-recovery-browser-fixture"
  const path = `/connector-threads/${encodeURIComponent(sessionID)}/messages`
  await page.evaluate((id) => {
    window.__dittoSimulator!.clearComposerDrafts()
    window.__dittoSimulator!.openThread(id)
  }, sessionID)
  const surface = page.getByTestId("connector-chat")
  const field = surface.locator("textarea")
  await field.waitFor({ state: "visible" })
  await page.clock.install()
  try {
    await page.evaluate((matcher) => {
      window.__dittoSimulator!.setEndpointOverride(matcher, {
        method: "POST",
        status: 200,
        body: { message: {} },
        times: 1,
        delayMs: 60_000,
      })
    }, path)
    await field.fill(text)
    await field.press("Enter")
    const send = surface.getByRole("button", {
      name: "Send message",
      exact: true,
    })
    await page.waitForFunction(
      () => !!document.querySelector('[aria-label="Send message"]:disabled')
    )
    assert.equal(
      await surface
        .locator('[data-message-id=""]')
        .filter({ hasText: text })
        .count(),
      1,
      "must have an optimistic row before timing out"
    )
    await page.clock.fastForward(30_001)
    const recovery = surface.getByTestId("connector-send-recovery")
    await recovery.waitFor({ state: "visible", timeout: 5_000 })
    assert.equal(
      await page.getByText("Couldn't send message", { exact: true }).count(),
      0,
      "inline recovery must not also show a global error toast"
    )
    if (process.env.CONNECTOR_RECOVERY_SCREENSHOT) {
      await page.screenshot({
        path: process.env.CONNECTOR_RECOVERY_SCREENSHOT,
        fullPage: true,
      })
    }
    assert.equal(
      await field.inputValue(),
      text,
      "timeout must retain the draft"
    )
    assert.equal(
      await send.isDisabled(),
      false,
      "timeout must release the spinner"
    )
    assert.equal(
      await surface
        .locator('[data-message-id=""]')
        .filter({ hasText: text })
        .count(),
      0,
      "unconfirmed optimistic row must not look delivered"
    )
    const navigationCount = await page.evaluate(
      () => performance.getEntriesByType("navigation").length
    )
    await page.evaluate(() => window.__dittoSimulator!.openThread("main"))
    await surface.waitFor({ state: "hidden" })
    await page.evaluate(
      (id) => window.__dittoSimulator!.openThread(id),
      sessionID
    )
    await recovery.waitFor({ state: "visible" })
    assert.equal(
      await field.inputValue(),
      text,
      "returning must retain the failed draft"
    )
    await recovery.getByRole("button", { name: "Try again" }).click()
    await page.waitForFunction(
      () =>
        !document.querySelector('[data-testid="connector-send-recovery"]') &&
        (
          document.querySelector(
            '[data-testid="connector-composer"] textarea'
          ) as HTMLTextAreaElement
        )?.value === ""
    )
    assert.equal(
      await surface
        .locator('[data-message-id]:not([data-message-id=""])')
        .filter({ hasText: text })
        .count(),
      1,
      "retry must produce one confirmed row"
    )
    assert.equal(
      await page.evaluate(
        () => performance.getEntriesByType("navigation").length
      ),
      navigationCount,
      "recovery must not reload"
    )
    // Installed PWAs can receive a stale offline hint while requests still
    // work. It must not silently pause/queue the next provider send.
    await page.evaluate(() => window.dispatchEvent(new Event("offline")))
    const hintedText = `${text}-stale-offline`
    await field.fill(hintedText)
    await field.press("Enter")
    await page.waitForFunction(
      () =>
        (
          document.querySelector(
            '[data-testid="connector-composer"] textarea'
          ) as HTMLTextAreaElement
        )?.value === ""
    )
    assert.equal(
      await surface
        .locator('[data-message-id]:not([data-message-id=""])')
        .filter({ hasText: hintedText })
        .count(),
      1,
      "a stale offline hint must not queue a working send"
    )
    return {
      optimisticBeforeTimeout: 1,
      timeoutMs: 30_000,
      draftRetained: true,
      retryWithoutReload: true,
      recoveryAfterThreadSwitch: true,
      confirmedRows: 1,
      staleOfflineHintSent: true,
    }
  } finally {
    await page.evaluate(() => window.dispatchEvent(new Event("online")))
    await page.evaluate(
      (matcher) => window.__dittoSimulator!.clearEndpointOverride(matcher),
      path
    )
    await page.clock.resume()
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
    const result = await runConnectorSendRecovery(page)
    assert.deepEqual(errors, [], "browser page errors")
    console.log(JSON.stringify(result))
  } catch (error) {
    await page.screenshot({
      path: ".tmp/connector-send-recovery-failure.png",
      fullPage: true,
    })
    throw error
  } finally {
    await browser.close()
  }
}
