import { useLocation, useNavigate } from "@solidjs/router"
import { createEffect } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import type { JSX } from "@solidjs/web"

type AuthenticatedRouteProps = {
  children: JSX.Element
  preserveRedirect?: boolean
  /**
   * Where signed-out visitors land. Defaults to /login; funnel entry points
   * (e.g. the CLI's /device page) pass "/signup" so a brand-new visitor sees
   * the create-account card with one-tap providers first.
   */
  signedOutPath?: "/login" | "/signup"
}

export default function AuthenticatedRoute(props: AuthenticatedRouteProps) {
  const { user, isLoading } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  // SolidJS: createEffect auto-tracks reactive dependencies (signals called inside)
  // No deps array needed - signals must be called as functions
  createEffect(
    () => ({
      loading: isLoading(),
      currentUser: user(),
      pathname: location.pathname,
      search: location.search,
      signedOutPath: props.signedOutPath,
      preserveRedirect: props.preserveRedirect,
    }),
    ({
      loading,
      currentUser,
      pathname,
      search,
      signedOutPath,
      preserveRedirect,
    }) => {
      if (!loading && !canAccessAuthenticatedRoutes(currentUser)) {
        const reason = currentUser
          ? "email-verification-required"
          : "signed-out"
        // An unverified account already exists: always go to sign-in, never to
        // the create-account card, regardless of the route's funnel preference.
        const target = currentUser || !signedOutPath ? "/login" : signedOutPath
        // Transactional emails land on these settings surfaces. Keep their
        // destination through signup/login even when ordinary app paths are
        // discarded after logout.
        const invitationDestination =
          /^\/settings\/(friends|companies)\/?$/.test(pathname)
        const connectorDestination =
          (/^\/(?:settings\/apps|connections(?:\/apps)?)\/?$/.test(pathname) &&
            new URLSearchParams(search).has("connect")) ||
          // A lapsed MCP sign-in's notice (DITTO-1639).
          (/^\/connections\/mcp\/?$/.test(pathname) &&
            new URLSearchParams(search).has("reconnect"))
        // The opt-in home preview must survive personal-account sign-in.
        const homePreviewDestination =
          pathname === "/" &&
          new URLSearchParams(search).get("continueHome") === "1"
        if (
          preserveRedirect === false &&
          !invitationDestination &&
          !connectorDestination &&
          !homePreviewDestination
        ) {
          navigate(`${target}?authReason=${reason}`)
          return
        }
        // Preserve the full target URL (e.g. /agent/claim?t=...) so Login can
        // return here after sign-in — otherwise tokens in the query are lost.
        const redirect = encodeURIComponent(pathname + search)
        navigate(`${target}?authReason=${reason}&redirect=${redirect}`)
      }
    }
  )

  return props.children
}
