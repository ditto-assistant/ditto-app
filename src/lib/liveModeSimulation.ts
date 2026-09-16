/** Explicit opt-in: ordinary simulator sessions keep their existing voice gate. */
export function isSimulatedLiveMode(): boolean {
  return (
    import.meta.env.VITE_SIMULATOR === "true" &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("scenario") ===
      "live-mode-talking"
  )
}
