import { Accessor, createEffect, createSignal } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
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

  const tosService = useTermsOfService()

  createEffect(() => {
    const status = tosService.status
    const tos = tosService.tos

    if (
      user()?.uid &&
      !tosService.tosLoading &&
      !tosService.statusLoading &&
      status &&
      tos &&
      (!status.has_accepted || status.tos_version !== tos.version) &&
      !showTOS()
    ) {
      setShowTOS(true)
    }
  })

  return {
    showTOS,
    setShowTOS,
    tos: tosService.tos,
    hasAccepted:
      tosService.status?.has_accepted === true &&
      tosService.status.tos_version === tosService.tos?.version,
    loading: tosService.tosLoading || tosService.statusLoading,
  }
}
