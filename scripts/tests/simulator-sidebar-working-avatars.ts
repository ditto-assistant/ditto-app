#!/usr/bin/env bun
/**
 * Several agents working at once animate together in the sidebar, and idle
 * agents stay still.
 *
 * Drives the real chat-socket client (`?simWs=1`) and the scenario action
 * `agentsWorking`, which announces five busy agents the way the backend does
 * (one `prompt.status` per agent, naming its `chatAgentID`). Then, in a real
 * engine, it samples every sidebar avatar over time:
 *
 * - before: no avatar is working and nothing moves;
 * - during: exactly the five named agents run animations, sampled in the
 *   same frame, and each one's transform changes over time; every other
 *   avatar has no running animation;
 * - a working avatar marked off screen (`data-motion="paused"`), and every
 *   working avatar under reduced motion, runs no animation;
 * - after `working: false`: nothing moves again.
 *
 * A probe that measures nothing fails: no rows, or fewer than two idle rows
 * to compare against, is a `coverage` failure rather than a pass.
 *
 * SIMULATOR_URL=http://127.0.0.1:3001 bun scripts/tests/simulator-sidebar-working-avatars.ts
 * WORKING_AVATARS_VIDEO=artifacts/working-avatars records the run.
 */
import { strict as assert } from "node:assert"
import { mkdir } from "node:fs/promises"
import { chromium, type Page } from "playwright"

const BASE = (process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001").replace(
  /\/$/,
  ""
)
const VIDEO = process.env.WORKING_AVATARS_VIDEO
const WORKING = [
  "main",
  "sim-chat-agent",
  "sim-chat-agent-ops",
  "sim-chat-agent-planning",
  "sim-chat-agent-empty",
]
const NAMES = [
  "Ditto",
  "Research agent",
  "Ops agent",
  "Planning agent",
  "Scratch agent",
]

type Row = {
  name: string
  working: boolean
  running: number
  transforms: string[]
}

/** Every sidebar avatar: its row's name, running animations, and transforms over time. */
async function sample(page: Page): Promise<Row[]> {
  return page.evaluate(async () => {
    const avatars = [
      ...document.querySelectorAll<HTMLElement>(
        ".bot-primary__card .agent-avatar, .bot-row .agent-avatar"
      ),
    ].filter((el) => el.getBoundingClientRect().width > 0)
    // The rocking group inside the face's SVG (DITTO-1901).
    const moving = (el: HTMLElement) =>
      el.querySelector<Element>("[data-sway]") ?? el.firstElementChild ?? el
    const frame = () => new Promise((r) => requestAnimationFrame(r))
    const transforms = avatars.map(() => [] as string[])
    for (let i = 0; i < 6; i++) {
      await frame()
      avatars.forEach((el, index) =>
        transforms[index].push(getComputedStyle(moving(el)).transform)
      )
      await new Promise((r) => setTimeout(r, 180))
    }
    return avatars.map((el, index) => {
      const row = el.closest(".bot-primary__card, .bot-row")
      return {
        name:
          row?.querySelector(".bot-primary__name, .bot-row__name")
            ?.textContent ?? "",
        working: el.hasAttribute("data-working"),
        running: el
          .getAnimations({ subtree: true })
          .filter((animation) => animation.playState === "running").length,
        transforms: transforms[index],
      }
    })
  })
}

const animates = (row: Row) =>
  row.running > 0 && new Set(row.transforms).size > 1

function report(label: string, rows: Row[]) {
  console.log(`\n${label}: ${rows.length} avatars measured`)
  for (const row of rows)
    console.log(
      `  ${animates(row) ? "ANIMATING" : "still    "} working=${row.working} running=${row.running} distinctTransforms=${new Set(row.transforms).size}  ${row.name}`
    )
}

const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  colorScheme: "dark",
  ...(VIDEO
    ? { recordVideo: { dir: VIDEO, size: { width: 1440, height: 900 } } }
    : {}),
})
const page = await context.newPage()
const failures: string[] = []
try {
  if (VIDEO) await mkdir(VIDEO, { recursive: true })
  await page.goto(`${BASE}/?simWs=1`)
  await page.locator(".bot-primary__card").waitFor({ timeout: 30_000 })
  for (const name of NAMES.slice(1))
    await page
      .locator(".bot-row__name", { hasText: name })
      .first()
      .waitFor({ timeout: 30_000 })
  await page.waitForTimeout(800)

  const before = await sample(page)
  report("before", before)
  if (before.length < NAMES.length + 2)
    failures.push(`coverage: only ${before.length} avatars in the sidebar`)
  for (const row of before.filter(animates))
    failures.push(`before: ${row.name} animates while idle`)

  const announced = (await page.evaluate(
    (agents) =>
      window.__dittoSimulator!.runScenarioAction("agentsWorking", { agents }),
    WORKING
  )) as { agents: string[] }
  assert.deepEqual(announced.agents, WORKING, "the scenario named every agent")
  await page.waitForFunction(
    (count) =>
      document.querySelectorAll(".agent-avatar[data-working]").length >= count,
    WORKING.length,
    { timeout: 10_000 }
  )
  await page.waitForTimeout(VIDEO ? 3_000 : 400)

  const during = await sample(page)
  report("during", during)
  const busy = during.filter((row) => NAMES.includes(row.name.trim()))
  const idle = during.filter((row) => !NAMES.includes(row.name.trim()))
  if (busy.length !== NAMES.length)
    failures.push(`coverage: found ${busy.length}/${NAMES.length} busy rows`)
  if (idle.length < 2)
    failures.push(`coverage: only ${idle.length} idle rows to compare`)
  for (const row of busy)
    if (!animates(row)) failures.push(`during: ${row.name} is not animating`)
  for (const row of idle)
    if (animates(row) || row.working)
      failures.push(`during: idle ${row.name} animates`)
  const together = busy.filter(animates).length
  console.log(`\nanimating together: ${together}/${NAMES.length}`)

  // An approval can arrive while an agent is still working.
  for (const [agent, selector, count] of [
    ["main", ".bot-primary__card", 3],
    [
      "sim-chat-agent-ops",
      '.bot-row__open[data-agent-thread="sim-agent-ops-main"]',
      1,
    ],
  ] as const) {
    await page.evaluate(
      ({ agent, count }) =>
        window.__dittoSimulator!.setAgentPendingApprovals(agent, count),
      { agent, count }
    )
    const row = page.locator(selector)
    await row.locator(".bot-row__needs-you").waitFor({ timeout: 5000 })
    const name = await row
      .locator(".bot-row__name, .bot-primary__name")
      .boundingBox()
    const approval = await row.locator(".bot-row__needs-you").boundingBox()
    assert(name && approval, agent + ": missing name or approval")
    assert(
      name.width > 0 && name.x + name.width <= approval.x,
      agent + ": approval obscures the name"
    )
    const working = await row.getByLabel(/is thinking…/).boundingBox()
    assert(
      working && working.width <= 1 && working.height <= 1,
      agent + ": working status should be available only to screen readers"
    )
    assert.equal(
      await row.locator(".agent-avatar[data-working]").count(),
      1,
      agent + ": lost working indicator"
    )
    // An idle avatar with a pending approval has its own nudge animation.
    await page.evaluate(
      (id) => window.__dittoSimulator!.setAgentPendingApprovals(id, 0),
      agent
    )
    await row.locator(".bot-row__needs-you").waitFor({ state: "detached" })
    await row.locator(".bot-row__working").waitFor({ timeout: 5000 })
  }

  // Off screen: a paused working avatar (paper face or Ditto's mark) must
  // stop, not just be marked paused. Forced here; IntersectionObserver
  // sets the same attribute when a row scrolls away.
  const paused = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".agent-avatar[data-working]")]
      .slice(0, 2)
      .map((el) => {
        const target = el.querySelector("[data-motion]") ?? el
        target.setAttribute("data-motion", "paused")
        return el
          .getAnimations({ subtree: true })
          .filter((animation) => animation.playState === "running").length
      })
  )
  console.log(`running while paused: ${JSON.stringify(paused)}`)
  if (paused.length < 2 || paused.some((count) => count > 0))
    failures.push(`paused: avatars still running ${JSON.stringify(paused)}`)
  await page.evaluate(() =>
    document
      .querySelectorAll<HTMLElement>(".agent-avatar[data-working]")
      .forEach((el) =>
        (el.querySelector("[data-motion]") ?? el).setAttribute(
          "data-motion",
          "running"
        )
      )
  )

  // Reduced motion: every working avatar is marked but nothing runs.
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.waitForTimeout(300)
  const reduced = await page.evaluate(() =>
    [...document.querySelectorAll(".agent-avatar[data-working]")].map(
      (el) =>
        el
          .getAnimations({ subtree: true })
          .filter((animation) => animation.playState === "running").length
    )
  )
  console.log(`running under reduced motion: ${JSON.stringify(reduced)}`)
  if (reduced.length !== NAMES.length || reduced.some((count) => count > 0))
    failures.push(`reduced motion: still running ${JSON.stringify(reduced)}`)
  await page.emulateMedia({ reducedMotion: "no-preference" })

  await page.evaluate(
    (agents) =>
      window.__dittoSimulator!.runScenarioAction("agentsWorking", {
        agents,
        working: false,
      }),
    WORKING
  )
  await page.waitForFunction(
    () => document.querySelectorAll(".agent-avatar[data-working]").length === 0,
    undefined,
    { timeout: 10_000 }
  )
  if (VIDEO) await page.waitForTimeout(1_500)
  const after = await sample(page)
  report("after", after)
  for (const row of after.filter(animates))
    failures.push(`after: ${row.name} still animates`)
} catch (error) {
  failures.push(`error: ${error instanceof Error ? error.message : error}`)
} finally {
  await context.close()
  await browser.close()
}

if (failures.length) {
  console.error(`\nFAIL (${failures.length})\n  ${failures.join("\n  ")}`)
  process.exit(1)
}
console.log("\nPASS")
