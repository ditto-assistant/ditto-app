import { onCleanup } from "solid-js"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { applyUpdate } from "@/lib/updateService"
import { setErrorActionHandlers } from "./errorActions"

/** The Settings tab where the user can fix an `update_settings` error. */
function settingsTabForCode(code: string | undefined): SettingsSurfaceTab {
  switch (code) {
    case "handle_required":
      return "general"
    case "orchestration_unavailable":
    case "orchestration_stopped":
    // No provider for the chosen model meets Ditto's privacy requirements
    // (DITTO-2772); the fix is another model.
    case "model_privacy_unavailable":
    case "tee_only_model_required":
      return "models"
    // Archived Spaces are restored from Spaces & sharing.
    case "space_archived":
      return "groups"
    default:
      return "usage"
  }
}

/**
 * Registers what an error's action button does, from inside the shell where
 * the surface coordinator exists. Renders nothing.
 */
export function ErrorActionHost() {
  const surfaces = useSurfaceCoordinator()
  const unregister = setErrorActionHandlers({
    add_credits: () => surfaces.openSettings("usage"),
    upgrade: () => surfaces.openSettings("usage"),
    // Route each recovery to the setting the user can change.
    update_settings: (error) =>
      surfaces.openSettings(settingsTabForCode(error.code)),
    update_app: () => applyUpdate(),
    reconnect: () => surfaces.openSettings("apps"),
    // A 401 that reached a toast means the token could not be refreshed;
    // reloading runs the normal auth bootstrap, which shows sign-in if needed.
    sign_in: () => window.location.reload(),
  })
  onCleanup(unregister)
  return null
}
