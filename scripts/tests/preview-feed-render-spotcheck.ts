#!/usr/bin/env bun
/**
 * DITTO-2108 stage 4: the backend-produced half of the feed render coverage,
 * spot-checked on a PR preview with a minted preview test account (never a
 * person's account, never production).
 *
 *   PREVIEW_URL=<preview> QA_EMAIL=prN-hero@preview-test.heyditto.ai \
 *     QA_PASSWORD=<per-PR password> bun scripts/tests/preview-feed-render-spotcheck.ts
 *
 * In a new chat it sends real turns the simulator can only imitate: a reply
 * the real model writes in markdown (table, code, math, list, link), a web
 * search (a real tool call and result), and, with SPOTCHECK_IMAGE=1, an
 * image generation. While each streams it records what the simulator probe
 * records: the row drawn at send (by its turn key), any feed row remounted,
 * whether the reader stays at the latest message, page errors. Then it
 * reloads and checks the saved pairs render the same way from history.
 *
 * It sends only by pressing Enter in the composer (never the send slot,
 * whose other state is "Start live mode"). It never prints the password.
 */

import { chromium, type Page } from "playwright"
import { passOnboardingIfShown } from "./onboardingFlow"

const required = (name: string) => {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is required`)
  return value
}
const BASE = required("PREVIEW_URL").replace(/\/$/, "")
const EMAIL = required("QA_EMAIL")
const PASSWORD = required("QA_PASSWORD")

interface TurnCheck {
  name: string
  prompt: string
  /** Selectors the finished reply must contain. */
  expect: string[]
  timeoutMs: number
}

const TURNS: TurnCheck[] = [
  {
    name: "markdown-from-the-model",
    prompt:
      "Without using any tools, reply with exactly: a level-2 heading 'QA heading', a markdown table with columns Name and Value and three rows, a fenced python code block printing hello, the inline math $e^{i\\pi}+1=0$, a three-item bullet list, and a markdown link to https://example.com.",
    expect: [
      ".markdown-content h2",
      ".markdown-content table",
      ".markdown-content pre code",
      ".markdown-content .katex",
      ".markdown-content ul li",
      '.markdown-content a[href^="https://example.com"]',
    ],
    timeoutMs: 120_000,
  },
  {
    name: "web-search-tool",
    prompt:
      "Search the web for the title of the example.com homepage and tell me what it is in one sentence.",
    // A tool row (call + result) inside the reply.
    expect: [".message-pair [aria-expanded]"],
    timeoutMs: 150_000,
  },
  ...(process.env.SPOTCHECK_IMAGE
    ? [
        {
          name: "image-generation",
          prompt:
            "Create an image of a small blue square on a white background.",
          expect: [".message-pair img"],
          timeoutMs: 240_000,
        },
      ]
    : []),
]

async function signIn(page: Page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" })
  await page.waitForSelector("#login-email", { timeout: 60_000 })
  await page.fill("#login-email", EMAIL)
  await page.fill("#login-password", PASSWORD)
  await page
    .getByRole("button", { name: "Sign in", exact: false })
    .first()
    .click()
  await passOnboardingIfShown(page, { timeoutMs: 60_000 })
  await page.getByTestId("chat-composer-textarea").waitFor({ timeout: 90_000 })
  await page.keyboard.press("Escape").catch(() => undefined)
}

async function instrument(page: Page, prompt: string) {
  await page.evaluate((prompt) => {
    const feed = document.querySelector<HTMLElement>(".messages-scroll-view")!
    const state = {
      removed: [] as Element[],
      firstKey: null as string | null,
      firstTop: null as number | null,
      clearedWithRow: null as boolean | null,
      maxFromLatest: 0,
      stop: false,
    }
    ;(window as unknown as { __spot: typeof state }).__spot = state
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.removedNodes)
          if (node instanceof Element)
            for (const row of node.matches(".message-pair")
              ? [node]
              : Array.from(node.querySelectorAll(".message-pair")))
              state.removed.push(row)
    }).observe(feed, { childList: true, subtree: true })
    const field = document.querySelector<HTMLTextAreaElement>(
      '[data-testid="chat-composer-textarea"]'
    )!
    const sample = () => {
      if (state.stop) return
      const row = Array.from(feed.querySelectorAll(".message-pair")).find(
        (node) => node.textContent?.includes(prompt.slice(0, 40))
      )
      if (state.clearedWithRow === null && field.value.trim() === "") {
        state.clearedWithRow = !!row
        state.firstKey = row?.getAttribute("data-turn-key") ?? null
        state.firstTop = row
          ? Math.round(
              row.getBoundingClientRect().top - feed.getBoundingClientRect().top
            )
          : null
      }
      const max = Math.max(0, feed.scrollHeight - feed.clientHeight)
      state.maxFromLatest = Math.max(
        state.maxFromLatest,
        Math.min(max, Math.max(0, -feed.scrollTop))
      )
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  }, prompt)
}

async function runTurn(page: Page, turn: TurnCheck) {
  const composer = page.getByTestId("chat-composer-textarea")
  await composer.click()
  await composer.fill(turn.prompt)
  await instrument(page, turn.prompt)
  const sentAt = Date.now()
  await composer.press("Enter")
  // Started, then finished: nothing streaming and the reply has content.
  await page
    .waitForFunction(
      () =>
        !!document.querySelector(
          '.messages-scroll-view [data-streaming="true"]'
        ),
      undefined,
      { timeout: 60_000 }
    )
    .catch(() => undefined)
  await page.waitForFunction(
    () =>
      !document.querySelector('.messages-scroll-view [data-streaming="true"]'),
    undefined,
    { timeout: turn.timeoutMs }
  )
  await page.waitForTimeout(3_000)
  const result = await page.evaluate(
    ({ prompt, expect }) => {
      const state = (
        window as unknown as {
          __spot: {
            removed: Element[]
            firstKey: string | null
            firstTop: number | null
            clearedWithRow: boolean | null
            maxFromLatest: number
            stop: boolean
          }
        }
      ).__spot
      state.stop = true
      const rows = Array.from(
        document.querySelectorAll<HTMLElement>(
          ".messages-scroll-view .message-pair"
        )
      )
      const row = rows.find((node) =>
        node.textContent?.includes(prompt.slice(0, 40))
      )
      // Open the reply's disclosures so tool rows show their content.
      for (const toggle of row?.querySelectorAll<HTMLElement>(
        '[aria-expanded="false"]'
      ) ?? [])
        toggle.click()
      return {
        rowId: row?.dataset.messageId ?? null,
        rowKey: row?.dataset.turnKey ?? null,
        phase: row?.dataset.turnPhase ?? null,
        rowsWithPrompt: rows.filter((node) =>
          node.textContent?.includes(prompt.slice(0, 40))
        ).length,
        remounted: state.removed.filter((node) => !node.isConnected).length,
        clearedWithRow: state.clearedWithRow,
        firstKey: state.firstKey,
        firstTop: state.firstTop,
        maxFromLatest: Math.round(state.maxFromLatest),
        found: Object.fromEntries(
          expect.map((selector) => [
            selector,
            row?.querySelectorAll(selector).length ?? 0,
          ])
        ),
      }
    },
    { prompt: turn.prompt, expect: turn.expect }
  )
  return { name: turn.name, ms: Date.now() - sentAt, ...result }
}

async function main() {
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const pageErrors: string[] = []
  page.on("pageerror", (error) => pageErrors.push(error.message.slice(0, 200)))
  const failures: string[] = []
  try {
    await signIn(page)
    const build = await page.evaluate(async () => {
      const response = await fetch("/version.json").catch(() => null)
      return response?.ok ? (await response.text()).slice(0, 200) : null
    })
    console.log(`signed in; preview build ${build ?? "(no version.json)"}`)
    // The account's main chat; every check finds its turn by the prompt.
    const results = []
    for (const turn of TURNS) {
      const result = await runTurn(page, turn)
      results.push(result)
      console.log(JSON.stringify(result))
      for (const [selector, count] of Object.entries(result.found))
        if (count === 0) failures.push(`${turn.name}: no ${selector}`)
      if (result.remounted)
        failures.push(`${turn.name}: ${result.remounted} row(s) remounted`)
      if (result.rowsWithPrompt !== 1)
        failures.push(`${turn.name}: prompt in ${result.rowsWithPrompt} rows`)
      if (!result.clearedWithRow)
        failures.push(`${turn.name}: composer cleared before the row was drawn`)
    }
    // History: reload and read the saved pairs back.
    await page.reload({ waitUntil: "domcontentloaded" })
    await page
      .getByTestId("chat-composer-textarea")
      .waitFor({ timeout: 60_000 })
    await page.waitForTimeout(4_000)
    const history = await page.evaluate((turns) => {
      const rows = Array.from(
        document.querySelectorAll<HTMLElement>(
          ".messages-scroll-view .message-pair"
        )
      )
      return turns.map((turn) => {
        const row = rows.find((node) =>
          node.textContent?.includes(turn.prompt.slice(0, 40))
        )
        for (const toggle of row?.querySelectorAll<HTMLElement>(
          '[aria-expanded="false"]'
        ) ?? [])
          toggle.click()
        return {
          name: turn.name,
          rowId: row?.dataset.messageId ?? null,
          found: Object.fromEntries(
            turn.expect.map((selector) => [
              selector,
              row?.querySelectorAll(selector).length ?? 0,
            ])
          ),
        }
      })
    }, TURNS)
    console.log(`history ${JSON.stringify(history)}`)
    for (const entry of history)
      for (const [selector, count] of Object.entries(entry.found))
        if (count === 0) failures.push(`history ${entry.name}: no ${selector}`)
  } finally {
    await browser.close()
  }
  if (pageErrors.length) failures.push(`page errors: ${pageErrors.join(" | ")}`)
  console.log(failures.length ? `FAIL ${failures.join("; ")}` : "PASS")
  process.exitCode = failures.length ? 1 : 0
}

await main()
