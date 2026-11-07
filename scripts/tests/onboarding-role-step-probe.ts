#!/usr/bin/env bun
/**
 * DITTO-1767 / DITTO-1769: the onboarding "About you" step.
 *
 * - The step counter read 2 of 4, then 3 of 5 after picking Developer (which
 *   adds the coding-agent step), then 3 of 4 after switching to Something
 *   else. Every "Step N of M" seen in one walk must share one M.
 * - The About you answer was lost after Back and forward: an unsent change
 *   (Something else + its detail) must still be selected on return. A sent
 *   one whose PATCH is held pending (a simulator endpoint override) is checked
 *   too, as a guard: main already passes that one, so it is not a reproduction.
 * - Choosing Something else revealed "In a few words" half under the sticky
 *   action row, and its 80-character limit had no counter. Without scrolling,
 *   the field must sit fully above the row, be what is painted there, and a
 *   counter must read 0/80 and 80/80.
 *
 * Runs a brand-new simulator account (`?scenario=empty`) at 360, 390 and 1280
 * wide and fails closed: a missing element or a step that never arrived fails
 * the cell. PROBE_EXPECT=fail inverts the exit code for the negative control
 * on a build without the fix, which must fail every reproducing group.
 *
 *   SIMULATOR_URL=http://127.0.0.1:3001 bun scripts/tests/onboarding-role-step-probe.ts
 */
import { mkdir } from "node:fs/promises"
import { type Browser, chromium, type Page } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
const OUT = process.env.PROBE_ARTIFACTS ?? "artifacts/onboarding-role-step"
const EXPECT_FAIL = process.env.PROBE_EXPECT === "fail"
await mkdir(OUT, { recursive: true })

const VIEWPORTS = [
  { name: "360x640", width: 360, height: 640, mobile: true },
  { name: "390x844", width: 390, height: 844, mobile: true },
  { name: "1280x800", width: 1280, height: 800, mobile: false },
] as const

type Group = "counter" | "unsent-back" | "pending-back" | "field" | "count"
const GROUPS: Group[] = [
  "counter",
  "unsent-back",
  "pending-back",
  "field",
  "count",
]
type CellResult = { cell: string; failures: Record<Group, string[]> }
const results: CellResult[] = []

const stepIs = (page: Page, step: string) =>
  page.waitForSelector(`[data-onboarding-step="${step}"]`, { timeout: 20_000 })
const eyebrow = (page: Page) =>
  page.evaluate(() => {
    const text =
      document
        .querySelector("#onboarding-step-title")
        ?.closest("header")
        ?.querySelector("p")?.textContent ?? ""
    return text.trim()
  })
const checkedRole = (page: Page) =>
  page.evaluate(
    () =>
      document
        .querySelector('[role="radio"][aria-checked="true"]')
        ?.getAttribute("data-role") ?? ""
  )
const detailValue = (page: Page) =>
  page.evaluate(
    () =>
      document.querySelector<HTMLInputElement>(
        '[data-onboarding-step="role"] input[type="text"]'
      )?.value ?? null
  )
const back = (page: Page) =>
  page.getByRole("button", { name: "Back", exact: true }).click()
const forwardFromTerms = async (page: Page) => {
  await stepIs(page, "terms")
  // Accepted terms offer a plain Continue (no accept test id).
  await page
    .locator(".onboarding-actions button")
    .filter({ hasText: "Continue" })
    .click()
  await stepIs(page, "role")
}
const totalOf = (text: string) => /of (\d+)/.exec(text)?.[1] ?? `?(${text})`

async function runCell(browser: Browser, viewport: (typeof VIEWPORTS)[number]) {
  const failures: Record<Group, string[]> = {
    counter: [],
    "unsent-back": [],
    "pending-back": [],
    field: [],
    count: [],
  }
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: viewport.mobile,
    hasTouch: viewport.mobile,
    deviceScaleFactor: 1,
  })
  const page = await context.newPage()
  // A group that finished is never relabelled by a later error.
  const finished = new Set<Group>()
  try {
    await page.goto(`${BASE}/onboarding?scenario=empty`, {
      waitUntil: "domcontentloaded",
    })
    await stepIs(page, "terms")
    const ack = page.locator("#onboarding-combined-acknowledgement")
    if (await ack.isVisible().catch(() => false)) await ack.check()
    await page.waitForFunction(
      () =>
        !document
          .querySelector('[data-testid="onboarding-terms-accept"]')
          ?.hasAttribute("disabled"),
      undefined,
      { timeout: 15_000 }
    )
    await page.getByTestId("onboarding-terms-accept").click()
    await stepIs(page, "role")
    await page.evaluate(() => document.fonts.ready)
    const totals: string[] = [totalOf(await eyebrow(page))]

    // --- field + count: reveal "In a few words" without scrolling by hand.
    await page.locator('[data-role="other"]').click()
    await page.waitForTimeout(400)
    const geometry = await page.evaluate(() => {
      const out: string[] = []
      const input = document.querySelector<HTMLInputElement>(
        '[data-onboarding-step="role"] input[type="text"]'
      )
      const field = input?.closest("label")
      const footer = document.querySelector<HTMLElement>(".onboarding-actions")
      if (!input || !field) return ["missing-structure:detail-input"]
      if (!footer) return ["missing-structure:footer"]
      const f = footer.getBoundingClientRect()
      const r = input.getBoundingClientRect()
      const vh = window.innerHeight
      if (r.height === 0) out.push("not-rendered:input")
      if (r.top < 0 || r.bottom > vh)
        out.push(`offscreen:input ${r.top}..${r.bottom}/${vh}`)
      if (r.bottom > f.top + 0.5)
        out.push(
          `under-footer:input bottom ${Math.round(r.bottom)} > footer top ${Math.round(f.top)}`
        )
      const x = r.left + Math.min(20, r.width / 2)
      for (const y of [r.top + 2, r.top + r.height / 2, r.bottom - 2]) {
        const hit = document.elementFromPoint(x, y)
        if (hit !== input && !input.contains(hit)) {
          out.push(
            `covered:input@${Math.round(y)} by ${hit?.className ?? "nothing"}`
          )
          break
        }
      }
      return out
    })
    failures.field.push(...geometry)
    finished.add("field")
    await page.screenshot({
      path: `${OUT}/${viewport.name}-something-else.png`,
    })
    const counter = page.getByTestId("onboarding-role-detail-count")
    const counterText = async () =>
      (await counter.count())
        ? ((await counter.textContent()) ?? "").trim()
        : ""
    if (!(await counterText()).includes("0/80"))
      failures.count.push(`empty counter="${await counterText()}"`)
    const input = page.locator(
      '[data-onboarding-step="role"] input[type="text"]'
    )
    if (await input.count()) {
      await input.fill("x".repeat(90))
      const kept = (await input.inputValue()).length
      if (kept !== 80) failures.count.push(`maxlength kept ${kept}`)
      if (!(await counterText()).includes("80/80"))
        failures.count.push(`full counter="${await counterText()}"`)
      if (
        (await input.evaluate((el) => el.getAttribute("aria-describedby"))) !==
        "onboarding-role-detail-count"
      )
        failures.count.push("counter not described-by")
      await input.fill("Chef")
    } else {
      failures.count.push("missing-structure:detail-input")
    }
    finished.add("count")

    // --- unsent-back: change the answer, Back, forward.
    await back(page)
    await forwardFromTerms(page)
    const unsentRole = await checkedRole(page)
    const unsentDetail = await detailValue(page)
    if (unsentRole !== "other" || unsentDetail !== "Chef")
      failures["unsent-back"].push(
        `after Back/forward role="${unsentRole}" detail="${unsentDetail}"`
      )
    finished.add("unsent-back")

    // --- counter: Developer adds the coding-agent step.
    await page.locator('[data-role="developer"]').click()
    await page.getByTestId("onboarding-role-continue").click()
    await stepIs(page, "handle")
    await page.waitForTimeout(300)
    totals.push(totalOf(await eyebrow(page)))
    await back(page)
    await stepIs(page, "role")
    totals.push(totalOf(await eyebrow(page)))
    await page.locator('[data-role="other"]').click()
    await page
      .locator('[data-onboarding-step="role"] input[type="text"]')
      .fill("Chef")
    await page.getByTestId("onboarding-role-continue").click()
    await stepIs(page, "handle")
    await page.waitForTimeout(300)
    totals.push(totalOf(await eyebrow(page)))
    if (new Set(totals).size !== 1)
      failures.counter.push(`totals ${totals.join(" → ")}`)
    finished.add("counter")

    // --- pending-back: send an answer whose PATCH never answers in time.
    await back(page)
    await stepIs(page, "role")
    await page.evaluate(() =>
      (
        window as unknown as {
          __dittoSimulator: {
            setEndpointOverride: (m: string, o: unknown) => void
          }
        }
      ).__dittoSimulator.setEndpointOverride("/api/v5/onboarding/profile", {
        method: "PATCH",
        status: 503,
        body: { error: "held" },
        delayMs: 8_000,
      })
    )
    await page.locator('[data-role="founder"]').click()
    await page.getByTestId("onboarding-role-continue").click()
    await stepIs(page, "handle")
    await back(page)
    await stepIs(page, "role")
    await page.waitForTimeout(300)
    const pendingRole = await checkedRole(page)
    if (pendingRole !== "founder")
      failures["pending-back"].push(
        `Back before PATCH answered: role="${pendingRole}"`
      )
    finished.add("pending-back")
    await page.screenshot({ path: `${OUT}/${viewport.name}-pending-back.png` })
  } catch (error) {
    for (const group of GROUPS)
      if (!finished.has(group))
        failures[group].push(
          `did-not-run: ${(error as Error).message.split("\n")[0]}`
        )
    await page
      .screenshot({ path: `${OUT}/${viewport.name}-error.png` })
      .catch(() => {})
  } finally {
    await context.close()
  }
  results.push({ cell: viewport.name, failures })
}

const browser = await chromium.launch()
try {
  for (const viewport of VIEWPORTS) await runCell(browser, viewport)
} finally {
  await browser.close()
}

let failed = 0
let checks = 0
for (const { cell, failures } of results) {
  for (const group of GROUPS) {
    checks++
    const list = failures[group]
    if (list.length) failed++
    console.log(
      `${list.length ? "FAIL" : "PASS"}  ${cell.padEnd(9)} ${group.padEnd(13)} ${list.join("; ")}`
    )
  }
}
console.log(`\ncells=${results.length} checks=${checks} failed=${failed}`)
if (EXPECT_FAIL) {
  // The negative control must reproduce every reported defect somewhere. The
  // pending-PATCH guard is not one of them: main already passes it.
  const reproducing = GROUPS.filter((group) => group !== "pending-back")
  const groupsFailing = reproducing.filter((group) =>
    results.some((r) => r.failures[group].length > 0)
  )
  console.log(`negative control: reproduced = ${groupsFailing.join(",")}`)
  process.exit(groupsFailing.length === reproducing.length ? 0 : 1)
}
process.exit(
  failed === 0 && checks === VIEWPORTS.length * GROUPS.length ? 0 : 1
)
