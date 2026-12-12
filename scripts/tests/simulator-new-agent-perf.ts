#!/usr/bin/env bun
/**
 * Regression and timing check for the Ditto Desktop "New agent" click path.
 *
 * Verifies against the built simulator:
 *   1. Clicking "New agent" paints the dialog within budget without eagerly
 *      fetching `/agent-tools` while the Tool permissions disclosure is closed.
 *   2. Submitting "Create agent" under slow server latency (800 ms POST)
 *      closes the dialog, displays the new agent row in the sidebar, updates
 *      the chat header, and focuses the composer immediately (well before the
 *      server responds), with zero requests sent for the temporary optimistic
 *      id.
 *   3. Typing into the composer while creation is still in flight preserves
 *      the draft cleanly across server reconciliation with no duplicate row.
 *   4. A 500 failure on creation rolls back the optimistic row, restores the
 *      previous chat, shows an error notice, and leaves zero phantom agents.
 */
import { spawn, type ChildProcess } from "node:child_process"
import { existsSync, readFileSync, unlinkSync } from "node:fs"
import { chromium, type Page } from "playwright"

const SIM_READY_FILE = `/tmp/sim-new-agent-perf-${process.pid}`
const OPEN_BUDGET_MS = Number(process.env.NEW_AGENT_OPEN_BUDGET_MS ?? "150")
const CREATE_BUDGET_MS = Number(process.env.NEW_AGENT_CREATE_BUDGET_MS ?? "200")
const POST_DELAY_MS = 800

interface SimReq {
  seq?: number
  path: string
  method: string
  start: number
  end?: number
  aborted?: boolean
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`New agent perf check failed: ${message}`)
  }
}

async function startPreviewServer(): Promise<{
  url: string
  proc: ChildProcess
}> {
  if (existsSync(SIM_READY_FILE)) unlinkSync(SIM_READY_FILE)
  const proc = spawn("bun", ["scripts/tests/start-simulator-preview.ts"], {
    env: {
      ...process.env,
      SIMULATOR_HOST: "127.0.0.1",
      SIMULATOR_PORT: "0",
      SIMULATOR_READY_FILE: SIM_READY_FILE,
    },
    stdio: "ignore",
  })
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (existsSync(SIM_READY_FILE)) {
      const content = readFileSync(SIM_READY_FILE, "utf8").trim()
      if (content) return { url: content.replace(/\/$/, ""), proc }
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  proc.kill("SIGTERM")
  throw new Error("Timed out waiting for simulator preview server")
}

async function waitAfterPaint(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        requestAnimationFrame(() => {
          const channel = new MessageChannel()
          channel.port1.onmessage = () => resolve(performance.now())
          channel.port2.postMessage(null)
        })
      })
  )
}

async function waitSettled(page: Page): Promise<void> {
  await page.waitForSelector("button.bot-heading__action", {
    state: "visible",
    timeout: 30_000,
  })
  await page.waitForTimeout(800)
}

async function main(): Promise<void> {
  const baseUrl = process.env.SIMULATOR_URL
  let proc: ChildProcess | undefined
  let url = baseUrl?.replace(/\/$/, "")
  if (!url) {
    const started = await startPreviewServer()
    url = started.url
    proc = started.proc
  }

  const browser = await chromium.launch({ headless: true })
  try {
    // 1. Click-to-visible timing + deferred tool discovery + optimistic create
    //    + draft preservation across server reconciliation.
    {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      })
      const page = await context.newPage()
      await page.goto(
        `${url}/?simLatency=100&simSlow=/sessions:${POST_DELAY_MS}&simWire=1`,
        { waitUntil: "domcontentloaded" }
      )
      await waitSettled(page)

      const newAgentBtn = page.locator("button.bot-heading__action", {
        hasText: "New agent",
      })
      const openBox = await newAgentBtn.boundingBox()
      assert(openBox, "New agent button has no bounding box")

      const seqBeforeOpen = await page.evaluate(
        () =>
          (
            (window as unknown as { __dittoSimRequests?: SimReq[] })
              .__dittoSimRequests ?? []
          ).at(-1)?.seq ?? 0
      )
      const openStart = await page.evaluate(() => performance.now())
      await page.mouse.click(
        openBox.x + openBox.width / 2,
        openBox.y + openBox.height / 2
      )
      await page.waitForSelector("#thread-editor-name", { state: "visible" })
      const openPainted = await waitAfterPaint(page)
      const openMs = Number((openPainted - openStart).toFixed(1))

      await page.waitForTimeout(150)
      const openReqs = await page.evaluate(
        (since) =>
          (
            (window as unknown as { __dittoSimRequests?: SimReq[] })
              .__dittoSimRequests ?? []
          ).filter((r) => (r.seq ?? 0) > since),
        seqBeforeOpen
      )
      assert(
        !openReqs.some((r) => r.path.includes("/agent-tools")),
        "GET /agent-tools fired eagerly while Tool permissions was closed"
      )
      assert(
        openMs <= OPEN_BUDGET_MS,
        `New agent open took ${openMs}ms (budget ${OPEN_BUDGET_MS}ms)`
      )

      const agentName = "Regression Timing Agent"
      await page.fill("#thread-editor-name", agentName)
      const createBtn = page.locator('[data-modal-root="true"] button', {
        hasText: /Create agent|Create Ditto/,
      })
      const createBox = await createBtn.boundingBox()
      assert(createBox, "Create agent button has no bounding box")

      const seqBeforeCreate = await page.evaluate(
        () =>
          (
            (window as unknown as { __dittoSimRequests?: SimReq[] })
              .__dittoSimRequests ?? []
          ).at(-1)?.seq ?? 0
      )
      const createStart = await page.evaluate(() => performance.now())
      await page.mouse.click(
        createBox.x + createBox.width / 2,
        createBox.y + createBox.height / 2
      )
      await page.waitForSelector('[data-modal-root="true"]', {
        state: "detached",
        timeout: 1000,
      })
      const createPainted = await waitAfterPaint(page)
      const createMs = Number((createPainted - createStart).toFixed(1))

      const optimisticState = await page.evaluate((name) => {
        const rows = [...document.querySelectorAll(".bot-row__open")].filter(
          (el) => (el.textContent ?? "").includes(name)
        )
        const header = [...document.querySelectorAll(".studio-header-title")]
          .map((el) => el.textContent ?? "")
          .join(" ")
        const composer = document.querySelector<HTMLElement>(
          "[data-testid='chat-composer-textarea']"
        )
        return {
          rowCount: rows.length,
          headerHasName: header.includes(name),
          composerFocused: document.activeElement === composer,
        }
      }, agentName)

      assert(
        createMs <= CREATE_BUDGET_MS && createMs < POST_DELAY_MS,
        `Optimistic create took ${createMs}ms (budget ${CREATE_BUDGET_MS}ms, POST delay ${POST_DELAY_MS}ms)`
      )
      assert(
        optimisticState.rowCount === 1,
        `Expected 1 optimistic sidebar row, got ${optimisticState.rowCount}`
      )
      assert(
        optimisticState.headerHasName,
        "Expected header to display new agent immediately"
      )
      assert(
        optimisticState.composerFocused,
        "Expected composer to receive focus immediately after create"
      )

      // Type while POST is still in flight and verify draft survives reconcile.
      await page.keyboard.type("Draft before server confirms")
      await page.waitForTimeout(POST_DELAY_MS + 600)

      const settled = await page.evaluate(
        ({ name, since }) => {
          const rows = [...document.querySelectorAll(".bot-row__open")].filter(
            (el) => (el.textContent ?? "").includes(name)
          )
          const composer = document.querySelector<
            HTMLTextAreaElement | HTMLElement
          >("[data-testid='chat-composer-textarea']")
          const text =
            composer instanceof HTMLTextAreaElement
              ? composer.value
              : (composer?.textContent ?? "")
          const leaked = (
            (window as unknown as { __dittoSimRequests?: SimReq[] })
              .__dittoSimRequests ?? []
          ).filter(
            (r) => (r.seq ?? 0) > since && r.path.includes("optimistic-agent")
          )
          return { rowCount: rows.length, text, leakedCount: leaked.length }
        },
        { name: agentName, since: seqBeforeCreate }
      )
      assert(
        settled.rowCount === 1,
        `Expected 1 row after reconciliation, got ${settled.rowCount}`
      )
      assert(
        settled.text.includes("Draft before server confirms"),
        `Draft did not survive reconciliation: "${settled.text}"`
      )
      assert(
        settled.leakedCount === 0,
        `Optimistic id leaked in ${settled.leakedCount} network requests`
      )

      console.log(
        `PASS timing & optimistic reconcile: open=${openMs}ms (<= ${OPEN_BUDGET_MS}ms), create=${createMs}ms (<= ${CREATE_BUDGET_MS}ms, POST=${POST_DELAY_MS}ms)`
      )
      await context.close()
    }

    // 2. Rollback check on creation failure: zero phantom agents left behind.
    {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      })
      const page = await context.newPage()
      await page.goto(`${url}/?simLatency=100&simWire=1`, {
        waitUntil: "domcontentloaded",
      })
      await waitSettled(page)

      await page.evaluate(() => {
        const sim = (
          window as unknown as {
            __dittoSimulator?: {
              setEndpointOverride: (
                matcher: string | RegExp,
                override: {
                  method?: string
                  status: number
                  delayMs?: number
                  body: unknown
                }
              ) => void
            }
          }
        ).__dittoSimulator
        if (!sim) throw new Error("Missing __dittoSimulator")
        sim.setEndpointOverride("/sessions", {
          method: "POST",
          status: 500,
          delayMs: 300,
          body: { error: "simulated failure" },
        })
      })

      await page
        .locator(".bot-row__open", { hasText: "Ops agent" })
        .first()
        .click()
      await page.waitForTimeout(300)

      await page
        .locator("button.bot-heading__action", { hasText: "New agent" })
        .click()
      await page.waitForSelector("#thread-editor-name", { state: "visible" })
      await page.fill("#thread-editor-name", "Rollback Check Bot")
      await page
        .locator('[data-modal-root="true"] button', {
          hasText: /Create agent|Create Ditto/,
        })
        .click()
      await page.waitForSelector('[data-modal-root="true"]', {
        state: "detached",
        timeout: 1000,
      })
      await page.waitForTimeout(650)

      const rolledBack = await page.evaluate(() => {
        const phantomRows = [
          ...document.querySelectorAll(".bot-row__open"),
        ].filter((el) => (el.textContent ?? "").includes("Rollback Check Bot"))
        const header = [...document.querySelectorAll(".studio-header-title")]
          .map((el) => el.textContent ?? "")
          .join(" ")
        const hasError =
          document.body.innerText.includes("Failed to create agent") ||
          document.body.innerText.includes("Failed to create Ditto")
        return { phantomCount: phantomRows.length, header, hasError }
      })

      assert(
        rolledBack.phantomCount === 0,
        `Phantom row remained after 500 failure: count=${rolledBack.phantomCount}`
      )
      assert(
        rolledBack.header.includes("Ops agent"),
        `Expected rollback to Ops agent, got header "${rolledBack.header}"`
      )
      assert(rolledBack.hasError, "Expected failure error toast after rollback")
      console.log(
        "PASS failure rollback: 0 phantom rows, restored Ops agent, error shown"
      )
      await context.close()
    }
  } finally {
    await browser.close()
    proc?.kill("SIGTERM")
    if (existsSync(SIM_READY_FILE)) unlinkSync(SIM_READY_FILE)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
