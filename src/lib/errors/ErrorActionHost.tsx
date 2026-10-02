import { onCleanup } from "solid-js"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { setErrorActionHandlers } from "./errorActions"

/**
 * Registers what an error's action button does, from inside the shell where
 * the surface coordinator exists. Renders nothing.
 */
export function ErrorActionHost() {
  const surfaces = useSurfaceCoordinator()
  const unregister = setErrorActionHandlers({
    add_credits: () => surfaces.openSettings("usage"),
    upgrade: () => surfaces.openSettings("usage"),
    // A missing Ditto handle is claimed on the Profile tab; every other
    // settings fix so far (API keys, billing) lives under Usage.
    update_settings: (error) =>
      surfaces.openSettings(
        error.code === "handle_required" ? "general" : "usage"
      ),
    reconnect: () => surfaces.openSettings("apps"),
    // A 401 that reached a toast means the token could not be refreshed;
    // reloading runs the normal auth bootstrap, which shows sign-in if needed.
    sign_in: () => window.location.reload(),
  })
  onCleanup(unregister)
  return null
}
