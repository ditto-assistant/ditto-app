#!/usr/bin/env bun
/**
 * Browser probe for DITTO-1222: a remote-control thread whose session has
 * ended must stop asking for it.
 *
 *   SIMULATOR_URL=http://127.0.0.1:3022 bun scripts/tests/simulator-remote-session-gone.ts
 *
 * Needs the Vite dev simulator (`bun run simulator`), because the probe seeds
 * the thread through the simulator's own modules. It opens a thread that
 * carries a remote-control session id and makes the session lookup answer the
 * backend's `404 session_not_found`. Production saw that answer 12 times in
 * 91 s for one open thread: one poll every 15 s, each retried once.
 *
 * The unfixed build keeps that rhythm for as long as the thread is open. The
 * fixed build asks once, stops, and says the session has ended.
 */
import { chromium } from "playwright"

const url = process.env.SIMULATOR_URL
if (!url) throw new Error("SIMULATOR_URL is required")
const WATCH_MS = Number(process.env.WATCH_MS ?? 40_000)

const browser = await chromium.launch()
const failures: string[] = []
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
  const pageErrors: string[] = []
  page.on("pageerror", (error) => pageErrors.push(String(error)))
  await page.goto(url)
  await page.locator("#main-content").waitFor()
  await page.waitForFunction(() => !!window.__dittoSimulator)
  await page.waitForTimeout(1500)

  const threadId = await page.evaluate(async () => {
    // Vite serves the app's own module instances at these paths.
    const statePath = "/src/simulator/mockChatState.ts"
    const overridesPath = "/src/simulator/simulatorOverrides.ts"
    const state = await import(/* @vite-ignore */ statePath)
    const overrides = await import(/* @vite-ignore */ overridesPath)
    const session = state.createSimulatorSession({
      title: "Ended remote session",
      threadKind: "normal",
      metadata: {
        remoteControl: {
          sessionId: "sim-rc-ended-1222",
          harness: "claude-code",
          inference: "router",
          transport: "cli",
        },
      },
    })
    overrides.setSimulatorOverride(`/api/v5/sessions/${session.id}`, {
      method: "GET",
      status: 404,
      body: {
        message: "session not found",
        code: "session_not_found",
        status: 404,
      },
    })
    await window.__dittoSimulator?.invalidateConversations()
    window.__dittoSimRequests = []
    window.__dittoSimulator?.openThread(session.id)
    return session.id
  })

  await page.waitForTimeout(WATCH_MS)
  const lookups = await page.evaluate(
    (id) =>
      (window.__dittoSimRequests ?? [])
        .filter(
          (r) =>
            r.method === "GET" && r.path.startsWith(`/api/v5/sessions/${id}`)
        )
        .map((r) => r.path),
    threadId
  )
  const ended =
    (await page.getByTestId("remote-control-ended").count()) > 0 &&
    (await page
      .getByText("This session has ended or is no longer available.")
      .count()) > 0
  console.log(`thread ${threadId}`)
  console.log(`session lookups in ${WATCH_MS / 1000}s: ${lookups.length}`)
  console.log(`"session ended" status shown: ${ended}`)
  await page.screenshot({
    path: process.env.SCREENSHOT ?? "/tmp/ditto-1222-remote-session-gone.png",
  })

  if (lookups.length === 0) failures.push("the session was never looked up")
  if (lookups.length > 1)
    failures.push(`a gone session was asked for ${lookups.length} times`)
  if (!ended) failures.push('no "session has ended" status')
  if (pageErrors.length > 0) failures.push(`page errors: ${pageErrors}`)
} finally {
  await browser.close()
}

if (failures.length > 0) {
  console.log(`Result: FAIL\n${failures.map((f) => `  - ${f}`).join("\n")}`)
  process.exit(1)
}
console.log("Result: PASS")
