import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import { shareableAppOrigin } from "@/lib/spaceLink"

const PLANS_PATH = "/settings/usage"

/**
 * The mobile apps have no second window to open Plans & usage in. An app
 * installed from the browser may open it in a browser that isn't signed in.
 */
export const canOpenPlansBeside = (): boolean =>
  !isNativePlatform() && !getPlatformInfo().isPWA

/**
 * Opens Plans & usage in its own window, leaving this one as it is: for a
 * screen holding work that a plan limit keeps from being saved. Resolves false
 * when the desktop app could not open the browser.
 */
export async function openPlansBeside(): Promise<boolean> {
  if (window.dittoDesktop?.openExternal) {
    try {
      const result = await window.dittoDesktop.openExternal(
        `${shareableAppOrigin()}${PLANS_PATH}`
      )
      return result?.ok === true
    } catch {
      return false
    }
  }
  // "noopener" makes window.open return null even when the window opened.
  window.open(PLANS_PATH, "_blank", "noopener,noreferrer")
  return true
}
