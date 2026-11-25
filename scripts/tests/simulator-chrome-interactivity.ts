#!/usr/bin/env bun
/**
 * DITTO-2802: is the always-visible chrome usable from first paint?
 *
 * Peyton's report: opening a space, the sidebar toggle and the notifications
 * bell ignore clicks for "a noticeable number of seconds". This companion to
 * simulator-large-space-perf.ts measures that directly, one control per fresh
 * browser context so one control's drawer can never make another inert:
 *
 *   1. navigate (cold) or reload after a settled first load (warm, persisted
 *      query cache restored from IndexedDB);
 *   2. as soon as the real control is present and hit-testable, click it with
 *      a trusted CDP mouse click, then again every CI_CADENCE_MS until a click
 *      produces its visible result. A toggle that is held flips back with the
 *      next click, exactly as a user hammering it would see;
 *   3. per attempt record the hardware input delay (Event Timing, never a
 *      performance.now() inside our own listener), the click-to-visible time
 *      sampled after paint (rAF then MessageChannel), long tasks overlapping
 *      the attempt, and the time to first visible response from first paint.
 *
 * Every attempt without a visible result before the next attempt is
 * classified:
 *   blocked  the main thread was busy: input delay > 50 ms, or long tasks
 *            covered at least half the attempt window;
 *   held     the click was dispatched promptly on the control (the handler
 *            ran; for the sidebar toggle its localStorage write proves it) but
 *            the DOM did not change: a Solid Loading boundary or held
 *            transition waiting on something else. The attempt records which
 *            queries were fetching and which boundary fallbacks were showing;
 *   missed   the click did not land on the control (covered or inert).
 *
 * Env:
 *   CI_TARGETS=base=http://127.0.0.1:4173,cand=http://127.0.0.1:4174
 *              (or SIMULATOR_URL for one target). Targets alternate per
 *              context, flipping order every run.
 *   CI_SCENARIOS=personal-cold,company-20k-cold,company-50k-cold,personal-warm
 *              plus the switches: switch-to-personal, switch-to-company-20k,
 *              switch-to-company-50k (settle in the other space, switch to a
 *              space this context never opened) and return-to-company-20k,
 *              return-to-company-50k (start in the company space, switch to
 *              the personal space and settle, then switch back: the target's
 *              data is already cached, as when a user goes back and forth).
 *   CI_PROFILES=native,4x,6x   native: CPU 1x, no network throttle, 0 ms
 *              simulator latency. 4x/6x: CDP 400 ms / 50,000 B/s on assets
 *              plus 1,500 ms Scenario Sim latency and 50,000 B/s virtual body
 *              transfer (docs/qa/ditto-2802-budgets.md).
 *   CI_CONTROLS=sidebar,notifications,switcher,search,settings,composer,agent
 *   CI_RUNS=3  CI_CADENCE_MS=100  CI_BUDGET_MS=100  CI_INPUT_DELAY_MS=50
 *   CI_CAP_MS  per-control give-up after first paint (default 60 s native,
 *              180 s throttled); a control that never responds is FAIL.
 *   CI_SIM_SLOW=<path>:<ms>[,...]  hold matching mocked answers longer
 *              (?simSlow=), a deterministic way to keep one query in flight.
 *   CI_LOAD_CONTROL=sidebar  in that control's contexts, keep observing until
 *              every query is idle for 1 s and record load long tasks/TBT.
 *   CI_OUT=path.jsonl  one JSON record per context, appended as it finishes.
 *   CI_GATE=budget|held|switch  budget (default): exit 1 when a control
 *              misses the click budget or input-delay budget. held: exit 1
 *              only when a click was held or a control never responded; the
 *              regression check for chrome entangled with unrelated query
 *              holds. switch: exit 1 when a click was held, a control never
 *              responded, or the header did not name the target space within
 *              CI_SWITCH_BUDGET_MS (default 500) of the switch; the regression
 *              check for a switch held by a refetch (DITTO-3065).
 *   CI_SWITCH_DELAY_MS=<ms>  wait this long after the starting space settles
 *              before the measured switch (default 0). Past 10 s the access
 *              list is older than ACCESS_REMOUNT_FRESH_MS, so the switch
 *              refetches it, as it does after a while in a space.
 *   CI_SIM_LATENCY=<ms>  Scenario Sim latency for every profile, replacing
 *              the profile's own (0 native, 1,500 throttled). With native CPU
 *              it makes a refetch-held switch deterministic.
 *   CI_SWITCH_MODE=api|user  api (default): the switch is written through
 *              the simulator (setActiveGraphAlias), as DITTO-2802 measured it.
 *              user (DITTO-3065): a trusted click opens the header memory
 *              drawer and another clicks the target space, timed from that
 *              click; the agent control then only clicks rows the switch put
 *              on screen, never a row of the space being left.
 *              Every switch context also reports the switch itself: when the
 *              header names the target, when the sidebar shows its rows, when
 *              every query is idle, the long tasks in between and the mocked
 *              requests that started in that window.
 *   BENCHMARK_SHA_<label>=<sha>  recorded with each target's records.
 *
 * Exit: 1 a measured control is over budget or never responded, 2 a context
 * could not be measured (inconclusive), 0 every control in budget.
 */
import { appendFileSync } from "node:fs"
import { type CDPSession, chromium, type Page } from "playwright"

import {
  LARGE_SPACE_SPECS,
  type LargeSpaceScenario,
} from "../../src/simulator/scenarios/largeSpace"

type Profile = "native" | "4x" | "6x"
type Scenario =
  | "personal-cold"
  | "company-20k-cold"
  | "company-50k-cold"
  | "personal-warm"
  | "switch-to-personal"
  | "switch-to-company-20k"
  | "switch-to-company-50k"
  | "return-to-company-20k"
  | "return-to-company-50k"
export type ControlId =
  | "sidebar"
  | "notifications"
  | "switcher"
  | "search"
  | "settings"
  | "composer"
  | "agent"

const list = <T extends string>(raw: string | undefined, all: T[]): T[] => {
  const values = (raw ?? all.join(","))
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean) as T[]
  for (const value of values)
    if (!all.includes(value)) throw new Error(`Unknown value: ${value}`)
  return values
}

const ALL_SCENARIOS: Scenario[] = [
  "personal-cold",
  "company-20k-cold",
  "company-50k-cold",
  "personal-warm",
  "switch-to-personal",
  "switch-to-company-20k",
  "switch-to-company-50k",
  "return-to-company-20k",
  "return-to-company-50k",
]
const ALL_PROFILES: Profile[] = ["native", "4x", "6x"]
export const ALL_CONTROLS: ControlId[] = [
  "sidebar",
  "notifications",
  "switcher",
  "search",
  "settings",
  "composer",
  "agent",
]
const SCENARIOS = list(process.env.CI_SCENARIOS, ALL_SCENARIOS)
const PROFILES = list(process.env.CI_PROFILES, ALL_PROFILES)
const CONTROLS = list(process.env.CI_CONTROLS, ALL_CONTROLS)
const RUNS = Number(process.env.CI_RUNS ?? "3")
const CADENCE = Number(process.env.CI_CADENCE_MS ?? "100")
const BUDGET = Number(process.env.CI_BUDGET_MS ?? "100")
const INPUT_DELAY_BUDGET = Number(process.env.CI_INPUT_DELAY_MS ?? "50")
const LOAD_CONTROL = (process.env.CI_LOAD_CONTROL ?? "sidebar") as ControlId
const OUT = process.env.CI_OUT
const GATE = process.env.CI_GATE ?? "budget"
if (!["budget", "held", "switch"].includes(GATE))
  throw new Error("CI_GATE must be budget, held or switch")
const SWITCH_BUDGET = Number(process.env.CI_SWITCH_BUDGET_MS ?? "500")
const SIM_LATENCY =
  process.env.CI_SIM_LATENCY === undefined
    ? undefined
    : Number(process.env.CI_SIM_LATENCY)
if (SIM_LATENCY !== undefined && !(SIM_LATENCY >= 0))
  throw new Error("CI_SIM_LATENCY must be a number of ms >= 0")
const SWITCH_DELAY = Number(process.env.CI_SWITCH_DELAY_MS ?? "0")
if (!(SWITCH_DELAY >= 0))
  throw new Error("CI_SWITCH_DELAY_MS must be a number of ms >= 0")
const SWITCH_MODE = process.env.CI_SWITCH_MODE ?? "api"
if (!["api", "user"].includes(SWITCH_MODE))
  throw new Error("CI_SWITCH_MODE must be api or user")
// Per-control give-up; unset means the profile default (measureContext).
const CAP_OVERRIDE =
  process.env.CI_CAP_MS === undefined
    ? undefined
    : Number(process.env.CI_CAP_MS)
for (const [name, value] of Object.entries({
  RUNS,
  CADENCE,
  BUDGET,
  INPUT_DELAY_BUDGET,
  SWITCH_BUDGET,
  ...(CAP_OVERRIDE === undefined ? {} : { CI_CAP_MS: CAP_OVERRIDE }),
}))
  if (!Number.isFinite(value) || value < 1)
    throw new Error(`${name} must be a positive number`)

const targets: { label: string; url: string }[] = (
  process.env.CI_TARGETS ??
  `app=${process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173"}`
)
  .split(",")
  .map((pair) => {
    const at = pair.indexOf("=")
    if (at < 1) throw new Error(`CI_TARGETS entry must be label=url: ${pair}`)
    return {
      label: pair.slice(0, at),
      url: pair.slice(at + 1).replace(/\/$/, ""),
    }
  })

const PROFILE_SETTINGS: Record<
  Profile,
  { cpu: number; slow: boolean; latency: number }
> = {
  native: { cpu: 1, slow: false, latency: 0 },
  "4x": { cpu: 4, slow: true, latency: 1500 },
  "6x": { cpu: 6, slow: true, latency: 1500 },
}

function scenarioQuery(scenario: Scenario, profile: Profile): string {
  const fixture: LargeSpaceScenario = scenario.includes("50k")
    ? "large-space-50k"
    : "large-space-20k"
  const settings = PROFILE_SETTINGS[profile]
  const query = new URLSearchParams({
    simLatency: String(SIM_LATENCY ?? settings.latency),
    scenario: fixture,
    simWire: "1",
    simBytesPerSecond: settings.slow ? "50000" : "0",
  })
  // No ?graph= is the personal (main) space; the company spaces are the
  // large Ditto fixture at 20k or 50k memory pairs. A switch scenario starts
  // in the other space and switches after that load settled.
  if (
    scenario.startsWith("company") ||
    scenario.startsWith("return-to-company") ||
    scenario === "switch-to-personal"
  )
    query.set("graph", LARGE_SPACE_SPECS[fixture].alias)
  if (process.env.CI_SIM_SLOW) query.set("simSlow", process.env.CI_SIM_SLOW)
  return query.toString()
}

/** The alias a switch scenario moves to, or null for a load scenario. */
function switchTarget(scenario: Scenario): string | null {
  if (scenario === "switch-to-personal") return "main"
  if (
    scenario.startsWith("switch-to-company") ||
    scenario.startsWith("return-to-company")
  )
    return LARGE_SPACE_SPECS[
      scenario.includes("50k") ? "large-space-50k" : "large-space-20k"
    ].alias
  return null
}

/** Spaces a switch scenario visits, settled, before the measured switch. */
function switchSetup(scenario: Scenario): string[] {
  return scenario.startsWith("return-to-company") ? ["main"] : []
}

interface PageEventTiming {
  name: string
  start: number
  processingStart: number
  processingEnd: number
  duration: number
}
interface PageClick {
  at: number
  inControl: boolean
  target: string
}
interface PageTransition {
  at: number
  from: string
  to: string
}
/** What the switch shows, recorded after paint whenever it changes. */
export interface PageScene {
  at: number
  /** The header memory trigger's space name. */
  label: string
  /** The first sidebar agent rows and how many there are. */
  rows: string[]
  rowCount: number
  /** A sidebar or header skeleton/busy state is showing. */
  busy: boolean
  composer: boolean
}
interface PageLoaf {
  start: number
  duration: number
  blocking: number
  scripts: { invoker: string; source: string; fn: string; ms: number }[]
}
interface PageState {
  fcp: number | null
  presentAt: number | null
  hittableAt: number | null
  tasks: [number, number][]
  loafs: PageLoaf[]
  events: PageEventTiming[]
  clicks: PageClick[]
  transitions: PageTransition[]
  handlerWrites: { at: number; value: string | null }[]
  /** When the control's data-backed content was first visible after a click. */
  contentAt: number | null
  scenes: PageScene[]
  /** off: record clicks; ignore: setup clicks; switch: the next click is the
   * measured space switch (its time lands in switchClickAt). */
  clickMode: "off" | "ignore" | "switch"
  switchClickAt: number | null
  /** Agent rows on screen when the switch was made (user switch mode). */
  excludeRows: string[]
}
interface Snapshot {
  now: number
  present: boolean
  hittable: boolean
  x: number
  y: number
  state: string
}
declare global {
  interface Window {
    __ci?: {
      control: string
      data: PageState
      snapshot: () => Snapshot
      prepare: () => void
      waitTransition: (
        since: number,
        ms: number
      ) => Promise<{ changed: boolean; now: number }>
      diagnose: () => { fetching: string[]; fallbacks: string[] }
      /** User switch mode: forget the pinned agent and skip every agent row
       * on screen now, which belongs to the space being left. */
      excludeCurrentRows: () => void
    }
  }
}

/**
 * Installed before any app script. Everything here runs in the page, so it
 * is self-contained. The control id arrives through window.name-free storage:
 * sessionStorage, which survives the warm reload in the same tab.
 */
export function installChromeProbe(control: string) {
  try {
    sessionStorage.setItem("ci-control", control)
  } catch {
    /* storage blocked: the probe still runs with the argument */
  }
  const data: PageState = {
    fcp: null,
    presentAt: null,
    hittableAt: null,
    tasks: [],
    loafs: [],
    events: [],
    clicks: [],
    transitions: [],
    handlerWrites: [],
    contentAt: null,
    scenes: [],
    clickMode: "off",
    switchClickAt: null,
    excludeRows: [],
  }
  let pinnedAgent: string | null = null
  const agentRows = (): HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>(
      ".studio-panel-home .bot-row__open"
    ),
  ]
  const find = (): HTMLElement | null => {
    switch (control) {
      case "sidebar":
        return document.querySelector(".shell-sidebar-toggle")
      case "notifications":
        return document.querySelector(
          ".island-anchor button.card-indicator-toggle"
        )
      // The space switcher heads the sidebar's agents (not the top bar).
      case "switcher":
        return document.querySelector(
          ".studio-panel-head button[aria-label^='Memory:'][aria-expanded]"
        )
      case "search":
        return document.querySelector(".studio-panel-search")
      case "settings":
        return document.querySelector(".studio-footer-settings-icon")
      case "composer":
        return document.querySelector(
          "textarea#home-chat-input, textarea[data-testid='chat-composer-textarea']"
        )
      case "agent": {
        const rows = agentRows().filter(
          (row) => !data.excludeRows.includes(row.textContent?.trim() ?? "")
        )
        if (pinnedAgent) {
          const pinned = rows.find(
            (row) => row.textContent?.trim() === pinnedAgent
          )
          if (pinned) return pinned
        }
        const row = rows.find(
          (candidate) =>
            !candidate.getAttribute("aria-current") &&
            candidate.getBoundingClientRect().height > 0
        )
        if (row) pinnedAgent = row.textContent?.trim() ?? null
        return row ?? null
      }
    }
    return null
  }
  const visibleBox = (element: Element | null) => {
    if (!element) return null
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0 ? rect : null
  }
  const stateOf = (element: HTMLElement | null): string => {
    if (!element) return "absent"
    switch (control) {
      case "sidebar": {
        const pane = document.getElementById("desktop-context-pane")
        return [
          element.getAttribute("aria-expanded"),
          document
            .querySelector(".desktop-sidebar")
            ?.getAttribute("data-sidebar-state"),
          visibleBox(pane) && !pane?.hidden ? "pane" : "nopane",
        ].join("|")
      }
      case "notifications": {
        const drawer = document.getElementById("header-notifications-drawer")
        return [
          element.getAttribute("aria-expanded"),
          drawer?.getAttribute("data-active") ?? "nodrawer",
        ].join("|")
      }
      case "switcher":
        return [
          element.getAttribute("aria-expanded"),
          document.querySelector(".workspace-menu") ? "open" : "closed",
        ].join("|")
      case "search": {
        const panel = document.querySelector(".quick-search.is-header")
        if (!visibleBox(panel)) return "closed"
        return panel?.querySelector("input:disabled") ? "fallback" : "open"
      }
      case "settings":
        return [
          element.classList.contains("is-selected") ? "selected" : "-",
          document.querySelector("[data-testid='configuration-exit']")
            ? "exit"
            : "-",
        ].join("|")
      case "composer":
        // Text landing, not focus: the app focuses the composer by itself,
        // so focus cannot be attributed to a click.
        return `chars:${(element as HTMLTextAreaElement).value.length}`
      case "agent":
        return element.getAttribute("aria-current") ?? "none"
    }
    return "unknown"
  }
  const snapshot = (): Snapshot => {
    const element = find()
    const rect = visibleBox(element)
    const x = rect ? rect.left + rect.width / 2 : 0
    const y = rect ? rect.top + rect.height / 2 : 0
    const hit = rect ? document.elementFromPoint(x, y) : null
    return {
      now: performance.now(),
      present: !!rect,
      hittable: !!(element && hit && element.contains(hit)),
      x,
      y,
      state: stateOf(element),
    }
  }
  // The data-backed content a control reveals, where it differs from the
  // control's own response: the drawer's list (or its empty state), the
  // folded pane's tools and an agent row's chat. Other controls' content IS
  // their response.
  const contentVisible = (): boolean => {
    switch (control) {
      case "notifications": {
        // The list stays mounted behind the closed (hidden, inert) drawer,
        // so its box alone says nothing: the drawer must be open and shown.
        const drawer = document.getElementById("header-notifications-drawer")
        if (
          drawer?.getAttribute("data-active") !== "true" ||
          getComputedStyle(drawer).visibility !== "visible"
        )
          return false
        return !!visibleBox(
          drawer.querySelector(".notifications-list, .notifications-empty")
        )
      }
      case "sidebar":
        return !!visibleBox(
          document.querySelector(
            ".shell-sidebar-controls [aria-label^='Apps, code and tools']"
          )
        )
      case "agent":
        // The agent's chat: the feed has left Home and the chat composer is
        // on screen (the row's selection is the response, this the content).
        return (
          !!visibleBox(
            document.querySelector(
              ".messages-container:not(.home-surface-active)"
            )
          ) &&
          !!visibleBox(
            document.querySelector(
              "textarea[data-testid='chat-composer-textarea']"
            )
          )
        )
    }
    return false
  }
  let lastState: string | null = null
  let lastScene = ""
  const sampleScene = (now: number) => {
    const trigger = document.querySelector(
      ".studio-panel-head button[aria-label^='Memory:']"
    )
    const label =
      trigger
        ?.getAttribute("aria-label")
        ?.replace(/^Memory: /, "")
        .replace(/\. Activate to switch memories\.$/, "") ?? ""
    const rows = agentRows().filter(
      (row) => row.getBoundingClientRect().height > 0
    )
    const scene: PageScene = {
      at: now,
      label,
      rows: rows.slice(0, 3).map((row) => row.textContent?.trim() ?? ""),
      rowCount: rows.length,
      busy: !!document.querySelector(
        ".studio-sidebar[aria-busy='true'], .header-workspace-skeleton, .studio-sidebar-status[role='status']"
      ),
      composer: !!visibleBox(
        document.querySelector(
          "textarea#home-chat-input, textarea[data-testid='chat-composer-textarea']"
        )
      ),
    }
    const key = JSON.stringify([
      scene.label,
      scene.rows,
      scene.rowCount,
      scene.busy,
      scene.composer,
    ])
    if (key !== lastScene && data.scenes.length < 600) {
      lastScene = key
      data.scenes.push(scene)
    }
  }
  const sample = () => {
    const now = performance.now()
    sampleScene(now)
    const snap = snapshot()
    if (
      data.contentAt === null &&
      data.clicks.length > 0 &&
      (control === "notifications" ||
        control === "sidebar" ||
        control === "agent") &&
      contentVisible()
    )
      data.contentAt = now
    if (snap.present && data.presentAt === null) data.presentAt = now
    if (snap.hittable && data.hittableAt === null) data.hittableAt = now
    if (lastState !== null && snap.state !== lastState)
      data.transitions.push({ at: now, from: lastState, to: snap.state })
    lastState = snap.state
    if (control === "sidebar") {
      let value: string | null = null
      try {
        value = localStorage.getItem("ditto.v2.desktopSidebarCollapsed")
      } catch {
        value = null
      }
      const previous = data.handlerWrites.at(-1)
      if (!previous || previous.value !== value)
        data.handlerWrites.push({ at: now, value })
    }
  }
  // After paint: the rAF callback runs before the frame paints, so the state
  // is sampled from a message posted from it, which runs after that paint.
  const channel = new MessageChannel()
  channel.port1.onmessage = sample
  const frame = () => {
    channel.port2.postMessage(null)
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)

  new PerformanceObserver((entries) => {
    for (const entry of entries.getEntries())
      data.tasks.push([entry.startTime, entry.duration])
  }).observe({ type: "longtask", buffered: true })
  try {
    new PerformanceObserver((entries) => {
      for (const entry of entries.getEntries() as (PerformanceEntry & {
        blockingDuration: number
        scripts: {
          invoker: string
          sourceURL: string
          sourceFunctionName: string
          duration: number
        }[]
      })[])
        data.loafs.push({
          start: entry.startTime,
          duration: entry.duration,
          blocking: entry.blockingDuration,
          scripts: [...entry.scripts]
            .sort((a, b) => b.duration - a.duration)
            .slice(0, 4)
            .map((script) => ({
              invoker: script.invoker,
              source: script.sourceURL.split("/").pop() ?? "",
              fn: script.sourceFunctionName,
              ms: Math.round(script.duration),
            })),
        })
    }).observe({ type: "long-animation-frame", buffered: true })
  } catch {
    /* LoAF unsupported: long tasks still classify blocking */
  }
  new PerformanceObserver((entries) => {
    for (const entry of entries.getEntries() as PerformanceEventTiming[])
      if (
        ["pointerdown", "mousedown", "pointerup", "mouseup", "click"].includes(
          entry.name
        )
      )
        data.events.push({
          name: entry.name,
          start: entry.startTime,
          processingStart: entry.processingStart,
          processingEnd: entry.processingEnd,
          duration: entry.duration,
        })
  }).observe({
    type: "event",
    durationThreshold: 16,
    buffered: true,
  } as PerformanceObserverInit)
  new PerformanceObserver((entries) => {
    for (const entry of entries.getEntries())
      if (entry.name === "first-contentful-paint") data.fcp ??= entry.startTime
  }).observe({ type: "paint", buffered: true })
  window.addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted) return
      if (data.clickMode === "ignore") return
      if (data.clickMode === "switch") {
        // Only a click that lands on a space menu item is the switch. A
        // click anywhere else (the menu still moving under stale
        // coordinates) leaves the mode armed, and switchSpace reports the
        // context as unmeasured instead of timing a switch that never
        // happened.
        const item = (event.target as Element | null)?.closest?.(
          ".workspace-menu .workspace-menu-item"
        )
        if (!item) return
        data.switchClickAt = event.timeStamp
        data.clickMode = "off"
        return
      }
      const element = find()
      const target = event.target as Element | null
      data.clicks.push({
        at: event.timeStamp,
        inControl: !!(element && target && element.contains(target)),
        target: target
          ? `${target.tagName.toLowerCase()}.${[...target.classList].slice(0, 3).join(".")}`
          : "none",
      })
    },
    { capture: true }
  )
  window.__ci = {
    control,
    data,
    snapshot,
    // Nothing to reset between attempts: every control's state is read
    // relative to the moment before its own click.
    prepare: () => {},
    // A response is a state change the after-paint sampler recorded, never a
    // one-off read: a state seen between two paints and gone by the next one
    // was not visible, and counting it ended attempts that had no result.
    waitTransition: (since, ms) =>
      new Promise((resolve) => {
        const until = performance.now() + ms
        const check = () => {
          const now = performance.now()
          if (data.transitions.length > since) resolve({ changed: true, now })
          else if (now >= until) resolve({ changed: false, now })
          else
            requestAnimationFrame(() => {
              const after = new MessageChannel()
              after.port1.onmessage = () => {
                after.port1.close()
                // The sampler's own message for this frame runs first.
                setTimeout(check, 0)
              }
              after.port2.postMessage(null)
            })
        }
        check()
      }),
    diagnose: () => {
      const simulator = (
        window as unknown as {
          __dittoSimulator?: {
            queryStates: () => { queryKey: unknown[]; fetchStatus: string }[]
          }
        }
      ).__dittoSimulator
      const fetching = (simulator?.queryStates() ?? [])
        .filter((query) => query.fetchStatus === "fetching")
        .map((query) => JSON.stringify(query.queryKey).slice(0, 120))
        .slice(0, 40)
      // Boundary fallbacks the shell renders while a region is suspended.
      const fallbacks: string[] = [
        ".studio-sidebar[aria-busy='true']",
        ".island-anchor.is-resolving",
        ".header-workspace-skeleton",
        ".studio-account-placeholder",
        ".studio-sidebar-status[role='status']",
        "[aria-busy='true']",
        ".surface-skeleton, [data-surface-skeleton]",
      ].filter((selector) => document.querySelector(selector))
      return { fetching, fallbacks }
    },
    excludeCurrentRows: () => {
      pinnedAgent = null
      data.excludeRows = agentRows().map((row) => row.textContent?.trim() ?? "")
    },
  }
}

export type AttemptClass = "responded" | "blocked" | "held" | "missed"
export interface Attempt {
  index: number
  clickAt: number | null
  inControl: boolean | null
  target?: string
  inputDelayMs: number
  eventDurationMs: number | null
  visibleAt: number | null
  clickToVisibleMs: number | null
  windowMs: number
  longTaskOverlapMs: number
  class: AttemptClass
  handlerRan?: boolean
  fetching?: string[]
  fallbacks?: string[]
}

/** Overlap of long tasks with [from, to). */
export function longTaskOverlap(
  tasks: [number, number][],
  from: number,
  to: number
): number {
  return tasks.reduce(
    (sum, [start, duration]) =>
      sum + Math.max(0, Math.min(to, start + duration) - Math.max(from, start)),
    0
  )
}

/** Input delay of the interaction whose first event starts at or after `at`
 * (minus a little clock slack). Event Timing omits entries under 16 ms, so a
 * missing entry is bounded at 16 ms rather than reported as zero. */
export function interactionDelay(
  events: PageEventTiming[],
  at: number,
  before: number
): { delay: number; duration: number | null } {
  const mine = events.filter(
    (event) => event.start >= at - 5 && event.start < before
  )
  if (!mine.length) return { delay: 16, duration: null }
  return {
    delay: Math.max(
      ...mine.map((event) => event.processingStart - event.start)
    ),
    duration: Math.max(...mine.map((event) => event.duration)),
  }
}

export function classifyAttempt(input: {
  responded: boolean
  inControl: boolean | null
  inputDelayMs: number
  longTaskOverlapMs: number
  windowMs: number
}): AttemptClass {
  if (input.responded) return "responded"
  if (
    input.inputDelayMs > INPUT_DELAY_BUDGET ||
    input.longTaskOverlapMs >= input.windowMs / 2
  )
    return "blocked"
  if (input.inControl === false) return "missed"
  return "held"
}

interface ContextRecord {
  target: string
  sha?: string
  scenario: Scenario
  profile: Profile
  run: number
  control: ControlId
  url: string
  ok: boolean
  error?: string
  fcp: number | null
  /** Switch scenarios: when the space switch was written (page clock). */
  switchAt?: number
  presentAt: number | null
  hittableAt: number | null
  firstAttemptAt: number | null
  firstVisibleAt: number | null
  /** First visible response, from first contentful paint. */
  timeToFirstResponseMs: number | null
  /** Click-to-visible of the attempt that responded. */
  respondingClickToVisibleMs: number | null
  /** Notifications/sidebar: first click to the list or folded tools. */
  contentAfterFirstClickMs?: number | null
  attempts: Attempt[]
  counts: Record<AttemptClass, number>
  /** Long tasks between navigation and the response. */
  longTasksToResponse: { count: number; maxMs: number; tbtMs: number }
  load?: {
    settledAt: number | null
    longTaskCount: number
    maxTaskMs: number
    tbtMs: number
  }
  loafTop: { fn: string; source: string; invoker: string; ms: number }[]
  transitions: PageTransition[]
  /** Switch scenarios: the switch itself, timed from switchAt. */
  switch?: SwitchReport
}

export interface SwitchRequest {
  path: string
  /** Start, from the switch. */
  atMs: number
  ms: number | null
  bytes: number | null
  aborted: boolean
}
export interface SwitchReport {
  mode: "api" | "user"
  target: string
  /** The header names a space other than the one left. */
  labelMs: number | null
  /** The sidebar shows agent rows that were not on screen before the switch,
   * with no skeleton or busy state. */
  rowsMs: number | null
  /** Every query idle for 1 s. */
  settledMs: number | null
  /** Long tasks from the switch to settled. */
  tasks: { count: number; maxMs: number; tbtMs: number }
  /** Mocked requests started from the switch to settled. */
  requests: SwitchRequest[]
  /** Queries seen fetching while waiting for idle (sampled every ~100 ms
   * from the end of the click attempts), longest first. */
  fetching: { key: string; fromMs: number; toMs: number }[]
  sceneBefore: PageScene | null
  scenes: PageScene[]
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** A query seen fetching while waiting for idle, on the page clock. */
export interface FetchingSpan {
  key: string
  first: number
  last: number
}

async function waitForSettledQueries(
  page: Page,
  capMs: number,
  spans?: Map<string, FetchingSpan>
) {
  const deadline = Date.now() + capMs
  let idleSince: number | null = null
  while (Date.now() < deadline) {
    const state = await page
      .evaluate(() => {
        const simulator = (
          window as unknown as {
            __dittoSimulator?: {
              queryStates: () => { queryKey: unknown[]; fetchStatus: string }[]
            }
          }
        ).__dittoSimulator
        if (!simulator) return null
        return {
          now: performance.now(),
          keys: simulator
            .queryStates()
            .filter((query) => query.fetchStatus === "fetching")
            .map((query) => JSON.stringify(query.queryKey).slice(0, 160)),
        }
      })
      .catch(() => null)
    if (state && spans)
      for (const key of state.keys) {
        const span = spans.get(key)
        if (span) span.last = state.now
        else spans.set(key, { key, first: state.now, last: state.now })
      }
    if (state && state.keys.length === 0) {
      idleSince ??= Date.now()
      if (Date.now() - idleSince >= 1000)
        return page.evaluate(() => performance.now())
    } else idleSince = null
    await sleep(100)
  }
  return null
}

/**
 * Switch to `alias` and return the page time the switch was made. api writes
 * it through the simulator. ignore/switch click the header memory trigger and
 * then the target space like a user (trusted CDP clicks); with switch the
 * returned time is the item click's own event timestamp and the agent rows of
 * the space being left stop counting as targets. Setup clicks never count as
 * attempts.
 */
async function switchSpace(
  page: Page,
  alias: string,
  how: "api" | "ignore" | "switch",
  cap: number
): Promise<number> {
  if (how === "api")
    return page.evaluate((target) => {
      const at = performance.now()
      ;(
        window as unknown as {
          __dittoSimulator: { selectDittosGraph: (alias: string) => void }
        }
      ).__dittoSimulator.selectDittosGraph(target)
      return at
    }, alias)
  // The fixture names its company space after the alias's last segment
  // ("ditto" for omniaura/ditto); the personal space is "Personal Space".
  const label = alias === "main" ? "Personal Space" : alias.split("/").pop()!
  await page.evaluate(() => {
    window.__ci!.data.clickMode = "ignore"
  })
  // The space switcher heads the sidebar's agents (not the top bar).
  const trigger = page.locator(
    ".studio-panel-head button[aria-label^='Memory:']"
  )
  await trigger.first().waitFor({ state: "visible", timeout: cap })
  const box = await trigger.first().boundingBox()
  if (!box) throw new Error("space trigger has no box")
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  const item = page
    // The rows are radio items; select by the row's class, not its role.
    .locator(".workspace-menu .workspace-menu-item .workspace-menu-name")
    .filter({
      hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`),
    })
    .first()
  await item.waitFor({ state: "visible", timeout: cap })
  // The menu animates in; click once its geometry is still.
  let itemBox = await item.boundingBox()
  for (let i = 0; i < 40; i++) {
    await sleep(50)
    const next = await item.boundingBox()
    if (
      next &&
      itemBox &&
      Math.abs(next.x - itemBox.x) < 0.5 &&
      Math.abs(next.y - itemBox.y) < 0.5
    )
      break
    itemBox = next
  }
  if (!itemBox) throw new Error(`memory item ${label} has no box`)
  await page.evaluate((mode) => {
    if (mode === "switch") window.__ci!.excludeCurrentRows()
    window.__ci!.data.clickMode = mode
  }, how)
  await page.mouse.click(
    itemBox.x + itemBox.width / 2,
    itemBox.y + itemBox.height / 2
  )
  if (how === "ignore") {
    await page.evaluate(() => {
      window.__ci!.data.clickMode = "off"
    })
    return page.evaluate(() => performance.now())
  }
  const at = await page.evaluate(() => window.__ci!.data.switchClickAt)
  if (at === null) throw new Error("the switch click was not dispatched")
  return at
}

async function measureContext(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  target: { label: string; url: string },
  scenario: Scenario,
  profile: Profile,
  run: number,
  control: ControlId
): Promise<ContextRecord> {
  const settings = PROFILE_SETTINGS[profile]
  const cap = CAP_OVERRIDE ?? (profile === "native" ? 60_000 : 180_000)
  const url = `${target.url}/?${scenarioQuery(scenario, profile)}`
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  const record: ContextRecord = {
    target: target.label,
    sha: process.env[`BENCHMARK_SHA_${target.label}`],
    scenario,
    profile,
    run,
    control,
    url,
    ok: false,
    fcp: null,
    presentAt: null,
    hittableAt: null,
    firstAttemptAt: null,
    firstVisibleAt: null,
    timeToFirstResponseMs: null,
    respondingClickToVisibleMs: null,
    attempts: [],
    counts: { responded: 0, blocked: 0, held: 0, missed: 0 },
    longTasksToResponse: { count: 0, maxMs: 0, tbtMs: 0 },
    loafTop: [],
    transitions: [],
  }
  const watchdog = setTimeout(
    () => void context.close().catch(() => {}),
    cap + 10 * 60_000
  )
  try {
    await context.addInitScript(installChromeProbe, control)
    // Only the simulator origin is reachable: a missing mock cannot reach a
    // real API, auth service or telemetry host.
    await context.route("**/*", async (route) => {
      const requestURL = new URL(route.request().url())
      if (
        ["http:", "https:"].includes(requestURL.protocol) &&
        requestURL.origin !== new URL(target.url).origin
      )
        await route.abort("blockedbyclient")
      else await route.continue()
    })
    const page = await context.newPage()
    const cdp: CDPSession = await context.newCDPSession(page)
    if (settings.cpu > 1)
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: settings.cpu })
    await cdp.send("Network.enable")
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: settings.slow ? 400 : 0,
      downloadThroughput: settings.slow ? 50_000 : -1,
      uploadThroughput: settings.slow ? 50_000 : -1,
      connectionType: settings.slow ? "cellular3g" : "none",
    })
    if (scenario === "personal-warm") {
      // First load fills the persisted query cache; it is not measured.
      await page.goto(url, { waitUntil: "commit" })
      await page
        .locator(
          "textarea#home-chat-input, textarea[data-testid='chat-composer-textarea']"
        )
        .first()
        .waitFor({ state: "visible", timeout: cap })
      if ((await waitForSettledQueries(page, cap)) === null)
        throw new Error("warm-up load never settled")
      // The persister throttles writes; let the last one land.
      await sleep(3000)
      await page.reload({ waitUntil: "commit" })
    } else await page.goto(url, { waitUntil: "commit" })

    const switchTo = switchTarget(scenario)
    if (switchTo !== null) {
      const settle = async (what: string) => {
        await page
          .locator(
            "textarea#home-chat-input, textarea[data-testid='chat-composer-textarea']"
          )
          .first()
          .waitFor({ state: "visible", timeout: cap })
        if ((await waitForSettledQueries(page, cap)) === null)
          throw new Error(`${what} never settled`)
      }
      // Settle in the starting space first; the measured window starts at the
      // switch, where a click on the chrome must still respond at once.
      await settle("starting space")
      for (const alias of switchSetup(scenario)) {
        await switchSpace(page, alias, "ignore", cap)
        await settle(`setup space ${alias}`)
      }
      if (SWITCH_DELAY > 0) await sleep(SWITCH_DELAY)
      await page.waitForFunction(() => window.__ci!.snapshot().hittable, null, {
        timeout: cap,
      })
      record.switchAt = await switchSpace(
        page,
        switchTo,
        SWITCH_MODE === "user" ? "switch" : "api",
        cap
      )
    }

    const startedAt = Date.now()
    let snap: Snapshot | null = null
    // Wait for the real control (not a skeleton stand-in) to be hit-testable.
    while (Date.now() - startedAt < cap) {
      snap = await page
        .evaluate(() => window.__ci!.snapshot())
        .catch(() => null)
      if (snap?.hittable) break
      await sleep(25)
    }
    if (!snap?.hittable) throw new Error("control never became hit-testable")

    let responded = false
    const pending: {
      index: number
      before: string
      driverAt: number
      transitionsBefore: number
    }[] = []
    for (let index = 0; Date.now() - startedAt < cap; index++) {
      const step = await page.evaluate(() => {
        window.__ci!.prepare()
        return {
          snap: window.__ci!.snapshot(),
          transitions: window.__ci!.data.transitions.length,
        }
      })
      snap = step.snap
      // A late response to the previous click, recorded after paint.
      if (
        pending.length &&
        step.transitions > pending.at(-1)!.transitionsBefore
      ) {
        responded = true
        break
      }
      if (!snap.hittable) {
        await sleep(25)
        index--
        continue
      }
      pending.push({
        index,
        before: snap.state,
        driverAt: Date.now(),
        transitionsBefore: step.transitions,
      })
      await page.mouse.click(snap.x, snap.y)
      // The composer's visible result is a typed character landing.
      if (control === "composer") await page.keyboard.type("x")
      const result = await page.evaluate(
        ({ since, ms }) => window.__ci!.waitTransition(since, ms),
        { since: step.transitions, ms: CADENCE }
      )
      if (result.changed) {
        responded = true
        break
      }
      if (index < 400)
        Object.assign(pending.at(-1)!, {
          diagnosis: await page.evaluate(() => window.__ci!.diagnose()),
        })
    }

    // A switch is watched for idle from the end of the click attempts, in
    // parallel with the bounded content wait below, so that wait never
    // counts toward the switch.
    const spans = new Map<string, FetchingSpan>()
    const switchSettled =
      record.switchAt !== undefined && switchTo !== null
        ? waitForSettledQueries(page, cap, spans)
        : null
    const data = await page.evaluate(() => window.__ci!.data)
    record.fcp = data.fcp
    record.presentAt = data.presentAt
    record.hittableAt = data.hittableAt
    record.transitions = data.transitions.slice(0, 50)
    const clicks = data.clicks
    const firstVisible = data.transitions.find(
      (transition) => clicks.length && transition.at > clicks[0].at
    )
    record.firstAttemptAt = clicks[0]?.at ?? null
    if (
      control === "notifications" ||
      control === "sidebar" ||
      control === "agent"
    ) {
      // The content can trail the response by a task; give it a bounded wait.
      await page
        .waitForFunction(() => window.__ci!.data.contentAt !== null, null, {
          timeout: Math.min(cap, 60_000),
        })
        .catch(() => {})
      const contentAt = await page.evaluate(() => window.__ci!.data.contentAt)
      record.contentAfterFirstClickMs =
        contentAt !== null && clicks[0] ? contentAt - clicks[0].at : null
    }
    record.firstVisibleAt = firstVisible?.at ?? null
    // A load is timed from first paint; a switch from the switch itself.
    const paintRef = record.switchAt ?? data.fcp ?? 0
    record.timeToFirstResponseMs =
      responded && firstVisible ? firstVisible.at - paintRef : null
    for (let i = 0; i < pending.length; i++) {
      const click = clicks[i]
      const next = clicks[i + 1]
      const windowEnd = next?.at ?? firstVisible?.at ?? click?.at ?? 0
      const visible =
        click && firstVisible && firstVisible.at >= click.at
          ? !next || firstVisible.at < next.at
            ? firstVisible.at
            : null
          : null
      const timing = click
        ? interactionDelay(data.events, click.at, next?.at ?? Infinity)
        : { delay: NaN, duration: null }
      const windowMs = click ? Math.max(1, windowEnd - click.at) : NaN
      const overlap = click
        ? longTaskOverlap(data.tasks, click.at, click.at + windowMs)
        : 0
      const diagnosis = (
        pending[i] as {
          diagnosis?: { fetching: string[]; fallbacks: string[] }
        }
      ).diagnosis
      const handlerRan =
        control === "sidebar" && click
          ? data.handlerWrites.some(
              (write) =>
                write.at >= click.at && write.at < click.at + windowMs + 50
            )
          : undefined
      const attempt: Attempt = {
        index: i,
        clickAt: click?.at ?? null,
        inControl: click?.inControl ?? null,
        target: click?.target,
        inputDelayMs: timing.delay,
        eventDurationMs: timing.duration,
        visibleAt: visible,
        clickToVisibleMs: visible !== null && click ? visible - click.at : null,
        windowMs,
        longTaskOverlapMs: Math.round(overlap),
        class: classifyAttempt({
          responded: visible !== null,
          inControl: click?.inControl ?? null,
          inputDelayMs: timing.delay,
          longTaskOverlapMs: overlap,
          windowMs,
        }),
        handlerRan,
        fetching: diagnosis?.fetching,
        fallbacks: diagnosis?.fallbacks,
      }
      record.attempts.push(attempt)
      record.counts[attempt.class]++
    }
    const responding = record.attempts.find((a) => a.class === "responded")
    record.respondingClickToVisibleMs = responding?.clickToVisibleMs ?? null
    const until = firstVisible?.at ?? Infinity
    const early = data.tasks.filter(
      ([start, duration]) =>
        start < until && start + duration > (record.switchAt ?? 0)
    )
    record.longTasksToResponse = {
      count: early.length,
      maxMs: Math.round(Math.max(0, ...early.map(([, d]) => d))),
      tbtMs: Math.round(
        early.reduce((sum, [, d]) => sum + Math.max(0, d - 50), 0)
      ),
    }
    if (record.switchAt !== undefined && switchTo !== null) {
      const switchAt = record.switchAt
      const settledAt = await switchSettled
      const page2 = await page.evaluate(
        ({ from, to }) => ({
          data: window.__ci!.data,
          requests: (
            (
              window as unknown as {
                __dittoSimRequests?: {
                  path: string
                  start: number
                  end?: number
                  bodyBytes?: number
                  aborted?: boolean
                }[]
              }
            ).__dittoSimRequests ?? []
          )
            .filter((request) => request.start >= from && request.start < to)
            .map((request) => ({
              path: request.path.split("?")[0].slice(0, 160),
              atMs: Math.round(request.start - from),
              ms:
                request.end === undefined
                  ? null
                  : Math.round(request.end - request.start),
              bytes: request.bodyBytes ?? null,
              aborted: !!request.aborted,
            })),
        }),
        { from: switchAt, to: settledAt ?? Infinity }
      )
      const scenes = page2.data.scenes
      const before =
        [...scenes].reverse().find((scene) => scene.at < switchAt) ?? null
      const after = scenes.filter((scene) => scene.at >= switchAt)
      const label = after.find(
        (scene) =>
          !!scene.label &&
          scene.label !== before?.label &&
          !scene.label.startsWith("Loading")
      )
      const beforeRows = new Set(before?.rows ?? [])
      const rows = after.find(
        (scene) =>
          scene.rowCount > 0 &&
          !scene.busy &&
          scene.rows.every((row) => !beforeRows.has(row))
      )
      const windowTasks = page2.data.tasks.filter(
        ([start, duration]) =>
          start + duration > switchAt &&
          (settledAt === null || start < settledAt)
      )
      record.switch = {
        mode: SWITCH_MODE as "api" | "user",
        target: switchTo,
        labelMs: label ? Math.round(label.at - switchAt) : null,
        rowsMs: rows ? Math.round(rows.at - switchAt) : null,
        settledMs: settledAt === null ? null : Math.round(settledAt - switchAt),
        tasks: {
          count: windowTasks.length,
          maxMs: Math.round(Math.max(0, ...windowTasks.map(([, d]) => d))),
          tbtMs: Math.round(
            windowTasks.reduce((sum, [, d]) => sum + Math.max(0, d - 50), 0)
          ),
        },
        requests: page2.requests,
        fetching: [...spans.values()]
          .map((span) => ({
            key: span.key,
            fromMs: Math.round(span.first - switchAt),
            toMs: Math.round(span.last - switchAt),
          }))
          .sort((a, b) => b.toMs - b.fromMs - (a.toMs - a.fromMs))
          .slice(0, 25),
        sceneBefore: before,
        scenes: after.slice(0, 60),
      }
      data.loafs = page2.data.loafs
    }
    if (control === LOAD_CONTROL) {
      const settledAt = await waitForSettledQueries(page, cap)
      const loadData = await page.evaluate(() => window.__ci!.data)
      const windowTasks = loadData.tasks.filter(
        ([start]) => settledAt === null || start < settledAt
      )
      record.load = {
        settledAt,
        longTaskCount: windowTasks.length,
        maxTaskMs: Math.round(Math.max(0, ...windowTasks.map(([, d]) => d))),
        tbtMs: Math.round(
          windowTasks.reduce((sum, [, d]) => sum + Math.max(0, d - 50), 0)
        ),
      }
      data.loafs = loadData.loafs
    }
    const byFn = new Map<
      string,
      { fn: string; source: string; invoker: string; ms: number }
    >()
    for (const loaf of data.loafs)
      for (const script of loaf.scripts) {
        const key = `${script.fn}@${script.source}#${script.invoker}`
        const entry = byFn.get(key) ?? {
          fn: script.fn,
          source: script.source,
          invoker: script.invoker,
          ms: 0,
        }
        entry.ms += script.ms
        byFn.set(key, entry)
      }
    record.loafTop = [...byFn.values()].sort((a, b) => b.ms - a.ms).slice(0, 8)
    record.ok = responded && record.timeToFirstResponseMs !== null
    if (!responded) record.error = "control never responded before the cap"
    else if (!record.ok)
      record.error = "a state change was not attributable to a click"
  } catch (error) {
    record.error = String(error).slice(0, 500)
  } finally {
    clearTimeout(watchdog)
    await context.close().catch(() => {})
  }
  return record
}

const fmt = (value: number | null | undefined) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? "-"
    : String(Math.round(value))

async function main() {
  const browser = await chromium.launch({
    args: ["--disable-features=Translate", "--no-first-run"],
  })
  let exitCode = 0
  try {
    for (const scenario of SCENARIOS)
      for (const profile of PROFILES)
        for (let run = 1; run <= RUNS; run++)
          for (const control of CONTROLS) {
            const order = run % 2 ? targets : [...targets].reverse()
            for (const target of order) {
              const record = await measureContext(
                browser,
                target,
                scenario,
                profile,
                run,
                control
              )
              if (OUT) appendFileSync(OUT, `${JSON.stringify(record)}\n`)
              const inputDelays = record.attempts.map((a) => a.inputDelayMs)
              const overBudget =
                record.ok &&
                (record.attempts.length > 1 ||
                  (record.respondingClickToVisibleMs ?? Infinity) > BUDGET ||
                  Math.max(...inputDelays) > INPUT_DELAY_BUDGET)
              if (!record.ok)
                exitCode = Math.max(
                  exitCode,
                  record.error?.includes("never responded") ? 1 : 2
                )
              else if (
                GATE === "held"
                  ? record.counts.held > 0
                  : GATE === "switch"
                    ? record.counts.held > 0 ||
                      (record.switch !== undefined &&
                        (record.switch.labelMs ?? Infinity) > SWITCH_BUDGET)
                    : overBudget
              )
                exitCode = Math.max(exitCode, 1)
              console.log(
                [
                  `CTX ${target.label} ${scenario} ${profile} #${run} ${control}`,
                  `ok=${record.ok}`,
                  `fcp=${fmt(record.fcp)}`,
                  `present=${fmt(record.hittableAt)}`,
                  `ttfr=${fmt(record.timeToFirstResponseMs)}`,
                  `c2v=${fmt(record.respondingClickToVisibleMs)}`,
                  record.contentAfterFirstClickMs !== undefined
                    ? `content=${fmt(record.contentAfterFirstClickMs)}`
                    : "",
                  `attempts=${record.attempts.length}`,
                  `held=${record.counts.held}`,
                  `blocked=${record.counts.blocked}`,
                  `missed=${record.counts.missed}`,
                  `maxDelay=${fmt(Math.max(0, ...inputDelays))}`,
                  `lt=${record.longTasksToResponse.count}/${record.longTasksToResponse.maxMs}`,
                  record.load
                    ? `load=${fmt(record.load.settledAt)} tbt=${record.load.tbtMs} lt=${record.load.longTaskCount}`
                    : "",
                  record.switch
                    ? `switch[${record.switch.mode}] label=${fmt(record.switch.labelMs)} rows=${fmt(record.switch.rowsMs)} settled=${fmt(record.switch.settledMs)} tbt=${record.switch.tasks.tbtMs} lt=${record.switch.tasks.count}/${record.switch.tasks.maxMs} req=${record.switch.requests.length}`
                    : "",
                  record.error ? `ERR ${record.error.slice(0, 120)}` : "",
                ]
                  .filter(Boolean)
                  .join(" ")
              )
            }
          }
  } finally {
    await browser.close()
  }
  console.log(`RESULT exit=${exitCode}`)
  process.exit(exitCode)
}

if (import.meta.main) await main()
