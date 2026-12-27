#!/usr/bin/env bun
/**
 * Switching between Dittos (the selected sidebar row and its avatar) must stay
 * purely client-side even when /conversations and secondary fetches are slow.
 *
 * SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-ditto-switch.ts
 *   SWITCH_SLOW_MS=1200   network delay on slowed endpoints
 *   SWITCH_MAX_MS=250     max allowed click -> sidebar row & avatar switch
 */
import { type Browser, chromium } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173").replace(
  /\/+$/,
  ""
)
const SLOW = Number(process.env.SWITCH_SLOW_MS ?? "1200")
const MAX_MS = Number(process.env.SWITCH_MAX_MS ?? "250")

interface SwitchMetrics {
  sidebarMs: number
  avatarMs: number
  avatarTransitions: string[]
  afterAvatar: string
}

let failures = 0

function assertBelow(label: string, actual: number, bound: number) {
  if (actual < 0 || actual > bound) {
    console.error(`FAIL ${label}: ${actual}ms (expected 0..${bound}ms)`)
    failures += 1
  }
}

async function runExpandedSuite(browser: Browser) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  const page = await ctx.newPage()
  const query = new URLSearchParams({
    scenario: "default",
    simWire: "1",
    simLatency: "20",
    simSlow: `/conversations:${SLOW}`,
  })
  await page.goto(`${BASE}/chat?${query}`, { waitUntil: "domcontentloaded" })
  await page.waitForSelector(".bot-primary__card", { timeout: 15_000 })
  await page.waitForSelector(".bot-row__open:has(.pixel-avatar)", {
    timeout: 15_000,
  })
  await page.waitForTimeout(600)

  const steps = [
    {
      sel: ".bot-row__open:has(.pixel-avatar)",
      nth: 2,
      desc: "Ditto->Research",
      expectedAvatar: "Research agent",
      waitAfter: 600,
    },
    {
      sel: ".bot-row__open:has(.pixel-avatar)",
      nth: 0,
      desc: "Research->Ops",
      expectedAvatar: "Ops agent",
      waitAfter: 600,
    },
    {
      sel: ".bot-primary__card",
      nth: 0,
      desc: "Ops->Ditto",
      expectedAvatar: "Ditto",
      waitAfter: SLOW + 200,
    },
    {
      sel: ".bot-row__open:has(.pixel-avatar)",
      nth: 1,
      desc: "Ditto(settled)->Planning",
      expectedAvatar: "Planning agent",
      waitAfter: 600,
    },
  ]

  for (const step of steps) {
    const metrics = (await page.evaluate(
      async ({ sel, nth, slowMs }) => {
        const btn = document.querySelectorAll(sel)[nth] as
          | HTMLElement
          | undefined
        if (!btn) throw new Error(`Missing ${sel}[${nth}]`)
        const read = () => {
          const activeBtn = document.querySelector(
            '.bot-sidebar [aria-current="page"]'
          ) as HTMLElement | null
          const activeName =
            activeBtn
              ?.querySelector(".bot-row__name, .bot-primary__name")
              ?.textContent?.trim() ?? "none"
          const selectedAvatars = Array.from(
            document.querySelectorAll(
              '.bot-sidebar [aria-current="page"] .pixel-avatar:not([data-departed="true"])'
            )
          ).map(
            (el) =>
              el
                .closest("button")
                ?.querySelector(".bot-row__name, .bot-primary__name")
                ?.textContent?.trim() ?? "?"
          )
          return {
            activeName,
            avatarKey: selectedAvatars.join(","),
          }
        }
        const before = read()
        const t0 = performance.now()
        let sidebarMs = -1
        let avatarMs = -1
        const avatarTransitions: string[] = []
        let lastAvatar = before.avatarKey
        const check = () => {
          const dt = Math.round(performance.now() - t0)
          const st = read()
          if (sidebarMs < 0 && st.activeName !== before.activeName)
            sidebarMs = dt
          if (st.avatarKey !== lastAvatar) {
            avatarTransitions.push(`${dt}ms:${st.avatarKey}`)
            lastAvatar = st.avatarKey
            if (avatarMs < 0) avatarMs = dt
          }
        }
        const obs = new MutationObserver(check)
        obs.observe(document.body, {
          subtree: true,
          attributes: true,
          childList: true,
          attributeFilter: ["aria-current", "data-departed"],
        })
        btn.click()
        check()
        await new Promise<void>((resolve) => {
          const deadline = performance.now() + slowMs + 600
          const tick = () => {
            check()
            if (
              (sidebarMs >= 0 &&
                avatarMs >= 0 &&
                performance.now() - t0 > avatarMs + 400) ||
              performance.now() >= deadline
            ) {
              obs.disconnect()
              resolve()
              return
            }
            requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        })
        const finalState = read()
        return {
          sidebarMs,
          avatarMs,
          avatarTransitions,
          afterAvatar: finalState.avatarKey,
        }
      },
      { sel: step.sel, nth: step.nth, slowMs: SLOW }
    )) as SwitchMetrics

    console.log(
      `[expanded] ${step.desc}: sidebar=${metrics.sidebarMs}ms avatar=${metrics.avatarMs}ms avatarTransitions=${JSON.stringify(metrics.avatarTransitions)}`
    )
    assertBelow(`${step.desc} sidebar`, metrics.sidebarMs, MAX_MS)
    assertBelow(`${step.desc} avatar`, metrics.avatarMs, MAX_MS)
    if (metrics.afterAvatar !== step.expectedAvatar) {
      console.error(
        `FAIL ${step.desc} sidebar avatar: expected ${step.expectedAvatar}, got ${metrics.afterAvatar}`
      )
      failures += 1
    }
    if (metrics.avatarTransitions.length !== 1) {
      console.error(
        `FAIL ${step.desc} avatar flicker: expected 1 transition, got ${JSON.stringify(metrics.avatarTransitions)}`
      )
      failures += 1
    }
    await page.waitForTimeout(step.waitAfter)
  }

  // Rapid 4-click burst while /conversations is slowed.
  const rapid = await page.evaluate(async () => {
    const btns = [
      document.querySelectorAll(
        ".bot-row__open:has(.pixel-avatar)"
      )[0] as HTMLElement,
      document.querySelectorAll(
        ".bot-row__open:has(.pixel-avatar)"
      )[1] as HTMLElement,
      document.querySelectorAll(
        ".bot-row__open:has(.pixel-avatar)"
      )[2] as HTMLElement,
      document.querySelectorAll(".bot-primary__card")[0] as HTMLElement,
    ]
    const read = () =>
      Array.from(
        document.querySelectorAll(
          '.bot-sidebar [aria-current="page"] .pixel-avatar:not([data-departed="true"])'
        )
      )
        .map(
          (el) =>
            el
              .closest("button")
              ?.querySelector(".bot-row__name, .bot-primary__name")
              ?.textContent?.trim() ?? "?"
        )
        .join(",")
    const observed: string[] = []
    let last = read()
    for (const btn of btns) {
      btn.click()
      last = await new Promise<string>((resolve) => {
        const started = performance.now()
        const tick = () => {
          const value = read()
          if (value !== last || performance.now() - started > 200) {
            resolve(value)
            return
          }
          requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      })
      observed.push(last)
      await new Promise((r) => setTimeout(r, 35))
    }
    return observed
  })
  console.log(`[rapid-burst] ${JSON.stringify(rapid)}`)
  if (new Set(rapid).size !== 4 || rapid[3] !== "Ditto") {
    console.error(
      `FAIL rapid-burst did not track all 4 clicks client-side: ${JSON.stringify(rapid)}`
    )
    failures += 1
  }

  await ctx.close()
}

async function runCollapsedRailSuite(browser: Browser) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  const page = await ctx.newPage()
  const query = new URLSearchParams({
    scenario: "default",
    simWire: "1",
    simLatency: "20",
    simSlow: `/conversations:${SLOW}`,
  })
  await page.goto(`${BASE}/chat?${query}`, { waitUntil: "domcontentloaded" })
  await page.waitForSelector(".bot-primary__card", { timeout: 15_000 })
  await page.waitForTimeout(500)

  const collapseBtn = page
    .locator(
      'button[aria-label*="Collapse"], button[aria-label*="Hide"], .bot-sidebar__collapse'
    )
    .first()
  await collapseBtn.click()
  await page.waitForSelector(".studio-rail__agent", { timeout: 5000 })

  const rail = await page.evaluate(async (slowMs) => {
    const agents = Array.from(
      document.querySelectorAll(".studio-rail__agent")
    ) as HTMLElement[]
    const read = () => {
      return Array.from(
        document.querySelectorAll(
          '.studio-rail [aria-current="page"] .pixel-avatar:not([data-departed="true"])'
        )
      )
        .map((el) => el.closest("button")?.getAttribute("aria-label") ?? "?")
        .join(",")
    }
    const before = read()
    const t0 = performance.now()
    let avatarMs = -1
    const check = () => {
      const dt = Math.round(performance.now() - t0)
      if (avatarMs < 0 && read() !== before) avatarMs = dt
    }
    const obs = new MutationObserver(check)
    obs.observe(document.body, {
      subtree: true,
      attributes: true,
      childList: true,
      attributeFilter: ["aria-current", "data-departed"],
    })
    agents[1]!.click()
    check()
    await new Promise<void>((resolve) => {
      const deadline = performance.now() + slowMs + 600
      const tick = () => {
        check()
        if (avatarMs >= 0 || performance.now() >= deadline) {
          obs.disconnect()
          resolve()
          return
        }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    return { avatarMs, afterAvatar: read() }
  }, SLOW)

  console.log(
    `[collapsed-rail] Ditto->RailAg1: avatar=${rail.avatarMs}ms afterAvatar=${rail.afterAvatar}`
  )
  assertBelow("collapsed-rail avatar", rail.avatarMs, MAX_MS)
  if (!rail.afterAvatar.startsWith("Ops agent")) {
    console.error(
      `FAIL collapsed-rail avatar: expected prefix "Ops agent", got ${rail.afterAvatar}`
    )
    failures += 1
  }
  await ctx.close()
}

const browser = await chromium.launch()
try {
  await runExpandedSuite(browser)
  await runCollapsedRailSuite(browser)
} finally {
  await browser.close()
}

if (failures > 0) {
  console.error(`simulator-ditto-switch: ${failures} assertion(s) failed`)
  process.exit(1)
}
console.log("simulator-ditto-switch: all assertions passed")
