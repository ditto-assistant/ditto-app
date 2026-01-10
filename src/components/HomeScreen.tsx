import { useQueryClient } from "@tanstack/solid-query"
import { createEffect, createSignal, onMount } from "solid-js"
import ChatFeed from "@/components/ChatFeed"
import CameraModal from "@/components/modals/CameraModal"
import SendMessage from "@/components/SendMessage"
import TopBar from "@/components/TopBar"
import TermsOfServiceDialog from "@/components/ui/TermsOfServiceDialog"
import WidescreenLayout from "@/components/WidescreenLayout"
import { useAuth } from "@/hooks/useAuth"
import { ModalId, useModal } from "@/hooks/useModal"
import { usePersonalityPreload } from "@/hooks/usePersonalityPreload"
import { useTOSCheck } from "@/hooks/useTOSCheck"
import { useUser } from "@/hooks/useUser"
import useWhatsNew from "@/hooks/useWhatsNew"
import { prefetchModals } from "@/lib/prefetchModals"
import { getUpdateState } from "@/lib/updateService"

export default function HomeScreen() {
  const userQuery = useUser()
  const modal = useModal()
  const { showTOS, setShowTOS } = useTOSCheck()
  const { openWhatsNew } = useWhatsNew()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  // Camera modal state
  const [isCameraOpen, setIsCameraOpen] = createSignal(false)
  let imageCaptureHandlerRef: ((imageDataURL: string) => void) | null = null

  // Removed Live Mode modal state

  usePersonalityPreload(() => user()?.uid)

  // Prefetch lazy-loaded modal chunks after app is interactive
  onMount(() => prefetchModals())

  // Handle URL parameters for opening modals - runs once on mount
  // Uses onMount + direct URL parsing to avoid SolidJS reactive system issues
  onMount(() => {
    // Read directly from browser URL to avoid router timing issues in dev mode
    const urlParams = new URLSearchParams(window.location.search)
    const openModal = urlParams.get("openModal") as ModalId
    const openTab = urlParams.get("openTab")
    const tokenSuccess = urlParams.get("tokenSuccess")
    const portalReturn = urlParams.get("portalReturn")

    // Exit early if no params to process
    if (!openModal && !tokenSuccess && !portalReturn) {
      return
    }

    // Clear URL parameters using non-reactive history API
    window.history.replaceState({}, document.title, window.location.pathname)

    // Invalidate user cache after returning from billing portal to show updated subscription status
    if (portalReturn) {
      queryClient.invalidateQueries({ queryKey: ["user", user()?.uid] })
    }

    // Handle token success redirect
    if (tokenSuccess === "true") {
      const openTokenModal = modal.createOpenHandler("tokenCheckout")
      openTokenModal()
      window.sessionStorage.setItem("token_success", "true")
      return
    }

    // Handle modal opening from URL params
    if (openModal) {
      if (openModal === "settings" && openTab) {
        const openSettingsWithTab = modal.createOpenHandler("settings", openTab)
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
      console.log("App mounted after update - clearing force-reload-lazy flag")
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

  // Removed Live Mode handlers

  return (
    <>
      <WidescreenLayout
        topBar={<TopBar />}
        chatFeed={<ChatFeed />}
        sendMessage={
          /* Keep SendMessage mounted when camera is open to preserve attachment state */
          <div style={{ display: isCameraOpen() ? "none" : "block" }}>
            <SendMessage
              onCameraOpen={handleCameraOpen}
              onImageCapture={(handler) => {
                imageCaptureHandlerRef = handler
              }}
              onStop={() => {
                userQuery.refetch()
              }}
            />
          </div>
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
    </>
  )
}
