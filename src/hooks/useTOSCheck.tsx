import { Accessor, createEffect, createSignal } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { hasAcceptedCurrentTOS, useTermsOfService } from "./useTermsOfService"

const shouldSkipTOSForLocalTesting = () => {
  if (!import.meta.env.DEV || typeof window === "undefined") return false
  return new URLSearchParams(window.location.search).get("skipTos") === "1"
}

interface UseTOSCheckResult {
  showTOS: Accessor<boolean>
  setShowTOS: (show: boolean) => void
  tos: ReturnType<typeof useTermsOfService>["tos"]
  hasAccepted: boolean
  loading: boolean
  error: string | null
}

/**
 * Hook to check if a user needs to see the Terms of Service
 * @returns An object with the TOS status and dialog control functions
 */
export function useTOSCheck(): UseTOSCheckResult {
  const { user } = useAuth()
  const [showTOS, setShowTOS] = createSignal(false)

  const tosService = useTermsOfService()
  const skipTOS = shouldSkipTOSForLocalTesting()

  createEffect(
    () => {
      const userId = user()?.uid
      const status = tosService.status
      const tos = tosService.tos
      return (
        !skipTOS &&
        userId &&
        !tosService.tosLoading &&
        !tosService.statusLoading &&
        status &&
        tos &&
        !hasAcceptedCurrentTOS(status, tos, userId) &&
        !showTOS()
      )
    },
    (shouldShow) => {
      if (shouldShow) setShowTOS(true)
    }
  )

  return {
    showTOS,
    setShowTOS,
    get tos() {
      return tosService.tos
    },
    get hasAccepted() {
      if (skipTOS) return true
      return hasAcceptedCurrentTOS(
        tosService.status,
        tosService.tos,
        user()?.uid
      )
    },
    get loading() {
      return tosService.tosLoading || tosService.statusLoading
    },
    get error() {
      return tosService.error
    },
  }
}
