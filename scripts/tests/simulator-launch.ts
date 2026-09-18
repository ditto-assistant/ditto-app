#!/usr/bin/env bun
/** Standalone launch checks; no shared harness or locator changes.
 * SIMULATOR_URL=http://127.0.0.1:3034 LAUNCH_ENGINES=chromium,webkit bun scripts/tests/simulator-launch.ts
 * Uses fresh browser contexts and never sends a message.
 */
import { mkdir } from "node:fs/promises"
import { chromium, devices, webkit } from "playwright"
import { version } from "../../package.json"

const base = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
const engines = (process.env.LAUNCH_ENGINES ?? "chromium,webkit").split(",")
const selectedCases = process.env.LAUNCH_CASES?.split(",")
const screenshots = process.env.LAUNCH_SCREENSHOTS
const failures: string[] = []
if (screenshots) await mkdir(screenshots, { recursive: true })
const cases = [
  { name: "desktop", options: { viewport: { width: 1440, height: 900 } } },
  {
    name: "android",
    options: { ...devices["Pixel 5"], viewport: { width: 390, height: 844 } },
  },
  {
    name: "ios",
    options: { ...devices["iPhone 16"], viewport: { width: 320, height: 568 } },
  },
] as const

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

for (const engine of engines) {
  assert(
    engine === "chromium" || engine === "webkit",
    `Unknown engine ${engine}`
  )
  const browserType = engine === "chromium" ? chromium : webkit
  const browser = await browserType.launch({ headless: true })
  try {
    for (const entry of cases) {
      if (selectedCases && !selectedCases.includes(entry.name)) continue
      for (const path of ["/", "/chat"]) {
        const context = await browser.newContext(entry.options)
        const page = await context.newPage()
        let stage = "initial launch"
        try {
          page.setDefaultTimeout(30_000)
          page.setDefaultNavigationTimeout(30_000)
          const writes: string[] = []
          page.on("request", (request) => {
            if (
              request.method() !== "GET" &&
              /\/api\/.*\/(?:chat-agents|sessions)(?:\/|$)/.test(
                new URL(request.url()).pathname
              )
            ) {
              writes.push(`${request.method()} ${request.url()}`)
            }
          })
          await page.addInitScript((appVersion) => {
            localStorage.setItem(
              "ditto-simulator-email",
              "stability@omniaura.ai"
            )
            localStorage.setItem(
              "whats-new-dismissed-versions",
              JSON.stringify([appVersion])
            )
            const probe = { focusCalls: 0, removals: 0 }
            Object.assign(window, { __launchProbe: probe })
            const focus = HTMLTextAreaElement.prototype.focus
            HTMLTextAreaElement.prototype.focus = function (options) {
              if (this.dataset.testid === "chat-composer-textarea")
                probe.focusCalls++
              focus.call(this, options)
            }
          }, version)
          await page.goto(new URL(path, base).href)
          const composer = page.getByTestId("chat-composer-textarea")
          await page
            .getByRole("heading", {
              name: "New chat in Main Ditto",
              exact: true,
            })
            .waitFor()
          await composer.waitFor({ state: "visible" })
          await page.waitForFunction(
            () =>
              document.activeElement?.getAttribute("data-testid") ===
              "chat-composer-textarea"
          )
          assert(
            await page.locator(".v2-thread-zero-avatar svg").count(),
            "Missing Ditto icon"
          )
          const initial = await page.evaluate(() => ({
            thread: window.__dittoSimulator!.activeChat().threadId,
            created: localStorage.getItem(
              "ditto-simulator-created-agents-and-chats"
            ),
            focusCalls: (
              window as unknown as { __launchProbe: { focusCalls: number } }
            ).__launchProbe.focusCalls,
          }))
          assert(
            initial.thread === null,
            `Selected an existing thread: ${JSON.stringify(initial)}`
          )
          assert(
            initial.created === null,
            `Created empty server rows: ${initial.created}`
          )
          assert(
            initial.focusCalls === 1,
            `Startup focus was not once-only: ${JSON.stringify(initial)}`
          )
          assert(writes.length === 0, `Launch mutations: ${writes.join(", ")}`)
          if (screenshots)
            await page.screenshot({
              path: `${screenshots}/${engine}-${entry.name}-${path === "/" ? "root" : "chat"}.png`,
            })
          console.log(
            `CHECK ${engine}/${entry.name} ${path}: initial launch passed; checking draft reload`
          )

          stage = "draft entry"
          await composer.fill("Saved launch draft — keep me")
          stage = "reload navigation"
          await page.reload()
          stage = "reload heading"
          await page
            .getByRole("heading", {
              name: "New chat in Main Ditto",
              exact: true,
            })
            .waitFor()
          stage = "restored draft"
          await page.waitForFunction(
            () =>
              (
                document.querySelector(
                  '[data-testid="chat-composer-textarea"]'
                ) as HTMLTextAreaElement | null
              )?.value === "Saved launch draft — keep me"
          )
          stage = "reload focus"
          await page.waitForFunction(
            () =>
              document.activeElement?.getAttribute("data-testid") ===
              "chat-composer-textarea"
          )
          stage = "focus replay and drawer"
          await page.evaluate(() => {
            const probe = (
              window as unknown as {
                __launchProbe: { focusCalls: number; removals: number }
              }
            ).__launchProbe
            probe.focusCalls = 0
            const main = document.getElementById("main-content")!
            new MutationObserver((records) => {
              for (const record of records)
                for (const node of record.removedNodes) {
                  if (node === main || node.contains(main)) probe.removals++
                }
            }).observe(document.body, { childList: true, subtree: true })
            ;(document.activeElement as HTMLElement).blur()
            window.dispatchEvent(new Event("focus"))
            window.dispatchEvent(new Event("pageshow"))
            document.dispatchEvent(new Event("visibilitychange"))
          })
          if (entry.name !== "desktop") {
            await page
              .getByRole("button", { name: "Open app menu", exact: true })
              .click()
            await page
              .getByRole("button", { name: "Close app menu", exact: true })
              .click()
          }
          await page.waitForTimeout(1200)
          const settled = await page.evaluate(
            () =>
              (
                window as unknown as {
                  __launchProbe: { focusCalls: number; removals: number }
                }
              ).__launchProbe
          )
          assert(
            settled.focusCalls === 0,
            `Launch focus replayed: ${JSON.stringify(settled)}`
          )
          assert(
            settled.removals === 0,
            `Shell detached after launch: ${JSON.stringify(settled)}`
          )
          assert(
            writes.length === 0,
            `Draft-only flow created rows: ${writes.join(", ")}`
          )
          console.log(
            `PASS ${engine}/${entry.name} ${path}: pending Main, icon, one DOM focus, saved draft, no empty rows or focus replay`
          )
        } catch (error) {
          const failure = `${engine}/${entry.name} ${path} (${stage}): ${error instanceof Error ? error.message : String(error)}`
          failures.push(failure)
          console.error(`FAIL ${failure}`)
          if (screenshots)
            await page
              .screenshot({
                path: `${screenshots}/${engine}-${entry.name}-${path === "/" ? "root" : "chat"}-failure.png`,
              })
              .catch(() => {})
          console.error(
            await page
              .evaluate(() => ({
                active: document.activeElement?.outerHTML.slice(0, 250),
                draft: (
                  document.querySelector(
                    '[data-testid="chat-composer-textarea"]'
                  ) as HTMLTextAreaElement | null
                )?.value,
                focusDone: window.__dittoDesktopInitialComposerAutofocusDone,
                request: window.__dittoInitialComposerFocusRequest,
                probe: (window as unknown as { __launchProbe: unknown })
                  .__launchProbe,
              }))
              .catch(() => "Page unavailable")
          )
        } finally {
          await context.close()
        }
      }
    }
  } finally {
    await browser.close()
  }
}
if (failures.length) process.exitCode = 1
