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
import { render } from "solid-js/web"
import { SolidQueryDevtoolsPanel } from "@tanstack/solid-query-devtools"
import { queryClient } from "@/lib/queryClient"
import setup from "./pulse-setup"
import { installDittoScenarioSim } from "./simulatorSim"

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
  const pulse =
    getPulse() ??
    initPulse({
      bridge: import.meta.env.DEV ? true : bridgeUrlFromOptIn(),
      banner: true,
      // A streaming reply produces ~2k events/s of flush + mutation churn; the
      // default 2000-event ring evicts the send's own frames within seconds.
      bufferSize: 20_000,
      // Build-time feature preset, e.g. VITE_PULSE_FEATURES='{"flash":false}' —
      // lets a harness build isolate one instrument without code changes.
      // Simulator builds default the two purely visual overlays OFF: with them
      // on, the scroll harness's real click on a Kobalte submenu item never
      // reads as "stable" (bisected to overlay drawing; mechanism still open).
      // Events, panel, CLI and runtime toggles (`features.set name=flash on=true`)
      // are unaffected.
      features:
        parseFeaturePreset(import.meta.env.VITE_PULSE_FEATURES) ??
        (import.meta.env.VITE_SIMULATOR
          ? { flash: false, queryOverlay: false }
          : undefined),
    })
  if (!pulse.controller.has("inspect.queries")) setup(pulse)
  if (!window.__SOLID_PULSE_PANEL__) {
    const panel = mountPanel(pulse, {
      position: "bottom-left",
      tabs: [
        {
          id: "tanstack",
          title: "TanStack",
          mount(el) {
            el.style.minHeight = "260px"
            return render(
              () => SolidQueryDevtoolsPanel({ client: queryClient }),
              el
            )
          },
        },
      ],
    })
    // In simulator builds the floating ◉ button must not exist: on a mobile
    // viewport it sits exactly over the bottom tab bar and intercepts taps
    // (the stability harness's "Chats" click). The panel stays reachable via
    // Alt+Shift+P, `solid-pulse panel.open`, or window.__SOLID_PULSE__.
    if (import.meta.env.VITE_SIMULATOR) {
      panel.root
        .querySelector<HTMLElement>(".sp-fab")
        ?.setAttribute("hidden", "")
      document.addEventListener(
        "keydown",
        (e) => {
          if (e.altKey && e.shiftKey && e.key.toLowerCase() === "p") {
            e.preventDefault()
            void pulse.run("panel.toggle")
            if (!panel.root.querySelector<HTMLElement>(".sp-fab")?.hidden)
              panel.root
                .querySelector<HTMLElement>(".sp-fab")
                ?.setAttribute("hidden", "")
          }
        },
        true
      )
    }
    window.__SOLID_PULSE_PANEL__ = panel
  }
  return pulse
}

export const devtools = installDevtools()
