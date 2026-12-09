import { createEffect, onCleanup } from "solid-js"
import {
  FLAG_INSTAGRAM_LOCAL_AUTH,
  FLAG_INSTAGRAM_WRITE_TOOLS,
} from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"

/**
 * Syncs resolved Instagram local-auth and write-tool feature flags to Ditto
 * Desktop's main-process Instagram scheduler.
 *
 * The main-process scheduler starts fail-closed (`false`). Flipping either flag
 * off acts as an immediate kill switch that pauses scheduled publishing.
 */
export default function DesktopInstagramSchedulerController() {
  const localAuthEnabled = useFeature(FLAG_INSTAGRAM_LOCAL_AUTH)
  const writeToolsEnabled = useFeature(FLAG_INSTAGRAM_WRITE_TOOLS)

  createEffect(
    () => localAuthEnabled() && writeToolsEnabled(),
    (enabled) => {
      void window.dittoDesktop?.instagramWrite?.setFeatureEnabled?.(enabled)
    }
  )

  onCleanup(() => {
    void window.dittoDesktop?.instagramWrite?.setFeatureEnabled?.(false)
  })

  return null
}
