import { type Accessor, createEffect, createSignal } from "solid-js"
import {
  deployedAppServiceName,
  watchDeployedAppUrl,
} from "@/lib/deployedAppUrl"

/**
 * The address a preview loads `url` from (DITTO-818). A URL that is not a
 * deployed app is loaded as it is. A deployed app's address is resolved first,
 * because a Space-only app refuses its own URL and opens through a member's
 * session: undefined while that is pending, null when the person may not open
 * the app. Resolved in an effect, so it never suspends a boundary.
 */
export function useDeployedAppSrc(
  url: Accessor<string>
): Accessor<string | null | undefined> {
  // Kept with the URL it was resolved for, so one app's session address is
  // never shown for the next one while that resolves.
  const [resolved, setResolved] = createSignal<{
    url: string
    src: string | null | undefined
  }>()
  createEffect(
    () => (deployedAppServiceName(url()) ? url() : ""),
    (app) => {
      if (!app) return
      return watchDeployedAppUrl(app, (src) => setResolved({ url: app, src }))
    }
  )
  return () => {
    const current = url()
    if (!deployedAppServiceName(current)) return current
    const answer = resolved()
    return answer?.url === current ? answer.src : undefined
  }
}
