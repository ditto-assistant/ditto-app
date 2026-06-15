import { useLocation, useNavigate } from "@solidjs/router"
import { createEffect, JSX } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import { buildAuthGateLoginPath } from "@/lib/authGateLoginPath"

type AuthenticatedRouteProps = {
  children: JSX.Element
  preserveRedirect?: boolean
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
      if (props.preserveRedirect === false) {
        navigate(`/login?authReason=${reason}`)
        return
      }
      // Preserve the full target URL (e.g. /agent/claim?t=...) so Login can
      // return here after sign-in — otherwise tokens in the query are lost.
      const redirect = encodeURIComponent(location.pathname + location.search)
      const loginPath = buildAuthGateLoginPath(reason, location.search)
      const separator = loginPath.includes("?") ? "&" : "?"
      navigate(`${loginPath}${separator}redirect=${redirect}`)
    }
  })

  return props.children
}
