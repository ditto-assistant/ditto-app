import { useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo, createSignal, onMount, Show } from "solid-js"
import OnboardingOverlay from "@/components/onboarding/OnboardingOverlay"
import ChatFeed from "@/components/ChatFeed"
import { ChatFeedErrorBoundary } from "@/components/ChatFeedErrorBoundary"
import LayoutSelector from "@/components/LayoutSelector"
import CameraModal from "@/components/modals/CameraModal"
import SendMessage from "@/components/SendMessage"
import TopBar from "@/components/TopBar"
import TermsOfServiceDialog from "@/components/ui/TermsOfServiceDialog"
import { useAuth } from "@/hooks/useAuth"
import { ModalId as ModalIdEnum, useModal } from "@/hooks/useModal"
import { useTOSCheck } from "@/hooks/useTOSCheck"
import { useOnboarding } from "@/hooks/useOnboarding"
import { useUser } from "@/hooks/useUser"
import useWhatsNew from "@/hooks/useWhatsNew"
import { track } from "@/lib/analytics"
import { prefetchModals } from "@/lib/prefetchModals"
import { getUpdateState } from "@/lib/updateService"

export default function HomeScreen() {
  const modal = useModal()
  // Keep as non-destructured object so createMemo can call the reactive `loading`
  // getter directly, ensuring TOS loading state is tracked rather than snapshotted.
  const tosCheck = useTOSCheck()
  const { openWhatsNew } = useWhatsNew()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const userQuery = useUser()

  // Derive server-side dismissed state so useOnboarding can sync cross-device.
  // Guard with isLoading to avoid Suspense and return undefined while fetching.
  const serverDismissed = createMemo(() =>
    userQuery.isLoading
      ? undefined
      : userQuery.data?.preferences?.onboardingDismissed
  )
  const onboarding = useOnboarding(() => user()?.uid, serverDismissed)

  // Show onboarding overlay only when:
  // 1. Not already dismissed
  // 2. TOS check has resolved (not still loading — avoids overlay flashing before gate)
  // 3. TOS is not currently showing (don't layer dialogs)
  // 4. User is authenticated
  // `tosCheck.loading` is a reactive getter — accessed here inside createMemo so
  // the memo re-evaluates when TOS queries finish loading.
  const showOnboarding = createMemo(
    () =>
      !onboarding.isDismissed() &&
      !tosCheck.loading &&
      !tosCheck.showTOS() &&
      !!user()
  )

  // Suggest a subscription plan when the user's credit balance runs low
  createEffect(() => {
    if (userQuery.isLoading) return
    const data = userQuery.data
    if (!data) return
    onboarding.suggestPlanIfLowCredits(data.balance, data.planTier)
  })

  // Camera modal state
  const [isCameraOpen, setIsCameraOpen] = createSignal(false)
  let imageCaptureHandlerRef: ((imageDataURL: string) => void) | null = null

  // Prefetch lazy-loaded modal chunks after app is interactive
  onMount(() => prefetchModals())

  // Handle URL parameters for opening modals - runs once on mount
  // Uses onMount + direct URL parsing to avoid SolidJS reactive system issues
  onMount(() => {
    // Read directly from browser URL to avoid router timing issues in dev mode
    const urlParams = new URLSearchParams(window.location.search)
    const openModalParam = urlParams.get("openModal")
    const openTab = urlParams.get("openTab")
    const tokenSuccess = urlParams.get("tokenSuccess")
    const portalReturn = urlParams.get("portalReturn")
    // Exit early if no params to process
    if (!openModalParam && !tokenSuccess && !portalReturn) {
      return
    }
    // Clear URL parameters using non-reactive history API
    window.history.replaceState({}, document.title, window.location.pathname)
    // Invalidate user cache after returning from Stripe to show updated balance/subscription
    if (
      portalReturn ||
      tokenSuccess === "true" ||
      urlParams.get("success") === "true"
    ) {
      queryClient.invalidateQueries({ queryKey: ["user", user()?.uid] })
    }
    // Handle token success redirect
    if (tokenSuccess === "true") {
      const openTokenModal = modal.createOpenHandler(ModalIdEnum.tokenCheckout)
      track("subscription", { action: "view", context: "checkout" })
      openTokenModal()
      window.sessionStorage.setItem("token_success", "true")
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
                    onAfterSend={onboarding.incrementMessageCount}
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
        open={tosCheck.showTOS}
        onOpenChange={tosCheck.setShowTOS}
        isNewAccount={true} // Always show Accept/Decline for users who haven't accepted TOS
      />

      <Show when={showOnboarding()}>
        <OnboardingOverlay
          onDismiss={onboarding.dismiss}
          planTier={userQuery.isLoading ? undefined : userQuery.data?.planTier}
        />
      </Show>
    </>
  )
}
