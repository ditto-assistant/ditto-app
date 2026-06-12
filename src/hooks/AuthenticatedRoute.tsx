import { useNavigate } from "@solidjs/router"
import { createEffect, JSX } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import { buildAuthGateLoginPath } from "@/lib/authGateLoginPath"

type AuthenticatedRouteProps = {
  children: JSX.Element
}

export default function AuthenticatedRoute(props: AuthenticatedRouteProps) {
  const { user, isLoading } = useAuth()
  const navigate = useNavigate()

  // SolidJS: createEffect auto-tracks reactive dependencies (signals called inside)
  // No deps array needed - signals must be called as functions
  createEffect(() => {
    const loading = isLoading()
    const currentUser = user()
    if (!loading && !canAccessAuthenticatedRoutes(currentUser)) {
      const reason = currentUser ? "email-verification-required" : "signed-out"
      navigate(buildAuthGateLoginPath(reason))
    }
  })

  return props.children
}
