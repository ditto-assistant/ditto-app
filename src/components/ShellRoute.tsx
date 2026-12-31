import { useLocation } from "@solidjs/router"
import { Show } from "solid-js"
import { ConfirmIdentityHost } from "@/components/auth/ConfirmIdentityHost"
import HomeScreen from "@/components/HomeScreen"
import Layout from "@/components/ui/Layout"
import ViewUrlSync from "@/components/ViewUrlSync"
import { WebPushLaunchTap } from "@/components/WebPushNotificationsController"
import { useFeatures } from "@/hooks/useFeatures"
import { ErrorActionHost } from "@/lib/errors/ErrorActionHost"
import {
  useAppPageUrlsEnabled,
  useAppPageUrlsPending,
} from "@/lib/appPageRoutes"
import { isKnownViewPath } from "@/lib/viewRoutes"
import NotFound from "@/screens/NotFound"

/**
 * The authenticated catch-all's body (FullApp.tsx). A path the shell has no
 * surface for shows a not-found page. ViewUrlSync stays unmounted there, so it
 * cannot rewrite the address to "/" and quietly open home over a broken link.
 * Navigating between known paths keeps the same branch, so HomeScreen is never
 * remounted by a surface change.
 */
export default function ShellRoute() {
  const location = useLocation()
  const features = useFeatures()
  const appPageUrlsEnabled = useAppPageUrlsEnabled()
  const appPageUrlsPending = useAppPageUrlsPending()
  return (
    <>
      {/* Outside the branch: an error toast still on screen keeps its
          action button working while a not-found page is shown. */}
      <ErrorActionHost />
      <ConfirmIdentityHost />
      <Show
        when={isKnownViewPath(location.pathname, {
          appPageUrls:
            appPageUrlsEnabled() || appPageUrlsPending() || features.isPending,
        })}
        fallback={<NotFound />}
      >
        <Layout class="main-layout">
          <ViewUrlSync />
          <WebPushLaunchTap />
          <HomeScreen />
        </Layout>
      </Show>
    </>
  )
}
