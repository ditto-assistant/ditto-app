#!/usr/bin/env bun
/**
 * Optimistic sidebar pin/unpin eval & regression harness (DITTO-3142).
 *
 * Exercises at least 20 successful runs (12 normal + 12 slow-network) and
 * 10 forced-failure runs (6 normal + 6 slow-network) in the built simulator,
 * measuring:
 * - click-to-updated-pin-icon latency (target < 100 ms, before PATCH returns)
 * - Pin/Unpin menu label flip mid-flight on slow network
 * - forced PATCH failure rollback timing + visible in-place error (< 1000 ms)
 * - 0 stale pin states after every failed write
 *
 * Run against a built simulator preview server (`SIMULATOR_URL`):
 *   SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-optimistic-pin.ts
 */
import { strict as assert } from "node:assert"
import { mkdir, writeFile } from "node:fs/promises"
import { chromium, type Page } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173").replace(
  /\/$/,
  ""
)
const OUT = process.env.EVAL_OUT ?? ".tmp/ditto-3142-eval"
const MODE = process.env.EVAL_MODE ?? "fixed"
const CHROME = process.env.PLAYWRIGHT_CHROME_PATH
const RECORD_VIDEO = process.env.EVAL_VIDEO === "1"

await mkdir(OUT, { recursive: true })

type SuccessRun = {
  run: number
  profile: "normal" | "slow"
  action: "pin" | "unpin"
  threadId: string
  patchDelayMs: number
  clickToIconMs: number | null
  labelUpdatedDuringFlight: boolean | null
  patchDurationMs: number | null
  updatedBeforePatch: boolean
  finalMatchesTarget: boolean
}

type FailureRun = {
  run: number
  profile: "normal" | "slow"
  action: "pin" | "unpin"
  threadId: string
  patchDelayMs: number
  optimisticShown: boolean
  clickToOptimisticMs: number | null
  failToRollbackMs: number | null
  failToInlineErrorMs: number | null
  inlineErrorText: string | null
  stalePinState: boolean
}

async function getRowState(page: Page, threadId: string) {
  return page.evaluate((id) => {
    const btn = document.querySelector<HTMLButtonElement>(
      `.bot-thread__open[data-chat-thread-id="${CSS.escape(id)}"]`
    )
    if (!btn) return null
    const li = btn.closest("li.bot-thread")
    const hasPin = Boolean(btn.querySelector('[data-v2-utility-icon="pin"]'))
    const alertEl = li?.querySelector('[role="alert"]')
    return {
      hasPin,
      inlineError: alertEl?.textContent?.trim() ?? null,
    }
  }, threadId)
}

async function openRowMenu(page: Page, threadId: string) {
  const row = page
    .locator(
      `li.bot-thread:has(.bot-thread__open[data-chat-thread-id="${threadId}"])`
    )
    .first()
  await row.hover()
  const trigger = row.locator("button.thread-row-menu")
  await trigger.click()
  const menu = page.locator('[role="menu"]').last()
  await menu.waitFor({ state: "visible", timeout: 5000 })
  return menu
}

async function waitForLatestPatchEnd(
  page: Page,
  prevCount: number,
  timeoutMs = 10_000
) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const info = await page.evaluate((prev) => {
      const reqs = (window.__dittoSimRequests ?? []).filter(
        (r) =>
          r.method === "PATCH" &&
          /\/api\/v3\/users\/[^/]+\/sessions\/.+/.test(r.path)
      )
      if (reqs.length <= prev) return null
      const last = reqs[reqs.length - 1]!
      if (last.end === undefined) return null
      return { count: reqs.length, start: last.start, end: last.end }
    }, prevCount)
    if (info) return info
    await page.waitForTimeout(15)
  }
  return null
}

async function patchCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window.__dittoSimRequests ?? []).filter(
        (r) =>
          r.method === "PATCH" &&
          /\/api\/v3\/users\/[^/]+\/sessions\/.+/.test(r.path)
      ).length
  )
}

const browser = await chromium.launch({
  headless: true,
  ...(CHROME ? { executablePath: CHROME } : {}),
})

try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ...(RECORD_VIDEO
      ? { recordVideo: { dir: OUT, size: { width: 1440, height: 900 } } }
      : {}),
  })
  const page = await context.newPage()

  await page.goto(`${BASE}/chat?scenario=connector-heavy-account`, {
    waitUntil: "domcontentloaded",
  })
  await page.waitForFunction(
    () =>
      Boolean(
        (window as unknown as { __dittoSimulator?: unknown }).__dittoSimulator
      ),
    { timeout: 30_000 }
  )
  await page.evaluate(async () => {
    const sim = (
      window as unknown as {
        __dittoSimulator: {
          setFlags: (f: Record<string, boolean>) => Promise<void>
        }
      }
    ).__dittoSimulator
    await sim.setFlags({ fold_threads: false })
  })
  await page.locator(".bot-thread__open").first().waitFor({ timeout: 30_000 })
  await page.waitForTimeout(800)

  const threads = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLButtonElement>(".bot-thread__open")
    ).map((el) => ({
      id: el.getAttribute("data-chat-thread-id") ?? "",
      text: el.textContent?.trim() ?? "",
      pinned: Boolean(el.querySelector('[data-v2-utility-icon="pin"]')),
    }))
  )
  if (threads.length === 0) {
    throw new Error("No .bot-thread__open rows visible in simulator sidebar")
  }
  const target = threads.find((t) => !t.pinned) ?? threads[0]!
  const threadId = target.id

  await page.screenshot({ path: `${OUT}/${MODE}-01-initial.png` })

  const successRuns: SuccessRun[] = []
  const failureRuns: FailureRun[] = []

  const successProfiles: Array<{
    profile: "normal" | "slow"
    delayMs: number
    count: number
  }> = [
    { profile: "normal", delayMs: 150, count: 12 },
    { profile: "slow", delayMs: 1200, count: 12 },
  ]

  let runIdx = 0
  for (const { profile, delayMs, count } of successProfiles) {
    await page.goto(
      `${BASE}/chat?scenario=connector-heavy-account&simSlow=${encodeURIComponent(`/sessions/:${delayMs}`)}`,
      { waitUntil: "domcontentloaded" }
    )
    await page
      .locator(`.bot-thread__open[data-chat-thread-id="${threadId}"]`)
      .waitFor({ timeout: 30_000 })
    await page.waitForTimeout(500)

    for (let i = 0; i < count; i++) {
      runIdx++
      const before = await getRowState(page, threadId)
      if (!before)
        throw new Error(`Row ${threadId} vanished before run ${runIdx}`)
      const targetPinned = !before.hasPin
      const action: "pin" | "unpin" = targetPinned ? "pin" : "unpin"
      const expectedItemName = targetPinned ? "Pin" : "Unpin"
      const prevPatches = await patchCount(page)

      const menu = await openRowMenu(page, threadId)
      const menuItem = menu.getByRole("menuitem", {
        name: expectedItemName,
        exact: true,
      })
      await menuItem.waitFor({ state: "visible", timeout: 5000 })

      await page.evaluate(
        ([id, wantPinned]) => {
          const w = window as unknown as {
            __pinObs?: {
              tClick: number
              tIcon: number | null
              disconnect: () => void
            }
          }
          w.__pinObs?.disconnect()
          const check = () => {
            const btn = document.querySelector<HTMLButtonElement>(
              `.bot-thread__open[data-chat-thread-id="${CSS.escape(id)}"]`
            )
            if (!btn) return false
            return (
              Boolean(btn.querySelector('[data-v2-utility-icon="pin"]')) ===
              wantPinned
            )
          }
          const obs = new MutationObserver(() => {
            if (w.__pinObs && w.__pinObs.tIcon === null && check()) {
              w.__pinObs.tIcon = performance.now()
            }
          })
          obs.observe(document.querySelector(".bot-sidebar") ?? document.body, {
            subtree: true,
            childList: true,
            attributes: true,
          })
          w.__pinObs = {
            tClick: 0,
            tIcon: null,
            disconnect: () => obs.disconnect(),
          }
        },
        [threadId, targetPinned] as const
      )

      await menuItem.evaluate((el) => {
        el.addEventListener(
          "click",
          () => {
            const w = window as unknown as { __pinObs?: { tClick: number } }
            if (w.__pinObs) w.__pinObs.tClick = performance.now()
          },
          { capture: true, once: true }
        )
      })

      await menuItem.click()

      let labelUpdatedDuringFlight: boolean | null = null
      if (profile === "slow") {
        await page.waitForTimeout(120)
        const midMenu = await openRowMenu(page, threadId)
        const expectedMidLabel = targetPinned ? "Unpin" : "Pin"
        labelUpdatedDuringFlight =
          (await midMenu
            .getByRole("menuitem", { name: expectedMidLabel, exact: true })
            .count()) > 0
        if (i === 0) {
          await page.screenshot({
            path: `${OUT}/${MODE}-02-slow-midflight.png`,
          })
        }
        await page.keyboard.press("Escape")
        await midMenu
          .waitFor({ state: "hidden", timeout: 3000 })
          .catch(() => {})
      }

      const patchInfo = await waitForLatestPatchEnd(
        page,
        prevPatches,
        delayMs + 5000
      )
      await page.waitForTimeout(120)

      const timing = await page.evaluate(() => {
        const w = window as unknown as {
          __pinObs?: {
            tClick: number
            tIcon: number | null
            disconnect: () => void
          }
        }
        const obs = w.__pinObs
        obs?.disconnect()
        if (!obs || !obs.tClick) return { clickToIconMs: null, tClick: 0 }
        return {
          tClick: obs.tClick,
          clickToIconMs:
            obs.tIcon !== null
              ? Math.round((obs.tIcon - obs.tClick) * 10) / 10
              : null,
        }
      })

      const after = await getRowState(page, threadId)
      const patchDurationMs =
        patchInfo && timing.tClick
          ? Math.round((patchInfo.end - timing.tClick) * 10) / 10
          : null

      successRuns.push({
        run: runIdx,
        profile,
        action,
        threadId,
        patchDelayMs: delayMs,
        clickToIconMs: timing.clickToIconMs,
        labelUpdatedDuringFlight,
        patchDurationMs,
        updatedBeforePatch:
          timing.clickToIconMs !== null &&
          patchDurationMs !== null &&
          timing.clickToIconMs < patchDurationMs - 20,
        finalMatchesTarget: after?.hasPin === targetPinned,
      })
    }
  }

  const failProfiles: Array<{
    profile: "normal" | "slow"
    delayMs: number
    count: number
  }> = [
    { profile: "normal", delayMs: 150, count: 6 },
    { profile: "slow", delayMs: 800, count: 6 },
  ]

  await page.goto(`${BASE}/chat?scenario=connector-heavy-account&simSlow=`, {
    waitUntil: "domcontentloaded",
  })
  await page
    .locator(`.bot-thread__open[data-chat-thread-id="${threadId}"]`)
    .waitFor({ timeout: 30_000 })
  await page.waitForTimeout(500)

  let failIdx = 0
  for (const { profile, delayMs, count } of failProfiles) {
    for (let i = 0; i < count; i++) {
      failIdx++
      const before = await getRowState(page, threadId)
      if (!before)
        throw new Error(`Row ${threadId} vanished before fail run ${failIdx}`)
      const initialPinned = before.hasPin
      const targetPinned = !initialPinned
      const action: "pin" | "unpin" = targetPinned ? "pin" : "unpin"
      const expectedItemName = targetPinned ? "Pin" : "Unpin"

      await page.evaluate(
        ([delay]) => {
          const sim = (
            window as unknown as {
              __dittoSimulator?: {
                setEndpointOverride: (
                  matcher: RegExp | string,
                  override: Record<string, unknown>
                ) => void
              }
            }
          ).__dittoSimulator
          if (!sim) throw new Error("window.__dittoSimulator unavailable")
          sim.setEndpointOverride(/\/api\/v3\/users\/[^/]+\/sessions\/.+/, {
            method: "PATCH",
            status: 500,
            body: { error: "forced pin failure" },
            delayMs: delay,
            times: 1,
          })
        },
        [delayMs] as const
      )

      const prevPatches = await patchCount(page)
      const menu = await openRowMenu(page, threadId)
      const menuItem = menu.getByRole("menuitem", {
        name: expectedItemName,
        exact: true,
      })
      await menuItem.waitFor({ state: "visible", timeout: 5000 })

      await page.evaluate(
        ([id, initPinned, wantPinned]) => {
          const w = window as unknown as {
            __failObs?: {
              tClick: number
              tOptimistic: number | null
              tRollback: number | null
              tInlineError: number | null
              inlineErrorText: string | null
              disconnect: () => void
            }
          }
          w.__failObs?.disconnect()
          const sample = () => {
            const btn = document.querySelector<HTMLButtonElement>(
              `.bot-thread__open[data-chat-thread-id="${CSS.escape(id)}"]`
            )
            if (!btn || !w.__failObs) return
            const li = btn.closest("li.bot-thread")
            const nowPinned = Boolean(
              btn.querySelector('[data-v2-utility-icon="pin"]')
            )
            if (w.__failObs.tOptimistic === null && nowPinned === wantPinned) {
              w.__failObs.tOptimistic = performance.now()
            } else if (
              w.__failObs.tOptimistic !== null &&
              w.__failObs.tRollback === null &&
              nowPinned === initPinned
            ) {
              w.__failObs.tRollback = performance.now()
            }
            const alertEl = li?.querySelector('[role="alert"]')
            if (
              w.__failObs.tInlineError === null &&
              alertEl &&
              alertEl.textContent?.trim()
            ) {
              w.__failObs.tInlineError = performance.now()
              w.__failObs.inlineErrorText = alertEl.textContent.trim()
            }
          }
          const obs = new MutationObserver(sample)
          obs.observe(document.querySelector(".bot-sidebar") ?? document.body, {
            subtree: true,
            childList: true,
            attributes: true,
            characterData: true,
          })
          w.__failObs = {
            tClick: 0,
            tOptimistic: null,
            tRollback: null,
            tInlineError: null,
            inlineErrorText: null,
            disconnect: () => obs.disconnect(),
          }
        },
        [threadId, initialPinned, targetPinned] as const
      )

      await menuItem.evaluate((el) => {
        el.addEventListener(
          "click",
          () => {
            const w = window as unknown as { __failObs?: { tClick: number } }
            if (w.__failObs) w.__failObs.tClick = performance.now()
          },
          { capture: true, once: true }
        )
      })

      await menuItem.click()
      const patchInfo = await waitForLatestPatchEnd(
        page,
        prevPatches,
        delayMs + 5000
      )
      await page.waitForTimeout(200)

      if (profile === "slow" && i === 0) {
        await page.screenshot({ path: `${OUT}/${MODE}-03-failed-rollback.png` })
      }

      const failMetrics = await page.evaluate(() => {
        const w = window as unknown as {
          __failObs?: {
            tClick: number
            tOptimistic: number | null
            tRollback: number | null
            tInlineError: number | null
            inlineErrorText: string | null
            disconnect: () => void
          }
        }
        const obs = w.__failObs
        obs?.disconnect()
        return obs ?? null
      })

      const after = await getRowState(page, threadId)
      const checkMenu = await openRowMenu(page, threadId)
      const expectedAfterLabel = initialPinned ? "Unpin" : "Pin"
      const labelMatchesServer =
        (await checkMenu
          .getByRole("menuitem", { name: expectedAfterLabel, exact: true })
          .count()) > 0
      await page.keyboard.press("Escape")
      await checkMenu
        .waitFor({ state: "hidden", timeout: 3000 })
        .catch(() => {})

      const tFail = patchInfo?.end ?? null
      const clickToOptimisticMs =
        failMetrics?.tOptimistic && failMetrics.tClick
          ? Math.round((failMetrics.tOptimistic - failMetrics.tClick) * 10) / 10
          : null
      const failToRollbackMs =
        failMetrics?.tRollback && tFail !== null
          ? Math.round(Math.max(0, failMetrics.tRollback - tFail) * 10) / 10
          : null
      const failToInlineErrorMs =
        failMetrics?.tInlineError && tFail !== null
          ? Math.round(Math.max(0, failMetrics.tInlineError - tFail) * 10) / 10
          : null

      failureRuns.push({
        run: failIdx,
        profile,
        action,
        threadId,
        patchDelayMs: delayMs,
        optimisticShown:
          failMetrics !== null && failMetrics.tOptimistic !== null,
        clickToOptimisticMs,
        failToRollbackMs,
        failToInlineErrorMs,
        inlineErrorText: failMetrics?.inlineErrorText ?? null,
        stalePinState: after?.hasPin !== initialPinned || !labelMatchesServer,
      })

      if (i === Math.floor(count / 2) - 1) {
        const flipMenu = await openRowMenu(page, threadId)
        const flipLabel = initialPinned ? "Unpin" : "Pin"
        const prev = await patchCount(page)
        await flipMenu
          .getByRole("menuitem", { name: flipLabel, exact: true })
          .click()
        await waitForLatestPatchEnd(page, prev, 5000)
        await page.waitForTimeout(150)
      }
    }
  }

  const pct = (values: number[], p: number) => {
    if (!values.length) return null
    const sorted = [...values].sort((a, b) => a - b)
    const idx = Math.min(
      sorted.length - 1,
      Math.ceil((p / 100) * sorted.length) - 1
    )
    return sorted[idx]!
  }

  const normalTimes = successRuns
    .filter((r) => r.profile === "normal" && r.clickToIconMs !== null)
    .map((r) => r.clickToIconMs!)
  const slowTimes = successRuns
    .filter((r) => r.profile === "slow" && r.clickToIconMs !== null)
    .map((r) => r.clickToIconMs!)
  const allSuccessTimes = [...normalTimes, ...slowTimes]
  const rollbackTimes = failureRuns
    .filter((r) => r.failToRollbackMs !== null)
    .map((r) => r.failToRollbackMs!)
  const errorTimes = failureRuns
    .filter((r) => r.failToInlineErrorMs !== null)
    .map((r) => r.failToInlineErrorMs!)

  const summary = {
    mode: MODE,
    threadId,
    successCount: successRuns.length,
    failureCount: failureRuns.length,
    success: {
      updatedBeforePatchCount: successRuns.filter((r) => r.updatedBeforePatch)
        .length,
      slowMidFlightLabelUpdatedCount: successRuns.filter(
        (r) => r.profile === "slow" && r.labelUpdatedDuringFlight
      ).length,
      normalClickToIconMs: {
        p50: pct(normalTimes, 50),
        p95: pct(normalTimes, 95),
        max: normalTimes.length ? Math.max(...normalTimes) : null,
      },
      slowClickToIconMs: {
        p50: pct(slowTimes, 50),
        p95: pct(slowTimes, 95),
        max: slowTimes.length ? Math.max(...slowTimes) : null,
      },
      allClickToIconMs: {
        p50: pct(allSuccessTimes, 50),
        p95: pct(allSuccessTimes, 95),
        max: allSuccessTimes.length ? Math.max(...allSuccessTimes) : null,
      },
      allFinalMatchedTarget: successRuns.every((r) => r.finalMatchesTarget),
    },
    failure: {
      optimisticShownCount: failureRuns.filter((r) => r.optimisticShown).length,
      inlineErrorShownCount: failureRuns.filter(
        (r) => r.inlineErrorText !== null
      ).length,
      stalePinStateCount: failureRuns.filter((r) => r.stalePinState).length,
      failToRollbackMs: {
        p50: pct(rollbackTimes, 50),
        p95: pct(rollbackTimes, 95),
        max: rollbackTimes.length ? Math.max(...rollbackTimes) : null,
      },
      failToInlineErrorMs: {
        p50: pct(errorTimes, 50),
        p95: pct(errorTimes, 95),
        max: errorTimes.length ? Math.max(...errorTimes) : null,
      },
      sampleInlineErrors: [
        ...new Set(failureRuns.map((r) => r.inlineErrorText).filter(Boolean)),
      ],
    },
    successRuns,
    failureRuns,
  }

  await writeFile(`${OUT}/${MODE}-eval.json`, JSON.stringify(summary, null, 2))
  console.log(
    "EVAL_SUMMARY:",
    JSON.stringify(
      { ...summary, successRuns: undefined, failureRuns: undefined },
      null,
      2
    )
  )

  if (MODE === "fixed") {
    assert.equal(summary.successCount, 24, "expected 24 success runs")
    assert.equal(summary.failureCount, 12, "expected 12 failure runs")
    assert.equal(
      summary.success.updatedBeforePatchCount,
      24,
      "every success run must paint before PATCH returns"
    )
    assert.equal(
      summary.success.slowMidFlightLabelUpdatedCount,
      12,
      "every slow run must flip Pin/Unpin label mid-flight"
    )
    assert.ok(
      summary.success.allClickToIconMs.max !== null &&
        summary.success.allClickToIconMs.max < 100,
      `expected all click-to-icon timings < 100ms, got max=${summary.success.allClickToIconMs.max}ms`
    )
    assert.ok(
      summary.success.allFinalMatchedTarget,
      "every success run must settle to the requested pin state"
    )
    assert.equal(
      summary.failure.optimisticShownCount,
      12,
      "every failure run must paint optimistically first"
    )
    assert.equal(
      summary.failure.stalePinStateCount,
      0,
      "must have 0 stale pin states after rollback"
    )
    assert.equal(
      summary.failure.inlineErrorShownCount,
      12,
      "every failure run must show an in-place row error"
    )
    assert.ok(
      summary.failure.failToRollbackMs.max !== null &&
        summary.failure.failToRollbackMs.max < 1000,
      `expected rollback < 1000ms, got max=${summary.failure.failToRollbackMs.max}ms`
    )
    assert.ok(
      summary.failure.failToInlineErrorMs.max !== null &&
        summary.failure.failToInlineErrorMs.max < 1000,
      `expected inline error < 1000ms, got max=${summary.failure.failToInlineErrorMs.max}ms`
    )
    for (const run of failureRuns) {
      assert.match(
        run.inlineErrorText ?? "",
        /pin did not stick/i,
        `inline error must say the pin did not stick, got: ${run.inlineErrorText}`
      )
    }
  }

  await context.close()
} finally {
  await browser.close()
}
