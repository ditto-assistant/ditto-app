import { useNavigate } from "@solidjs/router"
import { createEffect } from "solid-js"
import { useAuth } from "./useAuth"

type AuthenticatedRouteProps = {
  children: JSX.Element
}

export default function AuthenticatedRoute({
  children,
}: AuthenticatedRouteProps) {
  const { user, isLoading } = useAuth()
  const navigate = useNavigate()

  createEffect(() => {
    if (!isLoading && (!user || !user.emailVerified)) {
      navigate("/login")
    }
  }, [isLoading, user, navigate])

  return children
}
