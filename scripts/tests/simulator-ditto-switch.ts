#!/usr/bin/env bun
/**
 * Switching between Dittos (sidebar Memory Orb + bottom-right PixelCompanion)
 * must stay purely client-side even when /conversations and secondary fetches
 * are slow.
 *
 * SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-ditto-switch.ts
 *   SWITCH_SLOW_MS=1200   network delay on slowed endpoints
 *   SWITCH_MAX_MS=250     max allowed click -> orb & companion agent switch
 *   SWITCH_ZOOT_MAX_MS=400 max allowed click -> companion pop-up ("zooting")
 */
import { type Browser, chromium } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173").replace(
  /\/+$/,
  ""
)
const SLOW = Number(process.env.SWITCH_SLOW_MS ?? "1200")
const MAX_MS = Number(process.env.SWITCH_MAX_MS ?? "250")
const ZOOT_MAX_MS = Number(process.env.SWITCH_ZOOT_MAX_MS ?? "400")

interface SwitchMetrics {
  before: string
  targetName: string
  sidebarMs: number
  orbMs: number
  compAgentMs: number
  compZootMs: number
  orbTransitions: string[]
  afterAgent: string
  afterOrb: string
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
  await page.waitForSelector('[data-testid="pixel-companion"]', {
    timeout: 15_000,
  })
  await page.waitForSelector(".bot-row__open:has(.pixel-avatar)", {
    timeout: 15_000,
  })
  await page.waitForTimeout(600)

  const steps = [
    {
      sel: ".bot-row__open:has(.pixel-avatar)",
      nth: 2,
      desc: "Ditto->Research",
      expectedAgent: "sim-chat-agent",
      expectedOrb: "Research agent",
      waitAfter: 600,
    },
    {
      sel: ".bot-row__open:has(.pixel-avatar)",
      nth: 0,
      desc: "Research->Ops",
      expectedAgent: "sim-chat-agent-ops",
      expectedOrb: "Ops agent",
      waitAfter: 600,
    },
    {
      sel: ".bot-primary__card",
      nth: 0,
      desc: "Ops->Ditto",
      expectedAgent: "main",
      expectedOrb: "Ditto",
      waitAfter: SLOW + 200,
    },
    {
      sel: ".bot-row__open:has(.pixel-avatar)",
      nth: 1,
      desc: "Ditto(settled)->Planning",
      expectedAgent: "sim-chat-agent-planning",
      expectedOrb: "Planning agent",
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
        const targetName =
          btn
            .querySelector(".bot-row__name, .bot-primary__name")
            ?.textContent?.trim() ?? "?"
        const read = () => {
          const comp = document.querySelector(
            '[data-testid="pixel-companion"]'
          ) as HTMLElement | null
          const activeBtn = document.querySelector(
            '.bot-sidebar [aria-current="page"]'
          ) as HTMLElement | null
          const activeName =
            activeBtn
              ?.querySelector(".bot-row__name, .bot-primary__name")
              ?.textContent?.trim() ?? "none"
          const orbOn = Array.from(
            document.querySelectorAll(
              '.bot-sidebar .pixel-avatar[data-departed="true"]'
            )
          ).map(
            (el) =>
              el
                .closest("button")
                ?.querySelector(".bot-row__name, .bot-primary__name")
                ?.textContent?.trim() ?? "?"
          )
          return {
            compAgent: comp?.getAttribute("data-pixel-agent") ?? "none",
            compStage: comp?.getAttribute("data-pixel-stage") ?? "none",
            activeName,
            orbKey: orbOn.join(","),
          }
        }
        const before = read()
        const t0 = performance.now()
        let sidebarMs = -1
        let orbMs = -1
        let compAgentMs = -1
        let compZootMs = -1
        const orbTransitions: string[] = []
        let lastOrb = before.orbKey
        const check = () => {
          const dt = Math.round(performance.now() - t0)
          const st = read()
          if (sidebarMs < 0 && st.activeName !== before.activeName)
            sidebarMs = dt
          if (st.orbKey !== lastOrb) {
            orbTransitions.push(`${dt}ms:${st.orbKey}`)
            lastOrb = st.orbKey
            if (orbMs < 0) orbMs = dt
          }
          if (compAgentMs < 0 && st.compAgent !== before.compAgent)
            compAgentMs = dt
          if (compZootMs < 0 && st.compStage === "zooting") compZootMs = dt
        }
        const obs = new MutationObserver(check)
        obs.observe(document.body, {
          subtree: true,
          attributes: true,
          childList: true,
          attributeFilter: [
            "aria-current",
            "data-departed",
            "data-pixel-agent",
            "data-pixel-stage",
          ],
        })
        btn.click()
        check()
        await new Promise<void>((resolve) => {
          const deadline = performance.now() + slowMs + 600
          const tick = () => {
            check()
            if (
              (compZootMs >= 0 && performance.now() - t0 > compZootMs + 40) ||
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
          before: before.compAgent,
          targetName,
          sidebarMs,
          orbMs,
          compAgentMs,
          compZootMs,
          orbTransitions,
          afterAgent: finalState.compAgent,
          afterOrb: finalState.orbKey,
        }
      },
      { sel: step.sel, nth: step.nth, slowMs: SLOW }
    )) as SwitchMetrics

    console.log(
      `[expanded] ${step.desc}: sidebar=${metrics.sidebarMs}ms orb=${metrics.orbMs}ms comp=${metrics.compAgentMs}ms zoot=${metrics.compZootMs}ms afterAgent=${metrics.afterAgent} orbTransitions=${JSON.stringify(metrics.orbTransitions)}`
    )
    assertBelow(`${step.desc} sidebar`, metrics.sidebarMs, MAX_MS)
    assertBelow(`${step.desc} orb`, metrics.orbMs, MAX_MS)
    assertBelow(`${step.desc} compAgent`, metrics.compAgentMs, MAX_MS)
    assertBelow(`${step.desc} compZoot`, metrics.compZootMs, ZOOT_MAX_MS)
    if (metrics.afterAgent !== step.expectedAgent) {
      console.error(
        `FAIL ${step.desc} companion agent: expected ${step.expectedAgent}, got ${metrics.afterAgent}`
      )
      failures += 1
    }
    if (metrics.afterOrb !== step.expectedOrb) {
      console.error(
        `FAIL ${step.desc} sidebar orb: expected ${step.expectedOrb}, got ${metrics.afterOrb}`
      )
      failures += 1
    }
    if (metrics.orbTransitions.length !== 1) {
      console.error(
        `FAIL ${step.desc} orb flicker: expected 1 transition, got ${JSON.stringify(metrics.orbTransitions)}`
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
    const observed: { orb: string; comp: string }[] = []
    let lastComp =
      document
        .querySelector('[data-testid="pixel-companion"]')
        ?.getAttribute("data-pixel-agent") ?? "none"
    for (const btn of btns) {
      btn.click()
      const comp = await new Promise<string>((resolve) => {
        const started = performance.now()
        const tick = () => {
          const value =
            document
              .querySelector('[data-testid="pixel-companion"]')
              ?.getAttribute("data-pixel-agent") ?? "none"
          if (value !== lastComp || performance.now() - started > 200) {
            resolve(value)
            return
          }
          requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      })
      lastComp = comp
      const orb = Array.from(
        document.querySelectorAll(
          '.bot-sidebar .pixel-avatar[data-departed="true"]'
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
      observed.push({ orb, comp })
      await new Promise((r) => setTimeout(r, 35))
    }
    return observed
  })
  console.log(`[rapid-burst] ${JSON.stringify(rapid)}`)
  const uniqueAgents = new Set(rapid.map((r) => r.comp))
  if (uniqueAgents.size !== 4 || rapid[3]?.comp !== "main") {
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
  await page.waitForSelector('[data-testid="pixel-companion"]', {
    timeout: 15_000,
  })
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
      const comp = document.querySelector(
        '[data-testid="pixel-companion"]'
      ) as HTMLElement | null
      const orb = Array.from(
        document.querySelectorAll(
          '.studio-rail .pixel-avatar[data-departed="true"]'
        )
      )
        .map((el) => el.closest("button")?.getAttribute("aria-label") ?? "?")
        .join(",")
      return {
        compAgent: comp?.getAttribute("data-pixel-agent") ?? "none",
        compStage: comp?.getAttribute("data-pixel-stage") ?? "none",
        orb,
      }
    }
    const before = read()
    const t0 = performance.now()
    let orbMs = -1
    let compMs = -1
    let zootMs = -1
    const check = () => {
      const dt = Math.round(performance.now() - t0)
      const st = read()
      if (orbMs < 0 && st.orb !== before.orb) orbMs = dt
      if (compMs < 0 && st.compAgent !== before.compAgent) compMs = dt
      if (zootMs < 0 && st.compStage === "zooting") zootMs = dt
    }
    const obs = new MutationObserver(check)
    obs.observe(document.body, {
      subtree: true,
      attributes: true,
      childList: true,
      attributeFilter: [
        "data-departed",
        "data-pixel-agent",
        "data-pixel-stage",
      ],
    })
    agents[1]!.click()
    check()
    await new Promise<void>((resolve) => {
      const deadline = performance.now() + slowMs + 600
      const tick = () => {
        check()
        if (zootMs >= 0 || performance.now() >= deadline) {
          obs.disconnect()
          resolve()
          return
        }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    const after = read()
    return {
      orbMs,
      compMs,
      zootMs,
      afterAgent: after.compAgent,
      afterOrb: after.orb,
    }
  }, SLOW)

  console.log(
    `[collapsed-rail] Ditto->RailAg1: orb=${rail.orbMs}ms comp=${rail.compMs}ms zoot=${rail.zootMs}ms afterAgent=${rail.afterAgent} afterOrb=${rail.afterOrb}`
  )
  assertBelow("collapsed-rail orb", rail.orbMs, MAX_MS)
  assertBelow("collapsed-rail comp", rail.compMs, MAX_MS)
  assertBelow("collapsed-rail zoot", rail.zootMs, ZOOT_MAX_MS)
  if (rail.afterAgent !== "sim-chat-agent-ops") {
    console.error(
      `FAIL collapsed-rail companion agent: expected sim-chat-agent-ops, got ${rail.afterAgent}`
    )
    failures += 1
  }
  if (!rail.afterOrb.startsWith("Ops agent")) {
    console.error(
      `FAIL collapsed-rail orb: expected prefix "Ops agent", got ${rail.afterOrb}`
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
