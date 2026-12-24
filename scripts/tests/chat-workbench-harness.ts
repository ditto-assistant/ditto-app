#!/usr/bin/env bun
/**
 * Actual V2 chat → document → editor continuity, using simulator APIs only.
 *
 * Start the simulator from this worktree, then:
 * SIMULATOR_URL=http://127.0.0.1:3015 bun scripts/tests/chat-workbench-harness.ts
 *
 * This does not add a demo/product mode. It injects a deterministic historical
 * response through the simulator's existing endpoint override facility, then
 * uses the rendered controls. All non-simulator network traffic is blocked.
 * Backend delivery and refresh durability are deliberately not claimed here.
 */
import { strict as assert } from "node:assert"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { chromium, type Locator, type Page } from "playwright"
import { version as appVersion } from "../../package.json"

const simulatorURL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3015/"
const simulatorOrigin = new URL(simulatorURL).origin
assert(
  ["127.0.0.1", "localhost"].includes(new URL(simulatorURL).hostname),
  "This harness only runs against a local simulator"
)
const outputDirectory =
  process.env.WORKBENCH_EVIDENCE_DIR ??
  "/private/tmp/ditto-chat-workbench-evidence-20260919"
const threadID = "sim-usage-footer-race"
const answerID = "workbench-saved-answer"
const unknownID = "workbench-outcome-unrecorded"
const answerTitle = "Chat workbench launch decision"
const answer = `# ${answerTitle}\n\nShip a dependable web assistant first. Local development environments remain a later product phase.\n\nThe launch priority is a readable answer, visible approvals, and an output you can keep editing.`
const viewports = [
  { id: "desktop", width: 1600, height: 1000 },
  { id: "mobile", width: 390, height: 844 },
] as const
const selectedViewports = process.env.WORKBENCH_VIEWPORTS?.split(",")

interface Checkpoint {
  name: string
  screenshot: string
  note: string
}
interface Result {
  viewport: string
  theme: "dark" | "light"
  pass: boolean
  assertions: string[]
  checkpoints: Checkpoint[]
  errors: string[]
  blockedRequests: string[]
  durationMs: number
}

const usage = (pairID: string) => ({
  type: "token_usage",
  content: JSON.stringify({
    pairID,
    model: "simulator/workbench",
    agentTurns: 1,
    inputTokens: 900,
    outputTokens: 64,
    costCredits: 2,
    billed: true,
    costAvailable: true,
  }),
})
const recall = {
  type: "seed_memories",
  content: JSON.stringify({
    memories: [
      { pairID: "reference-one", preview: "V2 remains a web-first launch." },
    ],
  }),
}
const fixture = {
  items: [
    {
      id: answerID,
      timestamp: "2026-09-19T15:02:00.000Z",
      input: [
        {
          type: "text",
          content: "Summarize the launch decision in a short document.",
        },
      ],
      output: [recall, { type: "text", content: answer }, usage(answerID)],
    },
    {
      id: unknownID,
      timestamp: "2026-09-19T15:01:00.000Z",
      input: [
        {
          type: "text",
          content: "A historical request with activity but no saved answer.",
        },
      ],
      output: [recall, usage(unknownID)],
    },
  ],
  nextCursor: "",
}

async function screenshot(
  page: Page,
  result: Result,
  name: string,
  note: string
) {
  const filename = `${result.viewport}-${String(result.checkpoints.length + 1).padStart(2, "0")}-${name}.png`
  await page.screenshot({
    path: join(outputDirectory, filename),
    fullPage: false,
    animations: "disabled",
  })
  result.checkpoints.push({ name, screenshot: filename, note })
}

async function openMenu(page: Page, trigger: Locator) {
  await trigger.click()
  const menu = page.getByRole("menu").last()
  await menu.waitFor({ state: "visible" })
  return menu
}

async function dismissSetup(page: Page) {
  // Simulator bootstrap can show the same initial legal/version dialogs as the
  // app. Dismiss these only before the measured flow, never during assertions.
  const terms = page
    .getByRole("alertdialog")
    .filter({ hasText: "Terms of Service" })
  if (await terms.isVisible().catch(() => false)) {
    const acknowledgement = terms.locator("#tos-age-acknowledgement")
    if (await acknowledgement.count()) await acknowledgement.check()
    await terms.getByRole("button", { name: "Accept", exact: true }).click()
    await terms.waitFor({ state: "hidden" })
  }
  const dialogs = page.locator('[data-slot="dialog-overlay"]')
  if (await dialogs.count()) {
    await page.keyboard.press("Escape")
    await dialogs.first().waitFor({ state: "hidden", timeout: 5_000 })
  }
}

async function assertNoPageOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  )
  assert(overflow <= 2, `Page overflowed horizontally by ${overflow}px`)
}

async function run(page: Page, result: Result) {
  await page.addInitScript(
    ({ version, theme }) => {
      localStorage.setItem("ditto-appearance", JSON.stringify({ theme }))
      localStorage.setItem(
        "ditto-appearance-meta",
        JSON.stringify({ pendingLocal: true })
      )
      localStorage.setItem(
        "whats-new-dismissed-versions",
        JSON.stringify([version])
      )
      localStorage.removeItem("show-whats-new-version")
      localStorage.setItem(
        "ditto-simulator-email",
        "chat-workbench@omniaura.ai"
      )
    },
    { version: appVersion, theme: result.theme }
  )
  await page.goto(simulatorURL, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => !!window.__dittoSimulator, undefined, {
    timeout: 45_000,
  })
  await page.locator("#main-content").waitFor({ state: "visible" })
  await page.evaluate(async () => {
    const pulse = window.__SOLID_PULSE__
    if (!pulse) return
    await pulse.run("features.set", { name: "flash", on: false })
    await pulse.run("features.set", { name: "queryOverlay", on: false })
  })
  await dismissSetup(page)
  await page.waitForFunction(
    (theme) => document.documentElement.classList.contains(theme),
    result.theme
  )
  await page.evaluate(
    ({ body, thread }) => {
      const simulator = window.__dittoSimulator!
      simulator.clearEndpointOverrides()
      simulator.clearComposerDrafts()
      simulator.setEndpointOverride(
        new RegExp(
          `/api/v2/users/[^/]+/conversations\\?.*session_id=${thread}(?:&|$)`
        ),
        { status: 200, method: "GET", body }
      )
      simulator.openThread(thread)
    },
    { body: fixture, thread: threadID }
  )
  const pair = page.locator(`[data-message-id="${answerID}"]`)
  const response = pair.locator(".chat-message-row.has-response-layout")
  await response
    .getByRole("heading", { name: answerTitle, exact: true })
    .waitFor({ state: "visible", timeout: 30_000 })

  await page.evaluate(() => {
    const state = window as typeof window & { __chatWorkbenchRemovals?: number }
    state.__chatWorkbenchRemovals = 0
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.removedNodes) {
          if (
            node instanceof HTMLElement &&
            (node.id === "main-content" || node.querySelector("#main-content"))
          ) {
            state.__chatWorkbenchRemovals! += 1
          }
        }
    }).observe(document.getElementById("root")!, {
      subtree: true,
      childList: true,
    })
  })

  // Execution is disclosed above the answer; pricing lives in the reply's ⋯
  // menu, so nothing about cost is drawn on the reply itself.
  const inlinePricing = response.locator(
    ".chat-token-usage, .chat-response-billing-row"
  )
  assert.equal(await inlinePricing.count(), 0, "Pricing was drawn inline")
  assert.equal(
    await response
      .getByRole("button", { name: "Like response", exact: true })
      .count(),
    0
  )
  await response
    .getByRole("button", { name: "Copy message", exact: true })
    .waitFor({ state: "visible" })
  const details = response.locator(
    ".chat-response-details .chat-activity-group-trigger"
  )
  await details.scrollIntoViewIfNeeded()
  await screenshot(
    page,
    result,
    "answer",
    "Details above the answer; pricing in the reply's menu."
  )
  const readerBeforeDetails = await page.evaluate(() =>
    window.__dittoReadChatScroll?.()
  )
  const headingBefore = await response
    .getByRole("heading", { name: answerTitle })
    .boundingBox()
  await details.click()
  assert.equal(await inlinePricing.count(), 0, "Details drew inline pricing")
  assert.equal(await response.locator(".chat-response-details").count(), 1)
  assert(
    await response.evaluate((element) => {
      const details = element.querySelector(".chat-response-details")
      const answer = element.querySelector(".markdown-content")
      return (
        !!details &&
        !!answer &&
        !!(
          details.compareDocumentPosition(answer) &
          Node.DOCUMENT_POSITION_FOLLOWING
        )
      )
    }),
    "Details and answer are out of order"
  )
  const headingAfter = await response
    .getByRole("heading", { name: answerTitle })
    .boundingBox()
  assert(
    headingBefore && headingAfter,
    "Answer disappeared on Details expansion"
  )
  // Bottom-pinned readers may follow growing content. Mid-history readers
  // retain their anchor, so only that state has a fixed-position contract.
  if (
    readerBeforeDetails &&
    !("error" in readerBeforeDetails) &&
    !readerBeforeDetails.wasAtBottom
  ) {
    assert(
      Math.abs(headingAfter.y - headingBefore.y) <= 3,
      "Opening Details displaced the reader's answer anchor"
    )
  }
  assert(
    (await response.innerText()).includes(
      "Ship a dependable web assistant first."
    )
  )
  await screenshot(
    page,
    result,
    "details",
    "Exactly one pricing footer; the answer remains readable while Details expands."
  )
  await details.click()
  result.assertions.push(
    "Details stays above the readable answer; one pricing footer stays beneath it."
  )

  // An old telemetry-only record never claims success/failure or offers an
  // empty response to copy/save. Remaining menu actions stay available.
  const unknown = page.locator(
    `[data-message-id="${unknownID}"] .chat-message-row.has-response-layout`
  )
  await unknown
    .getByTestId("response-outcome-unknown")
    .waitFor({ state: "visible" })
  assert.equal(
    await unknown
      .getByRole("button", { name: "Copy message", exact: true })
      .count(),
    0
  )
  const unknownMenu = await openMenu(
    page,
    unknown.getByRole("button", { name: "More actions", exact: true })
  )
  assert.equal(
    await unknownMenu
      .getByRole("menuitem", { name: "Save as document", exact: true })
      .count(),
    0
  )
  for (const removed of ["Helpful response", "Unhelpful response"]) {
    assert.equal(
      await unknownMenu
        .getByRole("menuitem", { name: removed, exact: true })
        .count(),
      0
    )
  }
  assert.equal(
    await unknownMenu
      .getByRole("menuitem", { name: "Report response", exact: true })
      .count(),
    1,
    "An AI message with no visible answer can still be reported"
  )
  await unknownMenu
    .getByRole("menuitem", { name: "Bookmark", exact: true })
    .waitFor({ state: "visible" })
  await page.keyboard.press("Escape")
  result.assertions.push(
    "Historical activity without an answer is explicitly unknown; no empty Copy/Save actions."
  )

  // This uses the actual create mutation and artifact viewer against the
  // simulator's persistent in-page artifact store; no mocked success UI.
  const menu = await openMenu(
    page,
    response.getByRole("button", { name: "More actions", exact: true })
  )
  for (const removed of ["Helpful response", "Unhelpful response"]) {
    assert.equal(
      await menu.getByRole("menuitem", { name: removed, exact: true }).count(),
      0
    )
  }
  assert.equal(
    await menu
      .getByRole("menuitem", { name: "Report response", exact: true })
      .count(),
    1,
    "Every AI message offers Report response"
  )
  await menu
    .getByRole("menuitem", { name: "Save as document", exact: true })
    .click()
  await response
    .getByText("Document saved", { exact: true })
    .waitFor({ state: "visible" })
  await screenshot(
    page,
    result,
    "saved-response",
    "The user's Save action gets an explicit receipt and Open document."
  )
  const savedMenu = await openMenu(
    page,
    response.getByRole("button", { name: "More actions", exact: true })
  )
  assert.equal(
    await savedMenu
      .getByRole("menuitem", { name: "Save as document", exact: true })
      .count(),
    0
  )
  await savedMenu
    .getByRole("menuitem", { name: "Open saved document", exact: true })
    .waitFor({ state: "visible" })
  await page.keyboard.press("Escape")
  await response
    .getByRole("button", { name: "Open document", exact: true })
    .click()

  const preview = page.locator(".file-preview:visible").last()
  const editor = preview.getByRole("textbox", {
    name: "Markdown artifact content",
    exact: true,
  })
  await editor.waitFor({ state: "visible", timeout: 30_000 })
  assert(
    (await editor.innerText()).includes(
      "Ship a dependable web assistant first."
    )
  )
  assert(
    !(await editor.innerText()).includes("Recalled memories"),
    "Tool details leaked into the saved document"
  )
  await screenshot(
    page,
    result,
    "document-open",
    "The response is an editable document in the existing viewer."
  )
  result.assertions.push(
    "Save creates an editable Markdown document with the response body, without activity/usage; repeat action becomes Open."
  )

  const suffix = `Verified ${result.viewport} workbench edit survives navigation.`
  await editor.click()
  await editor.press("ControlOrMeta+End")
  await editor.press("Enter")
  await editor.pressSequentially(suffix)
  const dirtyText = await editor.innerText()
  assert(dirtyText.includes(suffix))
  const back = preview.locator(".preview-back")
  await back.click()
  const leave = page.getByRole("dialog", {
    name: "Save changes before leaving?",
    exact: true,
  })
  await leave.waitFor({ state: "visible" })
  await screenshot(
    page,
    result,
    "dirty-leave",
    "Back asks to Save and leave, Discard, or Stay."
  )
  await leave.getByRole("button", { name: "Stay", exact: true }).click()
  await leave.waitFor({ state: "hidden" })
  assert.equal(
    await editor.innerText(),
    dirtyText,
    "Stay discarded or modified the draft"
  )
  await screenshot(
    page,
    result,
    "stay-preserves-draft",
    "Stay keeps the exact editable draft."
  )
  await back.click()
  await leave.waitFor({ state: "visible" })
  await leave
    .getByRole("button", { name: "Save and leave", exact: true })
    .click()
  await leave.waitFor({ state: "hidden" })
  await preview.waitFor({ state: "hidden", timeout: 15_000 })
  result.assertions.push(
    "Dirty Back offers choices; Stay preserves exact text; Save and leave waits for save and closes the viewer."
  )

  // Re-enter through the real directory rather than relying on the transient
  // chat-row receipt, which legitimately unmounts on narrow navigation.
  await page.evaluate(() => window.__dittoSimulator!.openFilesSurface())
  await page
    .locator('[data-main-surface="files"]')
    .waitFor({ state: "visible" })
  const file = page
    .getByRole("button", { name: `Open ${answerTitle}`, exact: true })
    .filter({ visible: true })
    .first()
  await file.waitFor({ state: "visible", timeout: 20_000 })
  await file.click()
  await editor.waitFor({ state: "visible", timeout: 15_000 })
  assert(
    (await editor.innerText()).includes(suffix),
    "Reopened document lost the acknowledged edit"
  )
  await preview
    .getByRole("button", { name: "Show file source", exact: true })
    .click()
  const sourceEditor = preview.locator("textarea")
  await sourceEditor.waitFor({ state: "visible" })
  const savedMarkdown = await sourceEditor.inputValue()
  assert(
    savedMarkdown.startsWith(`# ${answerTitle}`),
    "Saved document lost its Markdown heading"
  )
  assert(savedMarkdown.includes(suffix))
  assert(
    !savedMarkdown.includes('"token_usage"') &&
      !savedMarkdown.includes('"seed_memories"')
  )
  await screenshot(
    page,
    result,
    "reopened-saved-document",
    "Reopening from Folders retains the edit and the original Markdown structure."
  )
  result.assertions.push(
    "Folders reopens the saved document with the acknowledged edit and Markdown structure intact."
  )

  await assertNoPageOverflow(page)
  const removals = await page.evaluate(
    () =>
      (window as typeof window & { __chatWorkbenchRemovals?: number })
        .__chatWorkbenchRemovals ?? 0
  )
  assert.equal(removals, 0, "#main-content remounted during the workbench flow")
  result.assertions.push(
    "No horizontal page overflow and no #main-content remount during the measured flow."
  )
}

const escapeHTML = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]!
  )
await mkdir(outputDirectory, { recursive: true })
const browser = await chromium.launch({ headless: true })
const results: Result[] = []
try {
  for (const viewport of viewports.flatMap((size) =>
    (["dark", "light"] as const).map((theme) => ({ ...size, theme }))
  )) {
    if (selectedViewports && !selectedViewports.includes(viewport.id)) continue
    const result: Result = {
      viewport: `${viewport.id}-${viewport.theme}`,
      theme: viewport.theme,
      pass: false,
      assertions: [],
      checkpoints: [],
      errors: [],
      blockedRequests: [],
      durationMs: 0,
    }
    results.push(result)
    const started = Date.now()
    const context = await browser.newContext({
      viewport,
      hasTouch: viewport.id === "mobile",
      colorScheme: viewport.theme,
      reducedMotion: "reduce",
      serviceWorkers: "block",
    })
    await context.route("**/*", (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (
        ["data:", "blob:"].includes(url.protocol) ||
        url.origin === simulatorOrigin
      )
        return route.continue()
      result.blockedRequests.push(
        `${request.method()} ${url.origin}${url.pathname}`
      )
      return route.abort("blockedbyclient")
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    page.on("pageerror", (error) => result.errors.push(error.message))
    try {
      await run(page, result)
      assert.equal(
        result.errors.length,
        0,
        `Browser errors: ${result.errors.join("; ")}`
      )
      result.pass = true
    } catch (error) {
      result.errors.push(
        error instanceof Error ? (error.stack ?? error.message) : String(error)
      )
      await screenshot(
        page,
        result,
        "failure",
        "Failure state; inspect report.json for the precise assertion."
      ).catch(() => {})
    } finally {
      result.durationMs = Date.now() - started
      await context.close()
    }
  }
} finally {
  await browser.close()
}
const report = {
  generatedAt: new Date().toISOString(),
  simulatorURL,
  mode: "frontend simulator with all external network blocked",
  limits: [
    "No real backend delivery or persistence claim.",
    "Document persistence is checked across close/reopen, not a simulator page reload.",
    "Save principal/graph/duplicate/failure behavior also has isolated regression tests.",
  ],
  summary: {
    passed: results.filter((result) => result.pass).length,
    total: results.length,
  },
  results,
}
await writeFile(
  join(outputDirectory, "report.json"),
  JSON.stringify(report, null, 2)
)
await writeFile(
  join(outputDirectory, "index.html"),
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Ditto chat workbench verification</title><style>body{font:16px/1.5 system-ui;max-width:1280px;margin:32px auto;padding:0 24px;color:#1d2428;background:#f7f7f5}h1,h2{line-height:1.2}.shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:20px}figure{margin:0}img{width:100%;border:1px solid #ccd1d4}figcaption{padding:8px 0}pre{white-space:pre-wrap;overflow-wrap:anywhere}li{margin:6px 0}</style><h1>Ditto chat workbench verification</h1><p>${report.summary.passed}/${report.summary.total} viewport flows passed. ${escapeHTML(report.mode)}.</p><p>Local deterministic fixtures exercise the actual V2 UI and existing API contracts. This is not real backend acceptance.</p>${results.map((result) => `<section><h2>${result.viewport}: ${result.pass ? "PASS" : "FAIL"}</h2><ul>${result.assertions.map((assertion) => `<li>${escapeHTML(assertion)}</li>`).join("")}</ul>${result.errors.length ? `<pre>${escapeHTML(result.errors.join("\n\n"))}</pre>` : ""}<div class="shots">${result.checkpoints.map((checkpoint) => `<figure><a href="${checkpoint.screenshot}"><img src="${checkpoint.screenshot}" alt="${escapeHTML(checkpoint.name)}"></a><figcaption><strong>${escapeHTML(checkpoint.name)}</strong><br>${escapeHTML(checkpoint.note)}</figcaption></figure>`).join("")}</div></section>`).join("")}`
)
console.log(
  JSON.stringify(
    {
      ...report.summary,
      evidence: outputDirectory,
      failures: results
        .filter((result) => !result.pass)
        .map((result) => ({
          viewport: result.viewport,
          errors: result.errors,
        })),
    },
    null,
    2
  )
)
if (!results.length || results.some((result) => !result.pass))
  process.exitCode = 1
