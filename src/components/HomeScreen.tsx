import { useState, useEffect, Suspense, useCallback, useRef } from "react"
import { useSearchParams } from "react-router"
import { useQueryClient } from "@tanstack/react-query"
import ChatFeed from "@/components/ChatFeed"
import SendMessage from "@/components/SendMessage"
import CameraModal from "@/components/modals/CameraModal"
import TopBar from "@/components/TopBar"
import TermsOfServiceDialog from "@/components/ui/TermsOfServiceDialog"
import FullScreenSpinner from "@/components/ui/loading/LoadingSpinner"
import { useUser } from "@/hooks/useUser"
import { ModalId, useModal } from "@/hooks/useModal"
import { useTOSCheck } from "@/hooks/useTOSCheck"
import useWhatsNew from "@/hooks/useWhatsNew"
import { getUpdateState } from "@/lib/updateService"
import { usePersonalityPreload } from "@/hooks/usePersonalityPreload"
import { useAuth } from "@/hooks/useAuth"

export default function HomeScreen() {
  const userQuery = useUser()
  const modal = useModal()
  const { showTOS, setShowTOS } = useTOSCheck()
  const [searchParams, setSearchParams] = useSearchParams()
  const { openWhatsNew } = useWhatsNew()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  // Camera modal state
  const [isCameraOpen, setIsCameraOpen] = useState(false)
  const imageCaptureHandlerRef = useRef<
    ((imageDataURL: string) => void) | null
  >(null)

  // Removed Live Mode modal state

  usePersonalityPreload(user?.uid)

  // Handle URL parameters for opening modals
  useEffect(() => {
    const openModal = searchParams.get("openModal") as ModalId
    const openTab = searchParams.get("openTab")
    const tokenSuccess = searchParams.get("tokenSuccess")
    const subStatus = searchParams.get("sub_status")
    const portalReturn = searchParams.get("portalReturn")

    // Clean up URL parameters immediately to prevent reopening on refresh
    // Using setSearchParams instead of window.history.replaceState to avoid conflicts
    if (openModal || tokenSuccess || subStatus || portalReturn) {
      setSearchParams({}, { replace: true })
    }

    // Invalidate user cache after subscription checkout to show updated subscription status
    if (subStatus) {
      queryClient.invalidateQueries({ queryKey: ["user"] })
    }

    // Force fresh user data refetch after returning from Stripe portal
    // This ensures we get the latest data regardless of cache-control headers
    if (portalReturn === "true") {
      // Remove cached user data to force a fresh fetch
      queryClient.removeQueries({ queryKey: ["user"] })
      // Force refetch bypassing HTTP cache (disk cache)
      userQuery.refetchFresh().catch((error) => {
        console.error("Failed to refetch user data after portal return:", error)
      })
    }

    if (tokenSuccess === "true") {
      const openTokenModal = modal.createOpenHandler("tokenCheckout")
      openTokenModal()

      // This will be detected in the TokenModal component via initialSuccess prop
      window.sessionStorage.setItem("token_success", "true")
    } else if (openModal) {
      // Use the enhanced createOpenHandler with the tab ID
      if (openModal === "settings" && openTab) {
        const openSettingsWithTab = modal.createOpenHandler("settings", openTab)
        openSettingsWithTab()
      } else {
        const openModalHandler = modal.createOpenHandler(openModal)
        openModalHandler()
      }
    }
  }, [searchParams, modal, setSearchParams, queryClient, userQuery])

  // Handle showing What's New modal when app is reloaded after update
  useEffect(() => {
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
  }, [openWhatsNew])

  const handleCameraOpen = () => {
    setIsCameraOpen(true)
  }

  const handleCameraClose = () => {
    setIsCameraOpen(false)
  }

  const handleCaptureImage = useCallback((imageDataURL: string) => {
    // Forward the capture to SendMessage's handler
    if (imageCaptureHandlerRef.current) {
      imageCaptureHandlerRef.current(imageDataURL)
    }
  }, [])

  // Removed Live Mode handlers

  return (
    <div className="app fixed inset-0 touch-pan-y flex flex-col h-svh">
      <Suspense fallback={<FullScreenSpinner />}>
        <div className="flex flex-col h-full">
          <TopBar />
          <ChatFeed />
          {/* Keep SendMessage mounted when camera is open to preserve attachment state */}
          <div style={{ display: isCameraOpen ? "none" : "block" }}>
            <SendMessage
              onCameraOpen={handleCameraOpen}
              onImageCapture={(handler) => {
                imageCaptureHandlerRef.current = handler
              }}
              onStop={() => {
                userQuery.refetch()
              }}
            />
          </div>
        </div>
      </Suspense>

      <CameraModal
        isOpen={isCameraOpen}
        onClose={handleCameraClose}
        onCapture={handleCaptureImage}
      />

      <TermsOfServiceDialog
        open={showTOS}
        onOpenChange={setShowTOS}
        isNewAccount={true} // Always show Accept/Decline for users who haven't accepted TOS
      />
    </div>
  )
}
