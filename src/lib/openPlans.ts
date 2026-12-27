import { isNativePlatform } from "@/lib/platform"
import { shareableAppOrigin } from "@/lib/spaceLink"

const PLANS_PATH = "/settings/usage"

/** The mobile apps have no second window to open Plans & usage in. */
export const canOpenPlansBeside = (): boolean => !isNativePlatform()

/**
 * Opens Plans & usage in its own window, leaving this one as it is: for a
 * screen holding work that a plan limit keeps from being saved.
 */
export function openPlansBeside(): void {
  if (window.dittoDesktop?.openExternal) {
    void window.dittoDesktop.openExternal(
      `${shareableAppOrigin()}${PLANS_PATH}`
    )
    return
  }
  window.open(PLANS_PATH, "_blank", "noopener,noreferrer")
}
