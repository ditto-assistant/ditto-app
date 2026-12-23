#!/usr/bin/env bun
/**
 * Browser regression check for visible, incremental tool argument streaming.
 *
 * Prerequisite:
 *   bun run simulator --host 127.0.0.1 --port 3001
 *
 * Usage:
 *   SIMULATOR_URL=http://127.0.0.1:3001/ bun run test:simulator-tool-stream
 */
import { chromium } from "playwright"

type ToolArgumentSnapshot = {
  argumentsText: string
  activityExpanded: boolean
}

declare global {
  interface Window {
    __dittoToolArgumentSnapshots?: ToolArgumentSnapshot[]
  }
}

const simulatorURL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const pageErrors: string[] = []
page.on("pageerror", (error) => pageErrors.push(error.message))

try {
  await page.addInitScript(() => {
    localStorage.setItem("ditto-simulator-email", "tool-stream@heyditto.ai")
  })
  await page.goto(simulatorURL, { waitUntil: "commit", timeout: 20_000 })
  await page.waitForFunction(
    () =>
      !!window.__dittoSimulator && !!document.querySelector("#main-content"),
    undefined,
    { timeout: 30_000 }
  )

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const overlay = page.locator('[data-slot="dialog-overlay"]')
    if ((await overlay.count()) === 0) break
    const closeButton = page.getByRole("button", { name: "Close" })
    if (await closeButton.count()) {
      await closeButton.first().click({ force: true })
    } else {
      await page.keyboard.press("Escape")
    }
    await page.waitForTimeout(200)
  }

  await page.evaluate(() => {
    window.__dittoToolArgumentSnapshots = []
    let lastArgumentsText = ""
    const capture = () => {
      const argumentsElement = document.querySelector<HTMLElement>(
        '[data-tool-call-arguments="sim-tool-argument-stream"]'
      )
      const argumentsText = argumentsElement?.textContent ?? ""
      if (!argumentsText || argumentsText === lastArgumentsText) return
      lastArgumentsText = argumentsText
      const activityButton = Array.from(
        document.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")
      ).find((button) => button.textContent?.includes("Working"))
      window.__dittoToolArgumentSnapshots?.push({
        argumentsText,
        activityExpanded:
          activityButton?.getAttribute("aria-expanded") === "true",
      })
    }
    new MutationObserver(capture).observe(document.body, {
      childList: true,
      characterData: true,
      subtree: true,
    })
  })

  const composer = page.getByPlaceholder("Message Ditto")
  await composer.waitFor({ state: "visible", timeout: 30_000 })
  await composer.fill("Verify tool argument streaming")
  await page.locator('button[aria-label="Send message"]').click({ force: true })

  const fullArguments = '{"query":"tool"}'
  await page.waitForFunction(
    (expected) =>
      window.__dittoToolArgumentSnapshots?.some(
        (snapshot) => snapshot.argumentsText === expected
      ),
    fullArguments,
    { timeout: 15_000 }
  )
  await page.getByText("Simulator verified tool argument streaming.").waitFor({
    state: "visible",
    timeout: 15_000,
  })

  const snapshots = await page.evaluate(
    () => window.__dittoToolArgumentSnapshots ?? []
  )
  const intermediate = snapshots.find(
    (snapshot) => snapshot.argumentsText === '{"query":"too'
  )
  if (!intermediate) {
    throw new Error(
      `missing repeated-fragment intermediate arguments; snapshots=${JSON.stringify(snapshots)}`
    )
  }
  if (!intermediate.activityExpanded) {
    throw new Error(
      `activity panel was collapsed during argument streaming; snapshots=${JSON.stringify(snapshots)}`
    )
  }
  if (pageErrors.length > 0) {
    throw new Error(`unexpected page errors: ${pageErrors.join(" | ")}`)
  }

  console.log(
    `tool argument streaming verified: snapshots=${snapshots.length} intermediate=${JSON.stringify(intermediate.argumentsText)} final=${JSON.stringify(fullArguments)} activity_expanded=true`
  )
} finally {
  await browser.close()
}
