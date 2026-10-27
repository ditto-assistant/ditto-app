import PendingOnboardingSetups from "@/components/PendingOnboardingSetups"
import { useLocation } from "@solidjs/router"
import { useQueryClient } from "@tanstack/solid-query"
import {
  createEffect,
  createMemo,
  createSignal,
  Match,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { toast } from "@/lib/toast"
import ChatFeed, { type LoadOlderMessagesControl } from "@/components/ChatFeed"
import { ChatFeedErrorBoundary } from "@/components/ChatFeedErrorBoundary"
import type { ScrollToBottomControl } from "@/components/CustomScrollToBottom"
import CameraModal from "@/components/modals/CameraModal"
import NativeNotificationPermissionPrompt from "@/components/NativeNotificationPermissionPrompt"
import OnboardingGate from "@/components/onboarding/OnboardingGate"
import RemoteControlComposer from "@/components/RemoteControlComposer"
import SendMessage from "@/components/SendMessage"
import { Eye } from "@/components/v2/V2AppIcons"
import { V2FilesDirectoryProvider } from "@/components/v2/V2FilesDirectory"
import V2Shell from "@/components/v2/V2Shell"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { ModalId as ModalIdEnum, useModal } from "@/hooks/useModal"
import {
  isRemoteControlled,
  useSessionControl,
} from "@/hooks/useSessionControl"
import { useThreads } from "@/hooks/useThreads"
import { useTOSCheck } from "@/hooks/useTOSCheck"
import {
  normalizeSettingsSurfaceTab,
  requestSettings,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { msg, T, useT } from "@/i18n"
import { CameraCaptureError } from "@/lib/cameraErrors"
import { codeThreadJobId, isCodeThreadMetadata } from "@/lib/codeThreads"
import { captureNativeCameraPhoto } from "@/lib/nativeCameraCapture"
import { openNativeAppSettings } from "@/lib/nativeAppSettings"
import { isNativePlatform } from "@/lib/platform"
import { prefetchModals } from "@/lib/prefetchModals"
import { remoteSessionId } from "@/lib/remoteSessions"

export default function HomeScreen() {
  const location = useLocation()
  const t = useT()
  const modal = useModal()
  // Keep unresolved access distinct from read-only access. Writes stay blocked
  // until the workspace resolves, but the UI must not claim it is read-only
  // while the authoritative permissions query is still pending.
  const activeGraph = useActiveGraphState()
  const tosCheck = useTOSCheck()
  const showTOS = tosCheck.showTOS
  const aiDataConsent = useAIDataConsent()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  // Camera modal state
  const [isCameraOpen, setIsCameraOpen] = createSignal(false)
  // Remote Control: a Router session thread whose harness runs on a linked
  // device or in Ditto Code takes turns from the thread input instead of chat.
  const { activeThreadId, sessions } = useThreads()
  const activeSession = createMemo(() =>
    sessions().find((s) => s.id === activeThreadId())
  )
  const isRouterSession = createMemo(() => {
    const session = activeSession()
    if (session?.threadKind === "mcp_session") return false
    const meta = session?.metadata
    // A Ditto Code task's thread is recorded by the Router but has no
    // Remote Control placement: its run is a job, stopped from the task bar.
    if (isCodeThreadMetadata(meta) || codeThreadJobId(activeThreadId()))
      return false
    return Boolean(
      meta?.inference?.session || meta?.kind === "inference_endpoint"
    )
  })
  // `control()` is a query-cache projection: this component sits under the
  // app-root Suspense, so it must never read the placement resource directly.
  const controlId = createMemo(() => remoteSessionId(activeSession()))
  const sessionControl = useSessionControl(
    () => controlId() ?? activeThreadId(),
    () => !!controlId() || isRouterSession()
  )
  const remoteControlled = createMemo(
    () =>
      (!!controlId() || isRouterSession()) &&
      isRemoteControlled(sessionControl.control())
  )
  const [isCapturingNativeCamera, setIsCapturingNativeCamera] =
    createSignal(false)
  const [scrollToBottomControl, setScrollToBottomControl] =
    createSignal<ScrollToBottomControl | null>(null)
  const [loadOlderMessagesControl, setLoadOlderMessagesControl] =
    createSignal<LoadOlderMessagesControl | null>(null)
  let imageCaptureHandlerRef: ((imageDataURL: string) => void) | null = null

  // Prefetch lazy-loaded modal chunks after app is interactive
  onSettled(() => {
    if (import.meta.env.VITE_SIMULATOR) return
    prefetchModals()
  })

  // Handle URL parameters for opening modals - runs once on mount
  // Uses onMount + direct URL parsing to avoid SolidJS reactive system issues
  onSettled(() => {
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

  // Refresh the mobile viewport after an update. Update announcements and
  // release notes are owned by the shared notification drawer.
  onSettled(() => {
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

      // Retire the old handoff flag. Its value was the pre-update version;
      // UpdateNotification publishes the installed version after boot instead.
      localStorage.removeItem("show-whats-new-version")
    }
  })

  createEffect(
    () =>
      !showTOS() &&
      !tosCheck.loading &&
      tosCheck.hasAccepted &&
      !aiDataConsent.isPromptOpen() &&
      !aiDataConsent.isLoading() &&
      !aiDataConsent.hasAccepted(),
    (needsConsent) => {
      if (needsConsent)
        void aiDataConsent.ensureAIDataConsent("post_tos", { passive: true })
    }
  )

  const consentPending = () =>
    showTOS() ||
    tosCheck.loading ||
    !tosCheck.hasAccepted ||
    aiDataConsent.isPromptOpen() ||
    aiDataConsent.isLoading() ||
    !aiDataConsent.hasAccepted()

  const handleNativeCameraOpen = async () => {
    if (isCapturingNativeCamera()) return

    setIsCapturingNativeCamera(true)
    try {
      const imageDataURL = await captureNativeCameraPhoto()
      if (imageDataURL) handleCaptureImage(imageDataURL)
    } catch (error) {
      if (error instanceof CameraCaptureError) {
        const toastOptions = error.info.canOpenSettings
          ? {
              action: {
                label: t(msg("Open Settings")),
                onClick: () => {
                  void openNativeAppSettings()
                },
              },
              duration: 10_000,
            }
          : undefined
        toast.error(error.info.title, {
          description: error.info.message,
          ...toastOptions,
        })
      } else {
        console.error("Native camera capture failed:", error)
        toast.error(t(msg("Camera Error")), {
          description: t(msg("Failed to access camera. Please try again.")),
        })
      }
    } finally {
      setIsCapturingNativeCamera(false)
    }
  }

  const handleCameraOpen = () => {
    if (isNativePlatform()) {
      void handleNativeCameraOpen()
      return
    }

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
      <V2FilesDirectoryProvider>
        <V2Shell
          loadOlderMessagesControl={loadOlderMessagesControl()}
          chatFeed={
            <div class="flex h-full min-h-0 flex-col">
              <Show when={location.pathname === "/"}>
                <div class="shrink-0 px-4">
                  <PendingOnboardingSetups />
                </div>
              </Show>
              <div class="min-h-0 flex-1">
                <ChatFeedErrorBoundary>
                  <ChatFeed
                    composerSupportsCompactionDrawer={
                      activeGraph().ready &&
                      activeGraph().canWrite &&
                      !isCameraOpen() &&
                      !(remoteControlled() && sessionControl.control())
                    }
                    onScrollToBottomControlChange={setScrollToBottomControl}
                    onLoadOlderMessagesControlChange={
                      setLoadOlderMessagesControl
                    }
                    sendMessage={
                      <Switch>
                        <Match when={activeGraph().status === "loading"}>
                          <div class="flex w-full items-center justify-center gap-2 border-t border-border px-3 py-3 text-sm text-muted-foreground">
                            <span>
                              <T>Loading workspace…</T>
                            </span>
                          </div>
                        </Match>
                        <Match when={!activeGraph().ready}>
                          <div class="flex w-full items-center justify-center gap-2 border-t border-border px-3 py-3 text-sm text-muted-foreground">
                            <Eye class="h-4 w-4 shrink-0" />
                            <span>
                              <T>
                                This workspace is unavailable. Switch to another
                                Workspace to chat.
                              </T>
                            </span>
                          </div>
                        </Match>
                        <Match when={!activeGraph().canWrite}>
                          <div class="flex w-full items-center justify-center gap-2 border-t border-border px-3 py-3 text-sm text-muted-foreground">
                            <Eye class="h-4 w-4 shrink-0" />
                            <span>
                              <T>
                                This is a read-only workspace. Open Memories in
                                the sidebar to browse it, or switch to one of
                                your own Workspaces to chat.
                              </T>
                            </span>
                          </div>
                        </Match>
                        <Match
                          when={
                            activeGraph().canWrite &&
                            remoteControlled() &&
                            sessionControl.control()
                          }
                        >
                          {(control) => (
                            <RemoteControlComposer
                              threadId={activeThreadId() ?? ""}
                              controlId={controlId() ?? activeThreadId() ?? ""}
                              session={activeSession()}
                              control={control()}
                            />
                          )}
                        </Match>
                        <Match when={activeGraph().canWrite && controlId()}>
                          <div
                            class="flex flex-wrap items-center justify-center gap-2 border-t border-border px-3 py-3 text-sm text-muted-foreground"
                            role="status"
                            data-testid={
                              sessionControl.query.isPending
                                ? "remote-control-connecting"
                                : "remote-control-unavailable"
                            }
                          >
                            <Show
                              when={sessionControl.query.isPending}
                              fallback={
                                <>
                                  <span>
                                    <T>
                                      Remote control is unavailable. Keep the
                                      CLI session open and reconnect.
                                    </T>
                                  </span>
                                  <button
                                    type="button"
                                    class="min-h-11 underline"
                                    onClick={() =>
                                      void sessionControl.query.refetch()
                                    }
                                  >
                                    <T>Retry connection</T>
                                  </button>
                                </>
                              }
                            >
                              <span>
                                <T>Connecting to the remote session…</T>
                              </span>
                            </Show>
                          </div>
                        </Match>
                        <Match when={activeGraph().canWrite}>
                          <div
                            style={{
                              display: isCameraOpen() ? "none" : "block",
                            }}
                          >
                            <SendMessage
                              onCameraOpen={handleCameraOpen}
                              scrollToBottomControl={scrollToBottomControl()}
                              onImageCapture={(handler) => {
                                imageCaptureHandlerRef = handler
                              }}
                            />
                          </div>
                        </Match>
                      </Switch>
                    }
                  />
                </ChatFeedErrorBoundary>
              </div>
            </div>
          }
        />
      </V2FilesDirectoryProvider>

      <CameraModal
        isOpen={isCameraOpen()}
        onClose={handleCameraClose}
        onCapture={handleCaptureImage}
      />

      {/* Terms, the handle and first-run setup live on /onboarding now; the
          gate sends accounts that still need them there instead of stacking
          modals over the app. */}
      <OnboardingGate />

      <NativeNotificationPermissionPrompt
        enabled={!!user()?.uid && !consentPending()}
      />
    </>
  )
}
