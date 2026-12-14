import { isAnalyticsSuppressed } from "./analytics"

// Recheck at dispatch, including after a redirect or a change in preferences.
// Setup still needs its functional choices when measurement is disabled.
export function acquisitionForSetup(
  acquisition: Record<string, string | undefined>
) {
  if (!isAnalyticsSuppressed()) return acquisition
  return Object.fromEntries(
    Object.entries(acquisition).filter(([key]) =>
      ["template", "intent", "audience", "landing"].includes(key)
    )
  )
}
