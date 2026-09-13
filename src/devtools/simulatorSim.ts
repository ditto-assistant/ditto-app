/**
 * In-page scenario simulator for simulator builds. Only the agent-chat
 * WebSocket path is intercepted; every REST route keeps flowing through the
 * existing mockFetch/mockFetchDittoAPI aliases, so nothing already covered
 * changes behaviour. Opt the real socket client in with `?simWs=1` (or
 * `localStorage["ditto-simulator-real-ws"] = "1"`); the stub client stays the
 * default so existing harness scenarios are unaffected.
 */

import { installBrowserSimulator } from "@omniaura/scenario-sim/browser"
import { AGENT_CHAT_WS_PATH, dittoScenarios } from "./scenarios/agentChat"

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
    defaultScenario:
      new URLSearchParams(window.location.search).get("scenario") ??
      "agent-chat-live",
    origin: window.location.origin,
    run: "default",
    match: (url) => url.pathname === AGENT_CHAT_WS_PATH,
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
