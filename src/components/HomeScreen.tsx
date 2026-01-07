import { useSearchParams } from "@solidjs/router"
import { useQueryClient } from "@tanstack/solid-query"
import { createEffect, createSignal, Suspense } from "solid-js"
import ChatFeed from "@/components/ChatFeed"
import CameraModal from "@/components/modals/CameraModal"
import SendMessage from "@/components/SendMessage"
import TopBar from "@/components/TopBar"
import FullScreenSpinner from "@/components/ui/loading/LoadingSpinner"
import TermsOfServiceDialog from "@/components/ui/TermsOfServiceDialog"
import WidescreenLayout from "@/components/WidescreenLayout"
import { useAuth } from "@/hooks/useAuth"
import { ModalId, useModal } from "@/hooks/useModal"
import { usePersonalityPreload } from "@/hooks/usePersonalityPreload"
import { useTOSCheck } from "@/hooks/useTOSCheck"
import { useUser } from "@/hooks/useUser"
import useWhatsNew from "@/hooks/useWhatsNew"
import { getUpdateState } from "@/lib/updateService"

export default function HomeScreen() {
  const userQuery = useUser()
  const modal = useModal()
  const { showTOS, setShowTOS } = useTOSCheck()
  const [searchParams, setSearchParams] = useSearchParams()
  const { openWhatsNew } = useWhatsNew()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  // Camera modal state
  const [isCameraOpen, setIsCameraOpen] = createSignal(false)
  let imageCaptureHandlerRef: ((imageDataURL: string) => void) | null = null

  // Removed Live Mode modal state

  usePersonalityPreload(() => user()?.uid)

  // Handle URL parameters for opening modals
  createEffect(() => {
    // SolidJS router: searchParams is a reactive object, access properties directly
    const openModal = searchParams.openModal as ModalId
    const openTab = searchParams.openTab
    const tokenSuccess = searchParams.tokenSuccess
    const subStatus = searchParams.sub_status
    const portalReturn = searchParams.portalReturn

    // Clean up URL parameters immediately to prevent reopening on refresh
    // Using setSearchParams instead of window.history.replaceState to avoid conflicts
    if (openModal || tokenSuccess || subStatus || portalReturn) {
      setSearchParams({}, { replace: true })
    }

    // Invalidate user cache after subscription checkout to show updated subscription status
    if (subStatus) {
      queryClient.invalidateQueries({ queryKey: ["user", user()?.uid] })
    }

    if (tokenSuccess === "true") {
      const openTokenModal = modal.createOpenHandler("tokenCheckout")
      openTokenModal()

      // This will be detected in the TokenModal component via initialSuccess prop
      window.sessionStorage.setItem("token_success", "true")
    } else if (openModal) {
      // Use the enhanced createOpenHandler with the tab ID
      // SolidJS router params can be string | string[] - use first value if array
      const tabId = Array.isArray(openTab) ? openTab[0] : openTab
      if (openModal === "settings" && tabId) {
        const openSettingsWithTab = modal.createOpenHandler("settings", tabId)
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
      <Suspense fallback={<FullScreenSpinner />}>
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
      </Suspense>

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
