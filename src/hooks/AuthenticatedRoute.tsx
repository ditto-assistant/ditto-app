import { useLocation, useNavigate } from "@solidjs/router"
import { createEffect, JSX } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"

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
  createEffect(() => {
    const loading = isLoading()
    const currentUser = user()
    if (!loading && !canAccessAuthenticatedRoutes(currentUser)) {
      const reason = currentUser ? "email-verification-required" : "signed-out"
      // An unverified account already exists: always go to sign-in, never to
      // the create-account card, regardless of the route's funnel preference.
      const target =
        currentUser || !props.signedOutPath ? "/login" : props.signedOutPath
      // Transactional emails land on these settings surfaces. Keep their
      // destination through signup/login even when ordinary app paths are
      // discarded after logout.
      const invitationDestination = /^\/settings\/(friends|companies)\/?$/.test(
        location.pathname
      )
      const connectorDestination =
        /^\/(?:settings\/apps|connections(?:\/apps)?)\/?$/.test(
          location.pathname
        ) && new URLSearchParams(location.search).has("connect")
      if (
        props.preserveRedirect === false &&
        !invitationDestination &&
        !connectorDestination
      ) {
        navigate(`${target}?authReason=${reason}`)
        return
      }
      // Preserve the full target URL (e.g. /agent/claim?t=...) so Login can
      // return here after sign-in — otherwise tokens in the query are lost.
      const redirect = encodeURIComponent(location.pathname + location.search)
      navigate(`${target}?authReason=${reason}&redirect=${redirect}`)
    }
  })

  return props.children
}
