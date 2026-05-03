import { useQueryClient } from "@tanstack/solid-query"
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import ChatFeed from "@/components/ChatFeed"
import { ChatFeedErrorBoundary } from "@/components/ChatFeedErrorBoundary"
import LayoutSelector from "@/components/LayoutSelector"
import CameraModal from "@/components/modals/CameraModal"
import OnboardingOverlay from "@/components/onboarding/OnboardingOverlay"
import PaymentFailureBanner from "@/components/PaymentFailureBanner"
import SendMessage from "@/components/SendMessage"
import TopBar from "@/components/TopBar"
import TermsOfServiceDialog from "@/components/ui/TermsOfServiceDialog"
import { useAuth } from "@/hooks/useAuth"
import { ModalId as ModalIdEnum, useModal } from "@/hooks/useModal"
import { useOnboarding } from "@/hooks/useOnboarding"
import { useTOSCheck } from "@/hooks/useTOSCheck"
import { useUser } from "@/hooks/useUser"
import useWhatsNew from "@/hooks/useWhatsNew"
import { track } from "@/lib/analytics"
import { prefetchModals } from "@/lib/prefetchModals"
import { getUpdateState } from "@/lib/updateService"

export default function HomeScreen() {
  const modal = useModal()
  const { showTOS, setShowTOS } = useTOSCheck()
  const { openWhatsNew } = useWhatsNew()
  const { user } = useAuth()
  const userQuery = useUser()
  const queryClient = useQueryClient()
  let billingPollInterval: number | undefined

  // Onboarding overlay state (scoped per-user; synced with backend flag)
  const userId = () => user()?.uid
  const serverOnboardingDismissed = () =>
    userQuery.isLoading
      ? undefined
      : userQuery.data?.preferences.onboardingDismissed
  const onboarding = useOnboarding(userId, serverOnboardingDismissed)

  // Onboarding shows only after TOS is resolved and for logged-in users with
  // a loaded user profile. Always false during loading states.
  const showOnboarding = createMemo(
    () =>
      !!user() &&
      !showTOS() &&
      !userQuery.isLoading &&
      userQuery.data !== undefined &&
      !onboarding.isDismissed()
  )

  // Camera modal state
  const [isCameraOpen, setIsCameraOpen] = createSignal(false)
  let imageCaptureHandlerRef: ((imageDataURL: string) => void) | null = null

  // Prefetch lazy-loaded modal chunks after app is interactive
  onMount(() => prefetchModals())

  createEffect(() => {
    const billing = userQuery.data?.billing
    const shouldPoll =
      !!billing?.autoTopupPending ||
      (!!billing?.autoTopupEnabled &&
        billing.mode === "prepaid_auto" &&
        billing.creditBalanceUsd <= 0)

    if (billingPollInterval) {
      window.clearInterval(billingPollInterval)
      billingPollInterval = undefined
    }
    if (!shouldPoll) return

    billingPollInterval = window.setInterval(() => {
      const uid = user()?.uid
      userQuery.refetch()
      if (uid) {
        queryClient.invalidateQueries({
          queryKey: ["billing-history", uid],
        })
      }
    }, 2500)
  })

  onCleanup(() => {
    if (billingPollInterval) window.clearInterval(billingPollInterval)
  })

  // Handle URL parameters for opening modals - runs once on mount
  // Uses onMount + direct URL parsing to avoid SolidJS reactive system issues
  onMount(() => {
    // Read directly from browser URL to avoid router timing issues in dev mode
    const urlParams = new URLSearchParams(window.location.search)
    const openModalParam = urlParams.get("openModal")
    const openTab = urlParams.get("openTab")
    const tokenSuccess = urlParams.get("tokenSuccess")
    const topupSuccess = urlParams.get("topupSuccess")
    const portalReturn = urlParams.get("portalReturn")
    // Exit early if no params to process
    if (!openModalParam && !tokenSuccess && !topupSuccess && !portalReturn) {
      return
    }
    // Clear URL parameters using non-reactive history API
    window.history.replaceState({}, document.title, window.location.pathname)
    // Invalidate user cache after returning from Stripe to show updated balance/subscription
    if (
      portalReturn ||
      tokenSuccess === "true" ||
      topupSuccess === "true" ||
      urlParams.get("success") === "true"
    ) {
      queryClient.invalidateQueries({ queryKey: ["user", user()?.uid] })
    }
    // Handle token success redirect: show a quick toast and refresh user data
    // (invalidation already happened above). No separate modal any more.
    if (tokenSuccess === "true" || topupSuccess === "true") {
      track("subscription", { action: "purchase_success", context: "checkout" })
      toast.success("Credits added. Ready to chat.", { duration: 4000 })
      return
    }
    // Handle modal opening from URL params
    // Convert string param to numeric ModalId
    const openModal =
      openModalParam !== null
        ? ModalIdEnum[openModalParam as keyof typeof ModalIdEnum]
        : undefined
    if (openModal !== undefined) {
      if (openModal === ModalIdEnum.settings && openTab) {
        const openSettingsWithTab = modal.createOpenHandler(
          ModalIdEnum.settings,
          openTab
        )
        openSettingsWithTab()
      } else {
        const openModalHandler = modal.createOpenHandler(openModal)
        openModalHandler()
      }
    }
  })

  // Handle showing What's New modal when app is reloaded after update
  createEffect(() => {
    const forceReloadLazy = localStorage.getItem("force-reload-lazy") === "true"
    if (forceReloadLazy) {
      localStorage.removeItem("force-reload-lazy")

      // Force aggressive viewport recalculation after PWA update
      // Critical for mobile PWA where viewport might not recalculate properly
      // Dispatch events multiple times to ensure browser settles
      const timeouts = [100, 500, 1000, 2000]
      timeouts.forEach((delay) => {
        setTimeout(() => {
          window.dispatchEvent(new Event("resize"))
          window.dispatchEvent(new Event("orientationchange"))
          if ("visualViewport" in window && window.visualViewport) {
            window.visualViewport.dispatchEvent(new Event("resize"))
          }
          // Force layout recalculation
          void (document.body.offsetHeight + window.innerHeight)
        }, delay)
      })

      // Show What's New modal when app is reloaded after update
      const storedVersionToShow = localStorage.getItem("show-whats-new-version")
      if (storedVersionToShow) {
        // Use the stored version that was saved before the update
        openWhatsNew(storedVersionToShow)
        localStorage.removeItem("show-whats-new-version")
      } else {
        // Fallback to current version from updateState
        const updateState = getUpdateState()
        if (updateState.currentVersion) {
          openWhatsNew(updateState.currentVersion)
        }
      }
    }
  })

  const handleCameraOpen = () => {
    setIsCameraOpen(true)
  }

  const handleCameraClose = () => {
    setIsCameraOpen(false)
  }

  const handleCaptureImage = (imageDataURL: string) => {
    // Forward the capture to SendMessage's handler
    if (imageCaptureHandlerRef) {
      imageCaptureHandlerRef(imageDataURL)
    }
  }

  return (
    <>
      <PaymentFailureBanner
        paymentFailedAt={userQuery.data?.billing.paymentFailedAt ?? null}
        billingMode={userQuery.data?.billing.mode}
        billingProvider={userQuery.data?.billing.billingProvider}
      />

      <LayoutSelector
        topBar={<TopBar />}
        chatFeed={
          <ChatFeedErrorBoundary>
            <ChatFeed
              sendMessage={
                <div style={{ display: isCameraOpen() ? "none" : "block" }}>
                  <SendMessage
                    onCameraOpen={handleCameraOpen}
                    onImageCapture={(handler) => {
                      imageCaptureHandlerRef = handler
                    }}
                  />
                </div>
              }
            />
          </ChatFeedErrorBoundary>
        }
      />

      <CameraModal
        isOpen={isCameraOpen()}
        onClose={handleCameraClose}
        onCapture={handleCaptureImage}
      />

      <TermsOfServiceDialog
        open={showTOS}
        onOpenChange={setShowTOS}
        isNewAccount={true} // Always show Accept/Decline for users who haven't accepted TOS
      />

      <Show when={showOnboarding()}>
        <OnboardingOverlay
          onDismiss={onboarding.dismiss}
          planTier={userQuery.data?.planTier ?? 0}
          billing={userQuery.data?.billing}
        />
      </Show>
    </>
  )
}
