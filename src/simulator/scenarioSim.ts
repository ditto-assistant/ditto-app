/**
 * In-page scenario simulator for simulator builds. The agent-chat and opt-in
 * Live Mode demo WebSocket paths are intercepted; every REST route keeps flowing through the
 * existing mockFetch/mockFetchDittoAPI aliases, so nothing already covered
 * changes behaviour. Opt the real socket client in with `?simWs=1` (or
 * `localStorage["ditto-simulator-real-ws"] = "1"`); the stub client stays the
 * default so existing harness scenarios are unaffected.
 */

import { isSimulatedLiveMode } from "@/lib/liveModeSimulation"
import { LIVE_MODE_WS_PATH, liveModeStreams } from "./scenarios/liveMode"
import { installBrowserSimulator } from "@omniaura/scenario-sim/browser"
import { defineScenario, type ScenarioDefinition } from "@omniaura/scenario-sim"
import {
  AGENT_CHAT_WS_PATH,
  agentChatActions,
  agentChatStreamsFor,
  agentChatVariants,
} from "./scenarios/agentChat"
import {
  notificationRoutes,
  seedNotifications,
} from "./scenarios/notifications"

/**
 * One scenario per WebSocket variant, each carrying every REST resource that
 * has been ported to the engine. Add ported resources here.
 */
export const dittoScenarios: ScenarioDefinition[] = [
  ...agentChatVariants.map((v) =>
    defineScenario({
      name: v.name,
      label: v.label,
      description: v.description,
      tags: ["ditto", "agent-chat", "websocket", "rest"],
      clock: v.clock,
      setup: (ctx) => {
        seedNotifications(ctx)
      },
      routes: [...notificationRoutes()],
      streams: agentChatStreamsFor(v),
      actions: agentChatActions,
    })
  ),
  defineScenario({
    name: "live-mode-talking",
    label: "Live Mode · talking demo",
    description:
      "Scripted prompt and voiced reply through the real Live Mode screen. Open with ?scenario=live-mode-talking; no microphone or backend is used.",
    tags: ["ditto", "live-mode", "demo"],
    setup: seedNotifications,
    routes: notificationRoutes(),
    streams: [
      ...agentChatStreamsFor(agentChatVariants[0]),
      ...liveModeStreams(),
    ],
  }),
]

export type DittoSim = ReturnType<typeof installBrowserSimulator>

let installed: DittoSim | null = null

export function simulatorRealSocketRequested(): boolean {
  if (typeof window === "undefined") return false
  try {
    if (new URLSearchParams(window.location.search).get("simWs") === "1")
      return true
    return window.localStorage?.getItem("ditto-simulator-real-ws") === "1"
  } catch {
    return false
  }
}

export function installDittoScenarioSim(): DittoSim | null {
  if (!import.meta.env.VITE_SIMULATOR || typeof window === "undefined")
    return null
  if (installed) return installed
  installed = installBrowserSimulator({
    scenarios: dittoScenarios,
    defaultScenario: isSimulatedLiveMode()
      ? "live-mode-talking"
      : (new URLSearchParams(window.location.search).get("scenario") ??
        "agent-chat-live"),
    origin: window.location.origin,
    run: "default",
    match: (url) =>
      url.pathname === AGENT_CHAT_WS_PATH ||
      (isSimulatedLiveMode() && url.pathname === LIVE_MODE_WS_PATH),
    log: (line) => {
      if (import.meta.env.DEV || import.meta.env.VITE_SIMULATOR)
        console.debug(line)
    },
  })
  return installed
}

export function getDittoScenarioSim(): DittoSim | null {
  return installed
}

type RestResult = {
  handled: true
  status: number
  body?: unknown
  delayMs?: number
}

/**
 * Offer a REST request to the scenario engine. Returns null when no scenario
 * route matches, so the caller can fall through to the legacy mock or the
 * network. Legacy overrides are checked by the caller before this runs.
 */
export async function handleRestViaScenarioSim(
  path: string,
  options: { method?: string; body?: unknown; headers?: HeadersInit }
): Promise<RestResult | null> {
  const installed = installDittoScenarioSim()
  if (!installed) return null
  const { sim, runId } = installed
  const run = sim.getRun(runId) ?? sim.createRun(runId, sim.defaultScenario)
  await run.ready
  const method = (options.method ?? "GET").toUpperCase()
  const url = new URL(path, window.location.origin)
  const matches = run.routes.some(
    (r) =>
      (r.method === "*" || r.method === method) &&
      r.match(url.pathname) !== null
  )
  if (!matches) return null
  const isForm =
    typeof FormData !== "undefined" && options.body instanceof FormData
  const bodyless =
    method === "GET" || method === "HEAD" || options.body === undefined
  // Forward the caller's headers (X-Sim-Latency / X-Sim-Fail and any
  // header-sensitive route see the same inputs as the real client would).
  const headers = new Headers(options.headers ?? undefined)
  headers.set("x-sim-run", runId)
  if (!isForm && !headers.has("content-type"))
    headers.set("content-type", "application/json")
  const response = await sim.handle(
    new Request(url, {
      method,
      headers,
      body: bodyless
        ? undefined
        : isForm
          ? (options.body as FormData)
          : JSON.stringify(options.body),
    })
  )
  const text = await response.text()
  let body: unknown = undefined
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
  }
  return { handled: true, status: response.status, body }
}
