// Capture before routing can normalize away the opt-in query parameter.
const SIMULATED_LIVE_MODE =
  import.meta.env.VITE_SIMULATOR === "true" &&
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("scenario") ===
    "live-mode-talking"

/** Explicit startup opt-in: ordinary simulator sessions keep their voice gate. */
export function isSimulatedLiveMode(): boolean {
  return SIMULATED_LIVE_MODE
}
