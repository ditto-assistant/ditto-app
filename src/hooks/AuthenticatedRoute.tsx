import { useNavigate } from "@solidjs/router"
import { createEffect, JSX } from "solid-js"
import { useAuth } from "@/hooks/useAuth"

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
    if (!loading && (!currentUser || !currentUser.emailVerified)) {
      navigate("/login")
    }
  })

  return props.children
}
