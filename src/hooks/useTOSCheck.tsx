import { Accessor, createSignal } from "solid-js"
import { useAuth } from "./useAuth"
import { useTermsOfService } from "./useTermsOfService"

interface UseTOSCheckResult {
  showTOS: Accessor<boolean>
  setShowTOS: (show: boolean) => void
  tos: ReturnType<typeof useTermsOfService>["tos"]
  hasAccepted: boolean
  loading: boolean
}

/**
 * Hook to check if a user needs to see the Terms of Service
 * @returns An object with the TOS status and dialog control functions
 */
export function useTOSCheck(): UseTOSCheckResult {
  const { user } = useAuth()
  const [showTOS, setShowTOS] = createSignal(false)

  const { tos, status, tosLoading, statusLoading } = useTermsOfService(
    user()?.uid
  )

  // Check if the user has already accepted the current TOS
  if (
    user()?.uid &&
    !tosLoading &&
    !statusLoading &&
    status &&
    tos &&
    !status.has_accepted &&
    !showTOS()
  ) {
    setShowTOS(true)
  }

  return {
    showTOS,
    setShowTOS,
    tos,
    hasAccepted: status?.has_accepted || false,
    loading: tosLoading || statusLoading,
  }
}
