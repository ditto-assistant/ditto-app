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

  // Keep as a non-destructured object so getters preserve reactive tracking.
  // Destructuring would snapshot tosLoading/statusLoading at call time, breaking
  // any createMemo that needs to react to query loading state changes.
  const tosService = useTermsOfService()

  // Check if the user has already accepted the current TOS
  if (
    user()?.uid &&
    !tosService.tosLoading &&
    !tosService.statusLoading &&
    tosService.status &&
    tosService.tos &&
    !tosService.status.has_accepted &&
    !showTOS()
  ) {
    setShowTOS(true)
  }

  return {
    showTOS,
    setShowTOS,
    get tos() {
      return tosService.tos
    },
    get hasAccepted() {
      return tosService.status?.has_accepted ?? false
    },
    get loading() {
      return tosService.tosLoading || tosService.statusLoading
    },
  }
}
