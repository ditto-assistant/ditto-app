/**
 * Dev/simulator-only devtools bootstrap: solid-pulse runtime + panel (with a
 * TanStack Query devtools tab), the Solid Query adapter, the in-page scenario
 * simulator and the `ditto.*` command mirror. Never part of production
 * builds: callers import this module behind `import.meta.env.DEV` /
 * `VITE_SIMULATOR_DEVTOOLS` guards that Vite constant-folds away.
 *
 * Bridge: under the Vite dev server the solid-pulse plugin already created the
 * runtime and mounted the bridge at /__pulse. In a built simulator there is no
 * dev server, so the runtime dials a standalone bridge (`bunx solid-pulse
 * bridge`, ws://127.0.0.1:4567) and keeps retrying quietly if none is running;
 * `window.__SOLID_PULSE__.run(...)` works regardless.
 */

import { getPulse, initPulse, type Pulse } from "@omniaura/solid-pulse"
import { mountPanel } from "@omniaura/solid-pulse/panel"
import { tanstackQueryTab } from "@omniaura/solid-pulse/tanstack"
import { queryClient } from "@/lib/queryClient"
import setup from "./pulse-setup"
import { installDittoScenarioSim } from "@/simulator/scenarioSim"

declare global {
  interface Window {
    __SOLID_PULSE_PANEL__?: ReturnType<typeof mountPanel>
  }
}

/**
 * Built simulators have no dev server, so a bridge exists only if someone
 * started `bunx solid-pulse bridge`. Dialing one that is not there floods the
 * console with ERR_CONNECTION_REFUSED (the scroll harness fails on console
 * errors), so the bridge is opt-in: `?pulseBridge=ws://127.0.0.1:4567/__pulse/ws`
 * or localStorage["solid-pulse:bridge"]. Without it the panel, Alt+Shift+P and
 * window.__SOLID_PULSE__.run(...) (agent-browser eval) still work.
 */
function bridgeUrlFromOptIn(): string | false {
  try {
    const fromQuery = new URLSearchParams(window.location.search).get(
      "pulseBridge"
    )
    if (fromQuery) return fromQuery
    return window.localStorage?.getItem("solid-pulse:bridge") || false
  } catch {
    return false
  }
}

const ALL_INSTRUMENTS = [
  "solid",
  "dom",
  "flash",
  "network",
  "query",
  "queryOverlay",
] as const

/** Built-simulator default: everything off, unless `?pulseFeatures=a,b` names instruments to enable. */
function simulatorFeaturePreset(): Record<string, boolean> {
  const preset: Record<string, boolean> = Object.fromEntries(
    ALL_INSTRUMENTS.map((f) => [f, false])
  )
  try {
    const wanted = new URLSearchParams(window.location.search).get(
      "pulseFeatures"
    )
    for (const name of (wanted ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean))
      preset[name] = true
  } catch {
    // no location (SSR/tests)
  }
  return preset
}

function parseFeaturePreset(raw: unknown): Record<string, boolean> | undefined {
  if (typeof raw !== "string" || !raw) return undefined
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return Object.fromEntries(
      Object.entries(parsed).map(([k, v]) => [k, Boolean(v)])
    )
  } catch {
    return undefined
  }
}

export function installDevtools(): Pulse | null {
  if (typeof window === "undefined") return null
  // The in-page simulator patches fetch/WebSocket; install it BEFORE pulse so
  // pulse wraps it and still sees the app's calls (they cooperate either way).
  if (import.meta.env.VITE_SIMULATOR) installDittoScenarioSim()
  if (import.meta.env.VITE_PULSE_ENABLED === "false") return null
  const pulse =
    getPulse() ??
    initPulse({
      bridge: import.meta.env.DEV ? true : bridgeUrlFromOptIn(),
      banner: true,
      // A streaming reply produces ~2k events/s of flush + mutation churn; the
      // default 2000-event ring evicts the send's own frames within seconds.
      bufferSize: 20_000,
      // Feature preset. Built simulators are regression-gate builds: every
      // instrument defaults OFF so the harness measures the app, not the
      // devtools (with instruments on, a rare CI-only focus flake became 3/4 —
      // pure main-thread load on the slow runner; 12/12 green locally). The
      // panel, bridge and ditto.*/scenario.* commands stay live; enable
      // instruments at runtime (`solid-pulse features.set name=dom on=true`) or
      // per page load with `?pulseFeatures=dom,solid,network`. The dev server
      // keeps diagnostics on; query badges require opt-in from the panel.
      // `VITE_PULSE_FEATURES` (JSON) normally overrides simulator instruments.
      // setup still honors an explicit simulator URL queryOverlay opt-in,
      // even when the build preset omits or disables that overlay.
      features:
        parseFeaturePreset(import.meta.env.VITE_PULSE_FEATURES) ??
        (import.meta.env.VITE_SIMULATOR ? simulatorFeaturePreset() : undefined),
    })
  if (!pulse.controller.has("inspect.queries")) setup(pulse)
  if (!window.__SOLID_PULSE_PANEL__) {
    // fab:false in simulator builds: the floating ◉ button sat over the mobile
    // tab bar and intercepted harness taps. Alt+Shift+P, `solid-pulse panel.open`
    // and window.__SOLID_PULSE__ still open it. The TanStack tab is the
    // open-source combined panel from @omniaura/solid-pulse/tanstack.
    const panel = mountPanel(pulse, {
      position: "bottom-left",
      fab: !import.meta.env.VITE_SIMULATOR,
      tabs: [tanstackQueryTab({ client: queryClient })],
    })
    window.__SOLID_PULSE_PANEL__ = panel
  }
  return pulse
}

export const devtools = installDevtools()
