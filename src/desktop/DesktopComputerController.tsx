import { createEffect, onCleanup, onSettled } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { computerLiveBridge } from "./desktopComputerLive"
import { answerDesktopLiveTokens } from "./desktopLive"
import { connectDesktopLiveActions } from "./desktopLiveActions"
import {
  followLiveActive,
  setDesktopLiveActive,
  setComputerLiveAvailable,
} from "./liveLauncherState"

/** The per-user backend flag behind Desktop Live and its computer tools. */
export const DESKTOP_LIVE_FLAG = "desktop_live_mode"

// Ported from ditto-desktop renderer/DesktopComputerController.tsx@d30f753.
// Renders nothing. Main starts no native Computer Use or Live code until this
// reports the flag on for a signed-in account, and revokes both when it turns
// off or the account signs out. The cloud computer relay (backend#3477) is not
// on the served API, so no computer lease is linked or sent with prompts.
export default function DesktopComputerController() {
  const desktop = computerLiveBridge()
  if (!desktop) return null
  const auth = useAuth()
  const flag = useFeature(DESKTOP_LIVE_FLAG)
  createEffect(
    () => !!auth.user() && flag(),
    (available) => {
      setComputerLiveAvailable(available)
      void desktop.setAvailable(available)
    }
  )
  createEffect(auth.user, (user) => answerDesktopLiveTokens(user, desktop))
  // Connect from the component body: createLiveClientActions creates effects
  // under the captured owner, and an onSettled owner may not own primitives.
  onCleanup(connectDesktopLiveActions(desktop))
  onSettled(() => {
    const stopFollowing = followLiveActive(desktop, setDesktopLiveActive)
    return () => {
      stopFollowing()
      setComputerLiveAvailable(false)
    }
  })
  return null
}
