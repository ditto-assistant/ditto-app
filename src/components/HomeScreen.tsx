import { useQueryClient } from "@tanstack/solid-query"
import { createEffect, createSignal, onMount } from "solid-js"
import { toast } from "sonner-solid"
import { track } from "@/lib/analytics"
import ChatFeed from "@/components/ChatFeed"
import { ChatFeedErrorBoundary } from "@/components/ChatFeedErrorBoundary"
import FreeUsernamePrompt from "@/components/FreeUsernamePrompt"
import LayoutSelector from "@/components/LayoutSelector"
import CameraModal from "@/components/modals/CameraModal"
import OnboardingConsentDialog from "@/components/OnboardingConsentDialog"
import OnboardingOverlay from "@/components/onboarding/OnboardingOverlay"
import SendMessage from "@/components/SendMessage"
import TopBar from "@/components/TopBar"
import { useAuth } from "@/hooks/useAuth"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { ModalId as ModalIdEnum, useModal } from "@/hooks/useModal"
import { useOnboarding } from "@/hooks/useOnboarding"
import { useUser } from "@/hooks/useUser"
import { useTOSCheck } from "@/hooks/useTOSCheck"
import useWhatsNew from "@/hooks/useWhatsNew"
import {
  normalizeSettingsSurfaceTab,
  requestSettings,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { prefetchModals } from "@/lib/prefetchModals"
import { getUpdateState } from "@/lib/updateService"

export default function HomeScreen() {
  const modal = useModal()
  const tosCheck = useTOSCheck()
  const showTOS = tosCheck.showTOS
  const setShowTOS = tosCheck.setShowTOS
  const aiDataConsent = useAIDataConsent()
  const { openWhatsNew } = useWhatsNew()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const {
    step,
    messageCount,
    advance,
    onMessageSent: trackMessage,
  } = useOnboarding()
  const userQuery = useUser()

  // Camera modal state
  const [isCameraOpen, setIsCameraOpen] = createSignal(false)
  let imageCaptureHandlerRef: ((imageDataURL: string) => void) | null = null

  // Prefetch lazy-loaded modal chunks after app is interactive
  onMount(() => {
    if (import.meta.env.VITE_SIMULATOR) return
    prefetchModals()
  })

  // Phase 2: celebrate first message sent
  createEffect(() => {
    const count = messageCount()
    // Guard on the exact pre-phase step (=== 1, not >= 1): advance() writes
    // step, which this effect also tracks, so a loose >= guard would re-fire
    // and cascade through every remaining phase on the first message.
    if (count === 1 && step() === 1) {
      track("onboarding", { action: "first_message_sent" })
      toast.success("First message sent! Ditto is learning about you.", {
        description: "Memories will appear as you chat.",
        duration: 5000,
      })
      advance()
    }
  })

  // Phase 4: power-user keyboard shortcut hint after 10 messages
  createEffect(() => {
    const count = messageCount()
    if (count === 10) {
      track("onboarding", { action: "power_user_hint" })
      toast("Pro tip: press ? to see keyboard shortcuts", { duration: 6000 })
    }
  })

  // Phase 5: suggest subscription for free users using credits quickly
  createEffect(() => {
    const count = messageCount()
    if (count === 15) {
      const u = userQuery.isLoading ? null : userQuery.data
      if (!u || u.subscriptionStatus !== "free") return
      track("onboarding", { action: "subscription_suggestion" })
      const openSettings = modal.createOpenHandler(ModalIdEnum.settings)
      // Billing/subscription content lives under the "usage" settings tab;
      // select it first so users land on plans, not the persisted tab.
      const openPlans = () => {
        setSettingsSurfaceTab("usage")
        openSettings()
      }
      toast("Your free trial is going fast!", {
        description:
          "Subscribe to get monthly credits and keep the conversation going.",
        duration: 10000,
        action: { label: "See plans", onClick: openPlans },
      })
    }
  })

  const handleMessageSent = () => {
    trackMessage()
  }

  // Handle URL parameters for opening modals - runs once on mount
  // Uses onMount + direct URL parsing to avoid SolidJS reactive system issues
  onMount(() => {
    // Read directly from browser URL to avoid router timing issues in dev mode
    const urlParams = new URLSearchParams(window.location.search)
    const openModalParam = urlParams.get("openModal")
    const openTab = urlParams.get("openTab")
    const tokenSuccess = urlParams.get("tokenSuccess")
    const portalReturn = urlParams.get("portalReturn")
    const success = urlParams.get("success")
    // Exit early if no params to process
    if (
      !openModalParam &&
      !tokenSuccess &&
      !portalReturn &&
      success !== "true"
    ) {
      return
    }
    // Clear URL parameters using non-reactive history API
    window.history.replaceState({}, document.title, window.location.pathname)
    // Invalidate user cache after returning from Stripe to show updated balance/subscription
    if (portalReturn || tokenSuccess === "true" || success === "true") {
      queryClient.invalidateQueries({ queryKey: ["user", user()?.uid] })
    }
    // Legacy Stripe redirects may still return here; account data was already
    // invalidated above, and the checkout UI is no longer opened in-app.
    // Handle modal opening from URL params
    // Convert string param to numeric ModalId
    const openModal =
      openModalParam !== null
        ? ModalIdEnum[openModalParam as keyof typeof ModalIdEnum]
        : undefined
    if (openModal !== undefined) {
      if (openModal === ModalIdEnum.settings) {
        const settingsTab = normalizeSettingsSurfaceTab(openTab)
        if (settingsTab) {
          setSettingsSurfaceTab(settingsTab)
        }
        requestSettings()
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

  createEffect(() => {
    if (
      showTOS() ||
      tosCheck.loading ||
      !tosCheck.hasAccepted ||
      aiDataConsent.isPromptOpen() ||
      aiDataConsent.isLoading() ||
      aiDataConsent.hasAccepted()
    ) {
      return
    }

    void aiDataConsent.ensureAIDataConsent("post_tos", { passive: true })
  })

  const blockUsernamePrompt = () =>
    showTOS() ||
    tosCheck.loading ||
    !tosCheck.hasAccepted ||
    aiDataConsent.isPromptOpen() ||
    aiDataConsent.isLoading() ||
    !aiDataConsent.hasAccepted()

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
                    onMessageSent={handleMessageSent}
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

      <OnboardingConsentDialog open={showTOS} onOpenChange={setShowTOS} />

      <FreeUsernamePrompt blocked={blockUsernamePrompt()} />
      <OnboardingOverlay />
    </>
  )
}
