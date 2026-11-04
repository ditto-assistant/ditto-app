/**
 * Attaches the Solid Query adapter, the scenario simulator commands and the
 * `ditto.*` command mirror of `window.__dittoSimulator` to a solid-pulse
 * instance, so every simulator control is reachable from the panel and from
 * `solid-pulse <command>` alike.
 */

import type { Pulse } from "@omniaura/solid-pulse"
import { attachQueryClient } from "@omniaura/solid-pulse/query"
import { attachScenarioCommands } from "@omniaura/scenario-sim/pulse"
import { queryClient } from "@/lib/queryClient"
import {
  getDittoScenarioSim,
  installDittoScenarioSim,
} from "@/simulator/scenarioSim"

/** Names on window.__dittoSimulator mirrored as `ditto.<name>` commands. */
const DITTO_CONTROLS = [
  "openThread",
  "openMainThread",
  "openNewChat",
  "openFilesSurface",
  "openFilesSurfacePreservingThread",
  "openFilesPreview",
  "openMemoriesSurface",
  "openSettingsTab",
  "openAgentTasks",
  "invalidateConversations",
  "resetConversations",
  "refetchConversations",
  "refetchAdminFeatureFlags",
  "resetAdminFeatureFlags",
  "refetchDeveloperApps",
  "refetchAppReview",
  "refetchFeatures",
  "refetchAgentTasks",
  "resetAgentTasks",
  "mutateImageInConversation",
  "setEndpointOverride",
  "clearEndpointOverride",
  "clearEndpointOverrides",
  "listEndpointOverrides",
  "queryStates",
  "seedConnectorThread",
  "seedFeedFixture",
  "appendFeedFixture",
  "replaceFeedFixture",
  "resetConnectorMessages",
  "refetchConnectorMessages",
  "clearComposerDrafts",
] as const

type Controls = Record<string, ((...args: unknown[]) => unknown) | undefined>

function controls(): Controls {
  return ((window as unknown as { __dittoSimulator?: Controls })
    .__dittoSimulator ?? {}) as Controls
}

function parseArgs(a: Record<string, unknown>): unknown[] {
  if (a.args === undefined) return []
  if (Array.isArray(a.args)) return a.args
  if (typeof a.args === "string") {
    const s = a.args.trim()
    if (s.startsWith("[")) return JSON.parse(s) as unknown[]
    return [s]
  }
  return [a.args]
}

export default function setup(pulse: Pulse) {
  // Keep routine query activity in Pulse's event log and Query tab. Developers
  // can explicitly enable queryOverlay in the panel when inspecting a query.
  let explicitOverlay = false
  try {
    const preset = Object.fromEntries(
      Object.entries(JSON.parse(import.meta.env.VITE_PULSE_FEATURES || "{}"))
    )
    explicitOverlay = Boolean(preset?.queryOverlay)
  } catch {
    // An invalid build preset does not suppress a simulator URL opt-in.
  }
  if (import.meta.env.VITE_SIMULATOR && !explicitOverlay) {
    explicitOverlay =
      new URLSearchParams(location.search)
        .get("pulseFeatures")
        ?.split(",")
        .some((name) => name.trim() === "queryOverlay") ?? false
  }
  pulse.controller.setFeature("queryOverlay", explicitOverlay)
  attachQueryClient(pulse, queryClient)

  if (import.meta.env.VITE_SIMULATOR) {
    const sim = installDittoScenarioSim() ?? getDittoScenarioSim()
    if (sim)
      attachScenarioCommands(pulse, {
        kind: "local",
        sim: sim.sim,
        run: sim.runId,
      })
  }

  pulse.controller.register(
    {
      name: "ditto.controls",
      summary:
        "Which window.__dittoSimulator controls are installed right now (they install on mount).",
      ui: "Scenarios tab",
    },
    () => ({
      installed: DITTO_CONTROLS.filter(
        (n) => typeof controls()[n] === "function"
      ),
      realChatSocket: import.meta.env.VITE_SIMULATOR
        ? new URLSearchParams(location.search).get("simWs") === "1" ||
          localStorage.getItem("ditto-simulator-real-ws") === "1"
        : null,
    })
  )
  for (const name of DITTO_CONTROLS) {
    pulse.controller.register(
      {
        name: `ditto.${name}`,
        summary: `window.__dittoSimulator.${name}(...args)`,
        args: { args: "JSON array of positional args (or a single string)" },
      },
      async (a) => {
        const fn = controls()[name]
        if (typeof fn !== "function")
          throw new Error(
            `window.__dittoSimulator.${name} is not installed (simulator controls install on mount)`
          )
        const result = await fn(...parseArgs(a))
        return result === undefined ? { ok: true } : result
      }
    )
  }
}
